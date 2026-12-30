/**
 * Registro de óbito (ADR-172).
 *  - A recepção registra o óbito: a agenda futura é cancelada (sem aviso ao paciente), a fila de espera, os retornos,
 *    as consultas de resultado abertas e as reservas sem hora marcada também; o link do portal é revogado.
 *  - O LigaZap recebe `patient.deceased` para parar as automações daquele telefone.
 *  - Paciente com óbito ativo não é agendado (422 PACIENTE_FALECIDO), não recebe link do portal, sai da régua de cobrança
 *    e dos convites de rastreamento.
 *  - Só o administrador anula um registro feito por engano; a anulação é final e não desfaz os cancelamentos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { todasAsUnidades } from './unidades.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { releaseAppointments } from './appointments.js';
import * as motivosCancel from './motivosCancelamento.js';
import { aoAnularObito } from './cuidador.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MOTIVO = 'Óbito do paciente';
export const FONTES = { familia: 'Família', hospital: 'Óbito no hospital', declaracao_obito: 'Declaração de óbito', outro: 'Outro' } as const;
export const registrarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data_obito: dia,
  fonte: z.enum(['familia', 'hospital', 'declaracao_obito', 'outro']),
  observacoes: z.string().trim().min(1).max(300).optional(),
}).strict();
export const anularSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['ativos', 'todos']).default('ativos'), busca: z.string().trim().max(60).optional() });

const view = (r: any) => ({ id: r.id as string, paciente: { id: r.patient_id, nome: r.name, prontuario: r.medical_record },
  data_obito: r.death_date as string, fonte: r.source as string, fonte_nome: FONTES[r.source as keyof typeof FONTES],
  observacoes: r.notes as string | null, efeitos: r.summary, situacao: r.revoked_at ? 'anulado' : 'ativo',
  registrado: { em: r.created_at as Date, por: r.created_by as string },
  anulado: r.revoked_at ? { em: r.revoked_at as Date, por: r.revoked_by as string, motivo: r.revoke_reason as string } : null });
const SQL = `SELECT d.*, p.name, p.medical_record FROM patient_deaths d JOIN patients p ON p.id = d.patient_id`;

/** Óbito ativo do paciente, ou null. */
export async function ativo(db: Db, patientId: string): Promise<{ data_obito: string } | null> {
  const { rows: [r] } = await db.query(`SELECT death_date FROM patient_deaths WHERE patient_id = $1 AND revoked_at IS NULL`, [patientId]);
  return r ? { data_obito: r.death_date } : null;
}
export async function verificar(db: Db, patientId: string) {
  const o = await ativo(db, patientId);
  if (o) throw new AppError(422, 'PACIENTE_FALECIDO', `Há registro de óbito do paciente em ${o.data_obito.split('-').reverse().join('/')}: não é possível agendar.`);
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof registrarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record, phone_whatsapp, birth_date FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('obito:' || $1::text))`, [p.id]);
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  if (b.data_obito > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data do óbito não pode ser futura');
  if (p.birth_date && b.data_obito < p.birth_date) throw new AppError(422, 'DATA_INVALIDA', 'A data do óbito é anterior ao nascimento');
  if (await ativo(db, p.id)) throw new AppError(409, 'OBITO_JA_REGISTRADO', 'O óbito deste paciente já está registrado');

  // Agenda futura: cancelada sem aviso ao paciente (nenhum appointment.cancelled), com o motivo padronizado "Óbito" se houver.
  const { rows: futuros } = await db.query(
    `SELECT id FROM appointments WHERE patient_id = $1 AND status IN ('agendado','confirmado') AND start_at > now() ORDER BY start_at`, [p.id]);
  const ids = futuros.map((a) => a.id as string);
  await todasAsUnidades(db);   // a agenda futura é cancelada em todas as unidades
  await releaseAppointments(db, ctx, ids, 'cancelado', MOTIVO);
  const { rows: [mot] } = await db.query(`SELECT id FROM cancellation_reasons WHERE code = 'obito' AND active`);
  for (const id of ids) await motivosCancel.registrar(db, ctx, id, mot?.id ?? null);
  const fila = (await db.query(`UPDATE waitlist SET status = 'cancelado' WHERE patient_id = $1 AND status IN ('aguardando','notificado')`, [p.id])).rowCount ?? 0;
  const retornos = (await db.query(
    `UPDATE follow_ups f SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE f.patient_id = $1 AND f.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM follow_up_appointment(f.tenant_id, f.patient_id, f.procedure_id, f.origin_appointment_id) m WHERE m.status = 'realizado')`,
    [p.id, ator(ctx), MOTIVO])).rowCount ?? 0;
  const consultas = (await db.query(
    `UPDATE result_consults SET status = 'dispensada', dismissed_at = now(), dismissed_by = $2, dismiss_reason = $3 WHERE patient_id = $1 AND status = 'aberta'`,
    [p.id, ator(ctx), MOTIVO])).rowCount ?? 0;
  const semHora = (await db.query(
    `UPDATE walkin_bookings SET status = 'cancelada', closed_at = now(), closed_by = $2, close_reason = $3 WHERE patient_id = $1 AND status = 'reservada'`,
    [p.id, ator(ctx), MOTIVO])).rowCount ?? 0;
  const portal = (await db.query(
    `UPDATE portal_links SET revoked_at = now(), revoked_by = $2 WHERE patient_id = $1 AND revoked_at IS NULL`, [p.id, `${ator(ctx)}: óbito`])).rowCount ?? 0;
  await db.query(`UPDATE portal_sessions s SET ended_at = now() FROM portal_links l WHERE l.id = s.link_id AND l.patient_id = $1 AND s.ended_at IS NULL`, [p.id]);
  const summary = { agendamentos_cancelados: ids.length, fila_de_espera: fila, retornos, consultas_de_resultado: consultas, sem_hora_marcada: semHora, links_do_portal: portal };

  const { rows: [d] } = await db.query(
    `INSERT INTO patient_deaths (tenant_id, patient_id, death_date, source, notes, summary, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, p.id, b.data_obito, b.fonte, b.observacoes ?? null, JSON.stringify(summary), ator(ctx)]);
  // O LigaZap para lembretes, campanhas e cobranças deste telefone. Sem mensagem: ninguém é avisado pelo WhatsApp.
  await enqueue(db, ctx.tenantId, 'patient.deceased', { paciente: { prontuario: p.medical_record, telefone: p.phone_whatsapp }, data_obito: b.data_obito });
  await audit(db, ctx, { entity: 'patient_death', entityId: d.id, action: 'inclusao', diff: { prontuario: p.medical_record, data_obito: b.data_obito, fonte: b.fonte, ...summary } });
  return ver(db, d.id);
}

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  if (!r) throw notFound('Registro de óbito');
  return view(r);
}

export async function anular(db: Db, ctx: Ctx, id: string, b: z.infer<typeof anularSchema>) {
  const { rows: [r] } = await db.query(`SELECT revoked_at FROM patient_deaths WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Registro de óbito');
  if (r.revoked_at) throw new AppError(409, 'JA_ANULADO', 'O registro já foi anulado');
  await db.query(`UPDATE patient_deaths SET revoked_at = now(), revoked_by = $2, revoke_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await aoAnularObito(db, ctx, id);   // ninguém liga para a família por engano (ADR-714)
  await audit(db, ctx, { entity: 'patient_death', entityId: id, action: 'anulacao', reason: b.motivo });
  return ver(db, id);
}

export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${SQL} WHERE ($1 = 'todos' OR d.revoked_at IS NULL)
        AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%' OR p.medical_record = $2 OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = d.patient_id AND cp.cpf = nullif(regexp_replace($2, '\\D', '', 'g'), '')))
      ORDER BY d.created_at DESC LIMIT 200`, [q.situacao, q.busca ?? null]);
  return { registros: rows.map(view), fontes: Object.entries(FONTES).map(([codigo, nome]) => ({ codigo, nome })) };
}
