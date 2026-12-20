/**
 * Marcapasso na ressonância (ADR-263).
 *  - A equipe marca o paciente com dispositivo cardíaco RM-condicional (marcapasso, CDI ou ressincronizador, com o
 *    modelo); um ativo por paciente; só desativado.
 *  - O admin cadastra os períodos com a cardiologia (responsável, início, fim, quantos exames cabem); só cancelado, e
 *    só sem exames.
 *  - Ressonância do paciente marcado: só com início num período ativo com vaga (422 MARCAPASSO_SEM_CARDIOLOGIA;
 *    409 MARCAPASSO_LOTADO); a busca não oferece outro horário (filtro único da busca). Aviso na marcação.
 *  - Painel do dia: os períodos com a ocupação e os exames.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const MODALIDADE = 'ressonancia';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DISPOSITIVOS: Record<string, string> = { marcapasso: 'Marcapasso', cdi: 'CDI', ressincronizador: 'Ressincronizador' };

export const marcarSchema = z.object({
  paciente_id: z.string().uuid(), dispositivo: z.enum(['marcapasso', 'cdi', 'ressincronizador']), modelo: z.string().trim().min(2).max(120),
}).strict();
export const sessaoSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), inicio: z.string().regex(HORA, 'use HH:MM'), fim: z.string().regex(HORA, 'use HH:MM'),
  responsavel: z.string().trim().min(3).max(120), capacidade: z.number().int().min(1).max(20),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** RMs ativas de pacientes com dispositivo que começam no período `s` (menos `ignorar`). */
const OCUPADOS = (s: string, ignorar = 'NULL::uuid') => `(SELECT count(*) FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = '${MODALIDADE}'
   JOIN patient_cardiac_devices d2 ON d2.patient_id = a2.patient_id AND d2.active
   WHERE a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar} AND a2.start_at >= ${s}.starts_at AND a2.start_at < ${s}.ends_at)`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM patient_cardiac_devices d WHERE d.patient_id = $3::uuid AND d.active)
   AND EXISTS (SELECT 1 FROM procedures px WHERE px.id = $7 AND px.exam_modality = '${MODALIDADE}')
   AND NOT EXISTS (SELECT 1 FROM cardiac_device_sessions s WHERE s.active AND c.start_at >= s.starts_at AND c.start_at < s.ends_at AND ${OCUPADOS('s')} < s.capacity))`;

async function dispositivo(db: Db, patientId: string) {
  const { rows: [d] } = await db.query(`SELECT device, model FROM patient_cardiac_devices WHERE patient_id = $1 AND active`, [patientId]);
  return d as { device: string; model: string } | undefined;
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { patientId: string; procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [p] } = await db.query(`SELECT exam_modality FROM procedures WHERE id = $1`, [a.procedureId]);
  if (p?.exam_modality !== MODALIDADE || !(await dispositivo(db, a.patientId))) return;
  const { rows } = await db.query(
    `SELECT s.id, s.capacity, s.responsible, ${OCUPADOS('s', '$2::uuid')}::int AS n FROM cardiac_device_sessions s
      WHERE s.active AND $1::timestamptz >= s.starts_at AND $1::timestamptz < s.ends_at ORDER BY s.starts_at FOR UPDATE OF s`, [a.start, a.ignoreId ?? null]);
  if (!rows.length) throw new AppError(422, 'MARCAPASSO_SEM_CARDIOLOGIA', 'Paciente com dispositivo cardíaco: escolha um horário num período com a cardiologia escalada');
  if (!rows.some((s: any) => s.n < s.capacity))
    throw new AppError(409, 'MARCAPASSO_LOTADO', 'O período da cardiologia deste horário está lotado: escolha outro horário',
      { periodos: rows.map((s: any) => ({ id: s.id, responsavel: s.responsible, vagas: s.capacity, ocupadas: s.n })) });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null }) {
  if (a.modalidade !== MODALIDADE) return null;
  const d = await dispositivo(db, a.patientId);
  if (!d) return null;
  return `${DISPOSITIVOS[d.device]} RM-condicional (${d.model}): a cardiologia programa o dispositivo antes e depois do exame; traga o cartão do dispositivo.`;
}

export async function pacientes(db: Db) {
  const { rows } = await db.query(
    `SELECT d.*, p.name, p.medical_record FROM patient_cardiac_devices d JOIN patients p ON p.id = d.patient_id WHERE d.active ORDER BY p.name LIMIT 300`);
  return { itens: rows.map((d: any) => ({ id: d.id, paciente: { id: d.patient_id, nome: d.name, prontuario: d.medical_record }, dispositivo: d.device, modelo: d.model,
    criado: { em: d.created_at, por: d.created_by } })) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM patient_cardiac_devices WHERE patient_id = $1 AND active`, [b.paciente_id]);
  if (dup) throw new AppError(409, 'DISPOSITIVO_EXISTENTE', 'O paciente já está marcado: desmarque antes de trocar o dispositivo', { id: dup.id });
  const { rows: [d] } = await db.query(`INSERT INTO patient_cardiac_devices (tenant_id, patient_id, device, model, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.dispositivo, b.modelo, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_cardiac_device', entityId: d.id, action: 'criacao', diff: b });
  return { id: d.id as string, ...b, ativo: true };
}

export async function desmarcar(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(`SELECT id, active FROM patient_cardiac_devices WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Dispositivo cardíaco');
  if (!d.active) return { id, ativo: false, ja_desmarcado: true };
  await db.query(`UPDATE patient_cardiac_devices SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_cardiac_device', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function criarSessao(db: Db, ctx: Ctx, b: z.infer<typeof sessaoSchema>) {
  if (b.fim <= b.inicio) throw new AppError(422, 'PERIODO_INVALIDO', 'O fim precisa ser depois do início');
  const { rows: [t] } = await db.query(
    `SELECT ($1::date + $2::time) AT TIME ZONE $4 AS ini, ($1::date + $3::time) AT TIME ZONE $4 AS fim`, [b.data, b.inicio, b.fim, ctx.timezone]);
  const { rows: [dup] } = await db.query(`SELECT id FROM cardiac_device_sessions WHERE active AND starts_at < $2 AND ends_at > $1`, [t.ini, t.fim]);
  if (dup) throw new AppError(409, 'SESSAO_SOBREPOSTA', 'Já existe um período da cardiologia neste horário', { id: dup.id });
  const { rows: [s] } = await db.query(
    `INSERT INTO cardiac_device_sessions (tenant_id, responsible, starts_at, ends_at, capacity, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.responsavel, t.ini, t.fim, b.capacidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'cardiac_device_session', entityId: s.id, action: 'criacao', diff: b });
  return { id: s.id as string, ...b, inicio_em: t.ini, fim_em: t.fim, ativa: true };
}

export async function cancelarSessao(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT s.*, ${OCUPADOS('s')}::int AS n FROM cardiac_device_sessions s WHERE s.id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Período da cardiologia');
  if (!s.active) return { id, ativa: false, ja_cancelada: true };
  if (s.n > 0) throw new AppError(409, 'SESSAO_COM_AGENDAMENTOS', `O período tem ${s.n} ressonância(s) marcada(s): remarque-as antes`, { exames: s.n });
  await db.query(`UPDATE cardiac_device_sessions SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cardiac_device_session', entityId: id, action: 'cancelamento' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT s.*, (s.starts_at AT TIME ZONE $2)::time::text AS hi, (s.ends_at AT TIME ZONE $2)::time::text AS hf,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'status', a.status,
                        'exame', pr.name, 'paciente', p.name, 'dispositivo', d.device, 'modelo', d.model) ORDER BY a.start_at)
               FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = '${MODALIDADE}'
               JOIN patient_cardiac_devices d ON d.patient_id = a.patient_id AND d.active JOIN patients p ON p.id = a.patient_id
              WHERE a.status IN ${ATIVOS} AND a.start_at >= s.starts_at AND a.start_at < s.ends_at), '[]') AS exames
       FROM cardiac_device_sessions s WHERE (s.starts_at AT TIME ZONE $2)::date = $1::date ORDER BY s.active DESC, s.starts_at LIMIT 100`, [dia, ctx.timezone]);
  const itens = rows.map((s: any) => ({ id: s.id, ativa: s.active, responsavel: s.responsible, inicio: s.hi.slice(0, 5), fim: s.hf.slice(0, 5),
    capacidade: s.capacity, ocupadas: s.exames.length, vagas: s.active ? Math.max(0, s.capacity - s.exames.length) : 0, exames: s.exames,
    cancelada: s.cancelled_at ? { em: s.cancelled_at, por: s.cancelled_by } : null }));
  return { data: dia, resumo: { periodos: itens.filter((i) => i.ativa).length, exames: itens.reduce((n, i) => n + i.ocupadas, 0),
    vagas: itens.reduce((n, i) => n + i.vagas, 0) }, itens };
}
