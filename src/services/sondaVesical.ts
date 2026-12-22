/**
 * Cateter vesical de demora (ADR-326): bundle de prevenção de infecção urinária.
 *  - Inserção (equipe): paciente, indicação (retenção, diurese do paciente crítico, perioperatório, lesão perineal,
 *    fim de vida, outra), data e quem inseriu. Uma ativa por paciente.
 *  - Checagem diária do bundle: ainda indicada, sistema fechado, bolsa abaixo da bexiga, higiene do meato e fixação.
 *    Item não conforme exige a observação (o banco confere); sem indicação → alerta para retirar. Só inserção.
 *  - Retirada uma vez, com o motivo (trava `sonda_so_retira`).
 *  - Painel: sondas ativas com os dias de uso, a checagem de hoje (pendente), o alerta de mais de 5 dias (perioperatório:
 *    mais de 1 dia) e a taxa de conformidade do bundle em 30 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const INDICACOES: Record<string, string> = { retencao_urinaria: 'Retenção urinária', diurese_paciente_critico: 'Diurese do paciente crítico', perioperatorio: 'Perioperatório',
  lesao_perineal: 'Lesão perineal ou sacral', fim_de_vida: 'Conforto no fim de vida', outra: 'Outra' };
export const DIAS_ALERTA = 5;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const insercaoSchema = z.object({ paciente_id: z.string().uuid(), indicacao: z.enum(['retencao_urinaria', 'diurese_paciente_critico', 'perioperatorio', 'lesao_perineal', 'fim_de_vida', 'outra']),
  data: data.optional(), inserido_por: z.string().trim().min(3).max(120) }).strict();
export const checagemSchema = z.object({ ainda_indicada: z.boolean(), sistema_fechado: z.boolean(), bolsa_abaixo: z.boolean(), higiene_meato: z.boolean(), fixacao: z.boolean(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const retiradaSchema = z.object({ motivo: z.enum(['sem_indicacao', 'troca', 'infeccao', 'obstrucao', 'alta_ou_obito', 'outro']), data: data.optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function inserir(db: Db, ctx: Ctx, b: z.infer<typeof insercaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [at] } = await db.query(`SELECT id FROM urinary_catheters WHERE patient_id = $1 AND removed_on IS NULL`, [b.paciente_id]);
  if (at) throw new AppError(409, 'SONDA_ATIVA', 'O paciente já tem uma sonda vesical ativa', { id: at.id });
  const { rows: [r] } = await db.query(`INSERT INTO urinary_catheters (tenant_id, patient_id, indication, inserted_on, inserted_by, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.indicacao, dia, b.inserido_por, ator(ctx)]);
  await audit(db, ctx, { entity: 'urinary_catheter', entityId: r.id, action: 'insercao', diff: { ...b, data: dia } });
  return { id: r.id as string, ...b, data: dia, ativa: true };
}

export async function checar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof checagemSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, removed_on FROM urinary_catheters WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Sonda vesical');
  if (s.removed_on) throw new AppError(422, 'SONDA_RETIRADA', 'Sonda já retirada');
  const conforme = b.sistema_fechado && b.bolsa_abaixo && b.higiene_meato && b.fixacao;
  if (!conforme && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Item do bundle não conforme: descreva a correção');
  const { rows: [r] } = await db.query(
    `INSERT INTO urinary_catheter_checks (tenant_id, catheter_id, still_indicated, closed_system, bag_below_bladder, meatus_hygiene, fixation_ok, compliant, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, b.ainda_indicada, b.sistema_fechado, b.bolsa_abaixo, b.higiene_meato, b.fixacao, conforme, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'urinary_catheter_check', entityId: r.id, action: conforme ? 'bundle_conforme' : 'bundle_nao_conforme', reason: b.observacao, diff: { sonda: id, ...b } });
  return { id: r.id as string, sonda_id: id, ...b, conforme, alerta: b.ainda_indicada ? null : 'Sem indicação: retire a sonda hoje' };
}

export async function retirar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retiradaSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, removed_on, inserted_on::text AS ins FROM urinary_catheters WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Sonda vesical');
  if (s.removed_on) throw new AppError(409, 'SONDA_RETIRADA', 'A sonda já foi retirada');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx) || dia < s.ins) throw new AppError(400, 'VALIDACAO', 'A data da retirada deve estar entre a inserção e hoje');
  await db.query(`UPDATE urinary_catheters SET removed_on = $2, removed_by = $3, removal_reason = $4 WHERE id = $1`, [id, dia, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'urinary_catheter', entityId: id, action: 'retirada', diff: { ...b, data: dia } });
  return { id, ativa: false, motivo: b.motivo, data: dia };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT u.*, p.name AS paciente, (now() AT TIME ZONE $1)::date - u.inserted_on AS dias, k.recorded_at AS ultima, k.still_indicated, k.compliant,
            (k.recorded_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date AS checada_hoje
       FROM urinary_catheters u JOIN patients p ON p.id = u.patient_id
       LEFT JOIN LATERAL (SELECT * FROM urinary_catheter_checks x WHERE x.catheter_id = u.id ORDER BY x.recorded_at DESC LIMIT 1) k ON true
      WHERE u.removed_on IS NULL ORDER BY u.inserted_on LIMIT 300`, [ctx.timezone]);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE compliant)::int AS ok FROM urinary_catheter_checks WHERE recorded_at >= now() - interval '30 days'`);
  const itens = rows.map((r: any) => {
    const lim = r.indication === 'perioperatorio' ? 1 : DIAS_ALERTA;
    return { id: r.id, paciente_id: r.patient_id, paciente: r.paciente, indicacao: r.indication, indicacao_nome: INDICACOES[r.indication], inserida_em: r.inserted_on, dias: r.dias,
      checada_hoje: !!r.checada_hoje, ultima: r.ultima ? { em: r.ultima, ainda_indicada: r.still_indicated, conforme: r.compliant } : null,
      alertas: [r.dias > lim && `${r.dias} dias de uso: reavalie a retirada`, r.ultima && r.still_indicated === false && 'sem indicação na última checagem', !r.checada_hoje && 'checagem de hoje pendente'].filter(Boolean) };
  });
  return { indicacoes: INDICACOES, resumo: { ativas: itens.length, pendentes_hoje: itens.filter((i) => !i.checada_hoje).length,
    conformidade_30d: t.n ? Math.round((t.ok / t.n) * 1000) / 10 : null }, itens };
}
