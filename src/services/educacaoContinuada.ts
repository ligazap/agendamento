/**
 * Colaboradores e educação continuada (ADR-337).
 *  - Cadastro dos colaboradores (admin): nome (único entre os ativos), função, setor e admissão; só desativado
 *    (desligamento). É a base da educação continuada, da saúde ocupacional e dos acidentes com material biológico.
 *  - Treinamento (admin): tema, instrutor, data (não futura) e carga horária (até 40 h); presença de cada colaborador
 *    ativo, uma vez por treinamento. Só inserção.
 *  - Meta: 20 horas por colaborador em 12 meses. Painel: os treinamentos do ano, as horas de cada colaborador (os abaixo
 *    da meta primeiro) e a média.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const META_HORAS = 20;

export const colaboradorSchema = z.object({ nome: z.string().trim().min(3).max(120), funcao: z.string().trim().min(2).max(60), setor: z.string().trim().min(2).max(60), admissao: data }).strict();
export const desligamentoSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const treinoSchema = z.object({ tema: z.string().trim().min(3).max(120), instrutor: z.string().trim().min(3).max(120), data: data.optional(), horas: z.number().positive().max(40),
  participantes: z.array(z.string().uuid()).max(500).default([]) }).strict();
export const presencaSchema = z.object({ participantes: z.array(z.string().uuid()).min(1).max(500) }).strict();

export async function colaboradores(db: Db) {
  const { rows } = await db.query(`SELECT id, name AS nome, job_role AS funcao, sector AS setor, admitted_on::text AS admissao FROM staff_members WHERE active ORDER BY name LIMIT 2000`);
  return { itens: rows };
}

export async function cadastrar(db: Db, ctx: Ctx, b: z.infer<typeof colaboradorSchema>) {
  if (b.admissao > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A admissão não pode ser futura');
  const { rows: [d] } = await db.query(`SELECT id FROM staff_members WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (d) throw new AppError(409, 'COLABORADOR_EXISTE', 'Já existe um colaborador ativo com esse nome', { id: d.id });
  const { rows: [r] } = await db.query(`INSERT INTO staff_members (tenant_id, name, job_role, sector, admitted_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, b.funcao, b.setor, b.admissao, ator(ctx)]);
  await audit(db, ctx, { entity: 'staff_member', entityId: r.id, action: 'cadastro', diff: b });
  return { id: r.id as string, ...b };
}

export async function desligar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desligamentoSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, active FROM staff_members WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Colaborador');
  if (!s.active) throw new AppError(409, 'COLABORADOR_INATIVO', 'O colaborador já foi desligado');
  await db.query(`UPDATE staff_members SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'staff_member', entityId: id, action: 'desligamento', reason: b.motivo });
  return { id, ativo: false };
}

async function presencas(db: Db, ctx: Ctx, sessao: string, ids: string[]) {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return 0;
  const { rows } = await db.query(`SELECT id FROM staff_members WHERE id = ANY($1::uuid[]) AND active`, [unicos]);
  if (rows.length !== unicos.length) throw new AppError(422, 'COLABORADOR_INVALIDO', 'Participante inexistente ou desligado');
  const { rows: ja } = await db.query(`SELECT staff_id FROM education_attendance WHERE session_id = $1 AND staff_id = ANY($2::uuid[])`, [sessao, unicos]);
  if (ja.length) throw new AppError(409, 'PRESENCA_REGISTRADA', 'Presença já registrada', { colaboradores: ja.map((x: any) => x.staff_id) });
  await db.query(`INSERT INTO education_attendance (tenant_id, session_id, staff_id, recorded_by) SELECT $1, $2, x, $4 FROM unnest($3::uuid[]) x`, [ctx.tenantId, sessao, unicos, ator(ctx)]);
  return unicos.length;
}

export async function treinar(db: Db, ctx: Ctx, b: z.infer<typeof treinoSchema>) {
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [r] } = await db.query(`INSERT INTO education_sessions (tenant_id, topic, instructor, held_on, hours, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.tema, b.instrutor, dia, b.horas, ator(ctx)]);
  const n = await presencas(db, ctx, r.id, b.participantes);
  await audit(db, ctx, { entity: 'education_session', entityId: r.id, action: 'treinamento', diff: { ...b, data: dia } });
  return { id: r.id as string, ...b, data: dia, presentes: n };
}

export async function presenca(db: Db, ctx: Ctx, id: string, b: z.infer<typeof presencaSchema>) {
  const { rows: [s] } = await db.query(`SELECT id FROM education_sessions WHERE id = $1`, [id]);
  if (!s) throw notFound('Treinamento');
  const n = await presencas(db, ctx, id, b.participantes);
  await audit(db, ctx, { entity: 'education_session', entityId: id, action: 'presenca', diff: b });
  return { id, adicionados: n };
}

export async function painel(db: Db) {
  const { rows: sessoes } = await db.query(
    `SELECT s.id, s.topic AS tema, s.instructor AS instrutor, s.held_on::text AS data, s.hours::float AS horas, (SELECT count(*)::int FROM education_attendance a WHERE a.session_id = s.id) AS presentes
       FROM education_sessions s WHERE s.held_on >= ${HOJE_SQL} - 365 ORDER BY s.held_on DESC LIMIT 300`);
  const { rows } = await db.query(
    `SELECT m.id, m.name AS nome, m.job_role AS funcao, m.sector AS setor, coalesce(sum(s.hours) FILTER (WHERE s.held_on >= ${HOJE_SQL} - 365), 0)::float AS horas
       FROM staff_members m LEFT JOIN education_attendance a ON a.staff_id = m.id LEFT JOIN education_sessions s ON s.id = a.session_id
      WHERE m.active GROUP BY m.id ORDER BY horas, m.name LIMIT 2000`);
  const itens = rows.map((r: any) => ({ ...r, abaixo_meta: r.horas < META_HORAS }));
  return { meta_horas: META_HORAS, resumo: { colaboradores: itens.length, abaixo_meta: itens.filter((i) => i.abaixo_meta).length, treinamentos_12m: sessoes.length,
    media_horas: itens.length ? Math.round((itens.reduce((a, i) => a + i.horas, 0) / itens.length) * 10) / 10 : null }, treinamentos: sessoes, colaboradores: itens };
}
