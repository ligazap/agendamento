/**
 * Comissão de revisão de óbitos (ADR-334).
 *  - Cada óbito registrado (ADR-172, não anulado) é revisado uma vez pela comissão (admin): data da reunião (não futura,
 *    não antes do óbito), classificação (evitável, possivelmente evitável ou inevitável), fatores contribuintes da lista,
 *    conclusão e, quando não inevitável, as recomendações (o banco confere). Só inserção.
 *  - Prazo: 30 dias do óbito. Painel de 180 dias: pendentes (atrasadas primeiro), revisados, taxa de revisão no prazo e
 *    a contagem por classificação e por fator.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const PRAZO_DIAS = 30;
export const FATORES: Record<string, string> = { atraso_diagnostico: 'Atraso no diagnóstico', atraso_tratamento: 'Atraso no tratamento', evento_adverso: 'Evento adverso',
  infeccao_hospitalar: 'Infecção hospitalar', falha_comunicacao: 'Falha de comunicação', falta_recurso: 'Falta de recurso (leito, exame, insumo)',
  doenca_avancada: 'Doença avançada à admissão', recusa_tratamento: 'Recusa do tratamento' };

export const revisaoSchema = z.object({ classificacao: z.enum(['evitavel', 'possivelmente_evitavel', 'inevitavel']),
  fatores: z.array(z.enum(Object.keys(FATORES) as [string, ...string[]])).max(8).default([]), conclusao: z.string().trim().min(10).max(1000),
  recomendacoes: z.string().trim().min(10).max(1000).optional(), reuniao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();

export async function revisar(db: Db, ctx: Ctx, obitoId: string, b: z.infer<typeof revisaoSchema>) {
  const { rows: [o] } = await db.query(`SELECT id, death_date::text AS dia, revoked_at FROM patient_deaths WHERE id = $1`, [obitoId]);
  if (!o || o.revoked_at) throw notFound('Óbito');
  if (b.reuniao > hoje(ctx) || b.reuniao < o.dia) throw new AppError(400, 'VALIDACAO', 'A reunião é entre o óbito e hoje');
  if (b.classificacao !== 'inevitavel' && !b.recomendacoes) throw new AppError(422, 'RECOMENDACOES_OBRIGATORIAS', 'Óbito evitável ou possivelmente evitável exige as recomendações');
  const { rows: [dup] } = await db.query(`SELECT id FROM death_reviews WHERE death_id = $1`, [obitoId]);
  if (dup) throw new AppError(409, 'OBITO_REVISADO', 'O óbito já foi revisado pela comissão', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO death_reviews (tenant_id, death_id, classification, factors, conclusion, recommendations, meeting_on, reviewed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, obitoId, b.classificacao, [...new Set(b.fatores)], b.conclusao, b.recomendacoes ?? null, b.reuniao, ator(ctx)]);
  const dias = Math.round((Date.parse(b.reuniao) - Date.parse(o.dia)) / 86400000);
  await audit(db, ctx, { entity: 'death_review', entityId: r.id, action: `revisao_${b.classificacao}`, diff: { obito: obitoId, ...b } });
  return { id: r.id as string, obito_id: obitoId, ...b, dias_ate_revisao: dias, no_prazo: dias <= PRAZO_DIAS };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT d.id, d.death_date::text AS dia, d.source, p.name AS paciente, p.medical_record, r.id AS revisao_id, r.classification, r.factors, r.meeting_on::text AS reuniao,
            (${HOJE_SQL} - d.death_date) AS dias
       FROM patient_deaths d JOIN patients p ON p.id = d.patient_id LEFT JOIN death_reviews r ON r.death_id = d.id
      WHERE d.revoked_at IS NULL AND (d.death_date >= ${HOJE_SQL} - 180 OR r.id IS NULL) ORDER BY r.id IS NOT NULL, d.death_date LIMIT 500`);
  const itens = rows.map((r: any) => ({ id: r.id, paciente: r.paciente, prontuario: r.medical_record, data_obito: r.dia, origem: r.source, revisado: !!r.revisao_id,
    classificacao: r.classification, fatores: r.factors ?? [], reuniao: r.reuniao, atrasada: !r.revisao_id && r.dias > PRAZO_DIAS,
    no_prazo: r.revisao_id ? (Date.parse(r.reuniao) - Date.parse(r.dia)) / 86400000 <= PRAZO_DIAS : null }));
  const rev = itens.filter((i) => i.revisado);
  const conta = (xs: string[]) => xs.reduce((a: Record<string, number>, x) => ((a[x] = (a[x] ?? 0) + 1), a), {});
  return { prazo_dias: PRAZO_DIAS, fatores: FATORES,
    resumo: { pendentes: itens.length - rev.length, atrasadas: itens.filter((i) => i.atrasada).length, revisados: rev.length,
      no_prazo_pct: rev.length ? Math.round((rev.filter((i) => i.no_prazo).length / rev.length) * 1000) / 10 : null },
    por_classificacao: conta(rev.map((i) => i.classificacao)), por_fator: conta(rev.flatMap((i) => i.fatores)), itens };
}
