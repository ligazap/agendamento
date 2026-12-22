/**
 * Preparo da iodoterapia (ADR-308).
 *  - A medicina nuclear confere o preparo para a data prevista da dose de iodo-131:
 *    - dieta pobre em iodo iniciada há pelo menos 14 dias;
 *    - TSH elevado: suspensão da levotiroxina há pelo menos 28 dias com TSH ≥ 30 µUI/mL dosado nos 7 dias antes, ou
 *      TSH recombinante;
 *    - mulher em idade fértil: beta-hCG negativo colhido nos 3 dias antes (positivo contraindica: 422 BHCG_POSITIVO).
 *    Incompleto → 422 PREPARO_INCOMPLETO com as pendências; só o preparo completo é gravado (o banco confere). Um por
 *    paciente e data; só inserção.
 *  - Regra (admin, uma ativa, só desativada): com ela, a dose de iodo-131 (ADR-265) só é registrada com o preparo
 *    conferido para a mesma data (422 PREPARO_IODOTERAPIA).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DIETA_DIAS = 14;
export const SUSPENSAO_DIAS = 28;
export const TSH_MIN = 30;

export const preparoSchema = z.object({ paciente_id: z.string().uuid(), data_prevista: data, dieta_inicio: data,
  metodo_tsh: z.enum(['suspensao_levotiroxina', 'tsh_recombinante']), levotiroxina_suspensa_em: data.optional(), tsh: z.number().min(0).max(1000).optional(), tsh_em: data.optional(),
  idade_fertil: z.boolean(), beta_hcg: z.enum(['negativo', 'positivo']).optional(), beta_hcg_em: data.optional() }).strict();
export const consultaSchema = z.object({ paciente_id: z.string().uuid().optional() }).strict();

const dias = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000);
const br = (d: string) => d.split('-').reverse().join('/');

export async function regra(db: Db) {
  const { rows: [r] } = await db.query(`SELECT id, created_by, created_at FROM iodine_prep_rules WHERE active`);
  return r ? { id: r.id, ativa: true, por: r.created_by, desde: r.created_at } : { ativa: false };
}

export async function ativarRegra(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM iodine_prep_rules WHERE active`);
  if (r) throw new AppError(409, 'REGRA_EXISTENTE', 'A regra já está ativa', { id: r.id });
  const { rows: [n] } = await db.query(`INSERT INTO iodine_prep_rules (tenant_id, created_by) VALUES ($1,$2) RETURNING id`, [ctx.tenantId, ator(ctx)]);
  await audit(db, ctx, { entity: 'iodine_prep_rule', entityId: n.id, action: 'criacao' });
  return { id: n.id as string, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM iodine_prep_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE iodine_prep_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'iodine_prep_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function conferir(db: Db, ctx: Ctx, b: z.infer<typeof preparoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (b.idade_fertil && b.beta_hcg === 'positivo') throw new AppError(422, 'BHCG_POSITIVO', 'Beta-hCG positivo: a iodoterapia é contraindicada na gestação');
  const pend: string[] = [];
  const d = b.data_prevista;
  if (dias(b.dieta_inicio, d) < DIETA_DIAS) pend.push(`dieta pobre em iodo desde ${br(b.dieta_inicio)}: são ${dias(b.dieta_inicio, d)} dias até a dose (mínimo ${DIETA_DIAS})`);
  if (b.metodo_tsh === 'suspensao_levotiroxina') {
    if (!b.levotiroxina_suspensa_em) pend.push('informe a data da suspensão da levotiroxina');
    else if (dias(b.levotiroxina_suspensa_em, d) < SUSPENSAO_DIAS) pend.push(`levotiroxina suspensa há ${dias(b.levotiroxina_suspensa_em, d)} dias na data da dose (mínimo ${SUSPENSAO_DIAS})`);
    if (b.tsh == null || !b.tsh_em) pend.push('informe o TSH e a data da coleta');
    else {
      if (b.tsh < TSH_MIN) pend.push(`TSH ${b.tsh.toLocaleString('pt-BR')} µUI/mL abaixo de ${TSH_MIN}`);
      const idade = dias(b.tsh_em, d);
      if (idade < 0 || idade > 7) pend.push('o TSH deve ser colhido nos 7 dias antes da dose');
    }
  }
  if (b.idade_fertil) {
    if (!b.beta_hcg || !b.beta_hcg_em) pend.push('mulher em idade fértil: informe o beta-hCG e a data da coleta');
    else { const idade = dias(b.beta_hcg_em, d); if (idade < 0 || idade > 3) pend.push('o beta-hCG deve ser colhido nos 3 dias antes da dose'); }
  }
  if (pend.length) throw new AppError(422, 'PREPARO_INCOMPLETO', `Preparo incompleto: ${pend.join('; ')}`, { pendencias: pend });
  const { rows: [dup] } = await db.query(`SELECT id FROM iodine_therapy_preps WHERE patient_id = $1 AND planned_on = $2`, [b.paciente_id, d]);
  if (dup) throw new AppError(409, 'PREPARO_EXISTENTE', 'O preparo desta data já foi conferido', { id: dup.id });
  const susp = b.metodo_tsh === 'suspensao_levotiroxina';
  const { rows: [r] } = await db.query(
    `INSERT INTO iodine_therapy_preps (tenant_id, patient_id, planned_on, diet_start, tsh_method, levothyroxine_stop, tsh_value, tsh_on, fertile, bhcg_on, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, b.paciente_id, d, b.dieta_inicio, b.metodo_tsh, susp ? b.levotiroxina_suspensa_em : null, susp ? b.tsh : null, susp ? b.tsh_em : null,
      b.idade_fertil, b.idade_fertil ? b.beta_hcg_em : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'iodine_therapy_prep', entityId: r.id, action: 'conferencia', diff: { ...b } });
  return { id: r.id as string, ...b, apto: true };
}

/** Gancho da dose de iodo-131 (ADR-265): com a regra ativa, exige o preparo conferido para a data. */
export async function exigirNaDose(db: Db, a: { patientId: string; data: string }) {
  const { rows: [r] } = await db.query(`SELECT 1 FROM iodine_prep_rules WHERE active`);
  if (!r) return;
  const { rows: [p] } = await db.query(`SELECT id FROM iodine_therapy_preps WHERE patient_id = $1 AND planned_on = $2`, [a.patientId, a.data]);
  if (!p) throw new AppError(422, 'PREPARO_IODOTERAPIA', `Sem o preparo da iodoterapia conferido para ${br(a.data)}`);
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof consultaSchema>) {
  const { rows } = await db.query(
    `SELECT t.*, t.planned_on::text AS prevista, t.diet_start::text AS dieta, p.name AS paciente
       FROM iodine_therapy_preps t JOIN patients p ON p.id = t.patient_id
      WHERE ($1::uuid IS NULL AND t.planned_on >= (now() AT TIME ZONE $2)::date - 30) OR t.patient_id = $1::uuid
      ORDER BY t.planned_on DESC LIMIT 200`, [q.paciente_id ?? null, ctx.timezone]);
  return { regra: await regra(db), itens: rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, data_prevista: r.prevista, dieta_inicio: r.dieta,
    metodo_tsh: r.tsh_method, tsh: r.tsh_value == null ? null : Number(r.tsh_value), idade_fertil: r.fertile, em: r.recorded_at, por: r.recorded_by })) };
}
