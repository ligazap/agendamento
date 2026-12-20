/**
 * Claustrofobia na RM (ADR-248).
 *  - O questionário de segurança da ressonância (ADR-229) já pergunta a claustrofobia, mas só virava aviso. Com a
 *    configuração ativa (antecedência do ansiolítico, 15 a 120 min; uma ativa, só desativada):
 *  - Marcação de RM para quem já relatou claustrofobia em RM anterior: aviso para combinar a conduta.
 *  - Check-in da RM com claustrofobia no questionário: 422 CLAUSTROFOBIA_PENDENTE até a equipe registrar a conduta
 *    (ansiolítico ou sedação com o médico; RM aberta; acompanhante; sem conduta) — uma vez por exame, só inserção.
 *    No ansiolítico, a resposta traz a orientação (tomar N min antes, vir acompanhado, não dirigir).
 *  - Painel do dia: as RM com claustrofobia e a conduta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADE = 'ressonancia';
export const CONDUTAS: Record<string, string> = {
  ansiolitico: 'Ansiolítico antes do exame', sedacao: 'Sedação com anestesista', rm_aberta: 'Ressonância aberta (outro serviço)',
  acompanhante: 'Acompanhante na sala', sem_conduta: 'Sem conduta (paciente prefere tentar)',
};

export const configSchema = z.object({ minutos_ansiolitico: z.number().int().min(15).max(120) }).strict();
export const condutaSchema = z.object({
  conduta: z.enum(['ansiolitico', 'sedacao', 'rm_aberta', 'acompanhante', 'sem_conduta']),
  medico: z.string().trim().min(3).max(120).optional(),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict().refine((b) => !['ansiolitico', 'sedacao'].includes(b.conduta) || !!b.medico, { message: 'Ansiolítico e sedação exigem o médico', path: ['medico'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, anxiolytic_minutes FROM claustrophobia_settings WHERE active LIMIT 1`);
  return c as { id: string; anxiolytic_minutes: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM claustrophobia_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, minutos_ansiolitico: c.anxiolytic_minutes, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO claustrophobia_settings (tenant_id, anxiolytic_minutes, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.minutos_ansiolitico, ator(ctx)]);
  await audit(db, ctx, { entity: 'claustrophobia_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM claustrophobia_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da claustrofobia');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE claustrophobia_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'claustrophobia_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT): aviso para quem relatou claustrofobia numa RM anterior. */
export async function aoMarcar(db: Db, a: { appointmentId: string; patientId: string; modalidade: string | null }) {
  if (a.modalidade !== MODALIDADE || !(await config(db))) return null;
  const { rows: [r] } = await db.query(
    `SELECT s.answered_at, (SELECT k.plan FROM claustrophobia_plans k WHERE k.patient_id = s.patient_id ORDER BY k.recorded_at DESC LIMIT 1) AS ultima
       FROM mri_safety_screenings s WHERE s.patient_id = $1 AND s.appointment_id <> $2 AND (s.answers->>'claustrofobia')::boolean
      ORDER BY s.answered_at DESC NULLS LAST LIMIT 1`, [a.patientId, a.appointmentId]);
  if (!r) return null;
  return `Claustrofobia relatada em ressonância anterior${r.ultima ? ` (última conduta: ${CONDUTAS[r.ultima].toLowerCase()})` : ''}: combine a conduta antes do exame; o check-in pede o registro.`;
}

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.patient_id, pr.exam_modality, (s.answers->>'claustrofobia')::boolean AS claustrofobia,
            (SELECT jsonb_build_object('conduta', k.plan, 'medico', k.physician, 'por', k.recorded_by, 'em', k.recorded_at) FROM claustrophobia_plans k WHERE k.appointment_id = a.id) AS conduta
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN mri_safety_screenings s ON s.appointment_id = a.id WHERE a.id = $1`, [appointmentId]);
  return r;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof condutaSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const cfg = await config(db);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (!cfg || e.exam_modality !== MODALIDADE || !e.claustrofobia) throw new AppError(422, 'CLAUSTROFOBIA_NAO_EXIGIDA', 'O questionário desta ressonância não relata claustrofobia');
  if (e.conduta) throw new AppError(409, 'CLAUSTROFOBIA_JA_REGISTRADA', 'A conduta da claustrofobia deste exame já foi registrada', { conduta: e.conduta });
  const { rows: [k] } = await db.query(
    `INSERT INTO claustrophobia_plans (tenant_id, appointment_id, patient_id, plan, physician, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, e.patient_id, b.conduta, b.medico ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'claustrophobia_plan', entityId: k.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  const orientacao = b.conduta === 'ansiolitico'
    ? `Tome o ansiolítico prescrito ${cfg.anxiolytic_minutes} min antes do exame; venha acompanhado e não dirija depois.` : null;
  return { id: k.id as string, agendamento_id: appointmentId, conduta: b.conduta, conduta_nome: CONDUTAS[b.conduta], orientacao };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  if (!(await config(db))) return;
  const e = await estado(db, appointmentId);
  if (!e || e.exam_modality !== MODALIDADE || !e.claustrofobia || e.conduta) return;
  throw new AppError(422, 'CLAUSTROFOBIA_PENDENTE', 'O paciente relatou claustrofobia: registre a conduta (ansiolítico, sedação, RM aberta, acompanhante ou nenhuma) antes do check-in');
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, minutos_ansiolitico: null, resumo: { exames: 0, sem_conduta: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            (SELECT jsonb_build_object('conduta', k.plan, 'medico', k.physician, 'por', k.recorded_by, 'em', k.recorded_at) FROM claustrophobia_plans k WHERE k.appointment_id = a.id) AS conduta
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $3
       JOIN mri_safety_screenings s ON s.appointment_id = a.id AND (s.answers->>'claustrofobia')::boolean JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADE]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, conduta: r.conduta ? { ...r.conduta, nome: CONDUTAS[r.conduta.conduta] } : null }));
  return { data: dia, minutos_ansiolitico: cfg.anxiolytic_minutes, resumo: { exames: itens.length, sem_conduta: itens.filter((i) => !i.conduta).length }, itens };
}
