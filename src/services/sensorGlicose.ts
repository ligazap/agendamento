/**
 * Sensor de glicose e bomba de insulina (ADR-259).
 *  - A equipe marca o paciente que usa sensor contínuo de glicose, bomba de insulina ou os dois; um ativo por paciente;
 *    só desativado.
 *  - Ressonância, tomografia e PET-CT: aviso na marcação para retirar o dispositivo (e trazer o reserva) e, no check-in,
 *    422 SENSOR_GLICOSE_PENDENTE até a equipe registrar a conferência (retirado, não usa hoje ou mantido com liberação
 *    médica; na ressonância, mantido não vale). Uma por exame, só inserção.
 *  - Painel do dia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADES = ['ressonancia', 'tomografia', 'pet_ct'];
const DISPOSITIVOS: Record<string, string> = { sensor: 'sensor de glicose', bomba: 'bomba de insulina', sensor_bomba: 'sensor de glicose e bomba de insulina' };
export const SITUACOES: Record<string, string> = { retirado: 'Retirado', nao_usa_hoje: 'Não usa hoje', mantido_liberado: 'Mantido com liberação médica' };

export const marcarSchema = z.object({ paciente_id: z.string().uuid(), dispositivo: z.enum(['sensor', 'bomba', 'sensor_bomba']) }).strict();
export const conferenciaSchema = z.object({
  situacao: z.enum(['retirado', 'nao_usa_hoje', 'mantido_liberado']),
  medico: z.string().trim().min(3).max(120).optional(),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict().refine((b) => b.situacao !== 'mantido_liberado' || !!b.medico, { message: 'Mantido exige o médico que liberou', path: ['medico'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function pacientes(db: Db) {
  const { rows } = await db.query(
    `SELECT d.*, p.name, p.medical_record FROM patient_glucose_devices d JOIN patients p ON p.id = d.patient_id WHERE d.active ORDER BY p.name LIMIT 300`);
  return { itens: rows.map((d: any) => ({ id: d.id, paciente: { id: d.patient_id, nome: d.name, prontuario: d.medical_record }, dispositivo: d.device,
    criado: { em: d.created_at, por: d.created_by } })) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM patient_glucose_devices WHERE patient_id = $1 AND active`, [b.paciente_id]);
  if (dup) throw new AppError(409, 'SENSOR_EXISTENTE', 'O paciente já está marcado: desmarque antes de mudar o dispositivo', { id: dup.id });
  const { rows: [d] } = await db.query(`INSERT INTO patient_glucose_devices (tenant_id, patient_id, device, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.dispositivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_glucose_device', entityId: d.id, action: 'criacao', diff: b });
  return { id: d.id as string, ...b, ativo: true };
}

export async function desmarcar(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(`SELECT id, active FROM patient_glucose_devices WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Sensor de glicose');
  if (!d.active) return { id, ativo: false, ja_desmarcado: true };
  await db.query(`UPDATE patient_glucose_devices SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_glucose_device', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null }) {
  if (!a.modalidade || !MODALIDADES.includes(a.modalidade)) return null;
  const { rows: [d] } = await db.query(`SELECT device FROM patient_glucose_devices WHERE patient_id = $1 AND active`, [a.patientId]);
  if (!d) return null;
  return `Dispositivo de glicose (${DISPOSITIVOS[d.device]}): retire antes do exame e traga um reserva; a bomba de insulina só com a orientação do endocrinologista. O check-in pede a conferência.`;
}

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.patient_id, pr.exam_modality, d.device,
            (SELECT jsonb_build_object('situacao', k.outcome, 'medico', k.physician, 'por', k.recorded_by, 'em', k.recorded_at) FROM glucose_device_checks k WHERE k.appointment_id = a.id) AS conferencia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN patient_glucose_devices d ON d.patient_id = a.patient_id AND d.active WHERE a.id = $1`, [appointmentId]);
  return r;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferenciaSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (!e.device || !MODALIDADES.includes(e.exam_modality)) throw new AppError(422, 'SENSOR_NAO_EXIGIDO', 'Este exame não pede a conferência do dispositivo de glicose');
  if (e.conferencia) throw new AppError(409, 'SENSOR_JA_CONFERIDO', 'O dispositivo deste exame já foi conferido', { conferencia: e.conferencia });
  if (e.exam_modality === 'ressonancia' && b.situacao === 'mantido_liberado')
    throw new AppError(422, 'SENSOR_NA_RM', 'Na ressonância o sensor e a bomba sempre saem antes do exame');
  const { rows: [k] } = await db.query(
    `INSERT INTO glucose_device_checks (tenant_id, appointment_id, patient_id, outcome, physician, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, e.patient_id, b.situacao, b.medico ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'glucose_device_check', entityId: k.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  return { id: k.id as string, agendamento_id: appointmentId, ...b, situacao_nome: SITUACOES[b.situacao] };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e?.device || !MODALIDADES.includes(e.exam_modality) || e.conferencia) return;
  throw new AppError(422, 'SENSOR_GLICOSE_PENDENTE', `O paciente usa ${DISPOSITIVOS[e.device]}: registre a conferência (retirado, não usa hoje ou mantido com liberação) antes do check-in`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, d.device,
            (SELECT jsonb_build_object('situacao', k.outcome, 'medico', k.physician, 'por', k.recorded_by, 'em', k.recorded_at) FROM glucose_device_checks k WHERE k.appointment_id = a.id) AS conferencia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = ANY($3::text[])
       JOIN patient_glucose_devices d ON d.patient_id = a.patient_id AND d.active JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADES]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, dispositivo: r.device,
    conferencia: r.conferencia ? { ...r.conferencia, nome: SITUACOES[r.conferencia.situacao] } : null }));
  return { data: dia, resumo: { exames: itens.length, sem_conferencia: itens.filter((i) => !i.conferencia).length }, itens };
}
