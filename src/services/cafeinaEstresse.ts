/**
 * Cafeína antes do estresse (ADR-268).
 *  - O admin define, por procedimento (cintilografia de perfusão miocárdica, estresse com dipiridamol ou adenosina),
 *    as horas sem cafeína (6 a 72); sem valor, a regra não vale.
 *  - Aviso na marcação (café, chá preto ou mate, refrigerante de cola, chocolate, energético).
 *  - Conferência antes do check-in: a equipe registra o horário da última cafeína (ou que não consumiu); só inserção,
 *    vale a mais recente. Liberada quando já passaram as horas. Check-in: sem conferência → 422
 *    CAFEINA_NAO_CONFERIDA; cafeína recente → 422 CAFEINA_RECENTE.
 *  - Painel do dia: os exames com a regra e a situação da conferência.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const horasSchema = z.object({ horas: z.number().int().min(6).max(72).nullable() }).strict();
export const conferenciaSchema = z.object({
  nao_consumiu: z.boolean().default(false), data: z.string().regex(DATA).optional(), hora: z.string().regex(HORA, 'use HH:MM').optional(),
}).strict().refine((b) => b.nao_consumiu || (b.data && b.hora), { message: 'informe a data e a hora da última cafeína, ou nao_consumiu', path: ['data'] });
export const diaSchema = z.object({ data: z.string().regex(DATA).optional() });

const ULTIMA = `(SELECT jsonb_build_object('ultima', k.last_intake_at, 'liberada', k.released, 'horas', k.required_hours, 'por', k.recorded_by, 'em', k.recorded_at)
   FROM caffeine_checks k WHERE k.appointment_id = a.id ORDER BY k.recorded_at DESC LIMIT 1)`;

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT id, code, name, exam_modality, caffeine_free_hours FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY caffeine_free_hours IS NULL, name LIMIT 300`);
  return { itens: rows.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality, horas_sem_cafeina: p.caffeine_free_hours })) };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof horasSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, appointment_type::text AS tipo, caffeine_free_hours FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A regra da cafeína vale só para exames');
  if (p.caffeine_free_hours !== b.horas) {
    await db.query(`UPDATE procedures SET caffeine_free_hours = $2 WHERE id = $1`, [id, b.horas]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'horas_sem_cafeina', diff: { de: p.caffeine_free_hours, para: b.horas } });
  }
  return { id, horas_sem_cafeina: b.horas };
}

export async function conferir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferenciaSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.status::text AS status, pr.caffeine_free_hours AS horas FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!a.horas) throw new AppError(422, 'CAFEINA_NAO_EXIGIDA', 'Este exame não tem a regra da cafeína');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}: a conferência é antes do check-in`);
  const ultima = b.nao_consumiu ? null : `${b.data} ${b.hora}`;
  const { rows: [k] } = await db.query(
    `WITH u AS (SELECT CASE WHEN $3::text IS NULL THEN NULL ELSE ($3::timestamp AT TIME ZONE $5) END AS t)
     INSERT INTO caffeine_checks (tenant_id, appointment_id, last_intake_at, required_hours, released, recorded_by)
     SELECT $1, $2, u.t, $4::int, (u.t IS NULL OR now() - u.t >= make_interval(hours => $4::int)), $6 FROM u
      WHERE u.t IS NULL OR u.t <= now()
     RETURNING id, last_intake_at, released, (now() - last_intake_at) AS desde`,
    [ctx.tenantId, appointmentId, ultima, a.horas, ctx.timezone, ator(ctx)]);
  if (!k) throw new AppError(422, 'HORARIO_FUTURO', 'O horário da última cafeína não pode ser futuro');
  await audit(db, ctx, { entity: 'caffeine_check', entityId: k.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: k.id as string, agendamento_id: appointmentId, ultima: k.last_intake_at, horas_exigidas: a.horas, liberada: k.released };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { procedureId: string }) {
  const { rows: [p] } = await db.query(`SELECT caffeine_free_hours AS h FROM procedures WHERE id = $1`, [a.procedureId]);
  if (!p?.h) return null;
  return `Sem cafeína por ${p.h} h antes do exame: café (mesmo descafeinado), chá preto ou mate, refrigerante de cola, chocolate e energético.`;
}

/** No check-in. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT pr.caffeine_free_hours AS horas, ${ULTIMA} AS k FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  if (!r?.horas) return;
  if (!r.k) throw new AppError(422, 'CAFEINA_NAO_CONFERIDA', `Exame com ${r.horas} h sem cafeína: registre o horário da última cafeína antes do check-in`);
  if (!r.k.liberada) throw new AppError(422, 'CAFEINA_RECENTE', `Cafeína há menos de ${r.horas} h: o estresse farmacológico não pode ser feito; remarque ou troque o protocolo`,
    { ultima: r.k.ultima });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, pr.caffeine_free_hours AS horas, p.name, p.medical_record, ${ULTIMA} AS k
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.caffeine_free_hours IS NOT NULL JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, horas: r.horas,
    paciente: { nome: r.name, prontuario: r.medical_record }, conferencia: r.k,
    situacao: !r.k ? 'pendente' : r.k.liberada ? 'liberada' : 'recente' }));
  return { data: dia, resumo: { exames: itens.length, pendentes: itens.filter((i) => i.situacao === 'pendente').length, recentes: itens.filter((i) => i.situacao === 'recente').length }, itens };
}
