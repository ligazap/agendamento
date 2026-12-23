/**
 * Comunicação interna da equipe (ADR-390 a ADR-394).
 *  - Mural: o admin publica comunicados (informativo, importante, urgente) para todos ou para papéis, com validade;
 *    a equipe vê os vigentes e dá ciência; o admin vê quem leu e desativa.
 *  - Passagem de plantão: recepção, farmácia e faturamento registram o resumo e as pendências do turno; quem assume
 *    (outra pessoa do mesmo setor) dá ciência e marca as pendências resolvidas.
 *  - Ramais: lista telefônica interna por setor, mantida pelo admin.
 * Texto livre: a tela pede para não colocar dado de paciente no mural e nos ramais.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const PAPEIS = ['recepcao', 'farmacia', 'faturamento', 'admin'] as const;
const quem = (ctx: Ctx) => `${ctx.actorType}:${ctx.actorId}`;
const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

// ------------------------------------------------------------------ mural (ADR-390, ADR-391)
export const comunicadoSchema = z.object({
  titulo: z.string().trim().min(3).max(120),
  texto: z.string().trim().min(3).max(4000),
  prioridade: z.enum(['info', 'importante', 'urgente']).default('info'),
  papeis: z.array(z.enum(PAPEIS)).max(4).default([]),
  dias: z.number().int().min(1).max(90).default(7),
}).strict();

export async function publicar(db: Db, ctx: Ctx, b: z.infer<typeof comunicadoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_announcements (tenant_id, title, body, priority, roles, ends_at, created_by)
     VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6), $7) RETURNING id, ends_at`,
    [ctx.tenantId, b.titulo, b.texto, b.prioridade, [...new Set(b.papeis)], b.dias, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_announcement', entityId: r.id, action: 'publicar_comunicado', diff: { prioridade: b.prioridade, papeis: b.papeis } });
  return { id: r.id as string, ate: r.ends_at as Date };
}

export async function mural(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT a.id, a.title, a.body, a.priority, a.roles, a.starts_at, a.ends_at, a.created_by,
            EXISTS (SELECT 1 FROM staff_announcement_reads r WHERE r.announcement_id = a.id AND r.reader_id = $1) AS lido,
            (SELECT count(*)::int FROM staff_announcement_reads r WHERE r.announcement_id = a.id) AS leituras
       FROM staff_announcements a
      WHERE a.active AND now() BETWEEN a.starts_at AND a.ends_at
        AND (cardinality(a.roles) = 0 OR $2 = ANY (a.roles) OR $2 = 'admin')
      ORDER BY array_position(ARRAY['urgente','importante','info'], a.priority), a.starts_at DESC
      LIMIT 50`, [quem(ctx), ctx.role]);
  const admin = ctx.role === 'admin';
  const comunicados = rows.map((r) => ({
    id: r.id as string, titulo: r.title as string, texto: r.body as string, prioridade: r.priority as string,
    papeis: r.roles as string[], desde: r.starts_at as Date, ate: r.ends_at as Date, por: r.created_by as string, lido: r.lido as boolean,
    ...(admin ? { leituras: r.leituras as number } : {}),
  }));
  return { comunicados, nao_lidos: comunicados.filter((c) => !c.lido).length };
}

async function vigente(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(
    `SELECT id FROM staff_announcements WHERE id = $1 AND active AND now() BETWEEN starts_at AND ends_at
        AND (cardinality(roles) = 0 OR $2 = ANY (roles) OR $2 = 'admin')`, [id, ctx.role]);
  if (!a) throw new AppError(404, 'COMUNICADO_NAO_ENCONTRADO', 'Comunicado não encontrado ou fora da validade');
}

export async function darCiencia(db: Db, ctx: Ctx, id: string) {
  await vigente(db, ctx, id);
  const { rowCount } = await db.query(
    `INSERT INTO staff_announcement_reads (tenant_id, announcement_id, reader_id, reader_name, reader_role)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [ctx.tenantId, id, quem(ctx), ctx.actorName, ctx.role]);
  if (rowCount) await audit(db, ctx, { entity: 'staff_announcement', entityId: id, action: 'ciencia_comunicado' });
  return { ok: true, nova: Boolean(rowCount) };
}

export async function leituras(db: Db, id: string) {
  const { rows: [a] } = await db.query(`SELECT id, title FROM staff_announcements WHERE id = $1`, [id]);
  if (!a) throw new AppError(404, 'COMUNICADO_NAO_ENCONTRADO', 'Comunicado não encontrado');
  const { rows } = await db.query(
    `SELECT reader_name AS nome, reader_role AS papel, read_at AS em FROM staff_announcement_reads WHERE announcement_id = $1 ORDER BY read_at`, [id]);
  return { id, titulo: a.title as string, leituras: rows };
}

export async function desativarComunicado(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(`SELECT active FROM staff_announcements WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw new AppError(404, 'COMUNICADO_NAO_ENCONTRADO', 'Comunicado não encontrado');
  if (!a.active) throw new AppError(409, 'COMUNICADO_INATIVO', 'O comunicado já foi retirado do mural');
  await db.query(`UPDATE staff_announcements SET active = false, deactivated_by = $2, deactivated_at = now() WHERE id = $1`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_announcement', entityId: id, action: 'retirar_comunicado', oldStatus: 'ativo', newStatus: 'retirado' });
  return { ok: true };
}

// ------------------------------------------------------------------ passagem de plantão (ADR-392, ADR-393)
const SETORES = ['recepcao', 'farmacia', 'faturamento'] as const;
function setorPermitido(ctx: Ctx, setor: string) {
  if (ctx.role !== 'admin' && ctx.role !== setor) throw new AppError(403, 'SETOR_NAO_PERMITIDO', 'Só a equipe do setor (ou o admin) acessa esta passagem de plantão');
}

export const passagemSchema = z.object({
  setor: z.enum(SETORES),
  turno: z.enum(['manha', 'tarde', 'noite']),
  resumo: z.string().trim().min(10).max(4000),
  pendencias: z.array(z.string().trim().min(2).max(200)).max(20).default([]),
}).strict();

export async function passarPlantao(db: Db, ctx: Ctx, b: z.infer<typeof passagemSchema>) {
  setorPermitido(ctx, b.setor);
  const { rows: [r] } = await db.query(
    `INSERT INTO shift_handoffs (tenant_id, sector, shift, summary, pending, created_by_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at`,
    [ctx.tenantId, b.setor, b.turno, b.resumo, JSON.stringify(b.pendencias.map((texto) => ({ texto, feito: false }))), quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'shift_handoff', entityId: r.id, action: 'passar_plantao', diff: { setor: b.setor, turno: b.turno, pendencias: b.pendencias.length } });
  return { id: r.id as string, registrada_em: r.created_at as Date };
}

export const listaPassagensSchema = z.object({ setor: z.enum(SETORES).optional(), dias: z.coerce.number().int().min(1).max(30).default(7) });
export async function passagens(db: Db, ctx: Ctx, q: z.infer<typeof listaPassagensSchema>) {
  const setor = q.setor ?? (ctx.role === 'admin' ? null : ctx.role);
  if (setor) setorPermitido(ctx, setor);
  const { rows } = await db.query(
    `SELECT id, sector, shift, summary, pending, created_by_id, created_by, created_at, ack_by, ack_at, ack_note
       FROM shift_handoffs WHERE ($1::text IS NULL OR sector = $1) AND created_at > now() - make_interval(days => $2)
      ORDER BY created_at DESC LIMIT 60`, [setor, q.dias]);
  return {
    passagens: rows.map((r) => ({
      id: r.id as string, setor: r.sector as string, turno: r.shift as string, resumo: r.summary as string,
      pendencias: r.pending as { texto: string; feito: boolean }[], por: r.created_by as string, em: r.created_at as Date,
      minha: r.created_by_id === quem(ctx),
      ciencia: r.ack_at ? { por: r.ack_by as string, em: r.ack_at as Date, nota: r.ack_note as string | null } : null,
    })),
  };
}

async function passagem(db: Db, ctx: Ctx, id: string) {
  const { rows: [p] } = await db.query(`SELECT * FROM shift_handoffs WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw new AppError(404, 'PASSAGEM_NAO_ENCONTRADA', 'Passagem de plantão não encontrada');
  setorPermitido(ctx, p.sector);
  return p;
}

export const cienciaPlantaoSchema = z.object({ nota: z.string().trim().max(1000).optional() }).strict();
export async function assumirPlantao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cienciaPlantaoSchema>) {
  const p = await passagem(db, ctx, id);
  if (p.ack_at) throw new AppError(409, 'PLANTAO_JA_ASSUMIDO', `Plantão já assumido por ${p.ack_by}`);
  if (p.created_by_id === quem(ctx)) throw new AppError(409, 'MESMA_PESSOA', 'Quem passou o plantão não pode dar ciência da própria passagem');
  await db.query(`UPDATE shift_handoffs SET ack_by_id = $2, ack_by = $3, ack_at = now(), ack_note = $4 WHERE id = $1`, [id, quem(ctx), nome(ctx), b.nota || null]);
  await audit(db, ctx, { entity: 'shift_handoff', entityId: id, action: 'assumir_plantao', oldStatus: 'aguardando', newStatus: 'assumido' });
  return { ok: true };
}

export const pendenciaSchema = z.object({ feito: z.boolean() }).strict();
export async function marcarPendencia(db: Db, ctx: Ctx, id: string, indice: number, b: z.infer<typeof pendenciaSchema>) {
  const p = await passagem(db, ctx, id);
  const lista = p.pending as { texto: string; feito: boolean; por?: string }[];
  if (!Number.isInteger(indice) || indice < 0 || indice >= lista.length) throw new AppError(404, 'PENDENCIA_NAO_ENCONTRADA', 'Pendência não encontrada');
  lista[indice] = { texto: lista[indice].texto, feito: b.feito, ...(b.feito ? { por: nome(ctx) } : {}) };
  await db.query(`UPDATE shift_handoffs SET pending = $2 WHERE id = $1`, [id, JSON.stringify(lista)]);
  await audit(db, ctx, { entity: 'shift_handoff', entityId: id, action: 'pendencia_plantao', diff: { indice, feito: b.feito } });
  return { pendencias: lista };
}

// ------------------------------------------------------------------ ramais (ADR-394)
export const ramalSchema = z.object({
  setor: z.string().trim().min(2).max(80),
  nome: z.string().trim().min(2).max(120),
  ramal: z.string().trim().regex(/^[0-9#*+ ()-]{2,20}$/, 'ramal inválido'),
  obs: z.string().trim().max(200).optional(),
}).strict();
export const ramalPatchSchema = ramalSchema.partial().extend({ ativo: z.boolean().optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function criarRamal(db: Db, ctx: Ctx, b: z.infer<typeof ramalSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO phone_directory (tenant_id, sector, name, extension, note, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.setor, b.nome, b.ramal, b.obs || null, nome(ctx)]);
  await audit(db, ctx, { entity: 'phone_directory', entityId: r.id, action: 'criar_ramal', diff: { setor: b.setor, ramal: b.ramal } });
  return { id: r.id as string };
}

export async function editarRamal(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ramalPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE phone_directory SET sector = COALESCE($2, sector), name = COALESCE($3, name), extension = COALESCE($4, extension),
            note = CASE WHEN $5::boolean THEN NULLIF($6, '') ELSE note END, active = COALESCE($7, active), updated_by = $8, updated_at = now()
      WHERE id = $1 RETURNING id`,
    [id, b.setor ?? null, b.nome ?? null, b.ramal ?? null, b.obs !== undefined, b.obs ?? null, b.ativo ?? null, nome(ctx)]);
  if (!r) throw new AppError(404, 'RAMAL_NAO_ENCONTRADO', 'Ramal não encontrado');
  await audit(db, ctx, { entity: 'phone_directory', entityId: id, action: 'editar_ramal', diff: b });
  return { ok: true };
}

export const listaRamaisSchema = z.object({ busca: z.string().trim().max(60).optional(), inativos: z.enum(['sim', 'nao']).default('nao') });
export async function ramais(db: Db, ctx: Ctx, q: z.infer<typeof listaRamaisSchema>) {
  const termo = q.busca ? `%${q.busca.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const { rows } = await db.query(
    `SELECT id, sector AS setor, name AS nome, extension AS ramal, note AS obs, active AS ativo FROM phone_directory
      WHERE ($1::text IS NULL OR sector ILIKE $1 OR name ILIKE $1 OR extension ILIKE $1) AND (active OR ($2 AND $3))
      ORDER BY sector, name LIMIT 300`, [termo, q.inativos === 'sim', ctx.role === 'admin']);
  return { ramais: rows };
}
