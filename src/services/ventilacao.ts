/**
 * Ventilação mecânica (ADR-329): bundle de prevenção da pneumonia associada à ventilação.
 *  - Início (equipe): paciente, via aérea (tubo orotraqueal ou traqueostomia) e a data. Uma ativa por paciente.
 *  - Checagem diária: cabeceira a 30–45°, despertar diário da sedação, higiene oral, pressão do cuff (20–30 cmH2O) e
 *    avaliação do desmame. Não conforme exige a observação (o banco confere). Só inserção.
 *  - Fim uma vez (extubação, desmame da traqueostomia, transferência ou óbito); trava `so_completa`.
 *  - Painel: ventilados com os dias de ventilação, a checagem de hoje e a conformidade do bundle em 30 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export const inicioSchema = z.object({ paciente_id: z.string().uuid(), via_aerea: z.enum(['tubo_orotraqueal', 'traqueostomia']), data: data.optional() }).strict();
export const checagemSchema = z.object({ cabeceira: z.boolean(), despertar_sedacao: z.boolean(), higiene_oral: z.boolean(), pressao_cuff: z.number().int().min(0).max(80),
  desmame_avaliado: z.boolean(), observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const fimSchema = z.object({ motivo: z.enum(['extubacao', 'desmame_traqueostomia', 'transferencia', 'obito']), data: data.optional() }).strict();

export async function iniciar(db: Db, ctx: Ctx, b: z.infer<typeof inicioSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [at] } = await db.query(`SELECT id FROM ventilations WHERE patient_id = $1 AND ended_on IS NULL`, [b.paciente_id]);
  if (at) throw new AppError(409, 'VENTILACAO_ATIVA', 'O paciente já está em ventilação mecânica', { id: at.id });
  const { rows: [r] } = await db.query(`INSERT INTO ventilations (tenant_id, patient_id, airway, started_on, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.via_aerea, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'ventilation', entityId: r.id, action: 'inicio', diff: { ...b, data: dia } });
  return { id: r.id as string, ...b, data: dia, ativa: true };
}

export async function checar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof checagemSchema>) {
  const { rows: [v] } = await db.query(`SELECT id, ended_on FROM ventilations WHERE id = $1 FOR UPDATE`, [id]);
  if (!v) throw notFound('Ventilação');
  if (v.ended_on) throw new AppError(422, 'VENTILACAO_ENCERRADA', 'Ventilação encerrada');
  const conforme = b.cabeceira && b.despertar_sedacao && b.higiene_oral && b.pressao_cuff >= 20 && b.pressao_cuff <= 30 && b.desmame_avaliado;
  if (!conforme && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Item do bundle não conforme: descreva a correção');
  const { rows: [r] } = await db.query(
    `INSERT INTO vap_bundle_checks (tenant_id, ventilation_id, head_elevated, sedation_break, oral_care, cuff_pressure, weaning_assessed, compliant, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, b.cabeceira, b.despertar_sedacao, b.higiene_oral, b.pressao_cuff, b.desmame_avaliado, conforme, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vap_bundle_check', entityId: r.id, action: conforme ? 'bundle_conforme' : 'bundle_nao_conforme', reason: b.observacao, diff: { ventilacao: id, ...b } });
  return { id: r.id as string, ventilacao_id: id, ...b, conforme };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fimSchema>) {
  const { rows: [v] } = await db.query(`SELECT id, ended_on, started_on::text AS ini FROM ventilations WHERE id = $1 FOR UPDATE`, [id]);
  if (!v) throw notFound('Ventilação');
  if (v.ended_on) throw new AppError(409, 'VENTILACAO_ENCERRADA', 'A ventilação já foi encerrada');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx) || dia < v.ini) throw new AppError(400, 'VALIDACAO', 'A data do fim deve estar entre o início e hoje');
  await db.query(`UPDATE ventilations SET ended_on = $2, ended_by = $3, end_reason = $4 WHERE id = $1`, [id, dia, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'ventilation', entityId: id, action: 'fim', diff: { ...b, data: dia } });
  return { id, ativa: false, motivo: b.motivo, data: dia };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT v.*, p.name AS paciente, (now() AT TIME ZONE $1)::date - v.started_on AS dias, k.compliant,
            (k.recorded_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date AS checada_hoje
       FROM ventilations v JOIN patients p ON p.id = v.patient_id
       LEFT JOIN LATERAL (SELECT * FROM vap_bundle_checks x WHERE x.ventilation_id = v.id ORDER BY x.recorded_at DESC LIMIT 1) k ON true
      WHERE v.ended_on IS NULL ORDER BY v.started_on LIMIT 300`, [ctx.timezone]);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE compliant)::int AS ok FROM vap_bundle_checks WHERE recorded_at >= now() - interval '30 days'`);
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, via_aerea: r.airway, inicio: r.started_on, dias: r.dias, checada_hoje: !!r.checada_hoje,
    ultima_conforme: r.compliant ?? null }));
  return { resumo: { ventilados: itens.length, pendentes_hoje: itens.filter((i) => !i.checada_hoje).length, conformidade_30d: t.n ? Math.round((t.ok / t.n) * 1000) / 10 : null }, itens };
}
