/**
 * Achado incidental com seguimento (ADR-261).
 *  - No exame realizado, a equipe registra o achado incidental com o radiologista, a recomendação (texto e, se houver,
 *    o procedimento do seguimento) e o prazo em meses. Só o fechamento muda, uma vez.
 *  - Fechamento: marcado (com o agendamento do seguimento, do mesmo paciente) ou dispensado (com o motivo).
 *  - Ao marcar o procedimento recomendado para o paciente, o seguimento aberto fecha sozinho, com aviso.
 *  - Lista: abertos, vencidos (prazo passado sem fechamento) e todos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = ['agendado', 'confirmado', 'em_atendimento', 'realizado'];

export const registroSchema = z.object({
  descricao: z.string().trim().min(5).max(500), recomendacao: z.string().trim().min(5).max(300),
  procedimento_id: z.string().uuid().optional(), prazo_meses: z.number().int().min(1).max(24),
  radiologista: z.string().trim().min(3).max(120),
}).strict();
export const fechamentoSchema = z.object({
  situacao: z.enum(['marcado', 'dispensado']), agendamento_id: z.string().uuid().optional(), motivo: z.string().trim().min(5).max(300).optional(),
}).strict().refine((b) => b.situacao === 'dispensado' ? !!b.motivo : !!b.agendamento_id, { message: 'Marcado exige o agendamento; dispensado, o motivo' });
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'vencidos', 'todos']).default('abertos') });

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, patient_id, status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.status !== 'realizado') throw new AppError(422, 'EXAME_NAO_REALIZADO', 'O achado incidental é registrado no exame realizado');
  if (b.procedimento_id) {
    const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
    if (!p) throw notFound('Procedimento do seguimento');
  }
  const { rows: [f] } = await db.query(
    `INSERT INTO incidental_findings (tenant_id, appointment_id, patient_id, description, recommendation, recommended_procedure_id, due_date, radiologist, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,((now() AT TIME ZONE $9::text)::date + make_interval(months => $7::int))::date,$8,$10) RETURNING id, due_date::text AS prazo`,
    [ctx.tenantId, appointmentId, a.patient_id, b.descricao, b.recomendacao, b.procedimento_id ?? null, b.prazo_meses, b.radiologista, ctx.timezone, ator(ctx)]);
  await audit(db, ctx, { entity: 'incidental_finding', entityId: f.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  return { id: f.id as string, agendamento_id: appointmentId, ...b, prazo: f.prazo as string };
}

async function fecharCom(db: Db, ctx: Ctx, id: string, situacao: string, apId: string | null, motivo: string | null) {
  await db.query(`UPDATE incidental_findings SET closed_status = $2, closed_appointment_id = $3, closed_reason = $4, closed_by = $5, closed_at = now() WHERE id = $1`,
    [id, situacao, apId, motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'incidental_finding', entityId: id, action: 'fechamento', reason: motivo ?? undefined, diff: { situacao, agendamento_id: apId } });
}

export async function fechar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fechamentoSchema>) {
  const { rows: [f] } = await db.query(`SELECT id, patient_id, closed_status, recorded_at FROM incidental_findings WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Achado incidental');
  if (f.closed_status) throw new AppError(409, 'ACHADO_FECHADO', `O seguimento já está ${f.closed_status}`);
  if (b.situacao === 'marcado') {
    const { rows: [a] } = await db.query(`SELECT patient_id, status::text AS status, start_at FROM appointments WHERE id = $1`, [b.agendamento_id]);
    if (!a) throw notFound('Agendamento do seguimento');
    if (a.patient_id !== f.patient_id || !ATIVOS.includes(a.status) || new Date(a.start_at) <= new Date(f.recorded_at))
      throw new AppError(422, 'SEGUIMENTO_INVALIDO', 'O seguimento precisa ser um agendamento ativo do mesmo paciente, depois do achado');
  }
  await fecharCom(db, ctx, id, b.situacao, b.agendamento_id ?? null, b.motivo ?? null);
  return { id, situacao: b.situacao };
}

/** Na marcação (depois do INSERT): fecha o seguimento aberto do procedimento recomendado. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string }) {
  const { rows } = await db.query(
    `SELECT id, description FROM incidental_findings WHERE patient_id = $1 AND recommended_procedure_id = $2 AND closed_status IS NULL ORDER BY due_date FOR UPDATE`,
    [a.patientId, a.procedureId]);
  if (!rows.length) return null;
  for (const f of rows) await fecharCom(db, ctx, f.id, 'marcado', a.appointmentId, null);
  return `Seguimento de achado incidental marcado: ${rows.map((f: any) => f.description).join('; ')}.`;
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT f.*, f.due_date::text AS prazo, a.protocol, a.start_at, p.name, p.medical_record, pr.name AS exame, rp.name AS seguimento,
            ca.protocol AS seg_protocolo, ca.start_at AS seg_inicio, f.closed_status IS NULL AND f.due_date < (now() AT TIME ZONE $2::text)::date AS vencido
       FROM incidental_findings f JOIN appointments a ON a.id = f.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN patients p ON p.id = f.patient_id LEFT JOIN procedures rp ON rp.id = f.recommended_procedure_id
       LEFT JOIN appointments ca ON ca.id = f.closed_appointment_id
      WHERE $1 = 'todos' OR (f.closed_status IS NULL AND ($1 = 'abertos' OR f.due_date < (now() AT TIME ZONE $2::text)::date))
      ORDER BY f.closed_status IS NOT NULL, f.due_date LIMIT 300`, [q.situacao, ctx.timezone]);
  const itens = rows.map((f: any) => ({ id: f.id, paciente: { nome: f.name, prontuario: f.medical_record },
    exame: { id: f.appointment_id, protocolo: f.protocol, inicio: f.start_at, nome: f.exame }, descricao: f.description, recomendacao: f.recommendation,
    procedimento: f.seguimento, radiologista: f.radiologist, prazo: f.prazo, vencido: f.vencido, registrado: { em: f.recorded_at, por: f.recorded_by },
    fechamento: f.closed_status ? { situacao: f.closed_status, motivo: f.closed_reason, por: f.closed_by, em: f.closed_at,
      agendamento: f.closed_appointment_id ? { id: f.closed_appointment_id, protocolo: f.seg_protocolo, inicio: f.seg_inicio } : null } : null }));
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE closed_status IS NULL)::int AS abertos,
            count(*) FILTER (WHERE closed_status IS NULL AND due_date < (now() AT TIME ZONE $1::text)::date)::int AS vencidos FROM incidental_findings`, [ctx.timezone]);
  return { situacao: q.situacao, resumo: r, itens };
}
