/**
 * Pedido de retorno de ligação (ADR-211).
 *  - O paciente pede que o hospital ligue: pelo WhatsApp (bot), pelo portal ou na recepção. Assunto, turno preferido,
 *    detalhes e prazo de 24 h. Um pedido aberto por telefone: pedir de novo devolve o que já existe.
 *  - O paciente é ligado ao cadastro quando o telefone é de um só paciente (ou de um responsável dele).
 *  - Cada tentativa fica registrada. "Atendeu" conclui; "número inválido" ou a 3ª tentativa sem sucesso encerra como
 *    "sem sucesso" e avisa o paciente pelo WhatsApp (callback.unreachable). Telefone cifrado (ADR-058).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { findPatients } from './patients.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ASSUNTOS = ['agendamento', 'resultado', 'financeiro', 'documentos', 'outro'] as const;
export const PRAZO_HORAS = 24;
export const MAX_TENTATIVAS = 3;
const telefone = z.string().trim().transform((t) => normalizePhone(t)).refine((t) => /^\+\d{12,15}$/.test(t), 'telefone inválido');
export const criarSchema = z.object({
  telefone,
  nome: z.string().trim().min(2).max(120).optional(),
  assunto: z.enum(ASSUNTOS),
  detalhes: z.string().trim().max(300).optional(),
  periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
  canal: z.enum(['whatsapp', 'recepcao', 'telefone']).optional(),   // o bot é sempre "whatsapp"; o portal usa pedirPeloPortal
}).strict();
export const tentativaSchema = z.object({
  resultado: z.enum(['atendeu', 'nao_atendeu', 'caixa_postal', 'ocupado', 'numero_invalido']),
  observacao: z.string().trim().max(300).optional(),
}).strict().refine((b) => b.resultado !== 'atendeu' || (b.observacao && b.observacao.length >= 3),
  { message: 'Registre o que foi resolvido na ligação', path: ['observacao'] });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'atrasados', 'concluido', 'sem_sucesso', 'cancelado', 'todos']).default('abertos') });

const SQL = `SELECT c.*, private.pii_dec(c.phone_enc) AS telefone, p.medical_record FROM callback_requests c LEFT JOIN patients p ON p.id = c.patient_id`;
const view = (c: any) => ({ id: c.id as string, status: c.status as string, nome: c.name as string, telefone: c.telefone as string,
  paciente: c.patient_id ? { id: c.patient_id, prontuario: c.medical_record } : null, assunto: c.topic, detalhes: c.details,
  periodo: c.preferred_period, canal: c.channel, prazo: c.due_at, atrasado: c.status === 'aberto' && new Date(c.due_at) < new Date(),
  tentativas: c.attempts, ultima_tentativa: c.last_attempt_at, resultado: c.outcome_note,
  criado: { em: c.created_at, por: c.created_by }, encerrado: c.closed_at ? { em: c.closed_at, por: c.closed_by } : null });

async function abrir(db: Db, ctx: Ctx, d: { telefone: string; nome?: string; pacienteId?: string; assunto: string; detalhes?: string;
                                            periodo: string; canal: string }) {
  const { rows: [ja] } = await db.query(`${SQL} WHERE c.phone_hash = private.pii_hash($1) AND c.status = 'aberto'`, [d.telefone]);
  if (ja) return { ...view(ja), ja_existia: true };
  let pacienteId = d.pacienteId ?? null, nome = d.nome;
  if (!pacienteId) {
    const achados = (await findPatients(db, { telefone: d.telefone })) as any[];
    if (achados.length === 1) { pacienteId = achados[0].id; nome ??= achados[0].name; }
  }
  if (!nome) throw new AppError(422, 'NOME_OBRIGATORIO', 'Informe o nome de quem pediu a ligação');
  const { rows: [c] } = await db.query(
    `INSERT INTO callback_requests (tenant_id, patient_id, name, phone_enc, phone_hash, topic, details, preferred_period, channel, due_at, created_by)
     VALUES ($1,$2,$3, private.pii_enc($4), private.pii_hash($4), $5,$6,$7,$8, now() + make_interval(hours => $9), $10) RETURNING id`,
    [ctx.tenantId, pacienteId, nome, d.telefone, d.assunto, d.detalhes ?? null, d.periodo, d.canal, PRAZO_HORAS, ator(ctx)]);
  await audit(db, ctx, { entity: 'callback_request', entityId: c.id, action: 'pedido', diff: { assunto: d.assunto, canal: d.canal, periodo: d.periodo } });
  const { rows: [novo] } = await db.query(`${SQL} WHERE c.id = $1`, [c.id]);
  return { ...view(novo), ja_existia: false };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  return abrir(db, ctx, { telefone: b.telefone, nome: b.nome, assunto: b.assunto, detalhes: b.detalhes, periodo: b.periodo,
    canal: ctx.isBot ? 'whatsapp' : (b.canal ?? 'recepcao') });
}

/** Portal: o telefone é o do cadastro do paciente da sessão. */
export const portalSchema = z.object({ assunto: z.enum(ASSUNTOS), periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
  detalhes: z.string().trim().max(300).optional().transform((v) => v || undefined) });
export async function pedirPeloPortal(db: Db, ctx: Ctx, pacienteId: string, b: z.infer<typeof portalSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, phone_whatsapp FROM patients WHERE id = $1`, [pacienteId]);
  if (!p?.phone_whatsapp) throw new AppError(422, 'SEM_TELEFONE', 'Cadastro sem telefone: fale com a recepção');
  return abrir(db, ctx, { telefone: p.phone_whatsapp, nome: p.name, pacienteId: p.id, assunto: b.assunto, detalhes: b.detalhes,
    periodo: b.periodo, canal: 'portal' });
}

async function travar(db: Db, id: string) {
  const { rows: [c] } = await db.query(`${SQL} WHERE c.id = $1 FOR UPDATE OF c`, [id]);
  if (!c) throw notFound('Pedido de ligação');
  if (c.status !== 'aberto') throw new AppError(409, 'PEDIDO_ENCERRADO', `O pedido está ${c.status}`);
  return c;
}

export async function tentativa(db: Db, ctx: Ctx, id: string, b: z.infer<typeof tentativaSchema>) {
  const c = await travar(db, id);
  await db.query(`INSERT INTO callback_attempts (tenant_id, request_id, result, note, created_by) VALUES ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, id, b.resultado, b.observacao ?? null, ator(ctx)]);
  const n = c.attempts + 1;
  const status = b.resultado === 'atendeu' ? 'concluido' : b.resultado === 'numero_invalido' || n >= MAX_TENTATIVAS ? 'sem_sucesso' : 'aberto';
  await db.query(
    `UPDATE callback_requests SET attempts = $2, last_attempt_at = now(), status = $3, outcome_note = coalesce($4, outcome_note),
            closed_at = CASE WHEN $3 = 'aberto' THEN NULL ELSE now() END, closed_by = CASE WHEN $3 = 'aberto' THEN NULL ELSE $5 END WHERE id = $1`,
    [id, n, status, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'callback_request', entityId: id, action: 'tentativa', oldStatus: 'aberto', newStatus: status,
    reason: b.observacao, diff: { resultado: b.resultado, tentativa: n } });
  if (status === 'sem_sucesso' && b.resultado !== 'numero_invalido') {
    const nome = String(c.name).split(' ')[0];
    await enqueue(db, ctx.tenantId, 'callback.unreachable', { pedido_id: id, assunto: c.topic, tentativas: n, telefone: c.telefone,
      paciente: { nome: c.name, telefone: c.telefone, prontuario: c.medical_record ?? null },
      mensagem_whatsapp: `📞 *${ctx.tenantName}*\nOlá, ${nome}! Tentamos ligar para você ${n} vezes, sem sucesso. Responda aqui com o melhor horário ou escreva a sua dúvida, que a equipe responde por esta conversa.` });
  }
  return { id, status, tentativas: n };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  await travar(db, id);
  await db.query(`UPDATE callback_requests SET status = 'cancelado', outcome_note = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'callback_request', entityId: id, action: 'cancelamento', oldStatus: 'aberto', newStatus: 'cancelado', reason: b.motivo });
  return { id, status: 'cancelado' };
}

export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const filtro = q.situacao === 'abertos' ? `c.status = 'aberto'` : q.situacao === 'atrasados' ? `c.status = 'aberto' AND c.due_at < now()`
    : q.situacao === 'todos' ? 'true' : 'c.status = $1';
  const { rows } = await db.query(
    `${SQL} WHERE ${filtro} ORDER BY CASE c.status WHEN 'aberto' THEN 0 ELSE 1 END, c.due_at, c.created_at DESC LIMIT 300`,
    ['abertos', 'atrasados', 'todos'].includes(q.situacao) ? [] : [q.situacao]);
  const ids = rows.map((r: any) => r.id);
  const { rows: tent } = ids.length ? await db.query(
    `SELECT request_id, result, note, created_by, created_at FROM callback_attempts WHERE request_id = ANY($1::uuid[]) ORDER BY created_at`, [ids])
    : { rows: [] as any[] };
  const { rows: [tot] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'aberto')::int AS abertos,
            count(*) FILTER (WHERE status = 'aberto' AND due_at < now())::int AS atrasados,
            count(*) FILTER (WHERE status = 'concluido' AND closed_at >= now() - interval '30 days')::int AS concluidos_30d,
            count(*) FILTER (WHERE status = 'sem_sucesso' AND closed_at >= now() - interval '30 days')::int AS sem_sucesso_30d
       FROM callback_requests`);
  return { resumo: tot, itens: rows.map((c: any) => ({ ...view(c),
    historico: tent.filter((t: any) => t.request_id === c.id).map((t: any) => ({ resultado: t.result, observacao: t.note, por: t.created_by, em: t.created_at })) })) };
}
