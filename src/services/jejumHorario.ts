/**
 * Hora-limite do jejum (ADR-225).
 *  - O exame com preparo de jejum só começa até a hora-limite (hora local do hospital), para o paciente não passar a
 *    manhã inteira sem comer. Uma regra ativa por preparo; a regra geral (sem preparo) vale para todo preparo com jejum.
 *    A regra do preparo vence a geral.
 *  - A busca de horários não oferece o horário depois da hora-limite; a marcação recusa (JEJUM_FORA_DO_HORARIO).
 *  - O encaixe também segue a regra. A regra só é desativada (admin).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const NULO = '00000000-0000-0000-0000-000000000000';

export const regraSchema = z.object({
  preparo_id: z.string().uuid().nullable().optional(),
  hora_limite: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora no formato HH:MM'),
  motivo: z.string().trim().min(3).max(300).optional(),
}).strict();

const hm = (t: string) => String(t).slice(0, 5);

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT f.*, pp.code, pp.title, pp.fasting_hours FROM fasting_cutoffs f LEFT JOIN preparos pp ON pp.id = f.preparo_id
      ORDER BY f.active DESC, pp.title NULLS FIRST, f.created_at DESC LIMIT 200`);
  const { rows: preps } = await db.query(
    `SELECT id, code, title, fasting_hours FROM preparos WHERE fasting_hours IS NOT NULL AND fasting_hours > 0 ORDER BY title LIMIT 200`);
  return {
    preparos: preps.map((p: any) => ({ id: p.id, codigo: p.code, titulo: p.title, jejum_horas: p.fasting_hours })),
    itens: rows.map((f: any) => ({ id: f.id, ativa: f.active, hora_limite: hm(f.latest_start), motivo: f.reason,
      preparo: f.preparo_id ? { id: f.preparo_id, codigo: f.code, titulo: f.title, jejum_horas: f.fasting_hours } : null,
      criada: { em: f.created_at, por: f.created_by }, desativada: f.deactivated_at ? { em: f.deactivated_at, por: f.deactivated_by } : null })),
  };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  if (b.preparo_id) {
    const { rows: [pp] } = await db.query(`SELECT id, title, fasting_hours FROM preparos WHERE id = $1`, [b.preparo_id]);
    if (!pp) throw notFound('Preparo');
    if (!pp.fasting_hours) throw new AppError(422, 'PREPARO_SEM_JEJUM', `${pp.title} não tem jejum`);
  }
  const { rows: [dup] } = await db.query(
    `SELECT id FROM fasting_cutoffs WHERE active AND coalesce(preparo_id, $2::uuid) = coalesce($1::uuid, $2::uuid)`, [b.preparo_id ?? null, NULO]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma hora-limite ativa para este preparo', { id: dup.id });
  const { rows: [f] } = await db.query(
    `INSERT INTO fasting_cutoffs (tenant_id, preparo_id, latest_start, reason, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.preparo_id ?? null, b.hora_limite, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'fasting_cutoff', entityId: f.id, action: 'criacao', diff: { preparo_id: b.preparo_id ?? null, hora_limite: b.hora_limite } });
  return { id: f.id as string, hora_limite: b.hora_limite, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [f] } = await db.query(`SELECT id, active FROM fasting_cutoffs WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Hora-limite do jejum');
  if (!f.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE fasting_cutoffs SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'fasting_cutoff', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** A hora-limite ('HH:MM') do procedimento, ou null (sem preparo de jejum ou sem regra). */
export async function limiteDe(db: Db, preparoId: string | null): Promise<string | null> {
  if (!preparoId) return null;
  const { rows: [r] } = await db.query(
    `SELECT f.latest_start FROM preparos pp JOIN fasting_cutoffs f ON f.active AND (f.preparo_id = pp.id OR f.preparo_id IS NULL)
      WHERE pp.id = $1 AND pp.fasting_hours > 0 ORDER BY (f.preparo_id IS NULL) LIMIT 1`, [preparoId]);
  return r ? hm(r.latest_start) : null;
}

const horaLocal = (d: Date, tz: string) => new Date(d).toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });

/** Condição da busca de horários, para o filtro único (filtroBusca). Usa c(start_at), $4 (fuso) e $5 (preparo ou nulo). */
export const CONDICAO_BUSCA = `($5::uuid IS NOT NULL AND (c.start_at AT TIME ZONE $4)::time > (
   SELECT f.latest_start FROM preparos pp JOIN fasting_cutoffs f ON f.active AND (f.preparo_id = pp.id OR f.preparo_id IS NULL)
    WHERE pp.id = $5 AND pp.fasting_hours > 0 ORDER BY (f.preparo_id IS NULL) LIMIT 1))`;

/** Marcação: recusa o início depois da hora-limite. */
export async function verificar(db: Db, ctx: Ctx, preparoId: string | null, start: Date) {
  const lim = await limiteDe(db, preparoId);
  if (lim && horaLocal(start, ctx.timezone) > lim)
    throw new AppError(422, 'JEJUM_FORA_DO_HORARIO', `Exame com jejum: marque com início até as ${lim}, para o paciente não ficar em jejum prolongado`,
      { hora_limite: lim });
}
