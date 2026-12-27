/**
 * Respostas do WhatsApp aos convites do hospital (ADR-348).
 *  - Convites que pedem "responda esta mensagem" (rastreamento, reativação, mutirão, valor crítico, encaixe recusado e laudo
 *    pronto): o LigaZap leva a resposta do paciente pela operação pedidoConversa (tipo resposta, com o assunto e a referência
 *    do convite). Ela fica aqui para a equipe tratar, com o paciente do número (o titular, se houver um só).
 *  - A conversa continua no LigaZap com a equipe; aqui fica o registro e o encerramento com nota (auditado).
 *  - Repetição: uma resposta pendente do mesmo número e assunto nos últimos 60 minutos recebe o texto novo em vez de outra linha.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { findPatients } from './patients.js';

export const ASSUNTOS = {
  rastreamento: 'o convite do rastreamento',
  reativacao: 'o convite de retorno',
  mutirao: 'o convite do mutirão',
  valor_critico: 'a consulta pelo resultado do exame',
  encaixe_recusado: 'o pedido de encaixe',
  laudo: 'o laudo pronto',
  pesquisa: 'a pesquisa de satisfação',
} as const;
export type Assunto = keyof typeof ASSUNTOS;
export const ABA: Record<Assunto, string> = {
  rastreamento: 'Rastreamento', reativacao: 'Reativação de pacientes', mutirao: 'Mutirão', valor_critico: 'Consulta por valor crítico',
  encaixe_recusado: 'Pedidos de encaixe', laudo: 'Laudos', pesquisa: 'Pesquisa de satisfação',
};
export const assuntoSchema = z.enum(Object.keys(ASSUNTOS) as [Assunto, ...Assunto[]]);
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export async function registrar(db: Db, ctx: Ctx, b: { assunto: Assunto; referencia?: string; telefone: string; texto: string }) {
  const fone = b.telefone.replace(/[^\d+]/g, '');
  if (!/^\+?\d{10,15}$/.test(fone)) throw new AppError(400, 'TELEFONE_INVALIDO', 'Telefone inválido');
  const ps = (await findPatients(db, { telefone: b.telefone })).filter((p: any) => !p.via_responsavel);
  const paciente = ps.length === 1 ? ps[0] : null;
  const texto = b.texto.slice(0, 1000);
  const { rows: [ja] } = await db.query(
    `UPDATE whatsapp_replies SET message = left(message || E'\n' || $3, 1000), received_at = now()
      WHERE id = (SELECT id FROM whatsapp_replies WHERE phone = $1 AND subject = $2 AND status = 'pendente' AND received_at > now() - interval '60 minutes'
                   ORDER BY received_at DESC LIMIT 1) RETURNING id`, [fone, b.assunto, texto]);
  let id = ja?.id as string | undefined;
  if (!id) {
    const { rows: [r] } = await db.query(
      `INSERT INTO whatsapp_replies (tenant_id, subject, reference, patient_id, phone, message) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [ctx.tenantId, b.assunto, b.referencia?.slice(0, 100) || null, paciente?.id ?? null, fone, texto]);
    id = r.id as string;
    await audit(db, ctx, { entity: 'whatsapp_reply', entityId: id, action: 'resposta_whatsapp', diff: { assunto: b.assunto, paciente_identificado: !!paciente } });
  }
  return { id, paciente_identificado: !!paciente, repetida: !!ja };
}

export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'resolvidas', 'todas']).default('pendentes') }).strict();
export async function lista(db: Db, _ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const filtro = { pendentes: `r.status = 'pendente'`, resolvidas: `r.status = 'resolvida'`, todas: 'true' }[q.situacao];
  const { rows } = await db.query(
    `SELECT r.*, p.name AS paciente, p.medical_record FROM whatsapp_replies r LEFT JOIN patients p ON p.id = r.patient_id
      WHERE ${filtro} ORDER BY r.status, r.received_at DESC LIMIT 300`);
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE status = 'pendente' AND received_at < now() - interval '24 hours')::int AS pendentes_24h,
            count(*) FILTER (WHERE status = 'resolvida' AND resolved_at > now() - interval '30 days')::int AS resolvidas_30
       FROM whatsapp_replies`);
  return {
    contagem: c,
    respostas: rows.map((r) => ({
      id: r.id as string, assunto: r.subject as Assunto, assunto_nome: ASSUNTOS[r.subject as Assunto], aba: ABA[r.subject as Assunto],
      referencia: r.reference as string | null, telefone: r.phone as string, mensagem: r.message as string,
      paciente: r.patient_id ? { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string } : null,
      situacao: r.status as string, recebida_em: r.received_at as Date,
      resolucao: r.resolved_at ? { por: r.resolved_by as string, em: r.resolved_at as Date, nota: r.resolution_note as string } : null,
    })),
  };
}

export const resolverSchema = z.object({ nota: z.string().trim().min(3).max(500) }).strict();
export async function resolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolverSchema>) {
  const { rows: [r] } = await db.query(`SELECT id, status, subject FROM whatsapp_replies WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw new AppError(404, 'NAO_ENCONTRADO', 'Resposta não encontrada');
  if (r.status !== 'pendente') throw new AppError(409, 'JA_RESOLVIDA', 'Esta resposta já foi resolvida');
  await db.query(`UPDATE whatsapp_replies SET status = 'resolvida', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE id = $1`, [id, ator(ctx), b.nota]);
  await audit(db, ctx, { entity: 'whatsapp_reply', entityId: id, action: 'resolver_resposta_whatsapp', diff: { assunto: r.subject } });
  return { id, situacao: 'resolvida' };
}
