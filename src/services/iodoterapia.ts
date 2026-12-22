/**
 * Isolamento pós-iodoterapia (ADR-265).
 *  - A equipe registra a dose de iodo-131 do paciente (data, atividade em mCi, dias de isolamento definidos pela
 *    medicina nuclear, 1 a 30); só cancelada (registro errado), com o motivo na auditoria.
 *  - Durante o isolamento (da data da dose até o último dia) o paciente não é marcado em nada: 409
 *    ISOLAMENTO_IODOTERAPIA; a busca não oferece esses dias (filtro único da busca).
 *  - Ao registrar, a resposta lista os agendamentos já marcados dentro do isolamento, para remarcar.
 *  - Painel: pacientes em isolamento hoje ou com isolamento futuro, com os agendamentos dentro do período.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import * as preparoIodo from './preparoIodoterapia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export const doseSchema = z.object({
  paciente_id: z.string().uuid(), data: z.string().regex(DATA), atividade_mci: z.number().min(1).max(300),
  dias_isolamento: z.number().int().min(1).max(30), observacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM radioiodine_doses d WHERE d.patient_id = $3::uuid AND d.active
   AND (c.start_at AT TIME ZONE $4)::date >= d.administered_on AND (c.start_at AT TIME ZONE $4)::date < d.administered_on + d.isolation_days))`;

const ultimoDia = (d: any) => `(${d}.administered_on + ${d}.isolation_days - 1)`;

/** Agendamentos ativos do paciente dentro do isolamento da dose `d`. */
const DENTRO = `coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'exame', pr.name) ORDER BY a.start_at)
   FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
  WHERE a.patient_id = d.patient_id AND a.status IN ${ATIVOS}
    AND (a.start_at AT TIME ZONE $1)::date BETWEEN d.administered_on AND ${ultimoDia('d')}), '[]'::jsonb)`;

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof doseSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  await preparoIodo.exigirNaDose(db, { patientId: b.paciente_id, data: b.data }); // ADR-308
  const { rows: [dup] } = await db.query(
    `SELECT id FROM radioiodine_doses WHERE patient_id = $1 AND active AND $2::date BETWEEN administered_on AND administered_on + isolation_days - 1`, [b.paciente_id, b.data]);
  if (dup) throw new AppError(409, 'DOSE_EXISTENTE', 'O paciente já tem uma dose registrada nesse período de isolamento', { id: dup.id });
  const { rows: [d] } = await db.query(
    `INSERT INTO radioiodine_doses (tenant_id, patient_id, administered_on, activity_mci, isolation_days, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.data, b.atividade_mci, b.dias_isolamento, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radioiodine_dose', entityId: d.id, action: 'registro', diff: b });
  const { rows: [r] } = await db.query(`SELECT ${ultimoDia('d')}::text AS fim, ${DENTRO} AS dentro FROM radioiodine_doses d WHERE d.id = $2`, [ctx.timezone, d.id]);
  return { id: d.id as string, ...b, isolamento_ate: r.fim as string, agendamentos_para_remarcar: r.dentro, ativa: true };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [d] } = await db.query(`SELECT id, active FROM radioiodine_doses WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Dose de iodoterapia');
  if (!d.active) return { id, ativa: false, ja_cancelada: true };
  await db.query(`UPDATE radioiodine_doses SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radioiodine_dose', entityId: id, action: 'cancelamento', reason: b.motivo });
  return { id, ativa: false };
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; start: Date }) {
  const { rows: [d] } = await db.query(
    `SELECT administered_on::text AS ini, ${ultimoDia('d')}::text AS fim FROM radioiodine_doses d
      WHERE d.patient_id = $1 AND d.active AND ($2::timestamptz AT TIME ZONE $3)::date BETWEEN d.administered_on AND ${ultimoDia('d')} LIMIT 1`,
    [a.patientId, a.start, ctx.timezone]);
  if (d) throw new AppError(409, 'ISOLAMENTO_IODOTERAPIA', `Paciente em isolamento após iodoterapia até ${d.fim}: marque a partir do dia seguinte`,
    { dose_em: d.ini, isolamento_ate: d.fim });
}

export async function painel(db: Db, ctx: Ctx) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT d.*, ${ultimoDia('d')}::text AS fim, p.name, p.medical_record, ${DENTRO} AS dentro
       FROM radioiodine_doses d JOIN patients p ON p.id = d.patient_id
      WHERE d.active AND ${ultimoDia('d')} >= $2::date ORDER BY d.administered_on LIMIT 300`, [ctx.timezone, hoje]);
  const itens = rows.map((d: any) => ({ id: d.id, paciente: { id: d.patient_id, nome: d.name, prontuario: d.medical_record }, data: d.administered_on,
    atividade_mci: Number(d.activity_mci), dias_isolamento: d.isolation_days, isolamento_ate: d.fim, observacao: d.notes,
    em_isolamento: d.administered_on <= hoje, agendamentos_para_remarcar: d.dentro, registrado: { em: d.created_at, por: d.created_by } }));
  return { data: hoje, resumo: { em_isolamento: itens.filter((i) => i.em_isolamento).length, futuros: itens.filter((i) => !i.em_isolamento).length,
    para_remarcar: itens.reduce((n, i) => n + i.agendamentos_para_remarcar.length, 0) }, itens };
}
