/**
 * Saldo de sessões autorizadas (ADR-170).
 *  - A guia do convênio autoriza N sessões de um procedimento (fisioterapia, quimioterapia, radioterapia) num período.
 *  - Cada agendamento pelo convênio do paciente consome uma sessão da guia válida no dia (a que vence antes primeiro):
 *    agendado, confirmado, em atendimento ou realizado contam; cancelado, falta e remarcado devolvem.
 *  - Com a guia, o agendamento já sai autorizado, com o número da guia no financeiro.
 *  - Paciente com guia do procedimento, mas sem saldo ou fora da validade: o bot não marca (422) e a equipe é avisada.
 *  - A guia só é encerrada, com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  procedimento_id: z.string().uuid(),
  convenio_id: z.string().uuid().optional(),
  guia: z.string().trim().min(3).max(40),
  sessoes: z.number().int().min(1).max(200),
  valida_de: dia.optional(),
  valida_ate: dia,
  observacoes: z.string().trim().max(300).optional(),
}).strict();
export const listaSchema = z.object({ situacao: z.enum(['ativas', 'atencao', 'todas']).default('ativas'), busca: z.string().trim().max(60).optional() });
export const encerrarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const CONTA = `('agendado','confirmado','em_atendimento','realizado')`;
const SQL = `SELECT s.*, p.name AS patient_name, p.medical_record, pr.code AS proc_code, pr.name AS proc_name, i.name AS insurer_name,
    u.usadas, u.realizadas, (s.valid_until - (now() AT TIME ZONE $1)::date) AS dias_validade
  FROM session_authorizations s JOIN patients p ON p.id = s.patient_id JOIN procedures pr ON pr.id = s.procedure_id
  JOIN insurers i ON i.id = s.insurer_id
  LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE a.status IN ${CONTA})::int AS usadas, count(*) FILTER (WHERE a.status = 'realizado')::int AS realizadas
                       FROM appointments a WHERE a.session_authorization_id = s.id) u ON true`;
const situacaoDe = (r: any) => (!r.active ? 'encerrada' : r.dias_validade < 0 ? 'vencida' : r.sessions - r.usadas <= 0 ? 'esgotada'
  : r.sessions - r.usadas <= 2 ? 'esgotando' : r.dias_validade <= 7 ? 'vencendo' : 'ativa');
const view = (r: any) => ({ id: r.id as string, guia: r.guide_number as string,
  paciente: { id: r.patient_id as string, nome: r.patient_name as string, prontuario: r.medical_record as string },
  procedimento: { id: r.procedure_id as string, codigo: r.proc_code as string, nome: r.proc_name as string },
  convenio: { id: r.insurer_id as string, nome: r.insurer_name as string },
  sessoes: r.sessions as number, usadas: r.usadas as number, realizadas: r.realizadas as number, restantes: Math.max(0, r.sessions - r.usadas),
  valida_de: r.valid_from as string, valida_ate: r.valid_until as string, observacoes: r.notes as string | null,
  situacao: situacaoDe(r), ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  encerrada: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string, motivo: r.close_reason as string } : null });

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${SQL} WHERE ($2 = 'todas' OR s.active) AND ($3::text IS NULL OR p.name ILIKE '%' || $3 || '%' OR p.medical_record = $3 OR s.guide_number = $3 OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = s.patient_id AND cp.cpf = nullif(regexp_replace($3, '\\D', '', 'g'), '')))
      ORDER BY s.active DESC, s.valid_until, p.name LIMIT 300`, [ctx.timezone, q.situacao, q.busca || null]);
  const todas = rows.map(view);
  const guias = q.situacao === 'atencao' ? todas.filter((g) => ['esgotando', 'esgotada', 'vencendo', 'vencida'].includes(g.situacao)) : todas;
  const n = (s: string) => todas.filter((g) => g.situacao === s).length;
  return { guias, contagem: { ativas: todas.filter((g) => g.ativa).length, esgotando: n('esgotando'), esgotadas: n('esgotada'), vencendo: n('vencendo'), vencidas: n('vencida') } };
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE s.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Guia de sessões');
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status FROM appointments a WHERE a.session_authorization_id = $1 ORDER BY a.start_at`, [id]);
  return { ...view(r), agendamentos: rows.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date,
    status: a.status as string, conta: ['agendado', 'confirmado', 'em_atendimento', 'realizado'].includes(a.status) })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, insurer_id FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  const insurerId = b.convenio_id ?? p.insurer_id;
  if (!insurerId) throw new AppError(422, 'SEM_CONVENIO', 'O paciente não tem convênio: informe o convênio da guia');
  if (!(await db.query(`SELECT 1 FROM insurers WHERE id = $1`, [insurerId])).rowCount) throw notFound('Convênio');
  if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND active`, [b.procedimento_id])).rowCount) throw notFound('Procedimento');
  const de = b.valida_de ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (b.valida_ate < de) throw new AppError(422, 'VALIDADE_INVALIDA', 'A validade termina antes de começar');
  const { rows: [r] } = await db.query(
    `INSERT INTO session_authorizations (tenant_id, patient_id, procedure_id, insurer_id, guide_number, sessions, valid_from, valid_until, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, p.id, b.procedimento_id, insurerId, b.guia, b.sessoes, de, b.valida_ate, b.observacoes || null, ator(ctx)]);
  if (!r) throw new AppError(409, 'GUIA_EXISTENTE', 'Esta guia já está cadastrada para o procedimento');
  await audit(db, ctx, { entity: 'session_authorization', entityId: r.id, action: 'criacao',
    diff: { guia: b.guia, sessoes: b.sessoes, valida_de: de, valida_ate: b.valida_ate } });
  return ver(db, ctx, r.id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [r] } = await db.query(`SELECT active FROM session_authorizations WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Guia de sessões');
  if (!r.active) throw new AppError(409, 'GUIA_ENCERRADA', 'A guia já foi encerrada');
  await db.query(`UPDATE session_authorizations SET active = false, closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'session_authorization', entityId: id, action: 'encerramento', reason: b.motivo });
  return ver(db, ctx, id);
}

export type Vinculo = { id: string; guia: string; sessao: number; sessoes: number; restantes: number }
  | { falta: 'esgotada' | 'vencida'; guias: string[] } | null;

/**
 * Na marcação pelo convênio: a guia válida no dia com saldo (trava as guias do paciente para serializar marcações
 * simultâneas). Sem guia do procedimento: null. Com guia, mas sem saldo ou fora da validade: a falta.
 */
export async function vincular(db: Db, a: { patientId: string; procedureId: string; insurerId: string; dia: string; ignoreId?: string | null }): Promise<Vinculo> {
  const { rows: ids } = await db.query(
    `SELECT id FROM session_authorizations WHERE active AND patient_id = $1 AND procedure_id = $2 AND insurer_id = $3 ORDER BY id FOR UPDATE`,
    [a.patientId, a.procedureId, a.insurerId]);
  if (!ids.length) return null;
  const { rows } = await db.query(
    `SELECT s.id, s.guide_number, s.sessions, s.valid_from <= $2::date AND s.valid_until >= $2::date AS valida,
            (SELECT count(*)::int FROM appointments x WHERE x.session_authorization_id = s.id AND x.status IN ${CONTA} AND x.id IS DISTINCT FROM $3) AS usadas
       FROM session_authorizations s WHERE s.id = ANY($1::uuid[]) ORDER BY s.valid_until, s.created_at`,
    [ids.map((x: any) => x.id), a.dia, a.ignoreId ?? null]);
  const ok = rows.find((r: any) => r.valida && r.usadas < r.sessions);
  if (ok) return { id: ok.id, guia: ok.guide_number, sessao: ok.usadas + 1, sessoes: ok.sessions, restantes: ok.sessions - ok.usadas - 1 };
  return { falta: rows.some((r: any) => r.valida) ? 'esgotada' : 'vencida', guias: rows.map((r: any) => r.guide_number) };
}
