/**
 * Atualização de cadastro e contatos pelo portal (ADR-651).
 *  - O paciente, logado no portal, propõe novos dados de contato (WhatsApp, e-mail, 2º telefone, endereço e contato de
 *    emergência). Nada é gravado direto: cria uma SOLICITAÇÃO pendente (uma por paciente; a nova substitui a anterior).
 *  - A recepção (ou admin) confere e aplica (grava em patients_data via updatePatient) ou recusa com motivo.
 *  - Validação reusa o schema do cadastro (patientCreateShape); aplicar reusa updatePatient. Tudo auditado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { patientCreateShape, patientUpdateSchema, updatePatient, getPatient } from './patientAdmin.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

/** Só os campos de contato que o paciente pode propor (o resto do cadastro continua só na recepção). */
export const CONTATO_KEYS = ['telefone', 'email', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf',
  'telefone2', 'contato_emergencia', 'telefone_emergencia', 'parentesco_emergencia'] as const;
export const CAMPO_NOME: Record<(typeof CONTATO_KEYS)[number], string> = {
  telefone: 'WhatsApp', email: 'E-mail', cep: 'CEP', logradouro: 'Logradouro', numero: 'Número', complemento: 'Complemento',
  bairro: 'Bairro', cidade: 'Cidade', uf: 'UF', telefone2: '2º telefone', contato_emergencia: 'Contato de emergência',
  telefone_emergencia: 'Telefone de emergência', parentesco_emergencia: 'Parentesco (emergência)',
};
export const solicitarSchema = z.object(Object.fromEntries(CONTATO_KEYS.map((k) => [k, patientCreateShape[k]])) as {
  [K in (typeof CONTATO_KEYS)[number]]: (typeof patientCreateShape)[K];
}).partial()
  .refine((o) => Object.values(o).some((v) => v !== undefined && v !== null && String(v).trim() !== ''),
    { message: 'informe ao menos um dado de contato' });

export const listaSchema = z.object({ status: z.enum(['pendente', 'aplicado', 'recusado']).default('pendente') });
export const recusarSchema = z.object({ motivo: z.string().trim().min(3).max(300) });

/** Só os campos preenchidos (não nulos/vazios), já normalizados pelo schema do cadastro. */
function limpar(b: z.infer<typeof solicitarSchema>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''));
}

// ---------------------------------------------------------------- portal (paciente)

/** Dados de contato atuais, para preencher o formulário do portal. */
export async function atuais(db: Db, _ctx: Ctx, patientId: string) {
  const p = await getPatient(db, patientId);
  return {
    telefone: p.telefone ?? '', email: p.email ?? '', cep: p.cep ?? '', logradouro: p.logradouro ?? '', numero: p.numero ?? '',
    complemento: p.complemento ?? '', bairro: p.bairro ?? '', cidade: p.cidade ?? '', uf: p.uf ?? '',
    telefone2: p.telefone2 ?? '', contato_emergencia: p.contato_emergencia ?? '', telefone_emergencia: p.telefone_emergencia ?? '',
    parentesco_emergencia: p.parentesco_emergencia ?? '',
  };
}

/** O paciente envia a proposta: substitui a solicitação pendente anterior (se houver). */
export async function solicitar(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof solicitarSchema>) {
  const campos = limpar(b);
  if (!Object.keys(campos).length) throw new AppError(422, 'SEM_CAMPOS', 'Informe ao menos um dado de contato para atualizar');
  await db.query(`UPDATE patient_update_requests SET status = 'recusado', reviewed_by = $2, reviewed_at = now(),
                    review_note = 'substituída por novo envio do paciente' WHERE patient_id = $1 AND status = 'pendente'`,
    [patientId, 'portal (paciente)']);
  const { rows: [r] } = await db.query(
    `INSERT INTO patient_update_requests (tenant_id, patient_id, fields, source) VALUES ($1, $2, $3::jsonb, 'portal') RETURNING id`,
    [ctx.tenantId, patientId, JSON.stringify(campos)]);
  await audit(db, ctx, { entity: 'patient_update_request', entityId: r.id, action: 'solicitacao',
    diff: { paciente: patientId, campos: Object.keys(campos) } });
  return { id: r.id as string };
}

// ---------------------------------------------------------------- recepção

const SQL = `SELECT u.*, p.name AS paciente, p.medical_record FROM patient_update_requests u JOIN patients p ON p.id = u.patient_id`;
const view = (u: any) => ({
  id: u.id as string, paciente: { id: u.patient_id as string, nome: u.paciente as string, prontuario: u.medical_record as string },
  status: u.status as 'pendente' | 'aplicado' | 'recusado',
  campos: Object.entries(u.fields as Record<string, unknown>).map(([k, v]) => ({
    campo: k, rotulo: CAMPO_NOME[k as (typeof CONTATO_KEYS)[number]] ?? k, valor: String(v ?? '') })),
  criado_em: u.created_at as Date, revisado_por: u.reviewed_by as string | null, revisado_em: u.reviewed_at as Date | null,
  nota: u.review_note as string | null,
});

export async function listar(db: Db, _ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`${SQL} WHERE u.status = $1 ORDER BY u.created_at ${q.status === 'pendente' ? 'ASC' : 'DESC'} LIMIT 200`, [q.status]);
  return { solicitacoes: rows.map(view) };
}

async function pegar(db: Db, id: string) {
  const { rows: [u] } = await db.query(`${SQL} WHERE u.id = $1`, [id]);
  if (!u) throw notFound('Solicitação de atualização');
  return u;
}

/** Aplica a proposta no cadastro (reusa updatePatient, que valida e audita a mudança do paciente). */
export async function aplicar(db: Db, ctx: Ctx, id: string) {
  const u = await pegar(db, id);
  if (u.status !== 'pendente') throw new AppError(409, 'JA_REVISADA', 'Esta solicitação já foi revisada');
  await updatePatient(db, ctx, u.patient_id, patientUpdateSchema.parse(u.fields));
  await db.query(`UPDATE patient_update_requests SET status = 'aplicado', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_update_request', entityId: id, action: 'aplicacao', oldStatus: 'pendente', newStatus: 'aplicado',
    diff: { paciente: u.patient_id, campos: Object.keys(u.fields) } });
  return view(await pegar(db, id));
}

export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof recusarSchema>) {
  const u = await pegar(db, id);
  if (u.status !== 'pendente') throw new AppError(409, 'JA_REVISADA', 'Esta solicitação já foi revisada');
  await db.query(`UPDATE patient_update_requests SET status = 'recusado', reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1`,
    [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'patient_update_request', entityId: id, action: 'recusa', oldStatus: 'pendente', newStatus: 'recusado', reason: b.motivo });
  return view(await pegar(db, id));
}
