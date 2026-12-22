/**
 * Nutrição parenteral (ADR-330).
 *  - Prescrição do dia (recepção, admin, registrando a do médico): via (central ou periférica), peso, volume,
 *    glicose, aminoácidos e lipídeos (g), horas de infusão (12–24) e a osmolaridade. Uma por paciente e dia.
 *    O serviço calcula as calorias (3,4 / 4 / 9 kcal/g) e a taxa de infusão de glicose (TIG, mg/kg/min):
 *      periférica acima de 900 mOsm/L → 422 OSMOLARIDADE_PERIFERICA; TIG acima de 7 → 422 TIG_ALTA; acima de 5, aviso.
 *  - Validação farmacêutica (farmácia) uma vez, por quem não registrou (o banco confere); sem ela a bolsa não é liberada.
 *  - Glicemia capilar durante a infusão: acima de 180 ou abaixo de 70 mg/dL gera alerta. Só inserção.
 *  - Painel do dia: prescrições, validação pendente e a última glicemia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const OSM_PERIFERICA = 900;
export const TIG_MAX = 7;
export const TIG_AVISO = 5;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export const prescricaoSchema = z.object({ paciente_id: z.string().uuid(), via: z.enum(['central', 'periferica']), peso_kg: z.number().min(1).max(300), volume_ml: z.number().int().min(100).max(4000),
  glicose_g: z.number().min(0).max(1000), aminoacidos_g: z.number().min(0).max(300), lipideos_g: z.number().min(0).max(200), horas: z.number().int().min(12).max(24),
  osmolaridade: z.number().int().min(200).max(3000), prescrito_por: z.string().trim().min(3).max(120), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const glicemiaSchema = z.object({ glicemia: z.number().int().min(10).max(900) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export const tig = (glicoseG: number, pesoKg: number, horas: number) => Math.round(((glicoseG * 1000) / (pesoKg * horas * 60)) * 10) / 10;

export async function prescrever(db: Db, ctx: Ctx, b: z.infer<typeof prescricaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const dia = b.data ?? hoje(ctx);
  if (dia < hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A prescrição é do dia de hoje ou de amanhã');
  if (b.via === 'periferica' && b.osmolaridade > OSM_PERIFERICA) throw new AppError(422, 'OSMOLARIDADE_PERIFERICA', `Via periférica aceita até ${OSM_PERIFERICA} mOsm/L: use acesso central`);
  const t = tig(b.glicose_g, b.peso_kg, b.horas);
  if (t > TIG_MAX) throw new AppError(422, 'TIG_ALTA', `Taxa de infusão de glicose de ${t.toLocaleString('pt-BR')} mg/kg/min (máximo ${TIG_MAX})`);
  const kcal = Math.round(b.glicose_g * 3.4 + b.aminoacidos_g * 4 + b.lipideos_g * 9);
  const { rows: [dup] } = await db.query(`SELECT id FROM parenteral_orders WHERE patient_id = $1 AND infusion_on = $2`, [b.paciente_id, dia]);
  if (dup) throw new AppError(409, 'PRESCRICAO_DO_DIA', 'Já existe a prescrição de parenteral deste dia', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO parenteral_orders (tenant_id, patient_id, route, weight_kg, volume_ml, glucose_g, amino_g, lipid_g, infusion_hours, osmolarity, kcal, gir, prescriber, infusion_on, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.via, b.peso_kg, b.volume_ml, b.glicose_g, b.aminoacidos_g, b.lipideos_g, b.horas, b.osmolaridade, kcal, t, b.prescrito_por, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'parenteral_order', entityId: r.id, action: 'prescricao', diff: { ...b, data: dia, kcal, tig: t } });
  return { id: r.id as string, ...b, data: dia, kcal, kcal_kg: Math.round((kcal / b.peso_kg) * 10) / 10, tig: t, aviso: t > TIG_AVISO ? `TIG acima de ${TIG_AVISO} mg/kg/min: monitore a glicemia` : null };
}

export async function validar(db: Db, ctx: Ctx, id: string) {
  const { rows: [o] } = await db.query(`SELECT id, created_by, validated_at FROM parenteral_orders WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw notFound('Prescrição de parenteral');
  if (o.validated_at) throw new AppError(409, 'PRESCRICAO_VALIDADA', 'A prescrição já foi validada');
  if (o.created_by === ator(ctx)) throw new AppError(422, 'VALIDACAO_PROPRIA', 'A validação é feita por outro profissional');
  await db.query(`UPDATE parenteral_orders SET validated_by = $2, validated_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'parenteral_order', entityId: id, action: 'validacao' });
  return { id, validada: true };
}

export async function glicemia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof glicemiaSchema>) {
  const { rows: [o] } = await db.query(`SELECT id, validated_at FROM parenteral_orders WHERE id = $1`, [id]);
  if (!o) throw notFound('Prescrição de parenteral');
  if (!o.validated_at) throw new AppError(422, 'PRESCRICAO_NAO_VALIDADA', 'Bolsa não liberada: falta a validação farmacêutica');
  const { rows: [r] } = await db.query(`INSERT INTO parenteral_glucose (tenant_id, order_id, glucose_mgdl, recorded_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, id, b.glicemia, ator(ctx)]);
  const alerta = b.glicemia > 180 ? 'Hiperglicemia: comunique o médico (ajuste da glicose ou insulina)' : b.glicemia < 70 ? 'Hipoglicemia: trate e comunique o médico' : null;
  await audit(db, ctx, { entity: 'parenteral_glucose', entityId: r.id, action: alerta ? 'glicemia_alterada' : 'glicemia', diff: { prescricao: id, ...b } });
  return { id: r.id as string, prescricao_id: id, ...b, alerta };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? hoje(ctx);
  const { rows } = await db.query(
    `SELECT o.*, p.name AS paciente, g.glucose_mgdl, g.recorded_at AS glicemia_em
       FROM parenteral_orders o JOIN patients p ON p.id = o.patient_id
       LEFT JOIN LATERAL (SELECT * FROM parenteral_glucose x WHERE x.order_id = o.id ORDER BY x.recorded_at DESC LIMIT 1) g ON true
      WHERE o.infusion_on = $1 ORDER BY p.name LIMIT 300`, [dia]);
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, via: r.route, volume_ml: r.volume_ml, kcal: r.kcal, kcal_kg: Math.round((r.kcal / Number(r.weight_kg)) * 10) / 10,
    tig: Number(r.gir), horas: r.infusion_hours, osmolaridade: r.osmolarity, prescrito_por: r.prescriber, validada: !!r.validated_at, validada_por: r.validated_by,
    ultima_glicemia: r.glucose_mgdl == null ? null : { valor: r.glucose_mgdl, em: r.glicemia_em, alterada: r.glucose_mgdl > 180 || r.glucose_mgdl < 70 } }));
  return { data: dia, resumo: { prescricoes: itens.length, a_validar: itens.filter((i) => !i.validada).length, glicemia_alterada: itens.filter((i) => i.ultima_glicemia?.alterada).length }, itens };
}
