/**
 * Treinamento em radioproteção (ADR-311).
 *  - O admin cadastra a equipe exposta (nome único entre os ativos e função); só desativada (desligamento).
 *  - Registro do treinamento (admin): tema, carga horária e a data (não futura). Vale 365 dias (o banco confere).
 *    Só inserção.
 *  - Situação de cada pessoa pelo último treinamento: em dia, a vencer (30 dias) ou vencido (ou nunca treinada).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const VALIDADE_DIAS = 365;
export const AVISO_DIAS = 30;

export const pessoaSchema = z.object({ nome: z.string().trim().min(3).max(120), funcao: z.string().trim().min(2).max(60) }).strict();
export const treinamentoSchema = z.object({ tema: z.string().trim().min(3).max(120), horas: z.number().min(1).max(80), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof pessoaSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM radiation_workers WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'PESSOA_EXISTENTE', 'Já existe uma pessoa ativa com este nome', { id: dup.id });
  const { rows: [p] } = await db.query(`INSERT INTO radiation_workers (tenant_id, name, job_role, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.funcao, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_worker', entityId: p.id, action: 'criacao', diff: b });
  return { id: p.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, active FROM radiation_workers WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Pessoa');
  if (!p.active) return { id, ativo: false, ja_desativada: true };
  await db.query(`UPDATE radiation_workers SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_worker', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function treinar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof treinamentoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, active FROM radiation_workers WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Pessoa');
  if (!p.active) throw new AppError(422, 'PESSOA_INATIVA', 'Pessoa desligada');
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data do treinamento não pode ser futura');
  const { rows: [t] } = await db.query(
    `INSERT INTO radiation_trainings (tenant_id, worker_id, topic, hours, trained_on, valid_until, recorded_by) VALUES ($1,$2,$3,$4,$5::date,$5::date + 365,$6) RETURNING id, valid_until::text AS validade`,
    [ctx.tenantId, id, b.tema, b.horas, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_training', entityId: t.id, action: 'registro', diff: { pessoa: id, ...b } });
  return { id: t.id as string, pessoa_id: id, ...b, valido_ate: t.validade as string };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT w.id, w.name, w.job_role, t.topic, t.hours, t.trained_on::text AS data, t.valid_until::text AS validade, t.valid_until - (now() AT TIME ZONE $1)::date AS resta,
            (SELECT count(*)::int FROM radiation_trainings x WHERE x.worker_id = w.id) AS total
       FROM radiation_workers w LEFT JOIN LATERAL (SELECT * FROM radiation_trainings x WHERE x.worker_id = w.id ORDER BY x.trained_on DESC, x.recorded_at DESC LIMIT 1) t ON true
      WHERE w.active ORDER BY w.name LIMIT 500`, [ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, nome: r.name, funcao: r.job_role, treinamentos: r.total,
    ultimo: r.data ? { tema: r.topic, horas: Number(r.hours), data: r.data, valido_ate: r.validade } : null, dias_restantes: r.data ? Number(r.resta) : null,
    situacao: !r.data || Number(r.resta) < 0 ? 'vencido' : Number(r.resta) <= AVISO_DIAS ? 'a_vencer' : 'em_dia' }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { validade_dias: VALIDADE_DIAS, resumo: { pessoas: itens.length, em_dia: cont('em_dia'), a_vencer: cont('a_vencer'), vencidos: cont('vencido') }, itens };
}
