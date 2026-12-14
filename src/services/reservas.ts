/**
 * Reserva temporária de vaga (ADR-155).
 *  - A recepção ou o bot seguram um horário (o slot_token da busca) por 1 a 15 minutos enquanto confirmam com o
 *    paciente. Nesse tempo a busca de horários não o oferece, e o agendamento de outro paciente nele é recusado
 *    (409 HORARIO_RESERVADO). O encaixe não é afetado.
 *  - Agendar com `reserva_id` consome a reserva; liberar devolve o horário na hora; sem nada, ela vence sozinha.
 *  - Os recursos seguem a regra de slot_conflicts: profissional, equipamento e poltrona sempre; sala só fora da consulta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { decodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure } from './catalog.js';
import { resolvePatient } from './patients.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const reservaSchema = z.object({
  slot_token: z.string().min(10),
  minutos: z.number().int().min(1).max(15).default(5),
  paciente: z.object({ id: z.string().uuid().optional(), cpf: z.string().optional(), telefone: z.string().min(10).optional(), prontuario: z.string().optional() })
    .refine((p) => p.id || p.cpf || p.telefone || p.prontuario, 'Informe id, cpf, telefone ou prontuario').optional(),
  observacao: z.string().trim().max(200).optional(),
}).strict();

export type Recurso = { tipo: string; professionalId: string | null; roomId: string; equipmentId: string | null; chairId: string | null; start: Date; end: Date };

/** Reservas ativas que cruzam o horário e disputam um dos recursos. */
export async function conflitantes(db: Db, r: Recurso, ignorar: string | null = null) {
  const { rows } = await db.query(
    `SELECT id, expires_at, patient_id FROM slot_holds h
      WHERE h.status = 'ativa' AND h.expires_at > now() AND tstzrange(h.start_at, h.end_at) && tstzrange($1, $2) AND h.id IS DISTINCT FROM $8
        AND (h.professional_id = $3 OR h.equipment_id = $5 OR h.chair_id = $6
             OR ($7 <> 'consulta' AND $6::uuid IS NULL AND h.chair_id IS NULL AND h.appointment_type <> 'consulta' AND h.room_id = $4))`,
    [r.start, r.end, r.professionalId, r.roomId, r.equipmentId, r.chairId, r.tipo, ignorar]);
  return rows as { id: string; expires_at: Date; patient_id: string | null }[];
}

/** Tira da lista os horários que cruzam uma reserva ativa (uma consulta só, e só quando há reservas). */
export async function filtrar<T extends { start_at: Date; end_at: Date; professional_id: string | null; room_id: string; equipment_id: string | null; chair_id: string | null }>(
  db: Db, tipo: string, slots: T[]): Promise<T[]> {
  if (!slots.length) return slots;
  const ini = slots.reduce((m, s) => Math.min(m, +new Date(s.start_at)), Infinity), fim = slots.reduce((m, s) => Math.max(m, +new Date(s.end_at)), 0);
  const { rows: hs } = await db.query(
    `SELECT appointment_type, professional_id, room_id, equipment_id, chair_id, start_at, end_at FROM slot_holds
      WHERE status = 'ativa' AND expires_at > now() AND tstzrange(start_at, end_at) && tstzrange($1, $2)`, [new Date(ini), new Date(fim)]);
  if (!hs.length) return slots;
  return slots.filter((s) => !hs.some((h: any) => +new Date(h.start_at) < +new Date(s.end_at) && +new Date(s.start_at) < +new Date(h.end_at)
    && ((h.professional_id && h.professional_id === s.professional_id) || (h.equipment_id && h.equipment_id === s.equipment_id) || (h.chair_id && h.chair_id === s.chair_id)
        || (tipo !== 'consulta' && !s.chair_id && !h.chair_id && h.appointment_type !== 'consulta' && h.room_id === s.room_id))));
}

const view = (h: any) => {
  const ativa = h.status === 'ativa' && new Date(h.expires_at) > new Date();
  return { id: h.id as string, status: (h.status === 'ativa' && !ativa ? 'vencida' : h.status) as string, ativa,
    procedimento: { id: h.procedure_id as string, nome: h.procedimento as string }, profissional: h.professional_id ? { id: h.professional_id as string, nome: h.profissional as string } : null,
    sala: h.sala as string, inicio: h.start_at as Date, fim: h.end_at as Date, expira_em: h.expires_at as Date,
    segundos_restantes: ativa ? Math.max(0, Math.round((+new Date(h.expires_at) - Date.now()) / 1000)) : 0,
    paciente: h.patient_id ? { id: h.patient_id as string, nome: h.paciente as string, prontuario: h.medical_record as string } : null,
    observacao: h.note as string | null, origem: h.source as string, criada: { em: h.created_at as Date, por: h.created_by as string },
    agendamento_id: h.appointment_id as string | null };
};
const SQL = `SELECT h.*, pr.name AS procedimento, pf.name AS profissional, r.name AS sala, p.name AS paciente, p.medical_record
  FROM slot_holds h JOIN procedures pr ON pr.id = h.procedure_id JOIN rooms r ON r.id = h.room_id
  LEFT JOIN professionals pf ON pf.id = h.professional_id LEFT JOIN patients p ON p.id = h.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [h] } = await db.query(`${SQL} WHERE h.id = $1`, [id]);
  if (!h) throw notFound('Reserva');
  return view(h);
}

export async function reservar(db: Db, ctx: Ctx, b: z.infer<typeof reservaSchema>) {
  const s = decodeSlot(b.slot_token, ctx.tenantId);
  const p = await getProcedure(db, s.pc);
  const r: Recurso = { tipo: p.appointment_type, professionalId: s.pf, roomId: s.rm, equipmentId: s.eq, chairId: s.ch, start: new Date(s.s), end: new Date(s.e) };
  if (r.start.getTime() < Date.now()) throw new AppError(422, 'HORARIO_PASSADO', 'Horário no passado');
  // mesmos locks do agendamento: serializa com quem agenda ou reserva os mesmos recursos
  if (r.professionalId) await db.query(`SELECT id FROM professionals WHERE id = $1 FOR UPDATE`, [r.professionalId]);
  await db.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [r.roomId]);
  if (r.equipmentId) await db.query(`SELECT id FROM equipments WHERE id = $1 FOR UPDATE`, [r.equipmentId]);
  if (r.chairId) await db.query(`SELECT id FROM chairs WHERE id = $1 FOR UPDATE`, [r.chairId]);
  const pac = b.paciente ? await resolvePatient(db, ctx, b.paciente as any) : null;
  const conf: string[] = (await db.query(`SELECT slot_conflicts($1, $2, $3, $4, $5, $6, $7, $8, false, NULL) AS c`,
    [r.tipo, r.professionalId, r.roomId, r.equipmentId, r.chairId, r.start, r.end, pac?.id ?? null])).rows[0].c;
  if (conf.length) throw new AppError(409, 'SLOT_INDISPONIVEL', 'Este horário acabou de ser ocupado. Consulte a disponibilidade novamente.', { conflitos: conf });
  const outra = await conflitantes(db, r);
  if (outra.length) throw new AppError(409, 'HORARIO_RESERVADO', `Horário reservado até ${new Date(outra[0].expires_at).toLocaleTimeString('pt-BR', { timeZone: ctx.timezone, hour: '2-digit', minute: '2-digit', second: '2-digit' })}`);
  const { rows: [h] } = await db.query(
    `INSERT INTO slot_holds (tenant_id, procedure_id, appointment_type, professional_id, room_id, equipment_id, chair_id, start_at, end_at, patient_id, note, source, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + make_interval(mins => $13), $14) RETURNING id`,
    [ctx.tenantId, p.id, r.tipo, r.professionalId, r.roomId, r.equipmentId, r.chairId, r.start, r.end, pac?.id ?? null, b.observacao || null,
     ctx.isBot ? 'bot' : 'recepcao', b.minutos, ator(ctx)]);
  await audit(db, ctx, { entity: 'slot_hold', entityId: h.id, action: 'reserva', newStatus: 'ativa', diff: { procedimento: p.code, inicio: r.start, minutos: b.minutos } });
  return { ...(await ver(db, h.id)), slot_token: b.slot_token };
}

export async function liberar(db: Db, ctx: Ctx, id: string) {
  const { rows: [h] } = await db.query(`SELECT * FROM slot_holds WHERE id = $1 FOR UPDATE`, [id]);
  if (!h) throw notFound('Reserva');
  if (h.status !== 'ativa' || new Date(h.expires_at) <= new Date()) throw new AppError(409, 'RESERVA_INATIVA', 'A reserva já foi usada, liberada ou venceu');
  await db.query(`UPDATE slot_holds SET status = 'liberada', released_at = now(), released_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'slot_hold', entityId: id, action: 'liberacao', oldStatus: 'ativa', newStatus: 'liberada' });
  return ver(db, id);
}

/** Agendamento: valida a reserva informada (a mesma vaga, e o mesmo paciente se ela tiver paciente) e a trava. */
export async function validarUso(db: Db, id: string, r: Recurso, patientId: string) {
  const { rows: [h] } = await db.query(`SELECT * FROM slot_holds WHERE id = $1 FOR UPDATE`, [id]);
  if (!h || h.status !== 'ativa' || new Date(h.expires_at) <= new Date()) throw new AppError(409, 'RESERVA_INATIVA', 'A reserva venceu, foi usada ou liberada: consulte a disponibilidade novamente');
  if (+new Date(h.start_at) !== +r.start || h.professional_id !== r.professionalId || h.room_id !== r.roomId || h.equipment_id !== r.equipmentId || h.chair_id !== r.chairId)
    throw new AppError(409, 'RESERVA_DE_OUTRO_HORARIO', 'A reserva é de outro horário');
  if (h.patient_id && h.patient_id !== patientId) throw new AppError(409, 'RESERVA_DE_OUTRO_PACIENTE', 'A reserva é de outro paciente');
}

export async function consumir(db: Db, id: string, appointmentId: string) {
  await db.query(`UPDATE slot_holds SET status = 'usada', appointment_id = $2 WHERE id = $1`, [id, appointmentId]);
}

export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE h.created_at > now() - interval '24 hours' ORDER BY h.created_at DESC LIMIT 100`);
  const v = rows.map(view);
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'usada')::int AS usadas, count(*) FILTER (WHERE status = 'liberada')::int AS liberadas,
            count(*) FILTER (WHERE status = 'ativa' AND expires_at <= now())::int AS vencidas, count(*)::int AS total
       FROM slot_holds WHERE created_at > now() - interval '30 days'`);
  return { ativas: v.filter((x) => x.ativa), recentes: v.filter((x) => !x.ativa), contagem: { ...c, ativas: v.filter((x) => x.ativa).length,
    conversao_pct: c.total ? Math.round((c.usadas / c.total) * 100) : null } };
}
