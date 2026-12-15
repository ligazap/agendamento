/**
 * Retorno pós-alta (ADR-209).
 *  - Regra por especialidade da internação: consulta de retorno (procedimento) em até N dias da alta. Uma regra ativa por
 *    especialidade; só é desativada.
 *  - Na alta do leito (ocupado → liberado), a pendência nasce com o prazo. Se o paciente já tem a consulta marcada, ela
 *    nasce "agendado"; senão o paciente é avisado pelo WhatsApp (discharge.followup_needed).
 *  - Fecha quando a consulta é marcada, por aqui (slot_token) ou por qualquer outro caminho (o painel reconhece), ou
 *    quando é dispensada com o motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema } from './appointments.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  especialidade_id: z.string().uuid(),
  procedimento_id: z.string().uuid(),
  dias: z.number().int().min(1).max(90),
}).strict();
export const marcarSchema = z.object({ slot_token: z.string().min(20), aceita_particular: z.boolean().default(false) }).strict();
export const dispensarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const listaSchema = z.object({
  situacao: z.enum(['pendentes', 'vencidos', 'agendado', 'dispensado', 'todos']).default('pendentes'),
});

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const somaDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diaBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT r.*, e.name AS especialidade, p.name AS procedimento, p.code
       FROM discharge_followup_rules r JOIN specialties e ON e.id = r.specialty_id JOIN procedures p ON p.id = r.procedure_id
      ORDER BY r.active DESC, e.name, r.created_at DESC LIMIT 200`);
  return { itens: rows.map((r: any) => ({ id: r.id, ativa: r.active, especialidade: { id: r.specialty_id, nome: r.especialidade },
    procedimento: { id: r.procedure_id, codigo: r.code, nome: r.procedimento }, dias: r.days,
    criada: { em: r.created_at, por: r.created_by }, desativada: r.deactivated_at ? { em: r.deactivated_at, por: r.deactivated_by } : null })) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [esp] } = await db.query(`SELECT id, name FROM specialties WHERE id = $1`, [b.especialidade_id]);
  if (!esp) throw notFound('Especialidade');
  const { rows: [proc] } = await db.query(`SELECT id, name FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
  if (!proc) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM discharge_followup_rules WHERE specialty_id = $1 AND active`, [esp.id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', `Já existe regra ativa para ${esp.name}: desative-a antes`, { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO discharge_followup_rules (tenant_id, specialty_id, procedure_id, days, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, esp.id, proc.id, b.dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'discharge_followup_rule', entityId: r.id, action: 'criacao',
    diff: { especialidade: esp.name, procedimento: proc.name, dias: b.dias } });
  return { id: r.id as string, especialidade: esp.name, procedimento: proc.name, dias: b.dias, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM discharge_followup_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de retorno pós-alta');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE discharge_followup_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'discharge_followup_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Chamado na alta do leito (ocupado → liberado), na mesma transação. */
export async function aoAltaDoLeito(db: Db, ctx: Ctx, reservaId: string) {
  const { rows: [x] } = await db.query(
    `SELECT a.id AS ap_id, a.patient_id, a.specialty_id, r.id AS regra_id, r.procedure_id, r.days, pr.name AS procedimento,
            p.name, p.phone_whatsapp, p.medical_record
       FROM bed_reservations br JOIN appointments a ON a.id = br.appointment_id JOIN patients p ON p.id = a.patient_id
       JOIN discharge_followup_rules r ON r.specialty_id = a.specialty_id AND r.active JOIN procedures pr ON pr.id = r.procedure_id
      WHERE br.id = $1`, [reservaId]);
  if (!x) return null;
  const prazo = somaDias(hojeDe(ctx), x.days);
  const { rows: [ja] } = await db.query(
    `SELECT id FROM appointments WHERE patient_id = $1 AND procedure_id = $2 AND status IN ${ATIVOS} AND start_at >= now() AND id <> $3
      ORDER BY start_at LIMIT 1`, [x.patient_id, x.procedure_id, x.ap_id]);
  const { rows: [f] } = await db.query(
    `INSERT INTO discharge_followups (tenant_id, bed_reservation_id, origin_appointment_id, patient_id, rule_id, procedure_id, discharged_at,
                                      due_date, status, appointment_id, closed_at, closed_by, notified)
     VALUES ($1,$2,$3,$4,$5,$6, now(), $7, $8, $9, CASE WHEN $9::uuid IS NULL THEN NULL ELSE now() END,
             CASE WHEN $9::uuid IS NULL THEN NULL ELSE 'sistema (consulta já marcada)' END, $9::uuid IS NULL)
     ON CONFLICT (tenant_id, bed_reservation_id) DO NOTHING RETURNING id, status`,
    [ctx.tenantId, reservaId, x.ap_id, x.patient_id, x.regra_id, x.procedure_id, prazo, ja ? 'agendado' : 'pendente', ja?.id ?? null]);
  if (!f) return null;
  await audit(db, ctx, { entity: 'discharge_followup', entityId: f.id, action: 'abertura', newStatus: f.status,
    diff: { procedimento: x.procedimento, prazo } });
  if (!ja) {
    const nome = String(x.name).split(' ')[0];
    const mensagem = `🏠 *Retorno após a alta — ${ctx.tenantName}*\nOlá, ${nome}! Desejamos uma boa recuperação. A sua consulta de retorno (${x.procedimento}) deve acontecer até ${diaBR(prazo)}. Responda aqui para escolher o horário ou fale com a recepção.`;
    await enqueue(db, ctx.tenantId, 'discharge.followup_needed', { retorno_id: f.id, procedimento: x.procedimento, prazo,
      paciente: { nome: x.name, telefone: x.phone_whatsapp, prontuario: x.medical_record }, mensagem_whatsapp: mensagem,
      acao_sugerida: 'Oferecer horários do procedimento e marcar: POST /api/v1/discharge-followups/{retorno_id}/schedule' });
  }
  return { id: f.id as string, status: f.status as string, prazo };
}

/** A consulta marcada por outro caminho (bot, portal, recepção) depois da alta fecha a pendência. */
async function reconhecerMarcadas(db: Db) {
  await db.query(
    `UPDATE discharge_followups f SET status = 'agendado', appointment_id = m.ap, closed_at = now(), closed_by = 'sistema (consulta marcada)'
       FROM (SELECT p.id, (SELECT a.id FROM appointments a WHERE a.patient_id = p.patient_id AND a.procedure_id = p.procedure_id
                              AND a.status IN ${ATIVOS} AND a.created_at >= p.discharged_at ORDER BY a.start_at LIMIT 1) AS ap
               FROM discharge_followups p WHERE p.status = 'pendente') m
      WHERE f.id = m.id AND m.ap IS NOT NULL`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  await reconhecerMarcadas(db);
  const hoje = hojeDe(ctx);
  const filtro = q.situacao === 'pendentes' ? `f.status = 'pendente'` : q.situacao === 'vencidos' ? `f.status = 'pendente' AND f.due_date < $1::date`
    : q.situacao === 'todos' ? 'true' : `f.status = $2`;
  const { rows } = await db.query(
    `SELECT f.*, p.name, p.medical_record, pr.name AS procedimento, o.protocol AS origem, b.code AS leito, a.protocol, a.start_at
       FROM discharge_followups f JOIN patients p ON p.id = f.patient_id JOIN procedures pr ON pr.id = f.procedure_id
       JOIN appointments o ON o.id = f.origin_appointment_id JOIN bed_reservations br ON br.id = f.bed_reservation_id
       JOIN beds b ON b.id = br.bed_id LEFT JOIN appointments a ON a.id = f.appointment_id
      WHERE ${filtro} AND $1::date IS NOT NULL
      ORDER BY CASE f.status WHEN 'pendente' THEN 0 ELSE 1 END, f.due_date, f.created_at DESC LIMIT 300`,
    ['pendentes', 'vencidos', 'todos'].includes(q.situacao) ? [hoje] : [hoje, q.situacao]);
  const { rows: [tot] } = await db.query(
    `SELECT count(*) FILTER (WHERE f.status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE f.status = 'pendente' AND f.due_date < $1::date)::int AS vencidos,
            count(*) FILTER (WHERE f.status = 'agendado' AND f.closed_at >= now() - interval '30 days')::int AS agendados_30d,
            count(*) FILTER (WHERE f.status = 'agendado' AND (a.start_at AT TIME ZONE $2)::date <= f.due_date AND f.closed_at >= now() - interval '30 days')::int AS no_prazo_30d
       FROM discharge_followups f LEFT JOIN appointments a ON a.id = f.appointment_id`, [hoje, ctx.timezone]);
  const dias = (d: string) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
  return {
    resumo: tot,
    itens: rows.map((f: any) => ({ id: f.id, status: f.status, paciente: { id: f.patient_id, nome: f.name, prontuario: f.medical_record },
      procedimento: { id: f.procedure_id, nome: f.procedimento }, internacao: { protocolo: f.origem, leito: f.leito, alta_em: f.discharged_at },
      prazo: f.due_date, dias_restantes: f.status === 'pendente' ? dias(f.due_date) : null,
      situacao: f.status !== 'pendente' ? f.status : f.due_date < hoje ? 'vencido' : 'no_prazo', avisado: f.notified,
      agendamento: f.appointment_id ? { id: f.appointment_id, protocolo: f.protocol, inicio: f.start_at } : null,
      motivo_dispensa: f.dismiss_reason, encerrado: f.closed_at ? { em: f.closed_at, por: f.closed_by } : null })),
  };
}

async function travar(db: Db, id: string) {
  const { rows: [f] } = await db.query(
    `SELECT f.*, pr.name AS procedimento FROM discharge_followups f JOIN procedures pr ON pr.id = f.procedure_id WHERE f.id = $1 FOR UPDATE OF f`, [id]);
  if (!f) throw notFound('Retorno pós-alta');
  if (f.status !== 'pendente') throw new AppError(409, 'RETORNO_ENCERRADO', `O retorno está ${f.status}`);
  return f;
}

export async function marcar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof marcarSchema>) {
  const f = await travar(db, id);
  const ag = await createAppointment(db, ctx, createAppointmentSchema.parse({ slot_token: b.slot_token, paciente: { id: f.patient_id },
    subtipo: 'retorno', aceita_particular: b.aceita_particular, observacoes: 'Retorno após a alta da internação' }));
  const { rows: [a] } = await db.query(`SELECT procedure_id, (start_at AT TIME ZONE $2)::date::text AS dia FROM appointments WHERE id = $1`, [ag.id, ctx.timezone]);
  if (a.procedure_id !== f.procedure_id) throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', `O horário não é de ${f.procedimento}`);
  await db.query(`UPDATE discharge_followups SET status = 'agendado', appointment_id = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, ag.id, ator(ctx)]);
  const noPrazo = a.dia <= String(f.due_date);
  await audit(db, ctx, { entity: 'discharge_followup', entityId: id, action: 'marcacao', oldStatus: 'pendente', newStatus: 'agendado',
    diff: { agendamento: ag.protocolo, no_prazo: noPrazo } });
  return { id, status: 'agendado', no_prazo: noPrazo, agendamento: ag };
}

export async function dispensar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensarSchema>) {
  await travar(db, id);
  await db.query(`UPDATE discharge_followups SET status = 'dispensado', dismiss_reason = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'discharge_followup', entityId: id, action: 'dispensa', oldStatus: 'pendente', newStatus: 'dispensado', reason: b.motivo });
  return { id, status: 'dispensado' };
}
