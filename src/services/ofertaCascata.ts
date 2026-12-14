/**
 * Oferta em cascata da lista de espera (ADR-197).
 *  - Regra do hospital: minutos para responder (15 a 1440) e a antecedência mínima da vaga para ainda oferecer
 *    (0 a 1440 min). Uma regra ativa; a nova substitui a anterior; só é desativada. Sem regra, vale o aviso antigo
 *    (os 3 primeiros da fila, quem marcar primeiro fica).
 *  - Vaga liberada: waitlist_offer_next (SQL) reserva o horário para o primeiro elegível da fila (prioridade, depois a
 *    entrada), com o evento waitlist.slot_offered. A reserva (slot_holds, origem 'lista_espera') tira a vaga da busca.
 *  - Aceitar: o agendamento usa a reserva e liga a entrada da fila (vaga já escolhida pela fila: regras da equipe).
 *    Recusar: a reserva é liberada, o paciente volta para a fila e a vaga segue para o próximo na hora. Sem resposta, o
 *    pg_cron (advance_waitlist_offers, a cada 5 min) faz o mesmo. O bot informa o telefone do paciente (ou do responsável).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema } from './appointments.js';
import { findPatients } from './patients.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  minutos_resposta: z.number().int().min(15).max(1440),
  antecedencia_minima_min: z.number().int().min(0).max(1440).default(60),
}).strict();
export const respostaSchema = z.object({ telefone: z.string().trim().min(8).max(30).optional(), aceita_particular: z.boolean().optional() }).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });

const viewRegra = (r: any) => r && ({ id: r.id as string, minutos_resposta: r.offer_minutes as number, antecedencia_minima_min: r.min_lead_minutes as number,
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM waitlist_cascade_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [atual] } = await db.query(`SELECT id FROM waitlist_cascade_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE waitlist_cascade_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO waitlist_cascade_rules (tenant_id, offer_minutes, min_lead_minutes, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.minutos_resposta, b.antecedencia_minima_min, ator(ctx)]);
  await audit(db, ctx, { entity: 'waitlist_cascade_rule', entityId: r.id, action: 'inclusao', diff: { ...b, substitui: atual?.id ?? null } });
  return config(db);
}
export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM waitlist_cascade_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'A oferta em cascata já está desligada');
  await db.query(`UPDATE waitlist_cascade_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'waitlist_cascade_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}

/**
 * Na liberação da vaga, numa ida ao banco: primeiro a antecipação (ADR-201), depois a cascata da lista de espera.
 * antecipacao: oferta criada; cascata: null = desligada, 1 = oferecida, 0 = ninguém (ou não dá tempo).
 */
export async function aoLiberar(db: Db, origemId: string): Promise<{ antecipacao: boolean; cascata: number | null }> {
  const { rows: [r] } = await db.query(
    `SELECT x.ant IS NOT NULL AS ant, x.ligada, CASE WHEN x.ant IS NULL AND x.ligada THEN waitlist_offer_next($1) END AS oferta
       FROM (SELECT early_offer_next($1) AS ant, EXISTS (SELECT 1 FROM waitlist_cascade_rules WHERE active) AS ligada OFFSET 0) x`, [origemId]);
  return { antecipacao: r.ant, cascata: r.ligada ? (r.oferta ? 1 : 0) : null };
}

async function travar(db: Db, ctx: Ctx, id: string, telefone?: string) {
  const { rows: [o] } = await db.query(
    `SELECT o.*, h.status AS hold_status, h.expires_at AS hold_expira, h.procedure_id, h.professional_id, h.room_id, h.equipment_id, h.chair_id,
            h.start_at, h.end_at FROM waitlist_offers o JOIN slot_holds h ON h.id = o.hold_id WHERE o.id = $1 FOR UPDATE OF o`, [id]);
  if (!o) throw notFound('Oferta');
  if (o.status !== 'ofertada') throw new AppError(409, 'OFERTA_RESPONDIDA', `A oferta já está ${o.status}`);
  if (o.hold_status !== 'ativa' || new Date(o.expires_at) <= new Date())
    throw new AppError(409, 'OFERTA_VENCIDA', 'O prazo para responder acabou: a vaga seguiu para o próximo da fila');
  if (ctx.isBot) {
    if (!telefone) throw new AppError(422, 'TELEFONE_OBRIGATORIO', 'Informe o telefone do paciente');
    const achados = await findPatients(db, { telefone });
    if (!achados.some((p: any) => p.id === o.patient_id)) throw new AppError(403, 'ACESSO_NEGADO', 'Esta oferta é de outro paciente');
  }
  return o;
}

export async function aceitar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof respostaSchema>) {
  const o = await travar(db, ctx, id, b.telefone);
  const slot = encodeSlot({ tn: ctx.tenantId, pc: o.procedure_id, tp: null, s: new Date(o.start_at).toISOString(), e: new Date(o.end_at).toISOString(),
    pf: o.professional_id, rm: o.room_id, eq: o.equipment_id, ch: o.chair_id, bd: null });
  // a vaga já foi escolhida pela fila: o agendamento segue as regras da equipe (o bot só repassa o "sim")
  const equipe: Ctx = { ...ctx, isBot: false };
  const ag = await createAppointment(db, equipe, createAppointmentSchema.parse({
    slot_token: slot, reserva_id: o.hold_id, paciente: { id: o.patient_id }, waitlist_id: o.waitlist_id,
    aceita_particular: b.aceita_particular ?? false, observacoes: 'Vaga aceita na oferta da lista de espera' }));
  await db.query(`UPDATE waitlist_offers SET status = 'aceita', answered_at = now(), answered_by = $2, appointment_id = $3 WHERE id = $1`, [id, ator(ctx), ag.id]);
  await audit(db, ctx, { entity: 'waitlist_offer', entityId: id, action: 'aceite', oldStatus: 'ofertada', newStatus: 'aceita', diff: { agendamento: ag.protocolo } });
  return { oferta_id: id, status: 'aceita', agendamento: ag };
}

export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof respostaSchema>) {
  const o = await travar(db, ctx, id, b.telefone);
  await db.query(`UPDATE waitlist_offers SET status = 'recusada', answered_at = now(), answered_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await db.query(`UPDATE slot_holds SET status = 'liberada', released_at = now(), released_by = $2 WHERE id = $1`, [o.hold_id, `${ator(ctx)}: recusou a oferta`]);
  await db.query(`UPDATE waitlist SET status = 'aguardando' WHERE id = $1 AND status = 'notificado'`, [o.waitlist_id]);
  await audit(db, ctx, { entity: 'waitlist_offer', entityId: id, action: 'recusa', oldStatus: 'ofertada', newStatus: 'recusada' });
  const { rows: [n] } = await db.query(`SELECT waitlist_offer_next($1) AS id`, [o.origin_appointment_id]);
  return { oferta_id: id, status: 'recusada', proxima_oferta_id: n.id as string | null };
}

/** Painel: as vagas oferecidas nos últimos N dias, com a sequência de ofertas de cada uma. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { regra } = await config(db);
  const { rows } = await db.query(
    `SELECT o.*, a.protocol AS origem_protocolo, a.start_at AS inicio, pr.name AS procedimento, pf.name AS profissional,
            p.name AS paciente, p.medical_record, w.priority, ag.protocol AS agendamento_protocolo
       FROM waitlist_offers o JOIN appointments a ON a.id = o.origin_appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id JOIN patients p ON p.id = o.patient_id JOIN waitlist w ON w.id = o.waitlist_id
       LEFT JOIN appointments ag ON ag.id = o.appointment_id
      WHERE o.offered_at >= now() - make_interval(days => $1) ORDER BY a.start_at, o.position LIMIT 500`, [q.dias]);
  const vagas = new Map<string, any>();
  for (const r of rows) {
    const v = vagas.get(r.origin_appointment_id) ?? { origem: { id: r.origin_appointment_id, protocolo: r.origem_protocolo }, inicio: r.inicio,
      procedimento: r.procedimento, profissional: r.profissional, ofertas: [] as any[] };
    v.ofertas.push({ id: r.id, posicao: r.position, status: r.status, paciente: { nome: r.paciente, prontuario: r.medical_record }, prioridade: r.priority,
      ofertada_em: r.offered_at, vence_em: r.expires_at, respondida: r.answered_at ? { em: r.answered_at, por: r.answered_by } : null,
      agendamento: r.agendamento_protocolo ?? null });
    vagas.set(r.origin_appointment_id, v);
  }
  const lista = [...vagas.values()].map((v) => ({ ...v,
    situacao: v.ofertas.some((o: any) => o.status === 'aceita') ? 'preenchida' : v.ofertas.some((o: any) => o.status === 'ofertada') ? 'em_oferta' : 'encerrada' }));
  return { regra, vagas: lista,
    resumo: { vagas: lista.length, preenchidas: lista.filter((v) => v.situacao === 'preenchida').length, em_oferta: lista.filter((v) => v.situacao === 'em_oferta').length,
      ofertas: rows.length, recusas: rows.filter((r: any) => r.status === 'recusada').length, sem_resposta: rows.filter((r: any) => r.status === 'expirada').length } };
}
