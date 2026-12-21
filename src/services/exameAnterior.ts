/**
 * Exame anterior para comparação (ADR-277).
 *  - A equipe registra, no exame, o exame anterior que o paciente vai trazer (de outro serviço) para o radiologista
 *    comparar: a descrição e o prazo (até 30 dias). Uma pendência aberta por exame.
 *  - Enquanto aberta, o laudo não começa nem é liberado (409 AGUARDANDO_EXAME_ANTERIOR); fecha uma vez: recebido ou
 *    dispensado com o motivo (o laudo segue sem a comparação).
 *  - A fila de laudos mostra a pendência; painel das abertas (vencidas em destaque) e das fechadas em 30 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export const registroSchema = z.object({ descricao: z.string().trim().min(5).max(300), prazo: z.string().regex(DATA, 'use AAAA-MM-DD') }).strict();
export const recebimentoSchema = z.object({ observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const dispensaSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();

/** Pendência aberta do agendamento `a` (para a fila de laudos). */
export const ABERTA = (a: string) => `(SELECT jsonb_build_object('id', x.id, 'descricao', x.description, 'prazo', x.due_on)
   FROM prior_exam_requests x WHERE x.appointment_id = ${a} AND x.closed_status IS NULL)`;

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.type::text AS tipo, a.status::text AS status, r.status AS laudo FROM appointments a LEFT JOIN exam_reports r ON r.appointment_id = a.id
      WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'O exame anterior é registrado só para exames');
  if (['cancelado', 'faltou', 'reagendado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  if (a.laudo && a.laudo !== 'em_laudo') throw new AppError(409, 'LAUDO_JA_LIBERADO', 'O laudo já foi liberado');
  const h = hoje(ctx), max = new Date(Date.parse(h) + 30 * 864e5).toISOString().slice(0, 10);
  if (b.prazo < h || b.prazo > max) throw new AppError(422, 'PRAZO_INVALIDO', `O prazo vai de hoje até ${max} (30 dias)`);
  const { rows: [dup] } = await db.query(`SELECT id FROM prior_exam_requests WHERE appointment_id = $1 AND closed_status IS NULL`, [appointmentId]);
  if (dup) throw new AppError(409, 'PENDENCIA_EXISTENTE', 'O exame já aguarda um exame anterior', { id: dup.id });
  const { rows: [x] } = await db.query(
    `INSERT INTO prior_exam_requests (tenant_id, appointment_id, description, due_on, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.descricao, b.prazo, ator(ctx)]);
  await audit(db, ctx, { entity: 'prior_exam_request', entityId: x.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: x.id as string, agendamento_id: appointmentId, ...b, situacao: 'aguardando' };
}

async function fechar(db: Db, ctx: Ctx, id: string, situacao: 'recebido' | 'dispensado', detalhe: string | null) {
  const { rows: [x] } = await db.query(`SELECT id, closed_status FROM prior_exam_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!x) throw notFound('Exame anterior');
  if (x.closed_status) throw new AppError(409, 'PENDENCIA_FECHADA', `A pendência já foi fechada (${x.closed_status})`);
  await db.query(`UPDATE prior_exam_requests SET closed_status = $2, closed_detail = $3, closed_by = $4, closed_at = now() WHERE id = $1`,
    [id, situacao, detalhe, ator(ctx)]);
  await audit(db, ctx, { entity: 'prior_exam_request', entityId: id, action: situacao === 'recebido' ? 'recebimento' : 'dispensa', reason: detalhe ?? undefined });
  return { id, situacao };
}
export const receber = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof recebimentoSchema>) => fechar(db, ctx, id, 'recebido', b.observacao ?? null);
export const dispensar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensaSchema>) => fechar(db, ctx, id, 'dispensado', b.motivo);

/** No início e na liberação do laudo (laudos.ts). */
export async function exigirNoLaudo(db: Db, appointmentId: string) {
  const { rows: [x] } = await db.query(`SELECT description, due_on::text AS prazo FROM prior_exam_requests WHERE appointment_id = $1 AND closed_status IS NULL`, [appointmentId]);
  if (x) throw new AppError(409, 'AGUARDANDO_EXAME_ANTERIOR', `O laudo aguarda o exame anterior (${x.description}, prazo ${x.prazo}): registre o recebimento ou dispense`,
    { prazo: x.prazo });
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT x.*, x.due_on::text AS prazo, a.protocol, a.start_at, a.status::text AS ap_status, pr.name AS exame, p.name, p.medical_record, p.phone_whatsapp
       FROM prior_exam_requests x JOIN appointments a ON a.id = x.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE x.closed_status IS NULL OR x.closed_at > now() - interval '30 days'
      ORDER BY x.closed_status IS NOT NULL, x.due_on, x.created_at DESC LIMIT 300`);
  const h = hoje(ctx);
  const itens = rows.map((x: any) => ({ id: x.id, agendamento: { id: x.appointment_id, protocolo: x.protocol, inicio: x.start_at, status: x.ap_status }, exame: x.exame,
    paciente: { nome: x.name, prontuario: x.medical_record, telefone: x.phone_whatsapp }, descricao: x.description, prazo: x.prazo,
    situacao: x.closed_status ?? 'aguardando', vencido: !x.closed_status && x.prazo < h,
    registro: { em: x.created_at, por: x.created_by }, fechamento: x.closed_status ? { em: x.closed_at, por: x.closed_by, detalhe: x.closed_detail } : null }));
  return { resumo: { aguardando: itens.filter((i) => i.situacao === 'aguardando').length, vencidos: itens.filter((i) => i.vencido).length,
    recebidos_30d: itens.filter((i) => i.situacao === 'recebido').length, dispensados_30d: itens.filter((i) => i.situacao === 'dispensado').length }, itens };
}
