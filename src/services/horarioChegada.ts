/**
 * Horário de chegada (ADR-244).
 *  - O admin define, por procedimento, quantos minutos antes o paciente chega (5 a 240) e o motivo (ex.: PET-CT 60 min,
 *    repouso e glicemia; tomografia com contraste oral 90 min). Uma regra ativa por procedimento; só desativada.
 *  - Na marcação: aviso com a hora de chegada. O preparo do agendamento (bot e equipe) traz a chegada e a mensagem.
 *  - Painel do dia: as chegadas em ordem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hm = (d: Date, tz: string) => d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

export const regraSchema = z.object({
  procedimento_id: z.string().uuid(),
  minutos_antes: z.number().int().min(5).max(240),
  motivo: z.string().trim().min(3).max(200),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT r.*, pr.name AS procedimento, pr.code FROM arrival_rules r JOIN procedures pr ON pr.id = r.procedure_id ORDER BY r.active DESC, pr.name LIMIT 300`);
  const { rows: procs } = await db.query(`SELECT id, code, name FROM procedures WHERE active ORDER BY name LIMIT 300`);
  return { itens: rows.map((r: any) => ({ id: r.id, procedimento_id: r.procedure_id, procedimento: r.procedimento, codigo: r.code,
      minutos_antes: r.minutes_before, motivo: r.reason, ativa: r.active, criada: { em: r.created_at, por: r.created_by } })),
    procedimentos: procs.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [pr] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!pr) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM arrival_rules WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe regra de chegada ativa para este procedimento: desative-a antes', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO arrival_rules (tenant_id, procedure_id, minutes_before, reason, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.minutos_antes, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'arrival_rule', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM arrival_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de chegada');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE arrival_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'arrival_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function regraDo(db: Db, procedureId: string) {
  const { rows: [r] } = await db.query(`SELECT minutes_before, reason FROM arrival_rules WHERE procedure_id = $1 AND active`, [procedureId]);
  return r as { minutes_before: number; reason: string } | undefined;
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { procedureId: string; start: Date }) {
  const r = await regraDo(db, a.procedureId);
  if (!r) return null;
  return `Chegada: ${hm(new Date(a.start.getTime() - r.minutes_before * 60_000), ctx.timezone)} (${r.minutes_before} min antes: ${r.reason}).`;
}

/** Chegada do agendamento, para o preparo (bot e equipe). */
export async function chegada(db: Db, ctx: Ctx, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.start_at, ar.minutes_before, ar.reason FROM appointments a JOIN arrival_rules ar ON ar.procedure_id = a.procedure_id AND ar.active WHERE a.id = $1`,
    [appointmentId]);
  if (!r) return null;
  const em = new Date(new Date(r.start_at).getTime() - r.minutes_before * 60_000);
  return { em, hora_local: hm(em, ctx.timezone), minutos_antes: r.minutes_before as number, motivo: r.reason as string };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, ar.minutes_before, ar.reason,
            a.start_at - make_interval(mins => ar.minutes_before) AS chegada
       FROM appointments a JOIN arrival_rules ar ON ar.procedure_id = a.procedure_id AND ar.active
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento')
      ORDER BY chegada, a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, chegada: r.chegada, minutos_antes: r.minutes_before, motivo: r.reason }));
  return { data: dia, resumo: { chegadas: itens.length }, itens };
}
