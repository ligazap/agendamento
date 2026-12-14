/**
 * Sobreaviso do dia (ADR-203).
 *  - O paciente (bot ou equipe) fica de sobreaviso num dia para um procedimento (e, se quiser, um profissional), dizendo
 *    com quanto tempo de aviso consegue chegar (30 a 240 min).
 *  - Vaga liberada no mesmo dia, sem antecipação nem oferta em cascata (perto demais): vai na hora para até 5 em
 *    sobreaviso compatíveis (evento standby.slot_available, com o horário pronto para marcar). Quem responder primeiro
 *    fica com a vaga (regras da equipe: a pessoa já aceitou vir em cima da hora); os demais recebem "vaga ocupada".
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema, patientRefSchema } from './appointments.js';
import { findPatients, resolvePatient } from './patients.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const criarSchema = z.object({
  paciente: z.lazy(() => patientRefSchema),   // lazy: import circular (agendamentos → fila → sobreaviso)
  dia: isoDia, tipo: z.enum(['consulta', 'exame']).default('consulta'),
  procedimento_id: z.string().uuid(), profissional_id: z.string().uuid().optional(),
  aviso_minutos: z.number().int().min(30).max(240).default(60),
}).strict();
export const listaSchema = z.object({ dia: isoDia.optional() });
export const donoSchema = z.object({ telefone: z.string().trim().min(8).max(30).optional() }).strict();
export const aceitarSchema = z.object({ slot_token: z.string().min(20), telefone: z.string().trim().min(8).max(30).optional(),
  aceita_particular: z.boolean().default(false) }).strict();

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const MAX_AVISOS = 5;

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const hoje = hojeDe(ctx);
  if (b.dia < hoje || (Date.parse(b.dia) - Date.parse(hoje)) / 86_400_000 > 7)
    throw new AppError(422, 'DIA_INVALIDO', 'O sobreaviso vale de hoje até 7 dias à frente');
  const pac = await resolvePatient(db, ctx, b.paciente as any);
  const { rows: [pr] } = await db.query(`SELECT id, name, appointment_type FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
  if (!pr || pr.appointment_type !== b.tipo) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'Procedimento inativo ou de outro tipo');
  const { rows: [r] } = await db.query(
    `INSERT INTO standby_entries (tenant_id, patient_id, day, type, procedure_id, professional_id, notice_minutes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, pac.id, b.dia, b.tipo, pr.id, b.profissional_id ?? null, b.aviso_minutos, ator(ctx)]);
  if (!r) throw new AppError(409, 'SOBREAVISO_EXISTENTE', 'O paciente já está de sobreaviso para este procedimento no dia');
  await audit(db, ctx, { entity: 'standby_entry', entityId: r.id, action: 'inclusao', diff: { dia: b.dia, procedimento: pr.name, aviso_minutos: b.aviso_minutos } });
  return { id: r.id as string, status: 'ativo', dia: b.dia, procedimento: pr.name, paciente: { nome: pac.name }, aviso_minutos: b.aviso_minutos };
}

async function travar(db: Db, ctx: Ctx, id: string, telefone?: string) {
  const { rows: [e] } = await db.query(`SELECT * FROM standby_entries WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Sobreaviso');
  if (e.status !== 'ativo') throw new AppError(409, 'SOBREAVISO_ENCERRADO', `O sobreaviso está ${e.status}`);
  if (ctx.isBot) {
    if (!telefone) throw new AppError(422, 'TELEFONE_OBRIGATORIO', 'Informe o telefone do paciente');
    if (!(await findPatients(db, { telefone })).some((p: any) => p.id === e.patient_id)) throw new AppError(403, 'ACESSO_NEGADO', 'Este sobreaviso é de outro paciente');
  }
  return e;
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof donoSchema>) {
  await travar(db, ctx, id, b.telefone);
  await db.query(`UPDATE standby_entries SET status = 'cancelado', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'standby_entry', entityId: id, action: 'cancelamento' });
  return { id, status: 'cancelado' };
}

export async function aceitar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aceitarSchema>) {
  const e = await travar(db, ctx, id, b.telefone);
  if (String(e.day) !== hojeDe(ctx)) throw new AppError(409, 'SOBREAVISO_VENCIDO', 'O sobreaviso era para outro dia');
  // quem está de sobreaviso já aceitou vir em cima da hora: regras da equipe (antecedência do bot não se aplica)
  const ag = await createAppointment(db, { ...ctx, isBot: false }, createAppointmentSchema.parse({ slot_token: b.slot_token,
    paciente: { id: e.patient_id }, aceita_particular: b.aceita_particular, observacoes: 'Encaixe pelo sobreaviso do dia' }));
  if ((await db.query(`SELECT procedure_id FROM appointments WHERE id = $1`, [ag.id])).rows[0].procedure_id !== e.procedure_id)
    throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', 'O horário é de outro procedimento');
  await db.query(`UPDATE standby_entries SET status = 'agendado', appointment_id = $2, closed_at = now(), closed_by = $3 WHERE id = $1`, [id, ag.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'standby_entry', entityId: id, action: 'aceite', diff: { agendamento: ag.protocolo } });
  return { sobreaviso_id: id, status: 'agendado', agendamento: ag };
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx), dia = q.dia ?? hoje;
  const { rows } = await db.query(
    `SELECT e.*, p.name, p.medical_record, p.phone_whatsapp IS NOT NULL AS whatsapp, pr.name AS procedimento, pf.name AS profissional, a.protocol
       FROM standby_entries e JOIN patients p ON p.id = e.patient_id JOIN procedures pr ON pr.id = e.procedure_id
       LEFT JOIN professionals pf ON pf.id = e.professional_id LEFT JOIN appointments a ON a.id = e.appointment_id
      WHERE e.day = $1 ORDER BY e.created_at LIMIT 300`, [dia]);
  const itens = rows.map((r: any) => ({ id: r.id as string, situacao: r.status === 'ativo' && String(r.day) < hoje ? 'expirado' : r.status as string,
    paciente: { nome: r.name, prontuario: r.medical_record, whatsapp: r.whatsapp }, procedimento: r.procedimento, profissional: r.profissional,
    aviso_minutos: r.notice_minutes, avisos: r.notified_count, ultimo_aviso: r.last_notified_at, agendamento: r.protocol ?? null,
    criado: { em: r.created_at, por: r.created_by } }));
  return { dia, itens, resumo: { ativos: itens.filter((i) => i.situacao === 'ativo').length, agendados: itens.filter((i) => i.situacao === 'agendado').length } };
}

/** Vaga liberada hoje e não oferecida antes: avisa até 5 em sobreaviso, com o horário pronto para marcar. */
export async function aoLiberar(db: Db, ctx: Ctx, freed: { id: string; start_at: Date }) {
  const tz = ctx.timezone;
  if (freed.start_at.toLocaleDateString('sv-SE', { timeZone: tz }) !== hojeDe(ctx) || freed.start_at <= new Date()) return 0;
  const { rows } = await db.query(
    `WITH alvo AS (SELECT e.id FROM standby_entries e JOIN appointments a ON a.id = $1
                    WHERE e.status = 'ativo' AND e.day = (a.start_at AT TIME ZONE $2)::date AND e.procedure_id = a.procedure_id
                      AND (e.professional_id IS NULL OR e.professional_id = a.professional_id) AND e.patient_id <> a.patient_id
                      AND a.start_at >= now() + make_interval(mins => e.notice_minutes)
                    ORDER BY e.created_at LIMIT ${MAX_AVISOS} FOR UPDATE OF e SKIP LOCKED),
          upd AS (UPDATE standby_entries e SET notified_count = notified_count + 1, last_notified_at = now() FROM alvo WHERE e.id = alvo.id RETURNING e.id, e.patient_id)
     SELECT upd.id, p.name, p.phone_whatsapp, p.medical_record, a.procedure_id, a.therapy_protocol_id, a.start_at, a.end_at, a.professional_id,
            a.room_id, a.equipment_id, a.chair_id, pr.name AS proc, pf.name AS prof
       FROM upd JOIN patients p ON p.id = upd.patient_id JOIN appointments a ON a.id = $1 JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id`, [freed.id, tz]);
  for (const r of rows) {
    const slot = encodeSlot({ tn: ctx.tenantId, pc: r.procedure_id, tp: r.therapy_protocol_id ?? null, s: new Date(r.start_at).toISOString(),
      e: new Date(r.end_at).toISOString(), pf: r.professional_id, rm: r.room_id, eq: r.equipment_id, ch: r.chair_id, bd: null });
    const hora = new Date(r.start_at).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    await enqueue(db, ctx.tenantId, 'standby.slot_available', {
      sobreaviso_id: r.id, paciente: { nome: r.name, telefone: r.phone_whatsapp, prontuario: r.medical_record },
      vaga: { procedimento: r.proc, profissional: r.prof, inicio: new Date(r.start_at).toISOString(), hora }, slot_token: slot,
      mensagem_whatsapp: [`⚡ *Vaga hoje — ${ctx.tenantName}*`, `Olá, ${String(r.name).split(' ')[0]}! Abriu uma vaga de ${r.proc}${r.prof ? ` com ${r.prof}` : ''} hoje às ${hora}.`,
        '', 'Responda *1* para ficar com ela. Quem responder primeiro leva.'].join('\n'),
      acao_sugerida: '1: POST /api/v1/standby/{sobreaviso_id}/accept com slot_token e o telefone',
    });
  }
  return rows.length;
}
