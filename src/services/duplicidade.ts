/**
 * Duplicidade por especialidade (ADR-180).
 *  - Regra por especialidade (ou geral, sem especialidade): o paciente que já tem consulta futura (agendada ou
 *    confirmada) na mesma especialidade não ganha outra. Com janela, só conta a consulta a até N dias da nova.
 *  - Vale para consultas; o encaixe, as séries e a remarcação (o próprio agendamento) não contam.
 *  - Bot e portal → 409 AGENDAMENTO_DUPLICADO, com o protocolo e a data da consulta existente (para oferecer a
 *    remarcação). Equipe: só com a justificativa (`duplicidade_dispensa`), que fica nos avisos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { fmtLocal } from '../lib/format.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const criarSchema = z.object({
  especialidade_id: z.string().uuid().optional(),
  janela_dias: z.number().int().min(1).max(365).optional(),
  motivo: z.string().trim().min(3).max(120).optional(),
}).strict();

const view = (r: any) => ({ id: r.id as string, especialidade: r.specialty_id ? { id: r.specialty_id, nome: r.specialty_name } : null,
  janela_dias: r.window_days as number | null, motivo: r.reason as string | null, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT d.*, s.name AS specialty_name FROM duplicate_booking_rules d LEFT JOIN specialties s ON s.id = d.specialty_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY d.active DESC, s.name NULLS FIRST, d.created_at DESC LIMIT 300`);
  return { regras: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  if (!r) throw notFound('Regra de duplicidade');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.especialidade_id) {
    const { rows: [s] } = await db.query(`SELECT id FROM specialties WHERE id = $1`, [b.especialidade_id]);
    if (!s) throw notFound('Especialidade');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO duplicate_booking_rules (tenant_id, specialty_id, window_days, reason, created_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.especialidade_id ?? null, b.janela_dias ?? null, b.motivo ?? null, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há uma regra ativa para esta especialidade: desative a atual antes');
  await audit(db, ctx, { entity: 'duplicate_booking_rule', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM duplicate_booking_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de duplicidade');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'A regra já está desativada');
  await db.query(`UPDATE duplicate_booking_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'duplicate_booking_rule', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** A regra que vale para a especialidade: a própria, senão a geral. */
async function regra(db: Db, specialtyId: string) {
  const { rows: [r] } = await db.query(
    `SELECT id, specialty_id, window_days FROM duplicate_booking_rules WHERE active AND (specialty_id = $1 OR specialty_id IS NULL)
      ORDER BY specialty_id NULLS LAST LIMIT 1`, [specialtyId]);
  return r as { id: string; specialty_id: string | null; window_days: number | null } | undefined;
}

/** Consulta futura do paciente na mesma especialidade, dentro da janela da regra (ou null). */
export async function existente(db: Db, a: { patientId: string; specialtyId: string; start: Date; ignoreId?: string | null }) {
  const r = await regra(db, a.specialtyId);
  if (!r) return null;
  const { rows: [x] } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, s.name AS especialidade FROM appointments a LEFT JOIN specialties s ON s.id = a.specialty_id
      WHERE a.patient_id = $1 AND a.specialty_id = $2 AND a.type = 'consulta' AND a.status IN ('agendado','confirmado')
        AND a.start_at > now() AND ($3::uuid IS NULL OR a.id <> $3)
        AND ($4::int IS NULL OR abs(extract(epoch FROM a.start_at - $5::timestamptz)) <= $4 * 86400)
      ORDER BY a.start_at LIMIT 1`, [a.patientId, a.specialtyId, a.ignoreId ?? null, r.window_days, a.start]);
  return x ? { regra: r, agendamento: x as { id: string; protocol: string; start_at: Date; especialidade: string | null } } : null;
}

/** No agendamento: bot barra; equipe só com a justificativa. Devolve os avisos. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; specialtyId: string | null; tipo: string; start: Date;
  ignoreId?: string | null; dispensa?: string }) {
  if (a.tipo !== 'consulta' || !a.specialtyId) return [];
  const e = await existente(db, { patientId: a.patientId, specialtyId: a.specialtyId, start: a.start, ignoreId: a.ignoreId });
  if (!e) return [];
  const quando = fmtLocal(e.agendamento.start_at, ctx.timezone);
  const det = { existente: { protocolo: e.agendamento.protocol, inicio: e.agendamento.start_at, inicio_local: quando, especialidade: e.agendamento.especialidade },
    janela_dias: e.regra.window_days };
  if (ctx.isBot) throw new AppError(409, 'AGENDAMENTO_DUPLICADO',
    `O paciente já tem consulta de ${e.agendamento.especialidade ?? 'mesma especialidade'} marcada para ${quando} (protocolo ${e.agendamento.protocol}). Para mudar a data, remarque a consulta existente.`, det);
  const txt = `Paciente já tem consulta na mesma especialidade em ${quando} (protocolo ${e.agendamento.protocol})`;
  if (!a.dispensa) throw new AppError(409, 'AGENDAMENTO_DUPLICADO', `${txt}. Para marcar mesmo assim, informe a justificativa (duplicidade_dispensa).`, det);
  return [`${txt}; marcado com justificativa: ${a.dispensa}`];
}
