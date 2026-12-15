/**
 * Agenda durante a internação (ADR-210).
 *  - Paciente internado (reserva de leito "ocupado"): as consultas e exames ambulatoriais dele nos próximos 30 dias
 *    entram no painel (os que caem antes da previsão de alta vêm marcados).
 *  - A equipe decide, uma vez por agendamento: manter (o paciente vai do leito; com ou sem transporte interno) ou liberar
 *    (cancela com o motivo "paciente internado": a vaga segue para a lista de espera e o paciente é avisado).
 *  - Na internação, a resposta já diz quantos agendamentos precisam de decisão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { getAppointment, releaseAppointment, webhookData } from './appointments.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const decidirSchema = z.discriminatedUnion('decisao', [
  z.object({ decisao: z.literal('manter'), transporte_interno: z.boolean().default(false), observacao: z.string().trim().max(300).optional() }).strict(),
  z.object({ decisao: z.literal('liberar'), observacao: z.string().trim().max(300).optional() }).strict(),
]);

// Agendamentos ambulatoriais futuros de quem está internado (sem os que têm leito próprio, como a própria internação)
const AGENDA = `
  SELECT a.id, a.protocol, a.start_at, a.status, pr.name AS procedimento, pf.name AS profissional
    FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
   WHERE a.patient_id = i.patient_id AND a.status IN ('agendado','confirmado') AND a.start_at >= now()
     AND a.start_at < now() + interval '30 days'
     AND NOT EXISTS (SELECT 1 FROM bed_reservations x WHERE x.appointment_id = a.id AND x.status <> 'liberado')`;

export async function contarNaInternacao(db: Db, reservaId: string) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM (SELECT a0.patient_id FROM bed_reservations br JOIN appointments a0 ON a0.id = br.appointment_id WHERE br.id = $1) i,
            LATERAL (${AGENDA}) g WHERE NOT EXISTS (SELECT 1 FROM inpatient_appointment_reviews v WHERE v.appointment_id = g.id)`, [reservaId]);
  return r.n as number;
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `WITH i AS (
       SELECT DISTINCT ON (a0.patient_id) br.id AS reserva_id, lower(br.period) AS desde, upper(br.period) AS previsao, b.code AS leito, b.unit AS unidade,
              a0.patient_id, p.name, p.medical_record
         FROM bed_reservations br JOIN beds b ON b.id = br.bed_id JOIN appointments a0 ON a0.id = br.appointment_id
         JOIN patients p ON p.id = a0.patient_id
        WHERE br.status = 'ocupado' ORDER BY a0.patient_id, lower(br.period) DESC)
     SELECT i.*, g.*, v.decision, v.internal_transport, v.note, v.decided_by, v.decided_at
       FROM i JOIN LATERAL (${AGENDA}) g ON true
       LEFT JOIN inpatient_appointment_reviews v ON v.appointment_id = g.id
      ORDER BY i.name, g.start_at LIMIT 500`);
  const porPaciente = new Map<string, any>();
  for (const r of rows) {
    let p = porPaciente.get(r.patient_id);
    if (!p) porPaciente.set(r.patient_id, p = { reserva_id: r.reserva_id, leito: r.leito, unidade: r.unidade,
      paciente: { id: r.patient_id, nome: r.name, prontuario: r.medical_record },
      internado_desde: r.desde, previsao_alta: r.previsao, agendamentos: [] as any[] });
    const fim = p.previsao_alta ? new Date(p.previsao_alta).getTime() : Infinity;
    p.agendamentos.push({ id: r.id, protocolo: r.protocol, inicio: r.start_at, procedimento: r.procedimento, profissional: r.profissional,
      antes_da_previsao_de_alta: new Date(r.start_at).getTime() < fim,
      decisao: r.decision ? { decisao: r.decision, transporte_interno: r.internal_transport, observacao: r.note, por: r.decided_by, em: r.decided_at } : null });
  }
  const internados = [...porPaciente.values()];
  const todos = internados.flatMap((p) => p.agendamentos);
  const { rows: [lib] } = await db.query(
    `SELECT count(*)::int AS n FROM inpatient_appointment_reviews WHERE decision = 'liberar' AND decided_at >= now() - interval '30 days'`);
  return { resumo: { internados_com_agenda: internados.length, a_decidir: todos.filter((a) => !a.decisao).length,
                     mantidos: todos.filter((a) => a.decisao?.decisao === 'manter').length, liberados_30d: lib.n }, internados };
}

export async function decidir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof decidirSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.patient_id, a.status, a.start_at, a.protocol FROM appointments a WHERE a.id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${a.status}`);
  const { rows: [br] } = await db.query(
    `SELECT br.id FROM bed_reservations br JOIN appointments a0 ON a0.id = br.appointment_id
      WHERE a0.patient_id = $1 AND br.status = 'ocupado' AND br.appointment_id <> $2 ORDER BY lower(br.period) DESC LIMIT 1`, [a.patient_id, a.id]);
  if (!br) throw new AppError(409, 'PACIENTE_NAO_INTERNADO', 'O paciente não está internado');
  const { rows: [ja] } = await db.query(`SELECT decision FROM inpatient_appointment_reviews WHERE appointment_id = $1`, [a.id]);
  if (ja) throw new AppError(409, 'JA_DECIDIDO', `Já decidido: ${ja.decision}`);
  const { rows: [v] } = await db.query(
    `INSERT INTO inpatient_appointment_reviews (tenant_id, appointment_id, bed_reservation_id, patient_id, decision, internal_transport, note, decided_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, a.id, br.id, a.patient_id, b.decisao, b.decisao === 'manter' ? b.transporte_interno : false, b.observacao ?? null, ator(ctx)]);
  let fila = 0;
  if (b.decisao === 'liberar') {
    const dto = await getAppointment(db, ctx, a.id, true);
    const motivo = `Paciente internado${b.observacao ? `: ${b.observacao}` : ''}`;
    const r = await releaseAppointment(db, ctx, dto, 'cancelado', motivo);
    fila = r.notified;
    await enqueue(db, ctx.tenantId, 'appointment.cancelled', webhookData(await getAppointment(db, ctx, a.id), { motivo }));
  }
  await audit(db, ctx, { entity: 'inpatient_appointment_review', entityId: v.id, action: b.decisao, reason: b.observacao,
    diff: { agendamento: a.protocol, transporte_interno: b.decisao === 'manter' ? b.transporte_interno : false } });
  return { id: v.id as string, agendamento: { id: a.id, protocolo: a.protocol, status: b.decisao === 'liberar' ? 'cancelado' : a.status },
           decisao: b.decisao, fila_espera_notificados: fila };
}
