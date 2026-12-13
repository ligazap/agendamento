/**
 * Documentos exigidos (ADR-171).
 *  - Por procedimento: os documentos que o paciente traz (pedido médico, guia, exames anteriores), obrigatórios ou
 *    recomendados. Vão no agendamento e na mensagem do WhatsApp ("Traga: …"). Só são desativados.
 *  - Na chegada, a recepção confere o que foi entregue. Cada conferência é um registro novo (vale a última) e não muda.
 *  - Painel do dia: atendimentos com documentos exigidos, conferidos, com falta ou ainda não conferidos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const docSchema = z.object({
  procedimento_id: z.string().uuid(),
  nome: z.string().trim().min(3).max(80),
  obrigatorio: z.boolean().default(true),
  observacoes: z.string().trim().max(200).optional(),
}).strict();
export const conferirSchema = z.object({
  entregues: z.array(z.string().uuid()).max(30),
  observacao: z.string().trim().max(300).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

const view = (r: any) => ({ id: r.id as string, procedimento: { id: r.procedure_id as string, codigo: r.p_code as string, nome: r.p_name as string },
  nome: r.name as string, obrigatorio: r.required as boolean, observacoes: r.notes as string | null, ativo: r.active as boolean,
  criado: { em: r.created_at as Date, por: r.created_by as string } });
const SQL = `SELECT d.*, p.code AS p_code, p.name AS p_name FROM procedure_documents d JOIN procedures p ON p.id = d.procedure_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE d.active OR d.deactivated_at > now() - interval '90 days' ORDER BY d.active DESC, p.name, d.required DESC, d.name`);
  const docs = rows.map(view);
  return { documentos: docs, contagem: { ativos: docs.filter((d) => d.ativo).length,
    procedimentos: new Set(docs.filter((d) => d.ativo).map((d) => d.procedimento.id)).size } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof docSchema>) {
  if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND active`, [b.procedimento_id])).rowCount) throw notFound('Procedimento');
  const { rows: [r] } = await db.query(
    `INSERT INTO procedure_documents (tenant_id, procedure_id, name, required, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.procedimento_id, b.nome, b.obrigatorio, b.observacoes || null, ator(ctx)]);
  if (!r) throw new AppError(409, 'DOCUMENTO_EXISTENTE', 'Este documento já está na lista do procedimento');
  await audit(db, ctx, { entity: 'procedure_document', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQL} WHERE d.id = $1`, [r.id]);
  return view(x);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM procedure_documents WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Documento');
  if (!r.active) throw new AppError(409, 'DOCUMENTO_INATIVO', 'O documento já foi desativado');
  await db.query(`UPDATE procedure_documents SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'procedure_document', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  return view(x);
}

/** Subconsulta para o agendamento (a.procedure_id): os documentos ativos, obrigatórios primeiro. */
export const DOCS_SQL = `(SELECT json_agg(json_build_object('id', d.id, 'nome', d.name, 'obrigatorio', d.required) ORDER BY d.required DESC, d.name)
    FROM procedure_documents d WHERE d.procedure_id = a.procedure_id AND d.active)`;
export type Doc = { id: string; nome: string; obrigatorio: boolean };
/** Linha da mensagem do WhatsApp. */
export function linhaMensagem(docs: Doc[] | null): string | null {
  if (!docs?.length) return null;
  const ob = docs.filter((d) => d.obrigatorio).map((d) => d.nome), rec = docs.filter((d) => !d.obrigatorio).map((d) => d.nome);
  return [ob.length ? `📄 Traga: ${ob.join(', ')}.` : '', rec.length ? `${ob.length ? ' ' : '📄 '}Se tiver: ${rec.join(', ')}.` : ''].join('');
}

const conferenciaDe = (r: any, docs: Doc[]) => r.chk_id ? {
  id: r.chk_id as string, em: r.chk_at as Date, por: r.checked_by as string, observacao: r.chk_notes as string | null,
  entregues: docs.filter((d) => (r.delivered as string[]).includes(d.id)).map((d) => d.nome),
  faltando: docs.filter((d) => (r.missing as string[]).includes(d.id)).map((d) => ({ nome: d.nome, obrigatorio: d.obrigatorio })),
  faltam_obrigatorios: r.missing_required as number } : null;
const SQL_AG = `SELECT a.id, a.protocol, a.start_at, a.status, pr.name AS proc_name, p.name AS patient_name, p.medical_record, ${DOCS_SQL} AS docs,
    c.id AS chk_id, c.created_at AS chk_at, c.checked_by, c.notes AS chk_notes, c.delivered, c.missing, c.missing_required
  FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
  LEFT JOIN LATERAL (SELECT * FROM document_checks k WHERE k.appointment_id = a.id ORDER BY k.created_at DESC LIMIT 1) c ON true`;
const linha = (r: any) => {
  const docs: Doc[] = r.docs ?? [];
  const conf = conferenciaDe(r, docs);
  return { agendamento: { id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, status: r.status as string, procedimento: r.proc_name as string },
    paciente: { nome: r.patient_name as string, prontuario: r.medical_record as string }, documentos: docs,
    situacao: !conf ? 'nao_conferido' : conf.faltam_obrigatorios > 0 ? 'faltando' : 'completo', conferencia: conf };
};

export async function conferir(db: Db, ctx: Ctx, apptId: string, b: z.infer<typeof conferirSchema>) {
  const { rows: [a] } = await db.query(`${SQL_AG} WHERE a.id = $1`, [apptId]);
  if (!a) throw notFound('Agendamento');
  if (['cancelado', 'reagendado', 'faltou'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', 'O agendamento não está ativo');
  const docs: Doc[] = a.docs ?? [];
  if (!docs.length) throw new AppError(422, 'SEM_DOCUMENTOS', 'O procedimento não tem documentos exigidos');
  const ids = new Set(docs.map((d) => d.id));
  if (b.entregues.some((e) => !ids.has(e))) throw new AppError(422, 'DOCUMENTO_INVALIDO', 'Documento que não é exigido para este procedimento');
  const entregues = [...new Set(b.entregues)];
  const faltando = docs.filter((d) => !entregues.includes(d.id));
  const { rows: [c] } = await db.query(
    `INSERT INTO document_checks (tenant_id, appointment_id, delivered, missing, missing_required, notes, checked_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, apptId, entregues, faltando.map((d) => d.id), faltando.filter((d) => d.obrigatorio).length, b.observacao || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'document_check', entityId: c.id, action: 'conferencia',
    diff: { agendamento: a.protocol, entregues: entregues.length, faltando: faltando.map((d) => d.nome) } });
  const { rows: [x] } = await db.query(`${SQL_AG} WHERE a.id = $1`, [apptId]);
  return linha(x);
}

export async function doDia(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const data = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `${SQL_AG} WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
        AND EXISTS (SELECT 1 FROM procedure_documents d WHERE d.procedure_id = a.procedure_id AND d.active)
      ORDER BY a.start_at`, [data, ctx.timezone]);
  const lista = rows.map(linha);
  const n = (s: string) => lista.filter((x) => x.situacao === s).length;
  return { data, agendamentos: lista, contagem: { total: lista.length, completos: n('completo'), faltando: n('faltando'), nao_conferidos: n('nao_conferido') } };
}
