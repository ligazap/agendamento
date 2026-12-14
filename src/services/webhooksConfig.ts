/**
 * Destinos dos webhooks (ADR-188): o administrador cadastra pela tela para onde os eventos vão (ex.: o LigaZap, em
 * Configurações → Integração da agenda → Eventos do sistema do hospital), com o segredo da assinatura HMAC.
 *  - Só https, sem IP nem endereço interno. O segredo nunca volta para a tela nem para a auditoria.
 *  - "Testar" põe um evento `webhook.test` (sem dado de paciente) só para aquele destino; a entrega aparece na lista.
 *  - Só é desativado (o histórico de entregas aponta para ele).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const url = z.string().trim().max(500).url().refine((u) => {
  try {
    const x = new URL(u);
    const h = x.hostname.toLowerCase();
    return x.protocol === 'https:' && !x.username && !x.password && h.includes('.') && !/^[\d.]+$/.test(h) && !h.includes(':')
      && !/(^|\.)(localhost|local|internal|lan)$/.test(h);
  } catch { return false; }
}, { message: 'Use um endereço https público (sem IP, usuário ou endereço interno)' });
const eventos = z.array(z.string().regex(/^(\*|[a-z_]+\.[a-z_]+)$/)).min(1).max(60);
export const criarSchema = z.object({
  url, segredo: z.string().min(16).max(200), eventos: eventos.default(['*']), ativo: z.boolean().default(true),
}).strict();
export const alterarSchema = z.object({
  url: url.optional(), segredo: z.string().min(16).max(200).optional(), eventos: eventos.optional(), ativo: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, { message: 'Nada para alterar' });

const host = (u: string) => { try { return new URL(u).host; } catch { return ''; } };
export async function lista(db: Db) {
  const { rows } = await db.query(
    `SELECT s.id, s.url, s.events, s.active, s.created_at,
            (SELECT max(o.sent_at) FROM webhook_outbox o WHERE o.subscription_id = s.id) AS ultimo_envio,
            (SELECT count(*)::int FROM webhook_outbox o WHERE o.subscription_id = s.id AND o.status = 'pendente') AS pendentes,
            (SELECT o.last_error FROM webhook_outbox o WHERE o.subscription_id = s.id AND o.last_error IS NOT NULL ORDER BY o.id DESC LIMIT 1) AS ultimo_erro
       FROM webhook_subscriptions s ORDER BY s.active DESC, s.created_at`);
  return { destinos: rows.map((r) => ({ id: r.id as string, url: r.url as string, host: host(r.url), eventos: r.events as string[],
    ativo: r.active as boolean, criado_em: r.created_at as Date, ultimo_envio: r.ultimo_envio as Date | null,
    pendentes: r.pendentes as number, ultimo_erro: r.ultimo_erro as string | null })) };
}
async function um(db: Db, id: string) {
  const d = (await lista(db)).destinos.find((x) => x.id === id);
  if (!d) throw notFound('Destino de webhook');
  return d;
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO webhook_subscriptions (tenant_id, url, secret, events, active) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.url, b.segredo, [...new Set(b.eventos)], b.ativo]);
  await audit(db, ctx, { entity: 'webhook_subscription', entityId: r.id, action: 'inclusao',
    diff: { destino: host(b.url), eventos: b.eventos, ativo: b.ativo, segredo: 'definido' } });
  return um(db, r.id);
}

export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const { rows: [a] } = await db.query(`SELECT url, active FROM webhook_subscriptions WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Destino de webhook');
  await db.query(
    `UPDATE webhook_subscriptions SET url = coalesce($2, url), secret = coalesce($3, secret), events = coalesce($4, events),
            active = coalesce($5, active) WHERE id = $1`,
    [id, b.url ?? null, b.segredo ?? null, b.eventos ? [...new Set(b.eventos)] : null, b.ativo ?? null]);
  await audit(db, ctx, { entity: 'webhook_subscription', entityId: id, action: 'alteracao',
    diff: { destino: b.url ? { de: host(a.url), para: host(b.url) } : undefined, eventos: b.eventos,
            ativo: b.ativo === undefined ? undefined : { de: a.active, para: b.ativo }, segredo: b.segredo ? 'trocado' : undefined } });
  return um(db, id);
}

export async function testar(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT active FROM webhook_subscriptions WHERE id = $1`, [id]);
  if (!s) throw notFound('Destino de webhook');
  if (!s.active) throw new AppError(422, 'DESTINO_INATIVO', 'Ative o destino antes de testar');
  const { rows: [o] } = await db.query(
    `INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
     VALUES ($1, $2, 'webhook.test', jsonb_build_object('id', gen_random_uuid()::text, 'teste', true, 'hospital', $3::text))
     RETURNING id, event_id`, [ctx.tenantId, id, ctx.tenantName]);
  await audit(db, ctx, { entity: 'webhook_subscription', entityId: id, action: 'teste', diff: { evento: o.event_id } });
  return { enfileirado: true, outbox_id: Number(o.id), event_id: o.event_id as string,
    mensagem: 'Evento de teste na fila: a entrega aparece na lista em até 1 minuto.' };
}
