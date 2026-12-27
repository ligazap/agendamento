/**
 * Time-out diário da radioterapia (ADR-670).
 * Antes de cada fração (agendamento com radiotherapy_course_id), o técnico registra a checagem de
 * posicionamento na máquina. Conforme só com todos os itens ok; não-conforme exige observação.
 * A fração não pode ser marcada 'realizado' sem um time-out conforme (gate em appointments.changeStatus).
 * Um time-out por fração; pode ser refeito enquanto a fração não foi realizada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

export const CHECKLIST: [keyof typeof CAMPOS, string][] = [
  ['paciente', 'Paciente identificado (nome + 2º identificador)'],
  ['sitio', 'Região/alvo e lateralidade conferidos'],
  ['plano', 'Plano e número da fração conferidos'],
  ['posicionamento', 'Posicionamento, imobilização e acessórios'],
  ['imagem', 'Imagem de verificação (IGRT) adquirida/conferida'],
  ['dose', 'Dose da fração conferida no console'],
];
const CAMPOS = { paciente: 0, sitio: 0, plano: 0, posicionamento: 0, imagem: 0, dose: 0 };

export const timeoutSchema = z.object({
  paciente: z.boolean(), sitio: z.boolean(), plano: z.boolean(),
  posicionamento: z.boolean(), imagem: z.boolean(), dose: z.boolean(),
  observacao: z.string().trim().min(3).max(300).optional(),
}).refine((b) => (b.paciente && b.sitio && b.plano && b.posicionamento && b.imagem && b.dose) || b.observacao,
  { message: 'time-out não conforme exige observação', path: ['observacao'] });

const PENDENTE = ['agendado', 'confirmado', 'em_atendimento'];

async function fracao(db: Db, appointmentId: string) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.status, a.radiotherapy_course_id AS course_id, a.fraction_number AS fracao, p.name AS paciente, p.medical_record AS prontuario
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [appointmentId]);
  if (!a) throw notFound('Fração');
  if (!a.course_id) throw new AppError(422, 'NAO_E_RADIOTERAPIA', 'Este agendamento não é uma fração de radioterapia');
  return a;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof timeoutSchema>) {
  const a = await fracao(db, appointmentId);
  if (!PENDENTE.includes(a.status))
    throw new AppError(409, 'FRACAO_ENCERRADA', 'A fração já foi realizada ou cancelada: o time-out não pode mais ser alterado');
  const conforme = b.paciente && b.sitio && b.plano && b.posicionamento && b.imagem && b.dose;
  await db.query(
    `INSERT INTO radiotherapy_timeouts (tenant_id, appointment_id, course_id, patient_ok, site_ok, plan_ok, setup_ok, imaging_ok, dose_ok, conforme, note, performed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (tenant_id, appointment_id) DO UPDATE SET
       patient_ok = EXCLUDED.patient_ok, site_ok = EXCLUDED.site_ok, plan_ok = EXCLUDED.plan_ok, setup_ok = EXCLUDED.setup_ok,
       imaging_ok = EXCLUDED.imaging_ok, dose_ok = EXCLUDED.dose_ok, conforme = EXCLUDED.conforme, note = EXCLUDED.note,
       performed_by = EXCLUDED.performed_by, performed_at = now()`,
    [ctx.tenantId, appointmentId, a.course_id, b.paciente, b.sitio, b.plano, b.posicionamento, b.imagem, b.dose, conforme, b.observacao ?? null, `${ctx.actorName} (${ctx.role})`]);
  await audit(db, ctx, { entity: 'radiotherapy_timeout', entityId: appointmentId, action: 'registro',
    diff: { fracao: a.fracao, conforme, observacao: b.observacao ?? null } });
  return verPorFracao(db, appointmentId);
}

export async function verPorFracao(db: Db, appointmentId: string) {
  const a = await fracao(db, appointmentId);
  const { rows: [t] } = await db.query(
    `SELECT patient_ok, site_ok, plan_ok, setup_ok, imaging_ok, dose_ok, conforme, note, performed_by, performed_at
       FROM radiotherapy_timeouts WHERE appointment_id = $1`, [appointmentId]);
  return {
    fracao: a.fracao, paciente: { nome: a.paciente, prontuario: a.prontuario }, status_fracao: a.status,
    time_out: t ? {
      paciente: t.patient_ok, sitio: t.site_ok, plano: t.plan_ok, posicionamento: t.setup_ok, imagem: t.imaging_ok, dose: t.dose_ok,
      conforme: t.conforme, observacao: t.note, registrado_por: t.performed_by, registrado_em: t.performed_at,
    } : null,
  };
}

/** Gate: fração de radioterapia só vira 'realizado' com um time-out conforme. */
export async function exigirAntesDaSessao(db: Db, appointmentId: string) {
  const { rows: [a] } = await db.query(
    `SELECT radiotherapy_course_id AS course_id FROM appointments WHERE id = $1`, [appointmentId]);
  if (!a?.course_id) return;   // não é fração de radioterapia
  const { rows: [t] } = await db.query(
    `SELECT conforme FROM radiotherapy_timeouts WHERE appointment_id = $1`, [appointmentId]);
  if (!t) throw new AppError(422, 'TIMEOUT_RADIOTERAPIA_PENDENTE', 'Registre o time-out de posicionamento antes de concluir a sessão de radioterapia.');
  if (!t.conforme) throw new AppError(422, 'TIMEOUT_RADIOTERAPIA_NAO_CONFORME', 'O time-out está não conforme: resolva as pendências e registre um time-out conforme antes de concluir a sessão.');
}
