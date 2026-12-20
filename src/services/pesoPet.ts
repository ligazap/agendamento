/**
 * Peso no dia do PET-CT (ADR-250).
 *  - A dose do radiofármaco e o SUV do laudo dependem do peso e da altura do dia. Com a configuração ativa (variação
 *    que alerta, 3% a 30%; uma ativa, só desativada), o check-in do PET-CT exige a medida: 422 PESO_PET_PENDENTE.
 *  - Medida (equipe), uma vez por exame, só inserção: peso e altura; guarda o peso conhecido antes (ADR-231) e a
 *    variação; devolve o IMC e o alerta quando a variação passa do limite. A medida vira o peso mais recente do
 *    paciente para o limite da mesa (ADR-231).
 *  - Painel do dia: os PET-CT, a medida e os alertas.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { pesoDo } from './pesoEquipamento.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADE = 'pet_ct';
const um = (n: number) => Math.round(n * 10) / 10;

export const configSchema = z.object({ variacao_max_pct: z.number().int().min(3).max(30) }).strict();
export const medidaSchema = z.object({ peso_kg: z.number().min(2).max(350), altura_cm: z.number().min(40).max(250) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, max_variation_pct FROM pet_weight_settings WHERE active LIMIT 1`);
  return c as { id: string; max_variation_pct: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM pet_weight_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, variacao_max_pct: c.max_variation_pct, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO pet_weight_settings (tenant_id, max_variation_pct, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.variacao_max_pct, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_weight_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM pet_weight_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do peso do PET-CT');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE pet_weight_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_weight_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.patient_id, a.status::text AS status, pr.exam_modality, m.id AS medida_id
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN pet_weight_measurements m ON m.appointment_id = a.id WHERE a.id = $1`, [appointmentId]);
  return r;
}

export async function medir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof medidaSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const cfg = await config(db);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (!cfg || e.exam_modality !== MODALIDADE) throw new AppError(422, 'PESO_NAO_EXIGIDO', 'Este exame não exige o peso do dia');
  if (e.medida_id) throw new AppError(409, 'PESO_JA_MEDIDO', 'O peso deste exame já foi medido', { id: e.medida_id });
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(e.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${e.status}`);
  const antes = await pesoDo(db, e.patient_id);
  const variacao = antes ? um(((b.peso_kg - antes.peso_kg) / antes.peso_kg) * 100) : null;
  const { rows: [m] } = await db.query(
    `INSERT INTO pet_weight_measurements (tenant_id, appointment_id, patient_id, weight_kg, height_cm, previous_kg, variation_pct, measured_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, appointmentId, e.patient_id, b.peso_kg, b.altura_cm, antes?.peso_kg ?? null, variacao, ator(ctx)]);
  const alerta = variacao !== null && Math.abs(variacao) > cfg.max_variation_pct;
  await audit(db, ctx, { entity: 'pet_weight_measurement', entityId: m.id, action: 'medida', diff: { agendamento_id: appointmentId, ...b, variacao_pct: variacao } });
  return { id: m.id as string, agendamento_id: appointmentId, peso_kg: b.peso_kg, altura_cm: b.altura_cm, imc: um(b.peso_kg / (b.altura_cm / 100) ** 2),
    peso_anterior: antes ? { peso_kg: antes.peso_kg, em: antes.em, fonte: antes.fonte } : null, variacao_pct: variacao, alerta,
    mensagem: alerta ? `Peso ${variacao! > 0 ? 'subiu' : 'caiu'} ${Math.abs(variacao!)}% desde ${antes!.fonte}: avise o médico nuclear (dose e SUV).` : null };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  if (!(await config(db))) return;
  const e = await estado(db, appointmentId);
  if (!e || e.exam_modality !== MODALIDADE || e.medida_id) return;
  throw new AppError(422, 'PESO_PET_PENDENTE', 'Meça o peso e a altura do dia antes do check-in do PET-CT (dose do radiofármaco e SUV)');
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, variacao_max_pct: null, resumo: { exames: 0, sem_medida: 0, alertas: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            m.weight_kg, m.height_cm, m.previous_kg, m.variation_pct, m.measured_by, m.measured_at
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $3 JOIN patients p ON p.id = a.patient_id
       LEFT JOIN pet_weight_measurements m ON m.appointment_id = a.id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADE]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record },
    medida: r.weight_kg === null ? null : { peso_kg: Number(r.weight_kg), altura_cm: Number(r.height_cm), imc: um(Number(r.weight_kg) / (Number(r.height_cm) / 100) ** 2),
      peso_anterior: r.previous_kg === null ? null : Number(r.previous_kg), variacao_pct: r.variation_pct === null ? null : Number(r.variation_pct),
      alerta: r.variation_pct !== null && Math.abs(Number(r.variation_pct)) > cfg.max_variation_pct, por: r.measured_by, em: r.measured_at } }));
  return { data: dia, variacao_max_pct: cfg.max_variation_pct, resumo: { exames: itens.length, sem_medida: itens.filter((i) => !i.medida).length,
    alertas: itens.filter((i) => i.medida?.alerta).length }, itens };
}
