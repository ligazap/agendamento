/**
 * Worker de integração para DESENVOLVIMENTO LOCAL (no Supabase quem faz isso é o pg_cron + pg_net,
 * ver db/supabase/008_worker_pg_cron.sql). As regras ficam em SQL (db/migrations/007_worker_sql.sql):
 *  1. Despacha o outbox de webhooks para a plataforma de WhatsApp (HMAC-SHA256, retry exponencial)
 *  2. Gera lembretes D-2/D-1 com orientações de preparo (deduplicados por notification_log)
 *     e os avisos de retorno programado (enqueue_follow_up_reminders, ADR-098) e o lembrete do dia (ADR-192)
 *     e os avisos e as marcas da liberação automática (enqueue_auto_release, ADR-194)
 *  3. Expira chaves de idempotência antigas
 * Usa o papel ligasystem_worker (BYPASSRLS), pois atravessa tenants. Lock por SKIP LOCKED → pode rodar N réplicas.
 */
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

if (!config.workerDatabaseUrl) throw new Error('WORKER_DATABASE_URL não definido');
const db = new pg.Pool({ connectionString: config.workerDatabaseUrl, ssl: config.dbSsl, max: 3 });
const MAX_ATTEMPTS = 8;

export function signature(secret: string, body: string, ts = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  return `t=${ts},v1=${v1}`;
}

async function dispatchBatch(): Promise<number> {
  // "Lease" de 60s: reserva lotes sem manter transação aberta durante o HTTP
  const { rows } = await db.query(
    `UPDATE webhook_outbox o SET next_attempt_at = now() + interval '60 seconds', attempts = attempts + 1
      WHERE o.id IN (SELECT id FROM webhook_outbox WHERE status = 'pendente' AND next_attempt_at <= now()
                      ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED)
      RETURNING o.*, webhook_body(o)::text AS body, (SELECT url FROM webhook_subscriptions s WHERE s.id = o.subscription_id) AS url,
                     (SELECT secret FROM webhook_subscriptions s WHERE s.id = o.subscription_id) AS secret`);
  // Sequencial e em ordem de criação: o paciente recebe "agendado" antes do "preparo"
  rows.sort((a, b) => Number(a.id) - Number(b.id));
  for (const ev of rows) {
    const body: string = ev.body; // mesmo texto que o pg_net envia no Supabase
    try {
      const r = await fetch(ev.url, {
        method: 'POST', body, signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', 'x-ligasystem-event': ev.event_type, 'x-ligasystem-event-id': ev.event_id,
                   'x-ligasystem-signature': signature(ev.secret, body), 'user-agent': 'LigaSystem-Webhooks/1.0' },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await db.query(`UPDATE webhook_outbox SET status = 'enviado', sent_at = now(), last_error = NULL WHERE id = $1`, [ev.id]);
    } catch (e: any) {
      const dead = ev.attempts >= MAX_ATTEMPTS;
      const backoff = Math.min(2 ** ev.attempts * 5, 3600); // 10s, 20s, 40s ... até 1h
      await db.query(
        `UPDATE webhook_outbox SET status = $2, last_error = $3, next_attempt_at = now() + make_interval(secs => $4) WHERE id = $1`,
        [ev.id, dead ? 'falha' : 'pendente', String(e.message ?? e).slice(0, 500), backoff]);
      console.warn(`[webhook] ${ev.event_type} #${ev.id} tentativa ${ev.attempts} falhou: ${e.message}${dead ? ' (DESCARTADO)' : ''}`);
    }
  }
  return rows.length;
}

/** Lembretes D-2/D-1 (regra em SQL: enqueue_reminders) */
async function enqueueReminders() {
  const { rows: [r] } = await db.query('SELECT enqueue_reminders() AS n');
  if (r.n) console.log(`[lembretes] ${r.n} lembrete(s) enfileirado(s)`);
  const { rows: [f] } = await db.query('SELECT enqueue_follow_up_reminders() AS n');
  if (f.n) console.log(`[retornos] ${f.n} aviso(s) de retorno enfileirado(s)`);
  const { rows: [d] } = await db.query('SELECT enqueue_same_day_reminders() AS n');
  if (d.n) console.log(`[lembrete do dia] ${d.n} lembrete(s) enfileirado(s)`);
  const { rows: [l] } = await db.query('SELECT enqueue_auto_release() AS n');
  if (l.n) console.log(`[liberação automática] ${l.n} aviso(s) ou marca(s)`);
  const { rows: [o] } = await db.query('SELECT advance_waitlist_offers() AS n');
  if (o.n) console.log(`[oferta em cascata] ${o.n} oferta(s) vencida(s) e passada(s) adiante`);
  const { rows: [g] } = await db.query('SELECT enqueue_professional_agendas() AS n');
  if (g.n) console.log(`[agenda do profissional] ${g.n} agenda(s) enviada(s)`);
  const { rows: [pz] } = await db.query('SELECT enqueue_waitlist_deadline_alerts() AS n');
  if (pz.n) console.log(`[prazo clínico] ${pz.n} aviso(s) de prazo`);
  const { rows: [ac] } = await db.query('SELECT enqueue_companion_reminders() AS n');
  if (ac.n) console.log(`[acompanhante] ${ac.n} lembrete(s) de acompanhante`);
  const { rows: [pp] } = await db.query('SELECT enqueue_prep_reminders() AS n');
  if (pp.n) console.log(`[preparo] ${pp.n} pergunta(s) de preparo`);
  const { rows: [ps] } = await db.query('SELECT enqueue_satisfaction_surveys() AS n');
  if (ps.n) console.log(`[pesquisa] ${ps.n} convite(s) de pesquisa de satisfação`);
}

async function housekeeping() {
  await db.query('SELECT worker_housekeeping()');
}

let ticks = 0;
let timer: NodeJS.Timeout | undefined;
let stopped = false;
async function loop() {
  try {
    while ((await dispatchBatch()) === 20);         // drena o backlog
    if (ticks % 15 === 0) await enqueueReminders(); // ~30s
    if (ticks % 900 === 0) await housekeeping();
  } catch (e) { console.error('[worker]', e); }
  ticks++;
  if (!stopped) timer = setTimeout(loop, config.workerPollMs);
}

export function startWorker() {
  console.log('Croft worker iniciado (webhooks + lembretes)');
  void loop();
}

export async function stopWorker() {
  stopped = true;
  clearTimeout(timer);
  await db.end().catch(() => {});
}

// Execução direta (npm run worker). pathToFileURL funciona também com caminhos do Windows.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startWorker();
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => void stopWorker().then(() => process.exit(0)));
}
