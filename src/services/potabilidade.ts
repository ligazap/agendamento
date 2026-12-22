/**
 * Potabilidade da água (ADR-321).
 *  - O admin cadastra os reservatórios (caixas d'água e cisternas: nome único entre os ativos e capacidade em litros);
 *    só desativados.
 *  - Limpeza semestral (equipe): data e empresa. Análise mensal: cloro residual livre (0,2 a 2 mg/L) e coliformes
 *    (ausentes); fora exige a observação (o banco confere). Só inserção; data não futura.
 *  - Situação por reservatório: limpeza (182 dias) e análise (31 dias) em dia, vencida ou fora do padrão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PRAZOS = { limpeza: 182, analise: 31 };
export const CLORO = { min: 0.2, max: 2 };
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const reservatorioSchema = z.object({ nome: z.string().trim().min(3).max(80), capacidade_l: z.number().int().min(100).max(1e7) }).strict();
export const limpezaSchema = z.object({ empresa: z.string().trim().min(2).max(120), data: data.optional() }).strict();
export const analiseSchema = z.object({ cloro_livre: z.number().min(0).max(50), coliformes_presentes: z.boolean(), observacao: z.string().trim().min(3).max(300).optional(),
  data: data.optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof reservatorioSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM water_reservoirs WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'RESERVATORIO_EXISTENTE', 'Já existe um reservatório ativo com este nome', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO water_reservoirs (tenant_id, name, capacity_l, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.capacidade_l, ator(ctx)]);
  await audit(db, ctx, { entity: 'water_reservoir', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM water_reservoirs WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Reservatório');
  if (!r.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE water_reservoirs SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'water_reservoir', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

async function ativo(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM water_reservoirs WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Reservatório');
  if (!r.active) throw new AppError(422, 'RESERVATORIO_INATIVO', 'Reservatório desativado');
}
const diaValido = (ctx: Ctx, d?: string) => { const dia = d ?? hoje(ctx); if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura'); return dia; };

export async function limpar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof limpezaSchema>) {
  await ativo(db, id);
  const dia = diaValido(ctx, b.data);
  const { rows: [e] } = await db.query(`INSERT INTO reservoir_events (tenant_id, reservoir_id, kind, done_on, company, ok, recorded_by) VALUES ($1,$2,'limpeza',$3,$4,true,$5) RETURNING id`,
    [ctx.tenantId, id, dia, b.empresa, ator(ctx)]);
  await audit(db, ctx, { entity: 'reservoir_event', entityId: e.id, action: 'limpeza', diff: { reservatorio: id, ...b, data: dia } });
  return { id: e.id as string, reservatorio_id: id, ...b, data: dia };
}

export async function analisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof analiseSchema>) {
  await ativo(db, id);
  const dia = diaValido(ctx, b.data);
  const ok = b.cloro_livre >= CLORO.min && b.cloro_livre <= CLORO.max && !b.coliformes_presentes;
  if (!ok && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Água fora do padrão de potabilidade: descreva a conduta');
  const { rows: [e] } = await db.query(
    `INSERT INTO reservoir_events (tenant_id, reservoir_id, kind, done_on, free_chlorine, coliforms_present, ok, notes, recorded_by) VALUES ($1,$2,'analise',$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, dia, b.cloro_livre, b.coliformes_presentes, ok, ok ? null : b.observacao, ator(ctx)]);
  await audit(db, ctx, { entity: 'reservoir_event', entityId: e.id, action: ok ? 'analise' : 'analise_fora_do_padrao', reason: b.observacao, diff: { reservatorio: id, ...b, data: dia } });
  return { id: e.id as string, reservatorio_id: id, ...b, data: dia, potavel: ok };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT w.id, w.name, w.capacity_l,
            (SELECT coalesce(jsonb_object_agg(e.kind, jsonb_build_object('data', e.done_on, 'ok', e.ok, 'cloro', e.free_chlorine, 'coliformes', e.coliforms_present, 'empresa', e.company,
                      'idade', (now() AT TIME ZONE $1)::date - e.done_on)), '{}')
               FROM (SELECT DISTINCT ON (x.kind) x.* FROM reservoir_events x WHERE x.reservoir_id = w.id ORDER BY x.kind, x.done_on DESC, x.recorded_at DESC) e) AS ultimos
       FROM water_reservoirs w WHERE w.active ORDER BY w.name LIMIT 100`, [ctx.timezone]);
  const sit = (u: any, dias: number) => !u || Number(u.idade) >= dias ? 'vencida' : !u.ok ? 'fora_do_padrao' : 'em_dia';
  const itens = rows.map((r: any) => {
    const l = r.ultimos.limpeza; const a = r.ultimos.analise;
    return { id: r.id, nome: r.name, capacidade_l: r.capacity_l,
      limpeza: { ultima: l ? { data: l.data, empresa: l.empresa } : null, situacao: sit(l, PRAZOS.limpeza) },
      analise: { ultima: a ? { data: a.data, cloro_livre: Number(a.cloro), coliformes_presentes: a.coliformes, potavel: a.ok } : null, situacao: sit(a, PRAZOS.analise) } };
  });
  return { prazos: PRAZOS, cloro: CLORO, resumo: { reservatorios: itens.length, pendencias: itens.filter((i) => i.limpeza.situacao !== 'em_dia' || i.analise.situacao !== 'em_dia').length },
    itens };
}
