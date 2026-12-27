/**
 * Orçamento avulso / rápido (ADR-636), inspirado no Conceive.
 *  - Para quem ainda não é paciente: nome, CPF e telefone digitados, itens livres (descrição, quantidade, valor) e total.
 *  - Editável enquanto 'aberto'; "Fechar" encerra; depois de fechado não muda. "Agendar" é um atalho da recepção (interface).
 *  - Código ORA-AAAA-NNNNNN por ano.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const r2 = (v: number) => Math.round(v * 100) / 100;
const reais = z.number().finite().nonnegative().max(10_000_000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'no máximo 2 casas decimais');
const itemSchema = z.object({ descricao: z.string().trim().min(2).max(200), quantidade: z.number().int().min(1).max(999), valor_unitario: reais });
const baseSchema = z.object({
  paciente_nome: z.string().trim().min(2).max(120),
  cpf: z.string().trim().max(20).optional(),
  telefone: z.string().trim().max(20).optional(),
  itens: z.array(itemSchema).min(1).max(50),
  observacao: z.string().trim().max(1000).optional(),
});
export const criarSchema = baseSchema;
export const editarSchema = baseSchema;

const totalDe = (itens: z.infer<typeof itemSchema>[]) => r2(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0));
const fila = (r: any) => ({ id: r.id, codigo: r.code, paciente_nome: r.patient_name, cpf: r.cpf, telefone: r.phone,
  itens: r.items, total: Number(r.total), observacao: r.note, situacao: r.status, criado_por: r.created_by, criado_em: r.created_at,
  fechado_em: r.closed_at, fechado_por: r.closed_by });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('orcavulso:codigo:' || $1))`, [ctx.tenantId]);
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [n] } = await db.query(`SELECT count(*)::int + 1 AS n FROM quick_quotes WHERE code LIKE $1`, [`ORA-${ano}-%`]);
  const code = `ORA-${ano}-${String(n.n).padStart(6, '0')}`;
  const { rows: [q] } = await db.query(
    `INSERT INTO quick_quotes (tenant_id, code, patient_name, cpf, phone, items, total, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) RETURNING *`,
    [ctx.tenantId, code, b.paciente_nome, b.cpf ?? null, b.telefone ?? null, JSON.stringify(b.itens), totalDe(b.itens), b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'quick_quote', entityId: q.id, action: 'inclusao', diff: { codigo: code, total: Number(q.total) } });
  return fila(q);
}

export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  const { rows: [q0] } = await db.query(`SELECT status FROM quick_quotes WHERE id = $1 FOR UPDATE`, [id]);
  if (!q0) throw notFound('Orçamento avulso');
  if (q0.status !== 'aberto') throw new AppError(409, 'ORCAMENTO_FECHADO', 'Orçamento fechado não é editado');
  const { rows: [q] } = await db.query(
    `UPDATE quick_quotes SET patient_name = $2, cpf = $3, phone = $4, items = $5::jsonb, total = $6, note = $7 WHERE id = $1 RETURNING *`,
    [id, b.paciente_nome, b.cpf ?? null, b.telefone ?? null, JSON.stringify(b.itens), totalDe(b.itens), b.observacao ?? null]);
  await audit(db, ctx, { entity: 'quick_quote', entityId: id, action: 'edicao', diff: { total: Number(q.total) } });
  return fila(q);
}

export async function fechar(db: Db, ctx: Ctx, id: string) {
  const { rows: [q0] } = await db.query(`SELECT status FROM quick_quotes WHERE id = $1 FOR UPDATE`, [id]);
  if (!q0) throw notFound('Orçamento avulso');
  if (q0.status !== 'aberto') throw new AppError(409, 'ORCAMENTO_FECHADO', 'Orçamento já está fechado');
  const { rows: [q] } = await db.query(`UPDATE quick_quotes SET status = 'fechado', closed_at = now(), closed_by = $2 WHERE id = $1 RETURNING *`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'quick_quote', entityId: id, action: 'fechamento', oldStatus: 'aberto', newStatus: 'fechado' });
  return fila(q);
}

export async function listar(db: Db, _ctx: Ctx, q: { busca?: string; situacao?: string }) {
  const { rows } = await db.query(
    `SELECT * FROM quick_quotes
      WHERE ($1::text IS NULL OR patient_name ILIKE '%'||$1||'%' OR cpf ILIKE '%'||$1||'%' OR code ILIKE '%'||$1||'%')
        AND ($2::text IS NULL OR status = $2) ORDER BY created_at DESC LIMIT 200`,
    [q.busca || null, q.situacao || null]);
  return { orcamentos: rows.map(fila) };
}

export async function obter(db: Db, _ctx: Ctx, id: string) {
  const { rows: [q] } = await db.query(`SELECT * FROM quick_quotes WHERE id = $1`, [id]);
  if (!q) throw notFound('Orçamento avulso');
  return fila(q);
}
