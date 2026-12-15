/**
 * Consulta por valor crítico (ADR-216).
 *  - Configuração do hospital (uma ativa; só desativada): o procedimento da consulta e o prazo (24 a 168 horas).
 *  - Ao registrar a comunicação de um valor crítico do laboratório, abre a pendência da consulta no prazo e avisa o
 *    paciente com uma mensagem neutra (lab.critical_followup): sem o exame, o valor ou o sinal.
 *  - A recepção marca pelo painel (o horário tem de ser do procedimento configurado); a consulta marcada por outro
 *    caminho depois da comunicação é reconhecida; ou dispensa com o motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { createAppointment, createAppointmentSchema } from './appointments.js';   // importação circular: só dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;

export const configSchema = z.object({ procedimento_id: z.string().uuid(), prazo_horas: z.number().int().min(24).max(168).default(72) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'vencidos', 'agendado', 'dispensado', 'todos']).default('pendentes') });
export const marcarSchema = z.object({ slot_token: z.string().min(10), aceita_particular: z.boolean().default(false) }).strict();
export const dispensarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();

export async function configuracoes(db: Db) {
  const { rows } = await db.query(
    `SELECT c.*, p.name, p.code FROM critical_followup_settings c JOIN procedures p ON p.id = c.procedure_id
      ORDER BY c.active DESC, c.created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, procedimento: { id: c.procedure_id, codigo: c.code, nome: c.name },
    prazo_horas: c.due_hours, criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name FROM procedures WHERE id = $1 AND active AND appointment_type = 'consulta'`, [b.procedimento_id]);
  if (!p) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'Escolha um procedimento de consulta ativo');
  const { rows: [dup] } = await db.query(`SELECT id FROM critical_followup_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO critical_followup_settings (tenant_id, procedure_id, due_hours, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, p.id, b.prazo_horas, ator(ctx)]);
  await audit(db, ctx, { entity: 'critical_followup_setting', entityId: c.id, action: 'criacao', diff: { procedimento: p.name, prazo_horas: b.prazo_horas } });
  return { id: c.id as string, procedimento: p.name, prazo_horas: b.prazo_horas, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM critical_followup_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE critical_followup_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'critical_followup_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Chamado por laboratorio.comunicarCritico: abre a pendência (uma por resultado) e avisa o paciente sem dado clínico. */
export async function aoComunicar(db: Db, ctx: Ctx, resultadoId: string) {
  const { rows: [cfg] } = await db.query(`SELECT c.*, p.name FROM critical_followup_settings c JOIN procedures p ON p.id = c.procedure_id WHERE c.active`);
  if (!cfg) return null;
  const { rows: [r] } = await db.query(
    `SELECT r.id, o.id AS order_id, o.patient_id, o.requester_id, t.name AS hospital, p.name, p.phone_whatsapp, p.medical_record
       FROM lab_results r JOIN lab_orders o ON o.id = r.order_id JOIN patients p ON p.id = o.patient_id JOIN tenants t ON t.id = r.tenant_id
      WHERE r.id = $1`, [resultadoId]);
  if (!r) return null;
  const { rows: [f] } = await db.query(
    `INSERT INTO critical_result_followups (tenant_id, lab_result_id, order_id, patient_id, requester_id, procedure_id, due_at, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(hours => $7), $8)
     ON CONFLICT (tenant_id, lab_result_id) DO NOTHING RETURNING id, due_at`,
    [ctx.tenantId, r.id, r.order_id, r.patient_id, r.requester_id, cfg.procedure_id, cfg.due_hours, ator(ctx)]);
  if (!f) return null;
  await audit(db, ctx, { entity: 'critical_followup', entityId: f.id, action: 'abertura', newStatus: 'pendente', diff: { prazo_horas: cfg.due_hours } });
  const mensagem = `🏥 *${r.hospital}*\nOlá, ${String(r.name).split(' ')[0]}! A equipe médica precisa ver você em consulta nos próximos dias. `
    + 'Responda esta mensagem para marcarmos o melhor horário, ou aguarde o nosso contato.';
  await enqueue(db, ctx.tenantId, 'lab.critical_followup', { pendencia_id: f.id, prazo: f.due_at, procedimento: cfg.name,
    paciente: { nome: r.name, telefone: r.phone_whatsapp, prontuario: r.medical_record }, mensagem_whatsapp: mensagem,
    acao_sugerida: 'Oferecer horários do procedimento; a recepção marca em POST /api/v1/critical-followups/{pendencia_id}/schedule' });
  return { id: f.id as string, prazo: f.due_at as Date };
}

async function reconhecerMarcadas(db: Db) {
  await db.query(
    `UPDATE critical_result_followups f SET status = 'agendado', appointment_id = m.ap, closed_at = now(), closed_by = 'sistema (consulta marcada)'
       FROM (SELECT p.id, (SELECT a.id FROM appointments a WHERE a.patient_id = p.patient_id AND a.procedure_id = p.procedure_id
                              AND a.status IN ${ATIVOS} AND a.created_at >= p.created_at ORDER BY a.start_at LIMIT 1) AS ap
               FROM critical_result_followups p WHERE p.status = 'pendente') m
      WHERE f.id = m.id AND m.ap IS NOT NULL`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  await reconhecerMarcadas(db);
  const filtro = q.situacao === 'pendentes' ? `f.status = 'pendente'` : q.situacao === 'vencidos' ? `f.status = 'pendente' AND f.due_at < now()`
    : q.situacao === 'todos' ? 'true' : `f.status = '${q.situacao}'`;
  const { rows } = await db.query(
    `SELECT f.*, p.name, p.medical_record, pr.name AS procedimento, o.code AS pedido, pf.name AS solicitante, a.protocol, a.start_at
       FROM critical_result_followups f JOIN patients p ON p.id = f.patient_id JOIN procedures pr ON pr.id = f.procedure_id
       JOIN lab_orders o ON o.id = f.order_id LEFT JOIN professionals pf ON pf.id = f.requester_id LEFT JOIN appointments a ON a.id = f.appointment_id
      WHERE ${filtro} ORDER BY CASE f.status WHEN 'pendente' THEN 0 ELSE 1 END, f.due_at, f.created_at DESC LIMIT 300`);
  const { rows: [tot] } = await db.query(
    `SELECT count(*) FILTER (WHERE f.status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE f.status = 'pendente' AND f.due_at < now())::int AS vencidos,
            count(*) FILTER (WHERE f.status = 'agendado' AND f.closed_at >= now() - interval '30 days')::int AS agendados_30d,
            count(*) FILTER (WHERE f.status = 'agendado' AND a.start_at <= f.due_at AND f.closed_at >= now() - interval '30 days')::int AS no_prazo_30d
       FROM critical_result_followups f LEFT JOIN appointments a ON a.id = f.appointment_id`);
  return { resumo: tot, itens: rows.map((f: any) => ({ id: f.id, status: f.status,
    situacao: f.status !== 'pendente' ? f.status : new Date(f.due_at) < new Date() ? 'vencido' : 'no_prazo',
    paciente: { id: f.patient_id, nome: f.name, prontuario: f.medical_record }, procedimento: { id: f.procedure_id, nome: f.procedimento },
    pedido: f.pedido, solicitante: f.solicitante, prazo: f.due_at,
    horas_restantes: f.status === 'pendente' ? Math.round((new Date(f.due_at).getTime() - Date.now()) / 3_600_000) : null,
    agendamento: f.appointment_id ? { id: f.appointment_id, protocolo: f.protocol, inicio: f.start_at } : null,
    motivo_dispensa: f.reason, aberta: { em: f.created_at, por: f.opened_by }, encerrada: f.closed_at ? { em: f.closed_at, por: f.closed_by } : null })) };
}

async function travar(db: Db, id: string) {
  const { rows: [f] } = await db.query(
    `SELECT f.*, pr.name AS procedimento FROM critical_result_followups f JOIN procedures pr ON pr.id = f.procedure_id WHERE f.id = $1 FOR UPDATE OF f`, [id]);
  if (!f) throw notFound('Consulta por valor crítico');
  if (f.status !== 'pendente') throw new AppError(409, 'PENDENCIA_ENCERRADA', `A pendência já está ${f.status}`);
  return f;
}

export async function marcar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof marcarSchema>) {
  const f = await travar(db, id);
  const ag = await createAppointment(db, ctx, createAppointmentSchema.parse({ slot_token: b.slot_token, paciente: { id: f.patient_id },
    aceita_particular: b.aceita_particular, observacoes: 'Consulta pedida após valor crítico do laboratório' }));
  const { rows: [a] } = await db.query(`SELECT procedure_id, start_at FROM appointments WHERE id = $1`, [ag.id]);
  if (a.procedure_id !== f.procedure_id) throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', `O horário não é de ${f.procedimento}`);
  await db.query(`UPDATE critical_result_followups SET status = 'agendado', appointment_id = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, ag.id, ator(ctx)]);
  const noPrazo = new Date(a.start_at) <= new Date(f.due_at);
  await audit(db, ctx, { entity: 'critical_followup', entityId: id, action: 'marcacao', oldStatus: 'pendente', newStatus: 'agendado',
    diff: { agendamento: ag.protocolo, no_prazo: noPrazo } });
  return { id, status: 'agendado', no_prazo: noPrazo, agendamento: ag };
}

export async function dispensar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensarSchema>) {
  await travar(db, id);
  await db.query(`UPDATE critical_result_followups SET status = 'dispensado', reason = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'critical_followup', entityId: id, action: 'dispensa', oldStatus: 'pendente', newStatus: 'dispensado', reason: b.motivo });
  return { id, status: 'dispensado' };
}
