/**
 * Troca de horário entre pacientes (ADR-205).
 *  - Dois pacientes com o mesmo procedimento trocam de horário, com o consentimento dos dois registrado (como cada um
 *    concordou: telefone, presencial, WhatsApp). Só a equipe faz (recepção e admin).
 *  - Numa transação: os dois originais são cancelados sem ir para a fila de espera e sem taxa; os dois novos nascem nos
 *    horários trocados com as regras de sempre (cobertura, conflitos, limites, débito). Falhou um lado, nada muda.
 *  - Não vale para série, jornada ou ciclo (o horário faz parte de um plano), nem para horário passado.
 *  - Evento appointment.swapped; cada novo agendamento sai com o aviso de criação de sempre.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema, getAppointment, releaseAppointment } from './appointments.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const protocolo = z.string().trim().min(3).max(40);
const consentimento = z.string().trim().min(3).max(200);
export const trocarSchema = z.object({
  protocolo_a: protocolo, protocolo_b: protocolo, consentimento_a: consentimento, consentimento_b: consentimento,
  aceita_particular: z.boolean().default(false), motivo: z.string().trim().max(300).optional(),
}).strict();
export const listaSchema = z.object({ dias: z.coerce.number().int().min(1).max(180).default(60) });

async function lado(db: Db, ctx: Ctx, prot: string) {
  const { rows: [a] } = await db.query(`SELECT * FROM appointments WHERE protocol = upper($1) FOR UPDATE`, [prot]);
  if (!a) throw new AppError(404, 'NAO_ENCONTRADO', `Agendamento ${prot} não encontrado`);
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento ${a.protocol} está ${a.status}`);
  if (new Date(a.start_at) <= new Date()) throw new AppError(422, 'HORARIO_PASSADO', `O agendamento ${a.protocol} já passou`);
  if (a.series_id || a.group_id || a.cycle_plan_id)
    throw new AppError(422, 'AGENDAMENTO_EM_SERIE', `O agendamento ${a.protocol} é de série, jornada ou ciclo e não entra em troca`);
  const dto = await getAppointment(db, ctx, a.id, true);
  const slot = encodeSlot({ tn: ctx.tenantId, pc: a.procedure_id, tp: a.therapy_protocol_id ?? null, s: new Date(a.start_at).toISOString(),
    e: new Date(a.end_at).toISOString(), pf: a.professional_id, rm: a.room_id, eq: a.equipment_id, ch: a.chair_id, bd: null });
  return { a, dto, slot };
}

export async function trocar(db: Db, ctx: Ctx, b: z.infer<typeof trocarSchema>) {
  if (b.protocolo_a.toUpperCase() === b.protocolo_b.toUpperCase()) throw new AppError(422, 'MESMO_AGENDAMENTO', 'Informe dois agendamentos diferentes');
  // trava sempre na mesma ordem (protocolo), para duas trocas cruzadas não se travarem
  const [p1, p2] = [b.protocolo_a, b.protocolo_b].sort((x, y) => x.toUpperCase().localeCompare(y.toUpperCase()));
  const l1 = await lado(db, ctx, p1), l2 = await lado(db, ctx, p2);
  const [A, B] = p1 === b.protocolo_a ? [l1, l2] : [l2, l1];
  if (A.a.patient_id === B.a.patient_id) throw new AppError(422, 'MESMO_PACIENTE', 'Os dois horários são do mesmo paciente: use a remarcação');
  if (A.a.procedure_id !== B.a.procedure_id) throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', 'A troca é só entre horários do mesmo procedimento');
  if (A.a.start_at.getTime() === B.a.start_at.getTime() && A.a.professional_id === B.a.professional_id)
    throw new AppError(422, 'MESMO_HORARIO', 'Os dois agendamentos já estão no mesmo horário');
  await releaseAppointment(db, ctx, A.dto, 'cancelado', `Troca de horário com ${B.a.protocol}`, { semFila: true });
  await releaseAppointment(db, ctx, B.dto, 'cancelado', `Troca de horário com ${A.a.protocol}`, { semFila: true });
  const staff = { ...ctx, isBot: false };
  const novoA = await createAppointment(db, staff, createAppointmentSchema.parse({ slot_token: B.slot, paciente: { id: A.a.patient_id },
    aceita_particular: b.aceita_particular, observacoes: `Troca de horário com ${B.a.protocol}` }), { ignoreId: B.a.id });
  const novoB = await createAppointment(db, staff, createAppointmentSchema.parse({ slot_token: A.slot, paciente: { id: B.a.patient_id },
    aceita_particular: b.aceita_particular, observacoes: `Troca de horário com ${A.a.protocol}` }), { ignoreId: A.a.id });
  const { rows: [t] } = await db.query(
    `INSERT INTO appointment_swaps (tenant_id, appointment_a_id, appointment_b_id, new_a_id, new_b_id, patient_a_id, patient_b_id,
                                    consent_a, consent_b, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, A.a.id, B.a.id, novoA.id, novoB.id, A.a.patient_id, B.a.patient_id, b.consentimento_a, b.consentimento_b, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_swap', entityId: t.id, action: 'troca', reason: b.motivo,
    diff: { a: { de: A.a.protocol, para: novoA.protocolo }, b: { de: B.a.protocol, para: novoB.protocolo }, consentimento_a: b.consentimento_a, consentimento_b: b.consentimento_b } });
  const lado_ = (orig: any, novo: any) => ({ protocolo_anterior: orig.a.protocol, inicio_anterior: orig.a.start_at.toISOString(),
    novo: { id: novo.id, protocolo: novo.protocolo, inicio: novo.inicio }, paciente: { nome: orig.dto.paciente.nome } });
  await enqueue(db, ctx.tenantId, 'appointment.swapped', { troca_id: t.id, procedimento: A.dto.procedimento.nome,
    a: lado_(A, novoA), b: lado_(B, novoB) });
  return { troca_id: t.id as string, a: { anterior: { protocolo: A.a.protocol, status: 'cancelado' }, novo: novoA },
    b: { anterior: { protocolo: B.a.protocol, status: 'cancelado' }, novo: novoB } };
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT t.*, aa.protocol AS a_prot, aa.start_at AS a_ini, ba.protocol AS b_prot, ba.start_at AS b_ini,
            na.protocol AS na_prot, na.status AS na_status, nb.protocol AS nb_prot, nb.status AS nb_status,
            pa.name AS a_nome, pb.name AS b_nome, pr.name AS procedimento
       FROM appointment_swaps t JOIN appointments aa ON aa.id = t.appointment_a_id JOIN appointments ba ON ba.id = t.appointment_b_id
       JOIN appointments na ON na.id = t.new_a_id JOIN appointments nb ON nb.id = t.new_b_id
       JOIN patients pa ON pa.id = t.patient_a_id JOIN patients pb ON pb.id = t.patient_b_id JOIN procedures pr ON pr.id = aa.procedure_id
      WHERE t.created_at >= now() - make_interval(days => $1) ORDER BY t.created_at DESC LIMIT 300`, [q.dias]);
  return { trocas: rows.map((r: any) => ({ id: r.id as string, procedimento: r.procedimento, motivo: r.reason,
    a: { paciente: r.a_nome, de: { protocolo: r.a_prot, inicio: r.a_ini }, para: { protocolo: r.na_prot, inicio: r.b_ini, status: r.na_status }, consentimento: r.consent_a },
    b: { paciente: r.b_nome, de: { protocolo: r.b_prot, inicio: r.b_ini }, para: { protocolo: r.nb_prot, inicio: r.a_ini, status: r.nb_status }, consentimento: r.consent_b },
    criado: { em: r.created_at, por: r.created_by } })) };
}
