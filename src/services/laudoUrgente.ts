/**
 * Laudo urgente (ADR-272).
 *  - A equipe marca o exame como urgente (internado, pronto atendimento, suspeita grave, pré-operatório, outro com a
 *    observação) com o prazo do laudo em horas (padrão pelo motivo; 1 a 72). O prazo conta do fim do exame (ou da
 *    marcação, se já passou). Uma urgência ativa por exame; só cancelada, com o motivo na auditoria.
 *  - Na fila de laudos o urgente vem primeiro, com o prazo em horas; painel dos urgentes abertos (atrasados em
 *    destaque) e dos liberados nos últimos 7 dias, dentro ou fora do prazo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MOTIVOS: Record<string, string> = {
  internado: 'Paciente internado', pronto_atendimento: 'Pronto atendimento', suspeita_grave: 'Suspeita grave', pre_operatorio: 'Pré-operatório', outro: 'Outro',
};
export const HORAS_PADRAO: Record<string, number> = { internado: 24, pronto_atendimento: 4, suspeita_grave: 24, pre_operatorio: 48, outro: 24 };

export const urgenciaSchema = z.object({
  motivo: z.enum(['internado', 'pronto_atendimento', 'suspeita_grave', 'pre_operatorio', 'outro']),
  horas: z.number().int().min(1).max(72).optional(), observacao: z.string().trim().min(3).max(300).optional(),
}).strict().refine((b) => b.motivo !== 'outro' || !!b.observacao, { message: 'descreva o motivo na observação', path: ['observacao'] });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

/** Urgência ativa do agendamento `a` (para a fila de laudos). */
export const URGENCIA = (a: string) => `(SELECT jsonb_build_object('id', u.id, 'motivo', u.reason, 'horas', u.deadline_hours, 'prazo_em', u.due_at)
   FROM report_urgencies u WHERE u.appointment_id = ${a} AND u.active)`;

export async function marcar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof urgenciaSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.type::text AS tipo, a.status::text AS status, a.end_at, r.status AS laudo FROM appointments a LEFT JOIN exam_reports r ON r.appointment_id = a.id
      WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A urgência do laudo vale só para exames');
  if (['cancelado', 'faltou', 'reagendado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  if (a.laudo && a.laudo !== 'em_laudo') throw new AppError(409, 'LAUDO_JA_LIBERADO', 'O laudo já foi liberado');
  const { rows: [dup] } = await db.query(`SELECT id FROM report_urgencies WHERE appointment_id = $1 AND active`, [appointmentId]);
  if (dup) throw new AppError(409, 'URGENCIA_EXISTENTE', 'O exame já está marcado como urgente', { id: dup.id });
  const horas = b.horas ?? HORAS_PADRAO[b.motivo];
  const { rows: [u] } = await db.query(
    `INSERT INTO report_urgencies (tenant_id, appointment_id, reason, notes, deadline_hours, due_at, created_by)
     VALUES ($1,$2,$3,$4,$5::int, greatest($6::timestamptz, now()) + make_interval(hours => $5::int), $7) RETURNING id, due_at`,
    [ctx.tenantId, appointmentId, b.motivo, b.observacao ?? null, horas, a.end_at, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_urgency', entityId: u.id, action: 'criacao', diff: { agendamento: appointmentId, ...b, horas } });
  return { id: u.id as string, agendamento_id: appointmentId, motivo: b.motivo, horas, prazo_em: u.due_at, ativa: true };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [u] } = await db.query(`SELECT id, active FROM report_urgencies WHERE id = $1 FOR UPDATE`, [id]);
  if (!u) throw notFound('Urgência do laudo');
  if (!u.active) return { id, ativa: false, ja_cancelada: true };
  await db.query(`UPDATE report_urgencies SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_urgency', entityId: id, action: 'cancelamento', reason: b.motivo });
  return { id, ativa: false };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT u.*, a.protocol, a.start_at, a.status::text AS ap_status, pr.name AS exame, p.name, p.medical_record,
            coalesce(r.status, CASE WHEN a.status = 'realizado' THEN 'pendente' ELSE 'aguardando_exame' END) AS situacao, r.released_at,
            lau.name AS laudador, now() > u.due_at AS vencido
       FROM report_urgencies u JOIN appointments a ON a.id = u.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
       LEFT JOIN exam_reports r ON r.appointment_id = a.id LEFT JOIN professionals lau ON lau.id = r.reporting_professional_id
      WHERE u.active AND a.status NOT IN ('cancelado','faltou','reagendado')
        AND (r.released_at IS NULL OR r.released_at > now() - interval '7 days')
      ORDER BY (r.released_at IS NOT NULL), u.due_at LIMIT 300`);
  const itens = rows.map((u: any) => {
    const aberto = !u.released_at;
    return { id: u.id, agendamento: { id: u.appointment_id, protocolo: u.protocol, inicio: u.start_at, status: u.ap_status }, exame: u.exame,
      paciente: { nome: u.name, prontuario: u.medical_record }, motivo: u.reason, motivo_nome: MOTIVOS[u.reason], observacao: u.notes, horas: u.deadline_hours,
      prazo_em: u.due_at, situacao: u.situacao, laudador: u.laudador, liberado_em: u.released_at,
      atrasado: aberto && u.vencido, no_prazo: aberto ? null : new Date(u.released_at) <= new Date(u.due_at) };
  });
  const abertos = itens.filter((i) => !i.liberado_em), liberados = itens.filter((i) => i.liberado_em);
  return { resumo: { abertos: abertos.length, atrasados: abertos.filter((i) => i.atrasado).length,
    liberados_7d: liberados.length, fora_do_prazo_7d: liberados.filter((i) => !i.no_prazo).length }, itens };
}
