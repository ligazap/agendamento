/**
 * Dose do contraste (ADR-256).
 *  - Configuração (admin): mL/kg e teto em mL do contraste iodado e do gadolínio; uma ativa, só desativada.
 *  - No exame com contraste (em atendimento ou realizado), a equipe registra o peso e o volume aplicado; a dose
 *    recomendada é o menor entre peso × mL/kg e o teto. Acima dela, só com a justificativa. Uma vez por exame, só inserção.
 *  - Painel do dia: os exames com contraste, a dose registrada e as que passaram da recomendação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { pesoDo } from './pesoEquipamento.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const TIPO = `(CASE WHEN pr.exam_modality = 'ressonancia' THEN 'gadolinio' ELSE 'iodado' END)`;

export const configSchema = z.object({
  iodado_ml_kg: z.number().min(0.5).max(3), iodado_max_ml: z.number().int().min(30).max(200),
  gadolinio_ml_kg: z.number().min(0.05).max(0.5), gadolinio_max_ml: z.number().int().min(5).max(40),
}).strict();
export const doseSchema = z.object({
  peso_kg: z.number().min(2).max(350), volume_ml: z.number().min(1).max(500),
  justificativa: z.string().trim().min(5).max(500).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

type Cfg = { id: string; iodinated_ml_kg: string; iodinated_max_ml: number; gadolinium_ml_kg: string; gadolinium_max_ml: number };
async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM contrast_dose_settings WHERE active LIMIT 1`);
  return c as Cfg | undefined;
}
const fmt = (c: any) => ({ id: c.id, ativa: c.active, iodado_ml_kg: Number(c.iodinated_ml_kg), iodado_max_ml: c.iodinated_max_ml,
  gadolinio_ml_kg: Number(c.gadolinium_ml_kg), gadolinio_max_ml: c.gadolinium_max_ml, criada: { em: c.created_at, por: c.created_by } });
/** Dose recomendada (mL, uma casa). */
export function recomendada(cfg: Cfg, tipo: string, peso: number) {
  const [mlkg, teto] = tipo === 'gadolinio' ? [Number(cfg.gadolinium_ml_kg), cfg.gadolinium_max_ml] : [Number(cfg.iodinated_ml_kg), cfg.iodinated_max_ml];
  return Math.round(Math.min(peso * mlkg, teto) * 10) / 10;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM contrast_dose_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map(fmt) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO contrast_dose_settings (tenant_id, iodinated_ml_kg, iodinated_max_ml, gadolinium_ml_kg, gadolinium_max_ml, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [ctx.tenantId, b.iodado_ml_kg, b.iodado_max_ml, b.gadolinio_ml_kg, b.gadolinio_max_ml, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_dose_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM contrast_dose_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da dose do contraste');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE contrast_dose_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_dose_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.patient_id, a.status::text AS status, pp.requires_contrast, ${TIPO} AS tipo,
            (SELECT jsonb_build_object('id', d.id, 'peso_kg', d.weight_kg, 'volume_ml', d.volume_ml, 'recomendada_ml', d.recommended_ml, 'acima', d.above,
                    'justificativa', d.justification, 'por', d.recorded_by, 'em', d.recorded_at) FROM contrast_doses d WHERE d.appointment_id = a.id) AS dose
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id WHERE a.id = $1`, [appointmentId]);
  return r;
}

export async function consultar(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  const cfg = await config(db);
  const peso = e.requires_contrast ? await pesoDo(db, e.patient_id) : null;
  return { agendamento_id: appointmentId, contraste: e.requires_contrast ? e.tipo : null, configurada: !!cfg, peso,
    recomendada_ml: cfg && peso && e.requires_contrast ? recomendada(cfg, e.tipo, peso.peso_kg) : null, dose: e.dose };
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof doseSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (!e.requires_contrast) throw new AppError(422, 'DOSE_NAO_EXIGIDA', 'Este exame não usa contraste');
  const cfg = await config(db);
  if (!cfg) throw new AppError(422, 'DOSE_NAO_CONFIGURADA', 'Configure a dose do contraste antes de registrar');
  if (!['em_atendimento', 'realizado'].includes(e.status)) throw new AppError(422, 'DOSE_FORA_DO_EXAME', 'A dose é registrada no exame (em atendimento ou realizado)');
  if (e.dose) throw new AppError(409, 'DOSE_JA_REGISTRADA', 'A dose deste exame já foi registrada', { dose: e.dose });
  const rec = recomendada(cfg, e.tipo, b.peso_kg);
  const acima = b.volume_ml > rec;
  if (acima && !b.justificativa)
    throw new AppError(422, 'DOSE_ACIMA_SEM_JUSTIFICATIVA', `O volume passa da dose recomendada (${String(rec).replace('.', ',')} mL): informe a justificativa`, { recomendada_ml: rec });
  const { rows: [d] } = await db.query(
    `INSERT INTO contrast_doses (tenant_id, appointment_id, patient_id, contrast, weight_kg, volume_ml, recommended_ml, above, justification, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, appointmentId, e.patient_id, e.tipo, b.peso_kg, b.volume_ml, rec, acima, b.justificativa ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_dose', entityId: d.id, action: 'registro', reason: b.justificativa, diff: { agendamento_id: appointmentId, ...b, recomendada_ml: rec } });
  return { id: d.id as string, agendamento_id: appointmentId, contraste: e.tipo, ...b, recomendada_ml: rec, acima };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, ${TIPO} AS tipo,
            d.weight_kg, d.volume_ml, d.recommended_ml, d.above, d.justification
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id AND pp.requires_contrast
       JOIN patients p ON p.id = a.patient_id LEFT JOIN contrast_doses d ON d.appointment_id = a.id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, contraste: r.tipo,
    paciente: { nome: r.name, prontuario: r.medical_record },
    dose: r.volume_ml == null ? null : { peso_kg: Number(r.weight_kg), volume_ml: Number(r.volume_ml), recomendada_ml: Number(r.recommended_ml), acima: r.above, justificativa: r.justification } }));
  return { data: dia, configuracao: cfg ? fmt(cfg) : null,
    resumo: { exames: itens.length, sem_dose: itens.filter((i) => !i.dose && ['em_atendimento', 'realizado'].includes(i.status)).length, acima: itens.filter((i) => i.dose?.acima).length }, itens };
}
