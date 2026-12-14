/**
 * Antecipação de consulta (ADR-201).
 *  - Pedido: o paciente marcado (bot com o telefone do titular ou do responsável, ou a equipe) pede para ser avisado se
 *    abrir vaga antes, com o mesmo profissional ou qualquer um, e com o aviso mínimo que precisa (1 a 168 h).
 *  - Vaga liberada: early_offer_next (SQL) reserva a vaga para o pedido mais antigo compatível (slot_holds, origem
 *    'antecipacao'), antes da oferta em cascata da lista de espera, com o evento appointment.earlier_slot_offered.
 *  - Aceitar: remarca para a vaga (regras da equipe: a vaga já foi escolhida); o horário antigo volta à agenda e entra na
 *    mesma roda. Recusar: mantém o horário (o pedido continua) e a vaga segue adiante. Sem resposta, o pg_cron faz o mesmo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment, publicView, rescheduleAppointment } from './appointments.js';
import { notifyWaitlist } from './waitlist.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dono = { telefone: z.string().trim().min(8).max(30).optional(), cpf: z.string().trim().max(14).optional() };
export const pedidoSchema = z.object({ ...dono, qualquer_profissional: z.boolean().default(false),
  aviso_minimo_horas: z.number().int().min(1).max(168).default(24) }).strict();
export const donoSchema = z.object(dono).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });

const ATIVOS = ['agendado', 'confirmado'];

export async function pedir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof pedidoSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!ATIVOS.includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  if (new Date(dto.inicio) <= new Date()) throw new AppError(422, 'HORARIO_PASSADO', 'Agendamento já passou');
  const { rows: [r] } = await db.query(
    `INSERT INTO early_requests (tenant_id, appointment_id, patient_id, any_professional, min_notice_hours, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, appointmentId, dto._internal.patient_id, b.qualquer_profissional, b.aviso_minimo_horas, ator(ctx)]);
  if (!r) throw new AppError(409, 'PEDIDO_EXISTENTE', 'Já há um pedido de antecipação ativo para este agendamento');
  await audit(db, ctx, { entity: 'early_request', entityId: r.id, action: 'inclusao',
    diff: { protocolo: dto.protocolo, qualquer_profissional: b.qualquer_profissional, aviso_minimo_horas: b.aviso_minimo_horas } });
  return { id: r.id as string, status: 'ativo', agendamento: { id: dto.id, protocolo: dto.protocolo, inicio: dto.inicio },
    qualquer_profissional: b.qualquer_profissional, aviso_minimo_horas: b.aviso_minimo_horas };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof donoSchema>) {
  const { rows: [r] } = await db.query(`SELECT * FROM early_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Pedido de antecipação');
  await assertOwnership(db, ctx, await getAppointment(db, ctx, r.appointment_id), b);
  if (r.status !== 'ativo') throw new AppError(409, 'PEDIDO_ENCERRADO', `O pedido está ${r.status}`);
  await db.query(`UPDATE early_requests SET status = 'cancelado', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'early_request', entityId: id, action: 'cancelamento' });
  return { id, status: 'cancelado' };
}

async function travar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof donoSchema>) {
  const { rows: [o] } = await db.query(
    `SELECT o.*, h.status AS hold_status, h.procedure_id, h.professional_id, h.room_id, h.equipment_id, h.chair_id, h.start_at, h.end_at
       FROM early_offers o JOIN slot_holds h ON h.id = o.hold_id WHERE o.id = $1 FOR UPDATE OF o`, [id]);
  if (!o) throw notFound('Oferta de antecipação');
  if (o.status !== 'ofertada') throw new AppError(409, 'OFERTA_RESPONDIDA', `A oferta já está ${o.status}`);
  if (o.hold_status !== 'ativa' || new Date(o.expires_at) <= new Date())
    throw new AppError(409, 'OFERTA_VENCIDA', 'O prazo para responder acabou: a vaga seguiu adiante');
  await assertOwnership(db, ctx, await getAppointment(db, ctx, o.appointment_id), b);
  return o;
}
const soltar = (db: Db, holdId: string, por: string) =>
  db.query(`UPDATE slot_holds SET status = 'liberada', released_at = now(), released_by = $2 WHERE id = $1 AND status = 'ativa'`, [holdId, por]);

export async function aceitar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof donoSchema>) {
  const o = await travar(db, ctx, id, b);
  const slot = encodeSlot({ tn: ctx.tenantId, pc: o.procedure_id, tp: null, s: new Date(o.start_at).toISOString(), e: new Date(o.end_at).toISOString(),
    pf: o.professional_id, rm: o.room_id, eq: o.equipment_id, ch: o.chair_id, bd: null });
  // na mesma transação: a reserva sai, o pedido fecha e a remarcação ocupa a vaga (o horário antigo volta à agenda)
  await soltar(db, o.hold_id, `${ator(ctx)}: aceitou a antecipação`);
  await db.query(`UPDATE early_requests SET status = 'atendido', closed_at = now(), closed_by = $2 WHERE id = $1`, [o.request_id, ator(ctx)]);
  const r = await rescheduleAppointment(db, { ...ctx, isBot: false }, o.appointment_id, { slot_token: slot, motivo: 'Antecipação: vaga mais cedo' });
  await db.query(`UPDATE early_offers SET status = 'aceita', answered_at = now(), answered_by = $2, new_appointment_id = $3 WHERE id = $1`,
    [id, ator(ctx), r.novo_agendamento.id]);
  await audit(db, ctx, { entity: 'early_offer', entityId: id, action: 'aceite', oldStatus: 'ofertada', newStatus: 'aceita',
    diff: { de: r.agendamento_anterior.protocolo, para: r.novo_agendamento.protocolo } });
  return { oferta_id: id, status: 'aceita', ...r };
}

export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof donoSchema>) {
  const o = await travar(db, ctx, id, b);
  await db.query(`UPDATE early_offers SET status = 'recusada', answered_at = now(), answered_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await soltar(db, o.hold_id, `${ator(ctx)}: manteve o horário`);
  await audit(db, ctx, { entity: 'early_offer', entityId: id, action: 'recusa', oldStatus: 'ofertada', newStatus: 'recusada' });
  // a vaga segue: o próximo pedido, a oferta em cascata, o sobreaviso ou o aviso da fila
  const { rows: [f] } = await db.query(
    `SELECT a.id, a.type, a.procedure_id, a.specialty_id, a.professional_id, a.start_at, p.name AS procedure_name
       FROM appointments a JOIN procedures p ON p.id = a.procedure_id WHERE a.id = $1`, [o.origin_appointment_id]);
  const seguiu = await notifyWaitlist(db, ctx, { ...f, start_at: new Date(f.start_at) });
  return { oferta_id: id, status: 'recusada', vaga_seguiu: seguiu > 0 };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { rows } = await db.query(
    `SELECT r.*, a.protocol, a.start_at, a.status AS ag_status, p.name AS paciente, p.medical_record, pr.name AS procedimento, pf.name AS profissional,
            (SELECT coalesce(json_agg(json_build_object('id', o.id, 'status', o.status, 'vaga', h.start_at, 'ofertada_em', o.offered_at,
                                                        'vence_em', o.expires_at, 'novo', na.protocol) ORDER BY o.offered_at), '[]')
               FROM early_offers o JOIN slot_holds h ON h.id = o.hold_id LEFT JOIN appointments na ON na.id = o.new_appointment_id
              WHERE o.request_id = r.id) AS ofertas
       FROM early_requests r JOIN appointments a ON a.id = r.appointment_id JOIN patients p ON p.id = r.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE r.status = 'ativo' OR r.closed_at >= now() - make_interval(days => $1)
      ORDER BY (r.status = 'ativo') DESC, a.start_at LIMIT 300`, [q.dias]);
  const pedidos = rows.map((r: any) => ({
    id: r.id as string, situacao: r.status === 'ativo' && !ATIVOS.includes(r.ag_status) ? 'encerrado' : r.status as string,
    paciente: { nome: r.paciente, prontuario: r.medical_record },
    agendamento: { id: r.appointment_id, protocolo: r.protocol, inicio: r.start_at, status: r.ag_status, procedimento: r.procedimento, profissional: r.profissional },
    qualquer_profissional: r.any_professional, aviso_minimo_horas: r.min_notice_hours,
    criado: { em: r.created_at, por: r.created_by }, ofertas: r.ofertas }));
  const ofs = pedidos.flatMap((p) => p.ofertas as any[]);
  return { pedidos, resumo: { ativos: pedidos.filter((p) => p.situacao === 'ativo').length, antecipados: pedidos.filter((p) => p.situacao === 'atendido').length,
    em_oferta: ofs.filter((o) => o.status === 'ofertada').length, recusas: ofs.filter((o) => o.status === 'recusada').length } };
}
export { publicView };
