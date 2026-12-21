/**
 * Exame interrompido (ADR-270).
 *  - A equipe registra o exame interrompido durante o atendimento (claustrofobia, movimento, reação ao contraste,
 *    mal-estar, falha do equipamento, outro com a observação): o agendamento é liberado como cancelado (sem
 *    faturamento, estoque estornado, sem oferta à fila) e a remarcação fica pendente.
 *  - Marcar o mesmo procedimento para o paciente fecha a pendência como remarcada, com aviso; ou a equipe dispensa com
 *    o motivo. Só o fechamento muda, uma vez.
 *  - Painel: as pendências e os motivos dos últimos 90 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { getAppointment, releaseAppointment } from './appointments.js';   // importação circular: só usado dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MOTIVOS: Record<string, string> = {
  claustrofobia: 'Claustrofobia', movimento: 'Movimento', reacao_contraste: 'Reação ao contraste', mal_estar: 'Mal-estar',
  falha_equipamento: 'Falha do equipamento', outro: 'Outro',
};

export const registroSchema = z.object({
  motivo: z.enum(['claustrofobia', 'movimento', 'reacao_contraste', 'mal_estar', 'falha_equipamento', 'outro']),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict().refine((b) => b.motivo !== 'outro' || !!b.observacao, { message: 'descreva o motivo na observação', path: ['observacao'] });
export const dispensaSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const painelSchema = z.object({ situacao: z.enum(['pendentes', 'todas']).default('pendentes') });

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  if (dto.status !== 'em_atendimento') throw new AppError(422, 'EXAME_NAO_EM_ATENDIMENTO', `Agendamento ${dto.status}: só o exame em atendimento é interrompido`);
  const { rows: [a] } = await db.query(`SELECT patient_id, procedure_id FROM appointments WHERE id = $1`, [appointmentId]);
  const { rows: [i] } = await db.query(
    `INSERT INTO exam_interruptions (tenant_id, appointment_id, patient_id, procedure_id, reason, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, a.patient_id, a.procedure_id, b.motivo, b.observacao ?? null, ator(ctx)]);
  await releaseAppointment(db, ctx, dto, 'cancelado', `Exame interrompido: ${MOTIVOS[b.motivo].toLowerCase()}`, { semFila: true });
  await audit(db, ctx, { entity: 'exam_interruption', entityId: i.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: i.id as string, agendamento_id: appointmentId, ...b, agendamento_status: 'cancelado', situacao: 'pendente' };
}

export async function dispensar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensaSchema>) {
  const { rows: [i] } = await db.query(`SELECT id, closed_status FROM exam_interruptions WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw notFound('Exame interrompido');
  if (i.closed_status) throw new AppError(409, 'INTERRUPCAO_FECHADA', `A pendência já foi fechada (${i.closed_status})`);
  await db.query(`UPDATE exam_interruptions SET closed_status = 'dispensado', closed_reason = $2, closed_by = $3, closed_at = now() WHERE id = $1`, [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_interruption', entityId: id, action: 'dispensa', reason: b.motivo });
  return { id, situacao: 'dispensado' };
}

/** Na marcação (depois do INSERT): fecha a pendência do mesmo procedimento, com aviso. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string }) {
  const { rows } = await db.query(
    `UPDATE exam_interruptions SET closed_status = 'remarcado', closed_appointment_id = $3, closed_by = $4, closed_at = now()
      WHERE patient_id = $1 AND procedure_id = $2 AND closed_status IS NULL RETURNING id, reason`, [a.patientId, a.procedureId, a.appointmentId, ator(ctx)]);
  if (!rows.length) return null;
  for (const r of rows) await audit(db, ctx, { entity: 'exam_interruption', entityId: r.id, action: 'remarcacao', diff: { agendamento: a.appointmentId } });
  return `Remarcação do exame interrompido (${rows.map((r: any) => MOTIVOS[r.reason].toLowerCase()).join(', ')}): combine com o paciente o que muda desta vez.`;
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const { rows } = await db.query(
    `SELECT i.*, a.protocol, a.start_at, pr.name AS exame, p.name, p.medical_record, c.protocol AS c_protocol, c.start_at AS c_start
       FROM exam_interruptions i JOIN appointments a ON a.id = i.appointment_id JOIN procedures pr ON pr.id = i.procedure_id JOIN patients p ON p.id = i.patient_id
       LEFT JOIN appointments c ON c.id = i.closed_appointment_id
      WHERE ($1 = 'todas' OR i.closed_status IS NULL) AND i.recorded_at > now() - interval '180 days'
      ORDER BY i.recorded_at DESC LIMIT 300`, [q.situacao]);
  const { rows: mot } = await db.query(
    `SELECT reason, count(*)::int AS n FROM exam_interruptions WHERE recorded_at > now() - interval '90 days' GROUP BY reason ORDER BY n DESC`);
  const { rows: [t] } = await db.query(`SELECT count(*) FILTER (WHERE closed_status IS NULL)::int AS pendentes FROM exam_interruptions`);
  return {
    resumo: { pendentes: t.pendentes, por_motivo: mot.map((m: any) => ({ motivo: m.reason, nome: MOTIVOS[m.reason], total: m.n })) },
    itens: rows.map((i: any) => ({ id: i.id, agendamento: { id: i.appointment_id, protocolo: i.protocol, inicio: i.start_at }, exame: i.exame,
      paciente: { id: i.patient_id, nome: i.name, prontuario: i.medical_record }, motivo: i.reason, motivo_nome: MOTIVOS[i.reason], observacao: i.notes,
      registro: { por: i.recorded_by, em: i.recorded_at }, situacao: i.closed_status ?? 'pendente',
      fechamento: i.closed_status ? { motivo: i.closed_reason, por: i.closed_by, em: i.closed_at,
        agendamento: i.closed_appointment_id ? { id: i.closed_appointment_id, protocolo: i.c_protocol, inicio: i.c_start } : null } : null })),
  };
}
