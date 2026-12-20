/**
 * Peso máximo do equipamento (ADR-231).
 *  - O admin registra o limite de peso da mesa de cada equipamento (tomógrafo, ressonância, PET-CT…); sem limite, nada muda.
 *  - O peso do paciente é o mais recente entre o informado na recepção (patients_data.weight_kg), a avaliação nutricional,
 *    a prescrição de quimioterapia e os sinais vitais da enfermagem.
 *  - A busca não oferece o equipamento cujo limite fica abaixo do peso do paciente, e a marcação recusa
 *    (PESO_ACIMA_DO_EQUIPAMENTO). Sem peso conhecido, a marcação segue e avisa.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

export const limiteSchema = z.object({ peso_max_kg: z.number().min(30).max(400).nullable() }).strict();
export const pesoSchema = z.object({ peso_kg: z.number().min(2).max(350) }).strict();

/** O peso mais recente do paciente (parâmetro SQL `p`), com a data e a fonte. */
const PESOS = (p: string) => `(
  SELECT weight_kg AS peso, weight_recorded_at AS em, 'informado' AS fonte FROM patients_data WHERE id = ${p} AND weight_kg IS NOT NULL
  UNION ALL SELECT weight_kg, assessed_at, 'nutricao' FROM nutrition_assessments WHERE patient_id = ${p}
  UNION ALL SELECT weight_kg, created_at, 'quimioterapia' FROM chemo_prescriptions WHERE patient_id = ${p}
  UNION ALL SELECT weight_kg, measured_at, 'enfermagem' FROM vital_signs WHERE patient_id = ${p} AND weight_kg IS NOT NULL
  UNION ALL SELECT weight_kg, measured_at, 'pet_ct' FROM pet_weight_measurements WHERE patient_id = ${p})`;  // ADR-250
const PESO = (p: string) => `(SELECT x.peso FROM ${PESOS(p)} x ORDER BY x.em DESC NULLS LAST LIMIT 1)`;

/** Condição da busca de horários, para o filtro único (filtroBusca). Usa c(equipment_id) e $3 (paciente ou nulo). */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND c.equipment_id IS NOT NULL
   AND (SELECT e.max_weight_kg FROM equipments e WHERE e.id = c.equipment_id) < ${PESO('$3::uuid')})`;

export async function pesoDo(db: Db, patientId: string) {
  const { rows: [r] } = await db.query(`SELECT x.peso, x.em, x.fonte FROM ${PESOS('$1::uuid')} x ORDER BY x.em DESC NULLS LAST LIMIT 1`, [patientId]);
  return r ? { peso_kg: Number(r.peso), em: r.em, fonte: r.fonte as string } : null;
}

/** Na marcação: recusa o equipamento abaixo do peso; sem peso conhecido, devolve um aviso. */
export async function verificar(db: Db, a: { patientId: string; equipmentId: string | null }) {
  if (!a.equipmentId) return null;
  const { rows: [e] } = await db.query(`SELECT name, max_weight_kg FROM equipments WHERE id = $1`, [a.equipmentId]);
  if (!e?.max_weight_kg) return null;
  const p = await pesoDo(db, a.patientId);
  if (!p) return `${e.name} suporta até ${Number(e.max_weight_kg)} kg: confirme o peso do paciente.`;
  if (p.peso_kg > Number(e.max_weight_kg))
    throw new AppError(422, 'PESO_ACIMA_DO_EQUIPAMENTO', `${e.name} suporta até ${Number(e.max_weight_kg)} kg; o paciente pesa ${p.peso_kg} kg. Escolha outro equipamento ou outro serviço.`,
      { limite_kg: Number(e.max_weight_kg), peso_kg: p.peso_kg, fonte: p.fonte });
  return null;
}

export async function equipamentos(db: Db) {
  const { rows } = await db.query(
    `SELECT e.id, e.name, e.modality, e.max_weight_kg, r.name AS sala FROM equipments e JOIN rooms r ON r.id = e.room_id
      WHERE e.active ORDER BY e.modality, e.name LIMIT 200`);
  return { itens: rows.map((e: any) => ({ id: e.id, nome: e.name, modalidade: e.modality, sala: e.sala,
    peso_max_kg: e.max_weight_kg != null ? Number(e.max_weight_kg) : null })) };
}

export async function definirLimite(db: Db, ctx: Ctx, id: string, b: z.infer<typeof limiteSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, name, max_weight_kg FROM equipments WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Equipamento');
  await db.query(`UPDATE equipments SET max_weight_kg = $2 WHERE id = $1`, [id, b.peso_max_kg]);
  await audit(db, ctx, { entity: 'equipment', entityId: id, action: 'limite_peso',
    diff: { de: e.max_weight_kg != null ? Number(e.max_weight_kg) : null, para: b.peso_max_kg } });
  return { id, nome: e.name, peso_max_kg: b.peso_max_kg };
}

export async function registrarPeso(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof pesoSchema>) {
  const { rowCount } = await db.query(`UPDATE patients_data SET weight_kg = $2, weight_recorded_at = now() WHERE id = $1`, [patientId, b.peso_kg]);
  if (!rowCount) throw notFound('Paciente');
  await audit(db, ctx, { entity: 'patient', entityId: patientId, action: 'peso', diff: { peso_kg: b.peso_kg } });
  return { paciente_id: patientId, peso: await pesoDo(db, patientId) };
}
