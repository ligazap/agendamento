/**
 * Check-out da consulta (ADR-184).
 *  - Na saída do atendimento (em atendimento ou realizado), a recepção vê as pendências do paciente:
 *    retorno programado sem agendamento, exame pedido (do catálogo) sem agendamento, encaminhamento interno sem
 *    agendamento; e os documentos a entregar (atestado, receita, relatório, pedido de exames, encaminhamento externo).
 *  - Conclui o check-out uma vez: "concluido" (nada pendente) ou "pendente" (saiu sem o próximo passo; exige a
 *    observação, para a recepção ligar depois). O retrato das pendências fica congelado.
 *  - Fila do dia e indicador do período (com e sem check-out, saídas com pendência).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const filaSchema = z.object({ data: dia.optional() });
export const concluirSchema = z.object({ observacoes: z.string().trim().min(3).max(500).optional() }).strict();
export const indicadorSchema = z.object({ de: dia.optional(), ate: dia.optional() });

export type Pendencia = { tipo: 'retorno' | 'exame' | 'encaminhamento'; descricao: string; referencia: string | null; procedimento_id: string | null };
export type Documento = { tipo: string; codigo: string };
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;

/** Pendências e documentos de vários atendimentos de uma vez. */
export async function levantar(db: Db, ids: string[]) {
  const pend = new Map<string, Pendencia[]>(), docs = new Map<string, Documento[]>();
  if (!ids.length) return { pend, docs };
  const add = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  const { rows: ret } = await db.query(
    `SELECT f.origin_appointment_id AS ag, f.procedure_id, p.name, f.due_date::text AS due FROM follow_ups f
       JOIN appointments o ON o.id = f.origin_appointment_id JOIN procedures p ON p.id = f.procedure_id
      WHERE f.origin_appointment_id = ANY($1::uuid[]) AND f.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = f.patient_id AND a.procedure_id = f.procedure_id
                          AND a.status IN ${ATIVOS} AND a.start_at > o.start_at)`, [ids]);
  for (const r of ret) add(pend, r.ag, { tipo: 'retorno', descricao: `Retorno: ${r.name} por volta de ${r.due.split('-').reverse().join('/')}`, referencia: null, procedimento_id: r.procedure_id });
  const { rows: ex } = await db.query(
    `SELECT e.appointment_id AS ag, e.code, it->>'exame' AS exame, nullif(it->>'procedimento_id', '')::uuid AS proc,
            (it->>'procedimento_id' IS NOT NULL AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = e.patient_id
               AND a.procedure_id = nullif(it->>'procedimento_id', '')::uuid AND a.status IN ${ATIVOS} AND a.created_at > e.issued_at)) AS marcado
       FROM exam_requests e, jsonb_array_elements(e.items) it
      WHERE e.appointment_id = ANY($1::uuid[]) AND e.cancelled_at IS NULL`, [ids]);
  for (const r of ex) if (r.proc && !r.marcado) add(pend, r.ag, { tipo: 'exame', descricao: `Exame: ${r.exame}`, referencia: r.code, procedimento_id: r.proc });
  const { rows: enc } = await db.query(
    `SELECT r.appointment_id AS ag, r.code, r.specialty_name, r.procedure_id, r.destination,
            EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = r.patient_id AND a.status IN ${ATIVOS} AND a.created_at > r.issued_at
                      AND (a.procedure_id = r.procedure_id OR (r.procedure_id IS NULL AND a.specialty_id = r.specialty_id))) AS marcado
       FROM referrals r WHERE r.appointment_id = ANY($1::uuid[]) AND r.cancelled_at IS NULL`, [ids]);
  for (const r of enc) {
    if (r.destination === 'interno' && !r.marcado) add(pend, r.ag, { tipo: 'encaminhamento', descricao: `Encaminhamento: ${r.specialty_name}`, referencia: r.code, procedimento_id: r.procedure_id });
    if (r.destination === 'externo') add(docs, r.ag, { tipo: 'encaminhamento externo', codigo: r.code });
  }
  const { rows: ds } = await db.query(
    `SELECT appointment_id AS ag, kind AS tipo, code FROM medical_documents WHERE appointment_id = ANY($1::uuid[]) AND cancelled_at IS NULL
     UNION ALL SELECT appointment_id, 'receita', code FROM outpatient_prescriptions WHERE appointment_id = ANY($1::uuid[]) AND cancelled_at IS NULL
     UNION ALL SELECT appointment_id, 'relatório médico', code FROM medical_reports WHERE appointment_id = ANY($1::uuid[]) AND cancelled_at IS NULL
     UNION ALL SELECT appointment_id, 'pedido de exames', code FROM exam_requests WHERE appointment_id = ANY($1::uuid[]) AND cancelled_at IS NULL`, [ids]);
  for (const r of ds) add(docs, r.ag, { tipo: r.tipo, codigo: r.code });
  return { pend, docs };
}

const SQL = `SELECT a.id, a.protocol, a.status, a.start_at, a.patient_id, p.name AS paciente, p.medical_record, pr.name AS procedimento,
    pf.name AS profissional, c.id AS c_id, c.outcome, c.pending_count, c.pending, c.note, c.done_by, c.done_at
  FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
  LEFT JOIN professionals pf ON pf.id = a.professional_id LEFT JOIN appointment_checkouts c ON c.appointment_id = a.id`;
const view = (r: any, pend: Pendencia[], docs: Documento[]) => ({ agendamento: { id: r.id as string, protocolo: r.protocol as string, situacao: r.status as string,
    inicio: r.start_at as Date, procedimento: r.procedimento as string, profissional: r.profissional as string | null },
  paciente: { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string },
  pendencias: r.c_id ? (r.pending as Pendencia[]) : pend, documentos: docs,
  checkout: r.c_id ? { resultado: r.outcome as 'concluido' | 'pendente', pendencias: r.pending_count as number, observacoes: r.note as string | null,
    por: r.done_by as string, em: r.done_at as Date } : null });

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE a.id = $1`, [id]);
  if (!r) throw notFound('Agendamento');
  const { pend, docs } = await levantar(db, [id]);
  return view(r, pend.get(id) ?? [], docs.get(id) ?? []);
}

export async function fila(db: Db, ctx: Ctx, q: z.infer<typeof filaSchema>) {
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const d = q.data ?? hoje;
  const { rows } = await db.query(`${SQL} WHERE a.status IN ('em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date
    ORDER BY (c.id IS NOT NULL), a.start_at LIMIT 300`, [ctx.timezone, d]);
  const { pend, docs } = await levantar(db, rows.filter((r) => !r.c_id).map((r) => r.id));
  const itens = rows.map((r) => view(r, pend.get(r.id) ?? [], docs.get(r.id) ?? []));
  return { data: d, total: itens.length, sem_checkout: itens.filter((x) => !x.checkout).length,
    com_pendencia: itens.filter((x) => (x.checkout ? x.checkout.resultado === 'pendente' : x.pendencias.length > 0)).length, itens };
}

export async function concluir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof concluirSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, status, patient_id, protocol FROM appointments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Agendamento');
  if (!['em_atendimento', 'realizado'].includes(a.status)) throw new AppError(422, 'ATENDIMENTO_NAO_INICIADO', 'O check-out é feito na saída do atendimento (em atendimento ou realizado)');
  const { pend } = await levantar(db, [id]);
  const ps = pend.get(id) ?? [];
  if (ps.length && !b.observacoes) throw new AppError(422, 'PENDENCIA_SEM_OBSERVACAO',
    `O paciente sai com ${ps.length} pendência(s): ${ps.map((x) => x.descricao).join('; ')}. Marque agora ou registre a observação (por que ficou pendente e o combinado).`, { pendencias: ps });
  const { rows: [c] } = await db.query(
    `INSERT INTO appointment_checkouts (tenant_id, appointment_id, patient_id, outcome, pending_count, pending, note, done_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, id, a.patient_id, ps.length ? 'pendente' : 'concluido', ps.length, JSON.stringify(ps), b.observacoes ?? null, ator(ctx)]);
  if (!c) throw new AppError(409, 'CHECKOUT_FEITO', 'O check-out deste atendimento já foi feito');
  await audit(db, ctx, { entity: 'appointment_checkout', entityId: c.id, action: 'checkout', newStatus: ps.length ? 'pendente' : 'concluido',
    reason: b.observacoes, diff: { protocolo: a.protocol, pendencias: ps.length } });
  return ver(db, id);
}

export async function indicador(db: Db, ctx: Ctx, q: z.infer<typeof indicadorSchema>) {
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const ate = q.ate ?? hoje, de = q.de ?? new Date(Date.parse(`${ate}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
  if (de > ate) throw new AppError(422, 'PERIODO_INVALIDO', 'O início do período é depois do fim');
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS realizados, count(c.id)::int AS com_checkout, count(*) FILTER (WHERE c.outcome = 'pendente')::int AS com_pendencia,
            coalesce(sum(c.pending_count), 0)::int AS pendencias
       FROM appointments a LEFT JOIN appointment_checkouts c ON c.appointment_id = a.id
      WHERE a.status = 'realizado' AND (a.start_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`, [ctx.timezone, de, ate]);
  const pct = (n: number) => (r.realizados ? Math.round((n / r.realizados) * 1000) / 10 : 0);
  return { de, ate, realizados: r.realizados, com_checkout: r.com_checkout, com_checkout_pct: pct(r.com_checkout), sem_checkout: r.realizados - r.com_checkout,
    sairam_com_pendencia: r.com_pendencia, sairam_com_pendencia_pct: pct(r.com_pendencia), pendencias: r.pendencias };
}
