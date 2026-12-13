/**
 * Autorização prévia com prazo (ADR-186).
 *  - Pedido à operadora para o agendamento que aguarda a senha (financeiro "pendente de autorização"): canal,
 *    protocolo da operadora e prazo de resposta (padrão pelo tipo: consulta 14, exame 10, cirurgia 21 e medicação
 *    10 dias; ou informado). O paciente é avisado pelo LigaZap (evento appointment.authorization_requested).
 *  - Resposta: autorizada (com a senha) ou negada (com o motivo); vai para o financeiro do agendamento pelo fluxo de
 *    autorização de sempre (evento appointment.authorization_updated). Cancelar fecha o pedido sem resposta.
 *  - Painel: agendamentos ativos pendentes de autorização, com o risco: sem pedido, prazo vencido, prazo depois do
 *    atendimento, atendimento em até 48 h ou no prazo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { fmtLocal } from '../lib/format.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { updateAuthorization } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PRAZO_DIAS: Record<string, number> = { consulta: 14, exame: 10, cirurgia: 21, medicacao: 10 };
export const CANAIS = ['portal_operadora', 'telefone', 'email', 'tiss', 'presencial'] as const;
export const solicitarSchema = z.object({
  protocolo: z.string().trim().min(3).max(40),
  canal: z.enum(CANAIS),
  protocolo_operadora: z.string().trim().min(3).max(60).optional(),
  prazo_dias: z.number().int().min(1).max(60).optional(),
  observacoes: z.string().trim().min(3).max(300).optional(),
}).strict();
export const responderSchema = z.object({
  resultado: z.enum(['autorizada', 'negada']),
  senha: z.string().trim().min(1).max(40).optional(),
  numero_guia: z.string().trim().min(1).max(40).optional(),
  validade: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  observacoes: z.string().trim().min(3).max(300).optional(),
}).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();

const SQL = `SELECT r.*, a.protocol, a.start_at, a.type, a.status AS appt_status, p.name AS paciente, p.medical_record, i.name AS convenio, pr.name AS procedimento
  FROM authorization_requests r JOIN appointments a ON a.id = r.appointment_id JOIN patients p ON p.id = a.patient_id
  JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN insurers i ON i.id = r.insurer_id`;
const risco = (start: Date, due: Date | null) => {
  const now = Date.now();
  if (!due) return 'sem_pedido';
  if (due.getTime() < now) return 'prazo_vencido';
  if (start.getTime() - now < 48 * 3_600_000) return 'atendimento_48h';
  if (due.getTime() > start.getTime()) return 'vence_depois_do_atendimento';
  return 'no_prazo';
};
const view = (r: any) => ({ id: r.id as string, situacao: r.status as string,
  agendamento: { id: r.appointment_id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, tipo: r.type as string, procedimento: r.procedimento as string },
  paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, convenio: r.convenio as string | null,
  canal: r.channel as string, protocolo_operadora: r.operator_protocol as string | null, prazo: r.due_at as Date, observacoes: r.note as string | null,
  solicitado: { em: r.requested_at as Date, por: r.requested_by as string },
  resposta: r.result_at ? { em: r.result_at as Date, por: r.result_by as string, observacoes: r.result_note as string | null } : null,
  risco: r.status === 'solicitada' ? risco(new Date(r.start_at), new Date(r.due_at)) : null });

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  if (!r) throw notFound('Pedido de autorização');
  return view(r);
}

export async function solicitar(db: Db, ctx: Ctx, b: z.infer<typeof solicitarSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.type, a.status, a.start_at, f.status AS fin, f.insurer_id, p.name AS paciente, p.phone_whatsapp, pr.name AS procedimento, i.name AS convenio
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
      WHERE a.protocol = $1 FOR UPDATE OF a`, [b.protocolo]);
  if (!a) throw notFound('Agendamento');
  if (a.fin !== 'pendente_autorizacao') throw new AppError(409, 'SEM_PENDENCIA_AUTORIZACAO', 'O agendamento não está aguardando autorização do convênio');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', 'O agendamento não está ativo');
  const dias = b.prazo_dias ?? PRAZO_DIAS[a.type] ?? 10;
  let r: any;
  try {
    ({ rows: [r] } = await db.query(
      `INSERT INTO authorization_requests (tenant_id, appointment_id, insurer_id, operator_protocol, channel, due_at, note, requested_by)
       VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6), $7, $8) RETURNING id, due_at`,
      [ctx.tenantId, a.id, a.insurer_id, b.protocolo_operadora ?? null, b.canal, dias, b.observacoes ?? null, ator(ctx)]));
  } catch (e: any) {
    if (e?.code === '23505') throw new AppError(409, 'PEDIDO_ABERTO', 'Já há um pedido de autorização aberto para este agendamento');
    throw e;
  }
  await audit(db, ctx, { entity: 'authorization_request', entityId: r.id, action: 'solicitacao', newStatus: 'solicitada',
    diff: { protocolo: a.protocol, canal: b.canal, protocolo_operadora: b.protocolo_operadora, prazo_dias: dias } });
  const prazo = fmtLocal(r.due_at, ctx.timezone).slice(0, 10);
  await enqueue(db, ctx.tenantId, 'appointment.authorization_requested', {
    id: a.id, protocolo: a.protocol, pedido_id: r.id, convenio: a.convenio, prazo_resposta: r.due_at,
    paciente: { nome: a.paciente, telefone: a.phone_whatsapp },
    mensagem_whatsapp: [`📝 *${ctx.tenantName}*`, `Olá, ${String(a.paciente).split(' ')[0]}! Pedimos ao ${a.convenio ?? 'seu convênio'} a autorização de ${a.procedimento}`
      + ` (agendamento ${a.protocol}, ${fmtLocal(a.start_at, ctx.timezone)}).`, `O prazo de resposta da operadora vai até ${prazo}. Avisaremos assim que sair.`].join('\n'),
  });
  return ver(db, r.id);
}

async function aberto(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM authorization_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Pedido de autorização');
  if (r.status !== 'solicitada') throw new AppError(409, 'PEDIDO_RESPONDIDO', 'O pedido já foi respondido ou cancelado');
  return r;
}

export async function responder(db: Db, ctx: Ctx, id: string, b: z.infer<typeof responderSchema>) {
  const r = await aberto(db, id);
  if (b.resultado === 'autorizada' && !b.senha) throw new AppError(422, 'SENHA_OBRIGATORIA', 'Informe a senha de autorização da operadora');
  if (b.resultado === 'negada' && !b.observacoes) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo da negativa');
  await updateAuthorization(db, ctx, r.appointment_id, { status: b.resultado === 'autorizada' ? 'autorizado' : 'negado',
    senha: b.senha, numero_guia: b.numero_guia, validade: b.validade, motivo: b.observacoes });
  await db.query(`UPDATE authorization_requests SET status = $2, result_at = now(), result_by = $3, result_note = $4 WHERE id = $1`,
    [id, b.resultado, ator(ctx), b.observacoes ?? null]);
  await audit(db, ctx, { entity: 'authorization_request', entityId: id, action: 'resposta', oldStatus: 'solicitada', newStatus: b.resultado, reason: b.observacoes });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  await aberto(db, id);
  await db.query(`UPDATE authorization_requests SET status = 'cancelada', result_at = now(), result_by = $2, result_note = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'authorization_request', entityId: id, action: 'cancelamento', oldStatus: 'solicitada', newStatus: 'cancelada', reason: b.motivo });
  return ver(db, id);
}

/** Agendamentos ativos aguardando autorização, com o pedido aberto (se houver) e o risco. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.type, p.name AS paciente, p.medical_record, pr.name AS procedimento, i.name AS convenio,
            r.id AS pedido_id, r.due_at, r.channel, r.operator_protocol, r.requested_at
       FROM appointments a JOIN financial_records f ON f.appointment_id = a.id JOIN patients p ON p.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN insurers i ON i.id = f.insurer_id
       LEFT JOIN authorization_requests r ON r.appointment_id = a.id AND r.status = 'solicitada'
      WHERE f.status = 'pendente_autorizacao' AND a.status IN ('agendado','confirmado') AND a.start_at > now()
      ORDER BY a.start_at LIMIT 300`);
  const itens = rows.map((r) => ({ agendamento: { id: r.id, protocolo: r.protocol, inicio: r.start_at, tipo: r.type, procedimento: r.procedimento },
    paciente: { nome: r.paciente, prontuario: r.medical_record }, convenio: r.convenio,
    pedido: r.pedido_id ? { id: r.pedido_id, prazo: r.due_at, canal: r.channel, protocolo_operadora: r.operator_protocol, em: r.requested_at } : null,
    risco: risco(new Date(r.start_at), r.due_at ? new Date(r.due_at) : null) }));
  const conta = (k: string) => itens.filter((x) => x.risco === k).length;
  return { total: itens.length, sem_pedido: conta('sem_pedido'), prazo_vencido: conta('prazo_vencido'), atendimento_48h: conta('atendimento_48h'),
    vence_depois_do_atendimento: conta('vence_depois_do_atendimento'), no_prazo: conta('no_prazo'), itens };
}

/** Histórico de pedidos de um agendamento. */
export async function doAgendamento(db: Db, appointmentId: string) {
  const { rows } = await db.query(`${SQL} WHERE r.appointment_id = $1 ORDER BY r.requested_at`, [appointmentId]);
  return rows.map(view);
}
