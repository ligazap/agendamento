/**
 * Levantamento radiométrico (ADR-301).
 *  - O admin cadastra os pontos de medição com a classe da área (controlada, supervisionada, livre) e a periodicidade
 *    (7 a 365 dias); só desativados.
 *  - A equipe registra a taxa de dose (µSv/h), o instrumento e a data (não futura). O limite é o da classe:
 *    controlada 10, supervisionada 3 e livre 0,5 µSv/h. Acima do limite exige a observação (conduta). Só inserção.
 *  - Situação do ponto: em dia, vencido (sem medição ou fora da periodicidade) ou acima do limite (última medição).
 *  - Painel: os pontos com a última medição e a situação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const LIMITES: Record<string, number> = { controlada: 10, supervisionada: 3, livre: 0.5 };
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const pontoSchema = z.object({ nome: z.string().trim().min(3).max(80), classe: z.enum(['controlada', 'supervisionada', 'livre']),
  periodicidade_dias: z.number().int().min(7).max(365) }).strict();
export const medicaoSchema = z.object({ taxa_usvh: z.number().min(0).max(1e6), instrumento: z.string().trim().min(2).max(80), data: data.optional(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criarPonto(db: Db, ctx: Ctx, b: z.infer<typeof pontoSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM survey_points WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'PONTO_EXISTENTE', 'Já existe um ponto ativo com este nome', { id: dup.id });
  const { rows: [p] } = await db.query(`INSERT INTO survey_points (tenant_id, name, area_class, frequency_days, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.nome, b.classe, b.periodicidade_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'survey_point', entityId: p.id, action: 'criacao', diff: b });
  return { id: p.id as string, ...b, limite_usvh: LIMITES[b.classe], ativo: true };
}

export async function desativarPonto(db: Db, ctx: Ctx, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, active FROM survey_points WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Ponto');
  if (!p.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE survey_points SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'survey_point', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function medir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof medicaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, active, area_class FROM survey_points WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Ponto');
  if (!p.active) throw new AppError(422, 'PONTO_INATIVO', 'Ponto desativado');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data da medição não pode ser futura');
  const limite = LIMITES[p.area_class];
  const acima = b.taxa_usvh > limite;
  if (acima && !b.observacao) throw new AppError(422, 'CONDUTA_OBRIGATORIA', `Taxa ${b.taxa_usvh.toLocaleString('pt-BR')} µSv/h acima do limite de ${limite.toLocaleString('pt-BR')} µSv/h da área ${p.area_class}: descreva a conduta`);
  const { rows: [m] } = await db.query(
    `INSERT INTO survey_measurements (tenant_id, point_id, rate_usvh, limit_usvh, instrument, notes, measured_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, b.taxa_usvh, limite, b.instrumento, b.observacao ?? null, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'survey_measurement', entityId: m.id, action: 'registro', reason: b.observacao, diff: { ponto: id, ...b, data: dia, limite, acima } });
  return { id: m.id as string, ponto_id: id, ...b, data: dia, limite_usvh: limite, acima };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT p.*, m.rate_usvh, m.limit_usvh, m.instrument, m.notes, m.measured_on::text AS data, (now() AT TIME ZONE $1)::date - m.measured_on AS idade
       FROM survey_points p LEFT JOIN LATERAL (SELECT * FROM survey_measurements x WHERE x.point_id = p.id ORDER BY x.measured_on DESC, x.recorded_at DESC LIMIT 1) m ON true
      WHERE p.active ORDER BY p.area_class, p.name LIMIT 500`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const acima = r.data && Number(r.rate_usvh) > Number(r.limit_usvh);
    const situacao = !r.data || Number(r.idade) >= r.frequency_days ? (acima ? 'acima_do_limite' : 'vencido') : acima ? 'acima_do_limite' : 'em_dia';
    return { id: r.id, nome: r.name, classe: r.area_class, limite_usvh: LIMITES[r.area_class], periodicidade_dias: r.frequency_days, situacao,
      proxima: r.data ? new Date(new Date(`${r.data}T12:00:00Z`).getTime() + r.frequency_days * 86400000).toISOString().slice(0, 10) : null,
      ultima: r.data ? { data: r.data, taxa_usvh: Number(r.rate_usvh), instrumento: r.instrument, observacao: r.notes } : null };
  });
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { limites: LIMITES, resumo: { pontos: itens.length, em_dia: cont('em_dia'), vencidos: cont('vencido'), acima_do_limite: cont('acima_do_limite') }, itens };
}
