/**
 * Glicemia antes do PET-CT (ADR-237).
 *  - O admin define o limite (mg/dL, 120 a 300; uma configuração ativa, só desativada). Sem configuração, a regra não vale.
 *  - Na marcação do PET-CT: aviso de que a glicemia capilar é medida na chegada (e, no diabético, a orientação do controle).
 *  - A equipe registra as medições do agendamento (só inserção; a última vale).
 *  - Check-in do PET-CT: sem medição → 422 GLICEMIA_PENDENTE; a última acima do limite → 422 GLICEMIA_ALTA, até a
 *    liberação médica (admin: médico e motivo, registrando a medição liberada; uma por exame, definitiva). Uma nova medição normal também libera.
 *  - Painel do dia: os PET-CT com a última glicemia e a situação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { DIABETES } from './jejumDiabetico.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADE = 'pet_ct';

export const configSchema = z.object({ max_mg_dl: z.number().int().min(120).max(300) }).strict();
export const medicaoSchema = z.object({ mg_dl: z.number().int().min(20).max(800) }).strict();
export const liberarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

async function limite(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, max_mg_dl FROM pet_glucose_settings WHERE active LIMIT 1`);
  return c as { id: string; max_mg_dl: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM pet_glucose_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, max_mg_dl: c.max_mg_dl,
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await limite(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO pet_glucose_settings (tenant_id, max_mg_dl, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.max_mg_dl, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_glucose_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM pet_glucose_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da glicemia do PET-CT');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE pet_glucose_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_glucose_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null }) {
  if (a.modalidade !== MODALIDADE) return null;
  const cfg = await limite(db);
  if (!cfg) return null;
  const { rows: [d] } = await db.query(`SELECT EXISTS (SELECT 1 FROM patient_problems pb WHERE pb.patient_id = $1 AND ${DIABETES}) AS diabetico`, [a.patientId]);
  return `Glicemia: medida na chegada do PET-CT; acima de ${cfg.max_mg_dl} mg/dL o exame só segue com a liberação médica.`
    + (d.diabetico ? ' Paciente diabético: siga a orientação do médico para o controle da glicose no dia do exame.' : '');
}

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.status::text AS status, pr.exam_modality,
            (SELECT jsonb_build_object('id', g.id, 'mg_dl', g.mg_dl, 'em', g.measured_at, 'por', g.measured_by)
               FROM pet_glucose_readings g WHERE g.appointment_id = a.id ORDER BY g.measured_at DESC, g.id DESC LIMIT 1) AS ultima,
            (SELECT jsonb_build_object('id', l.id, 'leitura_id', l.reading_id, 'medico', l.physician, 'motivo', l.reason, 'em', l.released_at)
               FROM pet_glucose_releases l WHERE l.appointment_id = a.id) AS liberacao
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  return r;
}

const situacao = (ultima: any, lib: any, max: number | null) =>
  !ultima ? 'pendente' : max !== null && ultima.mg_dl > max ? (lib ? 'liberada' : 'alta') : 'normal';

export async function medir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof medicaoSchema>) {
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (e.exam_modality !== MODALIDADE) throw new AppError(422, 'GLICEMIA_NAO_EXIGIDA', 'A glicemia é registrada só no PET-CT');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(e.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${e.status}`);
  const { rows: [g] } = await db.query(
    `INSERT INTO pet_glucose_readings (tenant_id, appointment_id, mg_dl, measured_by, measured_at) VALUES ($1,$2,$3,$4, clock_timestamp()) RETURNING id, measured_at`,
    [ctx.tenantId, appointmentId, b.mg_dl, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_glucose_reading', entityId: g.id, action: 'medicao', diff: { agendamento_id: appointmentId, ...b } });
  const cfg = await limite(db);
  const sit = situacao({ id: g.id, mg_dl: b.mg_dl }, e.liberacao, cfg?.max_mg_dl ?? null);
  return { id: g.id as string, agendamento_id: appointmentId, mg_dl: b.mg_dl, limite_mg_dl: cfg?.max_mg_dl ?? null, situacao: sit };
}

export async function liberar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof liberarSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  const cfg = await limite(db);
  if (!cfg || !e.ultima || e.ultima.mg_dl <= cfg.max_mg_dl) throw new AppError(422, 'LIBERACAO_INVALIDA', 'A última glicemia não está acima do limite');
  if (e.liberacao) throw new AppError(409, 'GLICEMIA_JA_LIBERADA', 'A glicemia deste exame já foi liberada', { liberacao: e.liberacao });
  const { rows: [l] } = await db.query(
    `INSERT INTO pet_glucose_releases (tenant_id, appointment_id, reading_id, physician, reason, released_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, appointmentId, e.ultima.id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_glucose_release', entityId: l.id, action: 'liberacao', reason: b.motivo,
    diff: { agendamento_id: appointmentId, mg_dl: e.ultima.mg_dl, medico: b.medico } });
  return { id: l.id as string, agendamento_id: appointmentId, mg_dl: e.ultima.mg_dl, situacao: 'liberada' };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const cfg = await limite(db);
  if (!cfg) return;
  const e = await estado(db, appointmentId);
  if (!e || e.exam_modality !== MODALIDADE) return;
  const sit = situacao(e.ultima, e.liberacao, cfg.max_mg_dl);
  if (sit === 'pendente') throw new AppError(422, 'GLICEMIA_PENDENTE', 'Registre a glicemia capilar antes do check-in do PET-CT');
  if (sit === 'alta') throw new AppError(422, 'GLICEMIA_ALTA', `Glicemia de ${e.ultima.mg_dl} mg/dL, acima do limite de ${cfg.max_mg_dl}: o PET-CT só segue com a liberação médica ou uma nova medição`,
    { mg_dl: e.ultima.mg_dl, limite_mg_dl: cfg.max_mg_dl });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await limite(db);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            EXISTS (SELECT 1 FROM patient_problems pb WHERE pb.patient_id = a.patient_id AND ${DIABETES}) AS diabetico,
            (SELECT jsonb_build_object('id', g.id, 'mg_dl', g.mg_dl, 'em', g.measured_at, 'por', g.measured_by)
               FROM pet_glucose_readings g WHERE g.appointment_id = a.id ORDER BY g.measured_at DESC, g.id DESC LIMIT 1) AS ultima,
            (SELECT count(*)::int FROM pet_glucose_readings g WHERE g.appointment_id = a.id) AS medicoes,
            (SELECT jsonb_build_object('id', l.id, 'leitura_id', l.reading_id, 'medico', l.physician, 'motivo', l.reason, 'em', l.released_at)
               FROM pet_glucose_releases l WHERE l.appointment_id = a.id) AS liberacao
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $3 JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADE]);
  const max = cfg?.max_mg_dl ?? null;
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, diabetico: r.diabetico, medicoes: r.medicoes,
    ultima: r.ultima, liberacao: r.liberacao, situacao: situacao(r.ultima, r.liberacao, max) }));
  const n = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, limite_mg_dl: max, resumo: { total: itens.length, pendentes: n('pendente'), altas: n('alta'), liberadas: n('liberada') }, itens };
}
