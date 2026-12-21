/**
 * Cópia de imagens (ADR-278).
 *  - O paciente (ou quem ele autoriza) pede a cópia das imagens do exame realizado: mídia (CD, pendrive, link), quem
 *    pediu, a taxa (0 a 1.000; 0 = sem cobrança) e o prazo em dias úteis (1 a 15, padrão 3).
 *  - Fecha uma vez: entregue (a quem) ou cancelada (motivo).
 *  - Painel: as abertas (atrasadas em destaque) e as fechadas no período, com o total das taxas entregues.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { somaDiasUteis } from './laudos.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MIDIAS: Record<string, string> = { cd: 'CD', pendrive: 'Pendrive', link: 'Link' };

export const pedidoSchema = z.object({
  midia: z.enum(['cd', 'pendrive', 'link']), solicitante: z.string().trim().min(3).max(120),
  taxa: z.number().min(0).max(1000).default(0), prazo_dias: z.number().int().min(1).max(15).default(3),
}).strict();
export const entregaSchema = z.object({ entregue_a: z.string().trim().min(3).max(300) }).strict();
export const cancelamentoSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function solicitar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof pedidoSchema>) {
  const { rows: [a] } = await db.query(`SELECT type::text AS tipo, status::text AS status FROM appointments WHERE id = $1`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame' || a.status !== 'realizado') throw new AppError(422, 'EXAME_NAO_REALIZADO', 'A cópia das imagens é pedida só para o exame realizado');
  const prazo = somaDiasUteis(hoje(ctx), b.prazo_dias);
  const { rows: [x] } = await db.query(
    `INSERT INTO image_copy_requests (tenant_id, appointment_id, media, requester, fee, due_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.midia, b.solicitante, b.taxa, prazo, ator(ctx)]);
  await audit(db, ctx, { entity: 'image_copy_request', entityId: x.id, action: 'solicitacao', diff: { agendamento: appointmentId, ...b, prazo } });
  return { id: x.id as string, agendamento_id: appointmentId, ...b, prazo, situacao: 'aberta' };
}

async function fechar(db: Db, ctx: Ctx, id: string, situacao: 'entregue' | 'cancelado', detalhe: string) {
  const { rows: [x] } = await db.query(`SELECT id, closed_status FROM image_copy_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!x) throw notFound('Cópia de imagens');
  if (x.closed_status) throw new AppError(409, 'PEDIDO_FECHADO', `O pedido já foi fechado (${x.closed_status})`);
  await db.query(`UPDATE image_copy_requests SET closed_status = $2, closed_detail = $3, closed_by = $4, closed_at = now() WHERE id = $1`, [id, situacao, detalhe, ator(ctx)]);
  await audit(db, ctx, { entity: 'image_copy_request', entityId: id, action: situacao === 'entregue' ? 'entrega' : 'cancelamento', reason: detalhe });
  return { id, situacao };
}
export const entregar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof entregaSchema>) => fechar(db, ctx, id, 'entregue', b.entregue_a);
export const cancelar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelamentoSchema>) => fechar(db, ctx, id, 'cancelado', b.motivo);

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT x.*, x.due_on::text AS prazo, x.fee::float AS taxa, a.protocol, a.start_at, pr.name AS exame, p.name, p.medical_record
       FROM image_copy_requests x JOIN appointments a ON a.id = x.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE x.closed_status IS NULL OR x.closed_at > now() - make_interval(days => $1)
      ORDER BY x.closed_status IS NOT NULL, x.due_on, x.created_at DESC LIMIT 300`, [q.dias]);
  const h = hoje(ctx);
  const itens = rows.map((x: any) => ({ id: x.id, agendamento: { id: x.appointment_id, protocolo: x.protocol, inicio: x.start_at }, exame: x.exame,
    paciente: { nome: x.name, prontuario: x.medical_record }, midia: x.media, midia_nome: MIDIAS[x.media], solicitante: x.requester, taxa: x.taxa, prazo: x.prazo,
    situacao: x.closed_status ?? 'aberta', atrasada: !x.closed_status && x.prazo < h, registro: { em: x.created_at, por: x.created_by },
    fechamento: x.closed_status ? { em: x.closed_at, por: x.closed_by, detalhe: x.closed_detail } : null }));
  const ent = itens.filter((i) => i.situacao === 'entregue');
  return { dias: q.dias, resumo: { abertas: itens.filter((i) => i.situacao === 'aberta').length, atrasadas: itens.filter((i) => i.atrasada).length,
    entregues: ent.length, taxas_entregues: Math.round(ent.reduce((s, i) => s + i.taxa, 0) * 100) / 100 }, itens };
}
