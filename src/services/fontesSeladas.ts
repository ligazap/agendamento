/**
 * Fontes seladas (ADR-302).
 *  - Inventário (admin): fontes de calibração e de referência com o código (único entre as ativas), radionuclídeo
 *    (Cs-137, Co-57, Ba-133, Ge-68, Na-22), série, atividade (MBq) na data de referência e o local. Só desativadas
 *    (recolhida ou devolvida ao fornecedor).
 *  - Teste de fuga semestral (equipe): atividade no esfregaço (Bq) e a data (não futura). Até 185 Bq aprovado; acima,
 *    reprovado e a fonte sai de uso (desativada). Só inserção.
 *  - Situação: em dia, a vencer (30 dias), vencido (sem teste ou há mais de 182 dias).
 *  - Painel: a atividade atual pelo decaimento (meia-vida do radionuclídeo) e o teste.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
/** Meia-vida em dias. */
export const RADIONUCLIDEOS: Record<string, { nome: string; meia_vida_d: number }> = {
  cs137: { nome: 'Césio-137', meia_vida_d: 11019 }, co57: { nome: 'Cobalto-57', meia_vida_d: 271.8 }, ba133: { nome: 'Bário-133', meia_vida_d: 3848.7 },
  ge68: { nome: 'Germânio-68', meia_vida_d: 270.9 }, na22: { nome: 'Sódio-22', meia_vida_d: 950.6 } };
export const LIMITE_FUGA_BQ = 185;
export const PERIODICIDADE_DIAS = 182;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const fonteSchema = z.object({ codigo: z.string().trim().min(2).max(30), radionuclideo: z.enum(['cs137', 'co57', 'ba133', 'ge68', 'na22']), serie: z.string().trim().min(2).max(40),
  atividade_mbq: z.number().positive().max(1e9), data_referencia: data, local: z.string().trim().min(2).max(80) }).strict();
export const fugaSchema = z.object({ medida_bq: z.number().min(0).max(1e9), data: data.optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof fonteSchema>) {
  if (b.data_referencia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data de referência não pode ser futura');
  const { rows: [dup] } = await db.query(`SELECT id FROM sealed_sources WHERE active AND upper(btrim(code)) = upper(btrim($1))`, [b.codigo]);
  if (dup) throw new AppError(409, 'CODIGO_EXISTENTE', 'Já existe uma fonte ativa com este código', { id: dup.id });
  const { rows: [f] } = await db.query(
    `INSERT INTO sealed_sources (tenant_id, code, radionuclide, serial, activity_mbq, reference_date, location, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.codigo, b.radionuclideo, b.serie, b.atividade_mbq, b.data_referencia, b.local, ator(ctx)]);
  await audit(db, ctx, { entity: 'sealed_source', entityId: f.id, action: 'criacao', diff: b });
  return { id: f.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [f] } = await db.query(`SELECT id, active FROM sealed_sources WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Fonte');
  if (!f.active) return { id, ativo: false, ja_desativada: true };
  await db.query(`UPDATE sealed_sources SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'sealed_source', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function testarFuga(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fugaSchema>) {
  const { rows: [f] } = await db.query(`SELECT id, active FROM sealed_sources WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Fonte');
  if (!f.active) throw new AppError(422, 'FONTE_INATIVA', 'Fonte fora de uso');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data do teste não pode ser futura');
  const resultado = b.medida_bq <= LIMITE_FUGA_BQ ? 'aprovado' : 'reprovado';
  const { rows: [t] } = await db.query(
    `INSERT INTO sealed_source_leak_tests (tenant_id, source_id, measured_bq, result, tested_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.medida_bq, resultado, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'sealed_source_leak_test', entityId: t.id, action: 'registro', diff: { fonte: id, ...b, data: dia, resultado } });
  if (resultado === 'reprovado') {
    await db.query(`UPDATE sealed_sources SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
    await audit(db, ctx, { entity: 'sealed_source', entityId: id, action: 'retirada', reason: `teste de fuga reprovado (${b.medida_bq} Bq)` });
  }
  return { id: t.id as string, fonte_id: id, ...b, data: dia, resultado, retirada: resultado === 'reprovado', limite_bq: LIMITE_FUGA_BQ };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT f.*, f.reference_date::text AS ref, (now() AT TIME ZONE $1)::date - f.reference_date AS dias_ref,
            t.measured_bq, t.result, t.tested_on::text AS teste, (now() AT TIME ZONE $1)::date - t.tested_on AS idade
       FROM sealed_sources f LEFT JOIN LATERAL (SELECT * FROM sealed_source_leak_tests x WHERE x.source_id = f.id ORDER BY x.tested_on DESC, x.recorded_at DESC LIMIT 1) t ON true
      ORDER BY f.active DESC, f.code LIMIT 300`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const rn = RADIONUCLIDEOS[r.radionuclide];
    const resta = r.teste ? PERIODICIDADE_DIAS - Number(r.idade) : null;
    return { id: r.id, codigo: r.code, radionuclideo: r.radionuclide, radionuclideo_nome: rn.nome, serie: r.serial, local: r.location, ativo: r.active,
      atividade_referencia_mbq: Number(r.activity_mbq), data_referencia: r.ref,
      atividade_atual_mbq: Math.round(Number(r.activity_mbq) * Math.pow(0.5, Math.max(0, Number(r.dias_ref)) / rn.meia_vida_d) * 1000) / 1000,
      ultimo_teste: r.teste ? { data: r.teste, medida_bq: Number(r.measured_bq), resultado: r.result } : null,
      situacao: !r.active ? 'retirada' : resta === null || resta <= 0 ? 'vencido' : resta <= 30 ? 'a_vencer' : 'em_dia' };
  });
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { limite_bq: LIMITE_FUGA_BQ, radionuclideos: Object.entries(RADIONUCLIDEOS).map(([k, v]) => ({ id: k, ...v })),
    resumo: { ativas: itens.filter((i) => i.ativo).length, vencidas: cont('vencido'), a_vencer: cont('a_vencer'), retiradas: cont('retirada') },
    itens: itens.filter((i) => i.ativo), retiradas: itens.filter((i) => !i.ativo).slice(0, 100) };
}
