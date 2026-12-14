/**
 * Limite de remarcações (ADR-165).
 *  - Uma política ativa por hospital: o bot e o portal remarcam um agendamento até N vezes. Contam as remarcações da
 *    cadeia (o agendamento e os de que ele veio) feitas pelo WhatsApp ou pelo portal; as da equipe, do lote e da
 *    substituição de profissional não contam.
 *  - No limite, a remarcação pelo canal automático dá 422 LIMITE_REMARCACOES; a recepção remarca normalmente.
 *  - Painel: a política e os agendamentos futuros que já chegaram ao limite.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { AUTOMATICOS, canalDe } from '../lib/canal.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const politicaSchema = z.object({ remarcacoes: z.number().int().min(1).max(10) }).strict();

const view = (r: any) => r && ({ id: r.id as string, remarcacoes: r.max_reschedules as number, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

async function ativa(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM reschedule_policies WHERE active`);
  return r ?? null;
}

/** Remarcações automáticas na cadeia do agendamento (ele e os de que veio). */
export async function contar(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `WITH RECURSIVE c AS (
       SELECT id, rescheduled_from, reschedule_channel, 1 AS n FROM appointments WHERE id = $1
       UNION ALL SELECT a.id, a.rescheduled_from, a.reschedule_channel, c.n + 1 FROM appointments a JOIN c ON a.id = c.rescheduled_from WHERE c.n < 100)
     SELECT count(*) FILTER (WHERE reschedule_channel = ANY($2::text[]))::int AS automaticas, (count(*) - 1)::int AS total FROM c`,
    [appointmentId, AUTOMATICOS]);
  return { automaticas: r.automaticas as number, total: r.total as number };
}

/** Na remarcação pelo canal automático: barra quem já chegou ao limite. */
export async function verificar(db: Db, ctx: Ctx, appointmentId: string) {
  if (!AUTOMATICOS.includes(canalDe(ctx))) return;
  const pol = await ativa(db);
  if (!pol) return;
  const c = await contar(db, appointmentId);
  if (c.automaticas >= pol.max_reschedules)
    throw new AppError(422, 'LIMITE_REMARCACOES', `Este agendamento já foi remarcado ${c.automaticas} vez(es) por aqui, o limite. Fale com a recepção para remarcar.`,
      { remarcacoes: c.automaticas, limite: pol.max_reschedules });
}

export async function painel(db: Db) {
  const pol = await ativa(db);
  const { rows: hist } = await db.query(`SELECT * FROM reschedule_policies WHERE NOT active ORDER BY deactivated_at DESC LIMIT 10`);
  const { rows } = pol ? await db.query(
    `WITH RECURSIVE c AS (
       SELECT a.id AS raiz, a.id, a.rescheduled_from, a.reschedule_channel, 1 AS n FROM appointments a
        WHERE a.status IN ('agendado','confirmado') AND a.start_at > now() AND a.rescheduled_from IS NOT NULL
       UNION ALL SELECT c.raiz, a.id, a.rescheduled_from, a.reschedule_channel, c.n + 1 FROM appointments a JOIN c ON a.id = c.rescheduled_from WHERE c.n < 100),
     k AS (SELECT raiz, count(*) FILTER (WHERE reschedule_channel = ANY($1::text[]))::int AS n FROM c GROUP BY raiz)
     SELECT a.id, a.protocol, a.start_at, p.name AS paciente, p.medical_record, pr.name AS procedimento, k.n
       FROM k JOIN appointments a ON a.id = k.raiz JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE k.n >= $2 ORDER BY a.start_at LIMIT 200`, [AUTOMATICOS, pol.max_reschedules]) : { rows: [] };
  return {
    politica: view(pol), anteriores: hist.map(view),
    no_limite: rows.map((r: any) => ({ id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date,
      paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, procedimento: r.procedimento as string, remarcacoes: r.n as number })),
    contagem: { no_limite: rows.length },
  };
}

export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof politicaSchema>) {
  const ant = await ativa(db);
  if (ant) await db.query(`UPDATE reschedule_policies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [ant.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO reschedule_policies (tenant_id, max_reschedules, created_by) VALUES ($1,$2,$3) RETURNING *`, [ctx.tenantId, b.remarcacoes, ator(ctx)]);
  await audit(db, ctx, { entity: 'reschedule_policy', entityId: r.id, action: 'criacao', diff: { remarcacoes: b.remarcacoes, anterior: ant?.max_reschedules ?? null } });
  return view(r);
}

export async function desativar(db: Db, ctx: Ctx) {
  const pol = await ativa(db);
  if (!pol) throw new AppError(409, 'SEM_POLITICA', 'Não há limite de remarcações ativo');
  const { rows: [r] } = await db.query(
    `UPDATE reschedule_policies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1 RETURNING *`, [pol.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'reschedule_policy', entityId: pol.id, action: 'desativacao' });
  return view(r);
}
