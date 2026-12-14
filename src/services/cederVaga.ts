/**
 * Ceder a vaga (ADR-202).
 *  - O titular (bot com o telefone do titular ou de um responsável, ou a equipe) passa o horário para outro paciente.
 *  - Numa transação: o original é cancelado sem ir para a fila de espera e sem taxa; o novo é marcado no mesmo horário com
 *    as regras de sempre do canal (cobertura, conflitos, limites, débito). Falhou o novo, nada muda.
 *  - No bot, o novo paciente é achado pelo CPF com o telefone da conversa (o próprio ou de responsável), como na família.
 *  - Evento appointment.transferred (de/para); o novo agendamento sai com o aviso de criação de sempre.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { assertOwnership, createAppointment, createAppointmentSchema, getAppointment, patientRefSchema, publicView, releaseAppointment } from './appointments.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const cederSchema = z.object({
  telefone: z.string().trim().min(8).max(30).optional(), cpf: z.string().trim().max(14).optional(),
  paciente: patientRefSchema, aceita_particular: z.boolean().default(false), motivo: z.string().trim().max(300).optional(),
}).strict();
export const listaSchema = z.object({ dias: z.coerce.number().int().min(1).max(180).default(60) });

export async function ceder(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cederSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  if (new Date(dto.inicio) <= new Date()) throw new AppError(422, 'HORARIO_PASSADO', 'Agendamento já passou');
  const { rows: [a] } = await db.query(`SELECT * FROM appointments WHERE id = $1`, [id]);
  if (a.series_id || a.group_id || a.cycle_plan_id) throw new AppError(422, 'AGENDAMENTO_EM_SERIE', 'Agendamento de série, jornada ou ciclo não é cedido: fale com a recepção');
  const slot = encodeSlot({ tn: ctx.tenantId, pc: a.procedure_id, tp: a.therapy_protocol_id ?? null, s: new Date(a.start_at).toISOString(),
    e: new Date(a.end_at).toISOString(), pf: a.professional_id, rm: a.room_id, eq: a.equipment_id, ch: a.chair_id, bd: null });
  const motivo = `Vaga cedida${b.motivo ? `: ${b.motivo}` : ''}`;
  await releaseAppointment(db, ctx, dto, 'cancelado', motivo, { semFila: true });
  // no bot, o novo paciente é achado com o telefone da conversa (o próprio ou de responsável) e o CPF
  const paciente = ctx.isBot ? { ...b.paciente, telefone: b.paciente.telefone ?? b.telefone } : b.paciente;
  const novo = await createAppointment(db, ctx, createAppointmentSchema.parse({ slot_token: slot, paciente, aceita_particular: b.aceita_particular,
    observacoes: `Vaga cedida por ${dto.paciente.nome.split(' ')[0]} (${dto.protocolo})` }), { ignoreId: id });
  // a visão do bot não traz o id do paciente: lido do novo agendamento
  const { rows: [np] } = await db.query(`SELECT patient_id FROM appointments WHERE id = $1`, [novo.id]);
  if (np.patient_id === dto._internal.patient_id) throw new AppError(422, 'MESMO_PACIENTE', 'A vaga precisa ir para outro paciente');
  const { rows: [t] } = await db.query(
    `INSERT INTO appointment_transfers (tenant_id, from_appointment_id, to_appointment_id, from_patient_id, to_patient_id, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [ctx.tenantId, id, novo.id, dto._internal.patient_id, np.patient_id, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_transfer', entityId: t.id, action: 'cessao', diff: { de: dto.protocolo, para: novo.protocolo } });
  await enqueue(db, ctx.tenantId, 'appointment.transferred', {
    cessao_id: t.id, de: { id, protocolo: dto.protocolo, paciente: { nome: dto.paciente.nome, telefone: dto._internal.phone } },
    para: { id: novo.id, protocolo: novo.protocolo, paciente: { nome: novo.paciente?.nome } }, inicio: dto.inicio, procedimento: dto.procedimento.nome,
  });
  return { cessao_id: t.id as string, agendamento_cedido: { id, protocolo: dto.protocolo, status: 'cancelado' }, novo_agendamento: novo };
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT t.*, fa.protocol AS de_protocolo, fa.start_at, fp.name AS de_nome, ta.protocol AS para_protocolo, ta.status AS para_status,
            tp.name AS para_nome, pr.name AS procedimento
       FROM appointment_transfers t JOIN appointments fa ON fa.id = t.from_appointment_id JOIN appointments ta ON ta.id = t.to_appointment_id
       JOIN patients fp ON fp.id = t.from_patient_id JOIN patients tp ON tp.id = t.to_patient_id JOIN procedures pr ON pr.id = fa.procedure_id
      WHERE t.created_at >= now() - make_interval(days => $1) ORDER BY t.created_at DESC LIMIT 300`, [q.dias]);
  return { cessoes: rows.map((r: any) => ({ id: r.id, inicio: r.start_at, procedimento: r.procedimento, motivo: r.reason,
    de: { protocolo: r.de_protocolo, paciente: r.de_nome }, para: { protocolo: r.para_protocolo, paciente: r.para_nome, status: r.para_status },
    criado: { em: r.created_at, por: r.created_by } })) };
}
export { publicView };
