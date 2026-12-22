/**
 * Controle de qualidade do ativímetro (ADR-299).
 *  - Cadastro (admin): ativímetros (calibradores de dose) com a série (única entre os ativos); só desativados.
 *  - Testes (equipe): constância (diário), linearidade (trimestral, 91 dias), exatidão (semestral, 182 dias) e
 *    geometria (anual, 365 dias), com o resultado, o desvio (%) e a data (não futura); reprovado exige a observação.
 *    Só inserção; vale o teste mais recente de cada tipo.
 *  - Situação por tipo: em dia, vencido (sem teste ou fora da periodicidade) ou reprovado. Apto = todos em dia.
 *  - A eluição do gerador de tecnécio (ADR-298) exige o ativímetro com a constância aprovada no dia.
 *  - Painel: ativímetros com a situação de cada teste.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TESTES: Record<string, { nome: string; dias: number }> = {
  constancia: { nome: 'Constância (diário)', dias: 1 }, linearidade: { nome: 'Linearidade (trimestral)', dias: 91 },
  exatidao: { nome: 'Exatidão (semestral)', dias: 182 }, geometria: { nome: 'Geometria (anual)', dias: 365 } };
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ativimetroSchema = z.object({ nome: z.string().trim().min(3).max(80), serie: z.string().trim().min(2).max(40) }).strict();
export const testeSchema = z.object({ tipo: z.enum(['constancia', 'exatidao', 'linearidade', 'geometria']), resultado: z.enum(['aprovado', 'reprovado']),
  desvio_pct: z.number().min(-100).max(100).optional(), data: data.optional(), observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.resultado === 'aprovado' || !!b.observacao, { message: 'reprovado: descreva na observação', path: ['observacao'] });

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof ativimetroSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM dose_calibrators WHERE active AND upper(btrim(serial)) = upper(btrim($1))`, [b.serie]);
  if (dup) throw new AppError(409, 'SERIE_EXISTENTE', 'Já existe um ativímetro ativo com esta série', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO dose_calibrators (tenant_id, name, serial, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.serie, ator(ctx)]);
  await audit(db, ctx, { entity: 'dose_calibrator', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM dose_calibrators WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Ativímetro');
  if (!r.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE dose_calibrators SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'dose_calibrator', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function testar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof testeSchema>) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM dose_calibrators WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Ativímetro');
  if (!r.active) throw new AppError(422, 'ATIVIMETRO_INATIVO', 'Ativímetro desativado');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data do teste não pode ser futura');
  const { rows: [t] } = await db.query(
    `INSERT INTO dose_calibrator_tests (tenant_id, calibrator_id, test_type, result, deviation_pct, notes, tested_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, b.tipo, b.resultado, b.desvio_pct ?? null, b.observacao ?? null, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'dose_calibrator_test', entityId: t.id, action: 'registro', reason: b.observacao, diff: { ativimetro: id, ...b, data: dia } });
  return { id: t.id as string, ativimetro_id: id, ...b, data: dia };
}

async function situacoes(db: Db, ctx: Ctx, id: string) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (test_type) test_type, result, deviation_pct, notes, tested_on::text AS data, (now() AT TIME ZONE $2)::date - tested_on AS idade
       FROM dose_calibrator_tests WHERE calibrator_id = $1 ORDER BY test_type, tested_on DESC, recorded_at DESC`, [id, ctx.timezone]);
  return Object.entries(TESTES).map(([k, v]) => {
    const t = rows.find((r: any) => r.test_type === k);
    const situacao = !t ? 'vencido' : t.result === 'reprovado' ? 'reprovado' : Number(t.idade) >= v.dias ? 'vencido' : 'em_dia';
    return { tipo: k, nome: v.nome, periodicidade_dias: v.dias, situacao,
      ultimo: t ? { data: t.data, resultado: t.result, desvio_pct: t.deviation_pct === null ? null : Number(t.deviation_pct), observacao: t.notes } : null };
  });
}

/** Para a eluição: a constância aprovada no dia. */
export async function exigirConstancia(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT name, active FROM dose_calibrators WHERE id = $1`, [id]);
  if (!r) throw notFound('Ativímetro');
  if (!r.active) throw new AppError(422, 'ATIVIMETRO_INATIVO', 'Ativímetro desativado');
  const c = (await situacoes(db, ctx, id)).find((s) => s.tipo === 'constancia')!;
  if (c.situacao !== 'em_dia') throw new AppError(422, 'ATIVIMETRO_SEM_QC', `${r.name}: sem o teste de constância aprovado hoje`);
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`SELECT id, name, serial FROM dose_calibrators WHERE active ORDER BY name LIMIT 100`);
  const itens = [];
  for (const r of rows) {
    const testes = await situacoes(db, ctx, r.id);
    itens.push({ id: r.id, nome: r.name, serie: r.serial, apto: testes.every((t) => t.situacao === 'em_dia'), testes });
  }
  return { resumo: { ativimetros: itens.length, aptos: itens.filter((i) => i.apto).length }, testes: Object.entries(TESTES).map(([k, v]) => ({ id: k, ...v })), itens };
}
