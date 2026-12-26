/**
 * Janela de envio do WhatsApp (ADR-185).
 *  - O hospital define os dias e a faixa de horas (no seu fuso) em que mensagens não urgentes podem sair, e quais
 *    tipos de evento são adiáveis (padrão: lembretes, convites, cobranças, orçamentos).
 *  - O gatilho do outbox retém o evento adiável gerado fora da janela até a abertura (next_attempt_at e held_until);
 *    vale para tudo, inclusive os lembretes do worker. Cancelamento, remarcação e demais eventos saem na hora, e um
 *    deles libera os retidos da mesma entidade (para não chegar fora de ordem).
 *  - Uma janela ativa por hospital: criar substitui a atual. Desativar libera os retidos. "Liberar agora" também.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import type { EventType } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ADIAVEIS_PADRAO: EventType[] = ['appointment.reminder', 'appointment.preparo', 'patient.reactivation', 'task_force.invitation',
  'screening.invitation', 'follow_up.due', 'billing.reminder', 'quote.sent'];
/** Nunca adiáveis: o paciente precisa saber na hora. */
export const URGENTES: EventType[] = ['appointment.cancelled', 'appointment.rescheduled', 'appointment.delayed', 'waitlist.slot_available',
  'appointment.telehealth', 'patient.portal', 'appointment.aftercare', 'queue.turn_near', 'queue.ticket_issued'];
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const criarSchema = z.object({
  inicio: hhmm, fim: hhmm,
  dias_semana: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  eventos: z.array(z.string().regex(/^[a-z_]+\.[a-z_]+$/)).min(1).max(40).optional(),
}).strict().refine((b) => b.fim > b.inicio, { message: 'O fim deve ser depois do início (a janela não atravessa a meia-noite)' });

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const view = (r: any) => ({ id: r.id as string, inicio: String(r.start_time).slice(0, 5), fim: String(r.end_time).slice(0, 5),
  dias_semana: r.weekdays as number[], dias_nome: (r.weekdays as number[]).map((d) => DIAS[d]).join(', '), eventos: r.deferred_events as string[],
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string } });

export async function atual(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM message_send_windows WHERE active`);
  const { rows: ret } = await db.query(
    `SELECT event_type, count(*)::int AS n, min(next_attempt_at) AS sai_em FROM webhook_outbox
      WHERE status = 'pendente' AND held_until IS NOT NULL AND next_attempt_at > now() GROUP BY event_type ORDER BY event_type`);
  return { janela: r ? view(r) : null, retidos: ret.map((x) => ({ evento: x.event_type, quantidade: x.n, sai_em: x.sai_em })),
    total_retidos: ret.reduce((s, x) => s + x.n, 0), eventos_padrao: ADIAVEIS_PADRAO, eventos_urgentes: URGENTES };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const eventos = [...new Set(b.eventos ?? ADIAVEIS_PADRAO)];
  const urg = eventos.filter((e) => (URGENTES as string[]).includes(e));
  if (urg.length) throw new AppError(422, 'EVENTO_URGENTE', `Estes eventos não podem esperar a janela: ${urg.join(', ')}`);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('janela_envio:' || $1))`, [ctx.tenantId]);
  await db.query(`UPDATE message_send_windows SET active = false, deactivated_at = now(), deactivated_by = $1 WHERE active`, [ator(ctx)]);
  const dias = [...new Set(b.dias_semana)].sort();
  const { rows: [r] } = await db.query(
    `INSERT INTO message_send_windows (tenant_id, start_time, end_time, weekdays, deferred_events, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.inicio, b.fim, dias, eventos, ator(ctx)]);
  await audit(db, ctx, { entity: 'message_send_window', entityId: r.id, action: 'inclusao', diff: { ...b, dias_semana: dias, eventos } });
  return atual(db);
}

async function soltar(db: Db) {
  return (await db.query(`UPDATE webhook_outbox SET next_attempt_at = now()
    WHERE status = 'pendente' AND held_until IS NOT NULL AND next_attempt_at > now()`)).rowCount ?? 0;
}
export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM message_send_windows WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'SEM_JANELA', 'Não há janela de envio ativa');
  await db.query(`UPDATE message_send_windows SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  const liberados = await soltar(db);
  await audit(db, ctx, { entity: 'message_send_window', entityId: r.id, action: 'desativacao', diff: { liberados } });
  return { ...(await atual(db)), liberados };
}
export async function liberar(db: Db, ctx: Ctx) {
  const liberados = await soltar(db);
  await audit(db, ctx, { entity: 'tenant', entityId: ctx.tenantId, action: 'liberacao_mensagens_retidas', diff: { liberados } });
  return { ...(await atual(db)), liberados };
}
