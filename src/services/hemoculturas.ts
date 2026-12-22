/**
 * Hemoculturas (ADR-328).
 *  - Coleta (equipe): paciente, horário (não futuro), número de pares (o recomendado é 2) e se foi antes do antibiótico.
 *  - Resultado uma vez: negativo, positivo ou contaminante (positivo e contaminante com o germe). O banco só deixa
 *    completar (trava `so_completa`).
 *  - Indicadores de 30 dias: taxa de contaminação (meta abaixo de 3%), coletas com 2 pares ou mais, coletas antes do
 *    antibiótico; pendentes há mais de 5 dias e os positivos recentes.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const META_CONTAMINACAO = 3;
export const DIAS_LAUDO = 5;

export const coletaSchema = z.object({ paciente_id: z.string().uuid(), coletada_em: z.string().datetime({ offset: true }).optional(), pares: z.number().int().min(1).max(4),
  antes_antibiotico: z.boolean() }).strict();
export const resultadoSchema = z.object({ resultado: z.enum(['negativo', 'positivo', 'contaminante']), germe: z.string().trim().min(3).max(120).optional() }).strict();

export async function coletar(db: Db, ctx: Ctx, b: z.infer<typeof coletaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const em = b.coletada_em ? new Date(b.coletada_em) : new Date();
  if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário da coleta não pode ser futuro');
  const { rows: [r] } = await db.query(`INSERT INTO blood_cultures (tenant_id, patient_id, collected_at, sets, before_antibiotic, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.paciente_id, em.toISOString(), b.pares, b.antes_antibiotico, ator(ctx)]);
  await audit(db, ctx, { entity: 'blood_culture', entityId: r.id, action: 'coleta', diff: b });
  const avisos = [b.pares < 2 && 'Colete 2 pares (sítios diferentes) para interpretar contaminação', !b.antes_antibiotico && 'Coleta após o antibiótico reduz a sensibilidade'].filter(Boolean);
  return { id: r.id as string, ...b, coletada_em: em.toISOString(), avisos };
}

export async function resultar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resultadoSchema>) {
  const { rows: [h] } = await db.query(`SELECT id, result FROM blood_cultures WHERE id = $1 FOR UPDATE`, [id]);
  if (!h) throw notFound('Hemocultura');
  if (h.result) throw new AppError(409, 'RESULTADO_REGISTRADO', 'O resultado já foi registrado');
  if (b.resultado !== 'negativo' && !b.germe) throw new AppError(422, 'GERME_OBRIGATORIO', 'Informe o germe isolado');
  await db.query(`UPDATE blood_cultures SET result = $2, organism = $3, resulted_at = now(), resulted_by = $4 WHERE id = $1`,
    [id, b.resultado, b.resultado === 'negativo' ? null : b.germe, ator(ctx)]);
  await audit(db, ctx, { entity: 'blood_culture', entityId: id, action: `resultado_${b.resultado}`, diff: b });
  return { id, ...b, alerta: b.resultado === 'positivo' ? 'Hemocultura positiva: comunique o médico e a CCIH' : null };
}

export async function painel(db: Db) {
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS coletas, count(*) FILTER (WHERE result IS NOT NULL)::int AS resultadas, count(*) FILTER (WHERE result = 'contaminante')::int AS contaminadas,
            count(*) FILTER (WHERE sets >= 2)::int AS dois_pares, count(*) FILTER (WHERE before_antibiotic)::int AS antes_atb
       FROM blood_cultures WHERE collected_at >= now() - interval '30 days'`);
  const { rows } = await db.query(
    `SELECT b.*, p.name AS paciente, b.result IS NULL AND b.collected_at < now() - make_interval(days => $1) AS atrasada FROM blood_cultures b JOIN patients p ON p.id = b.patient_id
      WHERE b.result IS NULL OR (b.result = 'positivo' AND b.resulted_at >= now() - interval '7 days') ORDER BY b.result NULLS FIRST, b.collected_at LIMIT 300`, [DIAS_LAUDO]);
  const pct = (n: number) => (i.coletas ? Math.round((n / i.coletas) * 1000) / 10 : null);
  return { meta_contaminacao: META_CONTAMINACAO, indicadores: { coletas_30d: i.coletas, contaminacao_pct: i.resultadas ? Math.round((i.contaminadas / i.resultadas) * 1000) / 10 : null,
    dois_pares_pct: pct(i.dois_pares), antes_antibiotico_pct: pct(i.antes_atb) },
    itens: rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, coletada_em: r.collected_at, pares: r.sets, antes_antibiotico: r.before_antibiotic,
      resultado: r.result, germe: r.organism, resultado_em: r.resulted_at, atrasada: r.atrasada })) };
}
