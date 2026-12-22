/**
 * Plano de alta hospitalar (ADR-343).
 *  - Abertura (equipe), uma por paciente internado: data da internação (não futura), alta prevista (não antes da
 *    internação) e as necessidades da lista (orientação dos medicamentos, receitas, retorno agendado, exames pendentes,
 *    home care, transporte, oxigênio domiciliar, curativos, educação do cuidador, assistência social).
 *  - Cada necessidade é concluída uma vez (só as do plano). Só inserção.
 *  - Alta uma vez: com necessidade pendente exige o motivo (422 ITENS_PENDENTES com a lista); trava `so_completa`.
 *  - Painel: planos abertos com o progresso e os dias além da previsão (os atrasados primeiro); em 30 dias, as altas na
 *    data prevista e as altas com o plano completo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const NECESSIDADES: Record<string, string> = { orientacao_medicamentos: 'Orientação dos medicamentos', receitas: 'Receitas', retorno_agendado: 'Retorno agendado',
  exames_pendentes: 'Exames pendentes encaminhados', home_care: 'Home care', transporte: 'Transporte', oxigenio_domiciliar: 'Oxigênio domiciliar', curativos: 'Material de curativo',
  educacao_cuidador: 'Educação do cuidador', assistencia_social: 'Assistência social' };
const chave = z.enum(Object.keys(NECESSIDADES) as [string, ...string[]]);

export const planoSchema = z.object({ paciente_id: z.string().uuid(), internacao: data, alta_prevista: data, necessidades: z.array(chave).min(1) }).strict();
export const itemSchema = z.object({ item: chave, observacao: z.string().trim().min(2).max(300).optional() }).strict();
export const altaSchema = z.object({ motivo_pendencia: z.string().trim().min(3).max(300).optional() }).strict();

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (b.internacao > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A internação não pode ser futura');
  if (b.alta_prevista < b.internacao) throw new AppError(400, 'VALIDACAO', 'A alta prevista é depois da internação');
  const { rows: [ab] } = await db.query(`SELECT id FROM discharge_plans WHERE patient_id = $1 AND discharged_at IS NULL`, [b.paciente_id]);
  if (ab) throw new AppError(409, 'PLANO_ABERTO', 'O paciente já tem um plano de alta aberto', { id: ab.id });
  const { rows: [r] } = await db.query(`INSERT INTO discharge_plans (tenant_id, patient_id, admitted_on, expected_on, needs, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.internacao, b.alta_prevista, [...new Set(b.necessidades)], ator(ctx)]);
  await audit(db, ctx, { entity: 'discharge_plan', entityId: r.id, action: 'abertura', diff: b });
  return { id: r.id as string, ...b };
}

async function plano(db: Db, id: string) {
  const { rows: [pl] } = await db.query(`SELECT * FROM discharge_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!pl) throw notFound('Plano de alta');
  if (pl.discharged_at) throw new AppError(409, 'ALTA_REGISTRADA', 'A alta já foi registrada');
  return pl;
}

export async function concluirItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof itemSchema>) {
  const pl = await plano(db, id);
  if (!pl.needs.includes(b.item)) throw new AppError(422, 'ITEM_FORA_DO_PLANO', `${NECESSIDADES[b.item]} não está no plano`);
  const { rows: [d] } = await db.query(`SELECT id FROM discharge_plan_items WHERE plan_id = $1 AND item = $2`, [id, b.item]);
  if (d) throw new AppError(409, 'ITEM_CONCLUIDO', `${NECESSIDADES[b.item]} já foi concluído`);
  const { rows: [r] } = await db.query(`INSERT INTO discharge_plan_items (tenant_id, plan_id, item, notes, done_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, id, b.item, b.observacao ?? null, ator(ctx)]);
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM discharge_plan_items WHERE plan_id = $1`, [id]);
  await audit(db, ctx, { entity: 'discharge_plan', entityId: id, action: 'item', diff: b });
  return { id: r.id as string, plano_id: id, item: b.item, concluidos: n.n, total: pl.needs.length, pronto: n.n === pl.needs.length };
}

export async function alta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof altaSchema>) {
  const pl = await plano(db, id);
  const { rows } = await db.query(`SELECT item FROM discharge_plan_items WHERE plan_id = $1`, [id]);
  const feitos = new Set(rows.map((x: any) => x.item));
  const faltam = pl.needs.filter((n: string) => !feitos.has(n));
  if (faltam.length && !b.motivo_pendencia) throw new AppError(422, 'ITENS_PENDENTES', 'Há necessidades pendentes: conclua ou informe o motivo', { faltam: faltam.map((n: string) => NECESSIDADES[n]) });
  await db.query(`UPDATE discharge_plans SET discharged_at = now(), discharged_by = $2, pending_reason = $3 WHERE id = $1`, [id, ator(ctx), faltam.length ? b.motivo_pendencia : null]);
  const d = hoje(ctx);
  const exp = new Date(pl.expected_on).toISOString().slice(0, 10);
  await audit(db, ctx, { entity: 'discharge_plan', entityId: id, action: faltam.length ? 'alta_com_pendencia' : 'alta', reason: faltam.length ? b.motivo_pendencia : undefined });
  return { id, alta: true, pendencias: faltam.length, dias_alem_previsao: Math.max(0, Math.round((Date.parse(d) - Date.parse(exp)) / 86400000)) };
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows } = await db.query(
    `SELECT d.*, d.admitted_on::text AS adm, d.expected_on::text AS prev, (d.discharged_at AT TIME ZONE $1)::date::text AS alta_dia, p.name AS paciente,
            coalesce((SELECT array_agg(i.item) FROM discharge_plan_items i WHERE i.plan_id = d.id), '{}') AS feitos
       FROM discharge_plans d JOIN patients p ON p.id = d.patient_id
      WHERE d.discharged_at IS NULL OR d.discharged_at >= now() - interval '30 days' ORDER BY d.discharged_at IS NOT NULL, d.expected_on LIMIT 1000`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const fim = r.alta_dia ?? h;
    return { id: r.id, paciente_id: r.patient_id, paciente: r.paciente, internacao: r.adm, alta_prevista: r.prev, necessidades: r.needs, concluidos: r.feitos,
      pendentes: r.needs.filter((n: string) => !r.feitos.includes(n)), progresso: Math.round((r.feitos.length / r.needs.length) * 100),
      alta_em: r.discharged_at, motivo_pendencia: r.pending_reason, dias_alem_previsao: Math.max(0, Math.round((Date.parse(fim) - Date.parse(r.prev)) / 86400000)) };
  });
  const abertos = itens.filter((i) => !i.alta_em); const altas = itens.filter((i) => i.alta_em);
  const pct = (n: number) => (altas.length ? Math.round((n / altas.length) * 1000) / 10 : null);
  return { necessidades: NECESSIDADES, resumo: { abertos: abertos.length, atrasados: abertos.filter((i) => i.dias_alem_previsao > 0).length,
    altas_30d: altas.length, alta_na_previsao_pct: pct(altas.filter((i) => i.dias_alem_previsao === 0).length), plano_completo_pct: pct(altas.filter((i) => !i.pendentes.length).length) },
    abertos: abertos.sort((a, b) => b.dias_alem_previsao - a.dias_alem_previsao), altas };
}
