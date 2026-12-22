/**
 * Resíduos de serviço de saúde (ADR-317), conforme o PGRSS.
 *  - Pesagem (equipe): setor, grupo (A infectante, B químico, D comum, E perfurocortante), peso e data (não futura).
 *    Só inserção.
 *  - Coleta (admin): empresa, número do manifesto (MTR, único), grupos coletados, peso e data. Só inserção.
 *  - Painel do período: kg por grupo e por setor, as coletas e o peso de A, B e E pesado depois da última coleta
 *    (aguardando coleta).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const grupo = z.enum(['A', 'B', 'D', 'E']);
export const GRUPOS: Record<string, string> = { A: 'A — infectante', B: 'B — químico', D: 'D — comum', E: 'E — perfurocortante' };

export const pesagemSchema = z.object({ setor: z.string().trim().min(2).max(60), grupo, peso_kg: z.number().positive().max(5000), data: data.optional() }).strict();
export const coletaSchema = z.object({ empresa: z.string().trim().min(2).max(120), mtr: z.string().trim().min(3).max(40), grupos: z.array(grupo).min(1).max(4),
  peso_kg: z.number().positive().max(1e6), data: data.optional() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(1).max(365).default(30) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function pesar(db: Db, ctx: Ctx, b: z.infer<typeof pesagemSchema>) {
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [r] } = await db.query(`INSERT INTO waste_weighings (tenant_id, sector, waste_group, weight_kg, weighed_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.setor, b.grupo, b.peso_kg, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'waste_weighing', entityId: r.id, action: 'registro', diff: { ...b, data: dia } });
  return { id: r.id as string, ...b, data: dia };
}

export async function coletar(db: Db, ctx: Ctx, b: z.infer<typeof coletaSchema>) {
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [dup] } = await db.query(`SELECT id FROM waste_collections WHERE upper(btrim(mtr_number)) = upper(btrim($1))`, [b.mtr]);
  if (dup) throw new AppError(409, 'MTR_EXISTENTE', 'Este manifesto já foi registrado', { id: dup.id });
  const grupos = [...new Set(b.grupos)].sort();
  const { rows: [r] } = await db.query(
    `INSERT INTO waste_collections (tenant_id, company, mtr_number, groups, weight_kg, collected_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.empresa, b.mtr, grupos, b.peso_kg, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'waste_collection', entityId: r.id, action: 'coleta', diff: { ...b, grupos, data: dia } });
  return { id: r.id as string, ...b, grupos, data: dia };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const ini = new Date(new Date(`${hoje(ctx)}T12:00:00Z`).getTime() - (q.dias - 1) * 86400000).toISOString().slice(0, 10);
  const { rows: porGrupo } = await db.query(`SELECT waste_group AS g, sum(weight_kg)::float AS kg FROM waste_weighings WHERE weighed_on >= $1 GROUP BY 1 ORDER BY 1`, [ini]);
  const { rows: porSetor } = await db.query(
    `SELECT sector AS s, waste_group AS g, sum(weight_kg)::float AS kg FROM waste_weighings WHERE weighed_on >= $1 GROUP BY 1, 2 ORDER BY 1, 2`, [ini]);
  const { rows: coletas } = await db.query(`SELECT *, collected_on::text AS dia FROM waste_collections WHERE collected_on >= $1 ORDER BY collected_on DESC LIMIT 200`, [ini]);
  const { rows: aguard } = await db.query(
    `SELECT g, coalesce((SELECT sum(w.weight_kg) FROM waste_weighings w WHERE w.waste_group = g
              AND w.weighed_on > coalesce((SELECT max(c.collected_on) FROM waste_collections c WHERE g = ANY (c.groups)), '-infinity'::date)), 0)::float AS kg
       FROM unnest(ARRAY['A','B','E']) AS g`);
  const setores: Record<string, Record<string, number>> = {};
  for (const r of porSetor) (setores[r.s] ??= {})[r.g] = Math.round(r.kg * 100) / 100;
  const total = porGrupo.reduce((s: number, r: any) => s + r.kg, 0);
  return { dias: q.dias, desde: ini, grupos: GRUPOS, total_kg: Math.round(total * 100) / 100,
    por_grupo: porGrupo.map((r: any) => ({ grupo: r.g, kg: Math.round(r.kg * 100) / 100, pct: total ? Math.round((r.kg / total) * 1000) / 10 : 0 })),
    por_setor: Object.entries(setores).map(([setor, g]) => ({ setor, ...g })),
    aguardando_coleta: aguard.map((r: any) => ({ grupo: r.g, kg: Math.round(r.kg * 100) / 100 })),
    coletas: coletas.map((c: any) => ({ id: c.id, empresa: c.company, mtr: c.mtr_number, grupos: c.groups, peso_kg: Number(c.weight_kg), data: c.dia })) };
}
