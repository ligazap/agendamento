/**
 * Comissão de revisão de prontuários (ADR-335).
 *  - A comissão (admin) audita uma amostra de prontuários: paciente, profissional responsável (opcional), data (não
 *    futura) e cada item da lista como conforme, não conforme ou não se aplica (todos os itens obrigatórios).
 *  - A conformidade é calculada sobre os itens aplicáveis; abaixo de 100% exige a observação (o banco confere). Só inserção.
 *  - Painel do período (padrão 90 dias): conformidade média, por item (os piores primeiro) e por profissional.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const ITENS: Record<string, string> = { identificacao: 'Identificação completa do paciente', anamnese: 'Anamnese e exame físico', evolucao: 'Evolução diária',
  prescricao: 'Prescrição datada e assinada', consentimento: 'Termo de consentimento', resultados: 'Resultados de exames anexados', sumario_alta: 'Sumário de alta',
  assinatura: 'Assinatura e carimbo legíveis' };
const valor = z.enum(['conforme', 'nao_conforme', 'nao_se_aplica']);

export const revisaoSchema = z.object({ paciente_id: z.string().uuid(), profissional_id: z.string().uuid().optional(), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  itens: z.object(Object.fromEntries(Object.keys(ITENS).map((k) => [k, valor])) as Record<string, typeof valor>).strict(),
  observacao: z.string().trim().min(3).max(500).optional() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).optional() }).strict();

export async function revisar(db: Db, ctx: Ctx, b: z.infer<typeof revisaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (b.profissional_id) { const { rows: [pr] } = await db.query(`SELECT id FROM professionals WHERE id = $1`, [b.profissional_id]); if (!pr) throw notFound('Profissional'); }
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const aplic = Object.values(b.itens).filter((v) => v !== 'nao_se_aplica');
  if (!aplic.length) throw new AppError(422, 'SEM_ITENS_APLICAVEIS', 'Marque ao menos um item aplicável');
  const conf = Math.round((aplic.filter((v) => v === 'conforme').length / aplic.length) * 1000) / 10;
  const falhas = Object.entries(b.itens).filter(([, v]) => v === 'nao_conforme').map(([k]) => ITENS[k]);
  if (conf < 100 && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Prontuário com não conformidade: descreva e oriente o responsável', { falhas });
  const { rows: [r] } = await db.query(
    `INSERT INTO record_reviews (tenant_id, patient_id, professional_id, items, compliance, notes, reviewed_on, reviewed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.profissional_id ?? null, JSON.stringify(b.itens), conf, b.observacao ?? null, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'record_review', entityId: r.id, action: conf === 100 ? 'revisao_conforme' : 'revisao_nao_conforme', diff: { ...b, conformidade: conf } });
  return { id: r.id as string, conformidade: conf, falhas };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const dias = q.dias ?? 90;
  const { rows } = await db.query(
    `SELECT r.*, p.name AS paciente, pr.name AS profissional FROM record_reviews r JOIN patients p ON p.id = r.patient_id LEFT JOIN professionals pr ON pr.id = r.professional_id
      WHERE r.reviewed_on >= ${HOJE_SQL} - $1::int ORDER BY r.reviewed_on DESC, r.created_at DESC LIMIT 1000`, [dias]);
  const media = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, x) => a + x, 0) / xs.length) * 10) / 10 : null);
  const porItem = Object.entries(ITENS).map(([id, nome]) => {
    const v = rows.map((r: any) => r.items[id]).filter((x: string) => x && x !== 'nao_se_aplica');
    return { id, nome, avaliados: v.length, conformidade: v.length ? Math.round((v.filter((x: string) => x === 'conforme').length / v.length) * 1000) / 10 : null };
  }).sort((a, b) => (a.conformidade ?? 101) - (b.conformidade ?? 101));
  const prof: Record<string, number[]> = {};
  for (const r of rows) if (r.profissional) (prof[r.profissional] ??= []).push(Number(r.compliance));
  return { dias, itens_lista: ITENS, resumo: { revisados: rows.length, conformidade_media: media(rows.map((r: any) => Number(r.compliance))),
      com_falha: rows.filter((r: any) => Number(r.compliance) < 100).length },
    por_item: porItem, por_profissional: Object.entries(prof).map(([nome, v]) => ({ nome, revisados: v.length, conformidade: media(v) })).sort((a, b) => (a.conformidade ?? 0) - (b.conformidade ?? 0)),
    revisoes: rows.slice(0, 100).map((r: any) => ({ id: r.id, paciente: r.paciente, profissional: r.profissional, data: r.reviewed_on, conformidade: Number(r.compliance), observacao: r.notes })) };
}
