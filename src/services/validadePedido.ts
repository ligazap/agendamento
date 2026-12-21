/**
 * Validade do pedido médico (ADR-275).
 *  - O admin define a validade do pedido em dias (7 a 365), geral ou por convênio; a do convênio vence a geral. Uma
 *    ativa por convênio (e uma geral); só desativada.
 *  - A recepção registra o pedido do exame (data de emissão, não futura, e o médico solicitante); só inserção; vale o
 *    mais recente.
 *  - Com validade configurada: aviso na marcação do exame; no check-in, sem pedido → 422 PEDIDO_NAO_REGISTRADO, pedido
 *    emitido há mais dias que a validade na data do exame → 422 PEDIDO_VENCIDO.
 *  - Painel do dia: os exames com a situação do pedido (sem pedido, válido, vencido).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export const regraSchema = z.object({ convenio_id: z.string().uuid().nullable().optional(), dias: z.number().int().min(7).max(365) }).strict();
export const pedidoSchema = z.object({ emitido_em: z.string().regex(DATA, 'use AAAA-MM-DD'), medico: z.string().trim().min(3).max(120) }).strict();
export const diaSchema = z.object({ data: z.string().regex(DATA).optional() }).strict();

/** Validade (dias) do exame `a`: a do convênio do atendimento, senão a geral. */
const VALIDADE = (a: string) => `(SELECT v.validity_days FROM request_validity_settings v WHERE v.active
   AND (v.insurer_id IS NULL OR v.insurer_id = (SELECT f.insurer_id FROM financial_records f WHERE f.appointment_id = ${a} ORDER BY f.created_at DESC LIMIT 1))
   ORDER BY v.insurer_id IS NULL LIMIT 1)`;
const PEDIDO = (a: string) => `(SELECT jsonb_build_object('id', q.id, 'emitido_em', q.issued_on, 'medico', q.physician, 'em', q.recorded_at, 'por', q.recorded_by)
   FROM appointment_requests q WHERE q.appointment_id = ${a} ORDER BY q.recorded_at DESC, q.id DESC LIMIT 1)`;

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT v.*, i.name AS convenio FROM request_validity_settings v LEFT JOIN insurers i ON i.id = v.insurer_id
      ORDER BY v.active DESC, i.name NULLS FIRST, v.created_at DESC LIMIT 200`);
  const { rows: cs } = await db.query(`SELECT id, name FROM insurers WHERE active ORDER BY name LIMIT 300`);
  return {
    itens: rows.map((v: any) => ({ id: v.id, ativa: v.active, convenio: v.insurer_id ? { id: v.insurer_id, nome: v.convenio } : null, dias: v.validity_days,
      criada: { em: v.created_at, por: v.created_by }, desativada: v.deactivated_at ? { em: v.deactivated_at, por: v.deactivated_by } : null })),
    convenios: cs.map((c: any) => ({ id: c.id, nome: c.name })),
  };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const conv = b.convenio_id ?? null;
  if (conv) {
    const { rows: [i] } = await db.query(`SELECT id FROM insurers WHERE id = $1`, [conv]);
    if (!i) throw notFound('Convênio');
  }
  const { rows: [dup] } = await db.query(`SELECT id FROM request_validity_settings WHERE active AND insurer_id IS NOT DISTINCT FROM $1::uuid`, [conv]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', conv ? 'O convênio já tem uma validade ativa: desative-a antes' : 'Já existe a validade geral: desative-a antes', { id: dup.id });
  const { rows: [v] } = await db.query(`INSERT INTO request_validity_settings (tenant_id, insurer_id, validity_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, conv, b.dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'request_validity_setting', entityId: v.id, action: 'criacao', diff: { convenio_id: conv, dias: b.dias } });
  return { id: v.id as string, convenio_id: conv, dias: b.dias, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [v] } = await db.query(`SELECT id, active FROM request_validity_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!v) throw notFound('Validade do pedido');
  if (!v.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE request_validity_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'request_validity_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function registrarPedido(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof pedidoSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, type::text AS tipo, status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'O pedido médico é registrado só para exames');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (b.emitido_em > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data de emissão do pedido não pode ser futura');
  const { rows: [q] } = await db.query(`INSERT INTO appointment_requests (tenant_id, appointment_id, issued_on, physician, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.emitido_em, b.medico, ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_request', entityId: q.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: q.id as string, agendamento_id: appointmentId, ...b, ...(await situacao(db, ctx, appointmentId)) };
}

async function situacao(db: Db, ctx: Ctx, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT ${VALIDADE('a.id')} AS dias, ${PEDIDO('a.id')} AS pedido, to_char(a.start_at AT TIME ZONE $2, 'YYYY-MM-DD') AS dia
       FROM appointments a WHERE a.id = $1`, [appointmentId, ctx.timezone]);
  if (!r) return { validade_dias: null, situacao: null };
  const vence = r.dias && r.pedido ? new Date(Date.parse(r.pedido.emitido_em) + r.dias * 864e5).toISOString().slice(0, 10) : null;
  const sit = !r.dias ? 'sem_regra' : !r.pedido ? 'sem_pedido' : r.dia > vence! ? 'vencido' : 'valido';
  return { validade_dias: r.dias as number | null, vence_em: vence, situacao: sit, data_exame: r.dia as string, pedido: r.pedido };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { tipo: string; insurerId: string | null }) {
  if (a.tipo !== 'exame') return null;
  const { rows: [v] } = await db.query(`SELECT validity_days AS dias FROM request_validity_settings WHERE active AND (insurer_id IS NULL OR insurer_id = $1::uuid)
     ORDER BY insurer_id IS NULL LIMIT 1`, [a.insurerId]);
  if (!v) return null;
  return `Pedido médico: vale ${v.dias} dias da emissão; registre o pedido antes do check-in (na data do exame ele precisa ter no máximo ${v.dias} dias).`;
}

/** No check-in (em_atendimento). */
export async function exigirNoCheckin(db: Db, ctx: Ctx, appointmentId: string) {
  const { rows: [t] } = await db.query(`SELECT type::text AS tipo FROM appointments WHERE id = $1`, [appointmentId]);
  if (t?.tipo !== 'exame') return;
  const s = await situacao(db, ctx, appointmentId);
  if (s.situacao === 'sem_pedido') throw new AppError(422, 'PEDIDO_NAO_REGISTRADO', `Registre o pedido médico (validade de ${s.validade_dias} dias) antes do check-in`);
  if (s.situacao === 'vencido') throw new AppError(422, 'PEDIDO_VENCIDO',
    `Pedido emitido em ${s.pedido.emitido_em} venceu em ${s.vence_em} (validade de ${s.validade_dias} dias): peça um pedido novo`, { vence_em: s.vence_em });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, ${VALIDADE('a.id')} AS dias, ${PEDIDO('a.id')} AS pedido,
            (SELECT i.name FROM financial_records f JOIN insurers i ON i.id = f.insurer_id WHERE f.appointment_id = a.id ORDER BY f.created_at DESC LIMIT 1) AS convenio
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.type = 'exame' AND a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date
      ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia]);
  const itens = rows.map((r: any) => {
    const vence = r.dias && r.pedido ? new Date(Date.parse(r.pedido.emitido_em) + r.dias * 864e5).toISOString().slice(0, 10) : null;
    const situacao = !r.dias ? 'sem_regra' : !r.pedido ? 'sem_pedido' : dia > vence! ? 'vencido' : 'valido';
    return { id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
      convenio: r.convenio ?? 'Particular', validade_dias: r.dias, pedido: r.pedido, vence_em: vence, situacao };
  });
  return { dia, resumo: { exames: itens.length, sem_pedido: itens.filter((i) => i.situacao === 'sem_pedido').length, vencidos: itens.filter((i) => i.situacao === 'vencido').length }, itens };
}
