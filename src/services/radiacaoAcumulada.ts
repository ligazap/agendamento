/**
 * Dose de radiação acumulada (ADR-234).
 *  - Conta os exames com radiação de dose maior (tomografia e PET-CT) do paciente na janela da configuração ativa
 *    (ex.: 6 exames em 365 dias), terminando no dia do exame: agendados, confirmados, em atendimento e realizados.
 *    Sem configuração ativa, a regra não vale. Mamografia e radiografia ficam fora (dose baixa).
 *  - Acima do limite: o canal automático (bot e portal) não marca (RADIACAO_ACUMULADA); a recepção marca com a pendência
 *    e um aviso, e o check-in espera a justificativa médica (admin: médico e motivo; definitiva).
 *  - Histórico por paciente e painel das pendências.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADES = ['tomografia', 'pet_ct'];
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;

export const configSchema = z.object({ max_exames: z.number().int().min(2).max(50), janela_dias: z.number().int().min(30).max(730) }).strict();
export const justificarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const painelSchema = z.object({ situacao: z.enum(['pendente', 'justificado', 'todas']).optional() });

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM radiation_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, max_exames: c.max_exams, janela_dias: c.window_days,
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM radiation_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO radiation_settings (tenant_id, max_exams, window_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.max_exames, b.janela_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM radiation_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da radiação acumulada');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE radiation_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Exames com radiação do paciente nos `dias` até `ate` (inclusive). */
async function contar(db: Db, patientId: string, ate: Date, dias: number) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      WHERE a.patient_id = $1 AND pr.exam_modality = ANY($4::text[]) AND a.status IN ${ATIVOS}
        AND a.start_at <= $2 AND a.start_at > $2::timestamptz - make_interval(days => $3)`, [patientId, ate, dias, MODALIDADES]);
  return r.n as number;
}

/** Na marcação (depois do INSERT). */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; modalidade: string | null; start: Date }) {
  if (!a.modalidade || !MODALIDADES.includes(a.modalidade)) return null;
  const { rows: [cfg] } = await db.query(`SELECT id, max_exams, window_days FROM radiation_settings WHERE active LIMIT 1`);
  if (!cfg) return null;
  const n = await contar(db, a.patientId, a.start, cfg.window_days);
  if (n <= cfg.max_exams) return null;
  if (ctx.isBot) throw new AppError(422, 'RADIACAO_ACUMULADA', 'Este exame passa do limite de exames com radiação no período: fale com a recepção para marcar com a equipe.',
    { exames_na_janela: n, limite: cfg.max_exams, janela_dias: cfg.window_days });
  await db.query(
    `INSERT INTO radiation_justifications (tenant_id, appointment_id, patient_id, setting_id, exams_in_window) VALUES ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, a.appointmentId, a.patientId, cfg.id, n]);
  return `Radiação acumulada: ${n} exames de tomografia ou PET-CT em ${cfg.window_days} dias (limite ${cfg.max_exams}); o check-in exige a justificativa médica.`;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [j] } = await db.query(`SELECT id, status, exams_in_window FROM radiation_justifications WHERE appointment_id = $1`, [appointmentId]);
  if (j?.status === 'pendente')
    throw new AppError(422, 'RADIACAO_JUSTIFICATIVA_PENDENTE', `Radiação acumulada (${j.exams_in_window} exames na janela): registre a justificativa médica antes do check-in`, { justificativa_id: j.id });
}

export async function justificar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof justificarSchema>) {
  const { rows: [j] } = await db.query(`SELECT id, status FROM radiation_justifications WHERE id = $1 FOR UPDATE`, [id]);
  if (!j) throw notFound('Justificativa de radiação');
  if (j.status !== 'pendente') throw new AppError(422, 'PENDENCIA_RESOLVIDA', 'A justificativa já foi registrada');
  await db.query(`UPDATE radiation_justifications SET status = 'justificado', physician = $2, reason = $3, justified_by = $4, justified_at = now() WHERE id = $1`,
    [id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_justification', entityId: id, action: 'justificativa', newStatus: 'justificado', reason: b.motivo, diff: { medico: b.medico } });
  return { id, situacao: 'justificado' };
}

/** Histórico do paciente: exames com radiação na janela (ou 365 dias sem configuração), passados e marcados. */
export async function historico(db: Db, patientId: string) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [patientId]);
  if (!p) throw notFound('Paciente');
  const { rows: [cfg] } = await db.query(`SELECT max_exams, window_days FROM radiation_settings WHERE active LIMIT 1`);
  const dias = cfg?.window_days ?? 365;
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, pr.exam_modality AS modalidade
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      WHERE a.patient_id = $1 AND pr.exam_modality = ANY($3::text[]) AND a.status IN ${ATIVOS}
        AND a.start_at > now() - make_interval(days => $2) ORDER BY a.start_at LIMIT 200`, [patientId, dias, MODALIDADES]);
  const passados = rows.filter((r: any) => new Date(r.start_at) <= new Date()).length;
  return { janela_dias: dias, limite: cfg?.max_exams ?? null, exames_na_janela_ate_hoje: passados, futuros: rows.length - passados,
    itens: rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, modalidade: r.modalidade })) };
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'pendente';
  const { rows } = await db.query(
    `SELECT j.*, a.start_at, a.protocol, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame, s.max_exams, s.window_days
       FROM radiation_justifications j JOIN appointments a ON a.id = j.appointment_id JOIN patients p ON p.id = j.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN radiation_settings s ON s.id = j.setting_id
      WHERE ($1 = 'todas' OR j.status = $1) ORDER BY a.start_at LIMIT 300`, [sit]);
  const itens = rows.map((j: any) => ({ id: j.id, situacao: j.status, exames_na_janela: j.exams_in_window, limite: j.max_exams, janela_dias: j.window_days,
    agendamento: { id: j.appointment_id, protocolo: j.protocol, inicio: j.start_at, status: j.ag_status, exame: j.exame },
    paciente: { id: j.patient_id, nome: j.name, prontuario: j.medical_record },
    justificativa: j.justified_at ? { medico: j.physician, motivo: j.reason, por: j.justified_by, em: j.justified_at } : null }));
  return { situacao: sit, resumo: { pendentes: itens.filter((i) => i.situacao === 'pendente').length }, itens };
}
