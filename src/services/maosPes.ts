/**
 * Monitor de mãos e pés (ADR-306).
 *  - Na saída da sala quente, a equipe registra a radiação de fundo e as contagens de mãos e pés (cps). Contaminado se
 *    mãos ou pés passarem de 2 vezes o fundo (o banco confere). Só inserção.
 *  - Contaminado não sai: a próxima leitura da mesma pessoa (em 24 horas) exige a descontaminação feita
 *    (422 DESCONTAMINACAO_OBRIGATORIA), até uma leitura limpa.
 *  - Painel: leituras do período e as pessoas com a última leitura contaminada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const FATOR = 2;

export const leituraSchema = z.object({ trabalhador: z.string().trim().min(3).max(120), fundo_cps: z.number().positive().max(1e6), maos_cps: z.number().min(0).max(1e7),
  pes_cps: z.number().min(0).max(1e7), descontaminacao: z.string().trim().min(3).max(300).optional() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(1).max(90).default(7) }).strict();

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof leituraSchema>) {
  const { rows: [ant] } = await db.query(
    `SELECT id, contaminated FROM hand_foot_checks WHERE lower(btrim(worker_name)) = lower(btrim($1)) AND recorded_at >= now() - interval '24 hours'
      ORDER BY recorded_at DESC, id DESC LIMIT 1`, [b.trabalhador]);
  if (ant?.contaminated && !b.descontaminacao)
    throw new AppError(422, 'DESCONTAMINACAO_OBRIGATORIA', 'A leitura anterior acusou contaminação: descreva a descontaminação feita', { anterior: ant.id });
  const contaminado = Math.max(b.maos_cps, b.pes_cps) > FATOR * b.fundo_cps;
  const { rows: [l] } = await db.query(
    `INSERT INTO hand_foot_checks (tenant_id, worker_name, background_cps, hands_cps, feet_cps, contaminated, decontamination, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.trabalhador, b.fundo_cps, b.maos_cps, b.pes_cps, contaminado, b.descontaminacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'hand_foot_check', entityId: l.id, action: contaminado ? 'contaminacao' : 'liberacao', reason: b.descontaminacao,
    diff: { fundo_cps: b.fundo_cps, maos_cps: b.maos_cps, pes_cps: b.pes_cps } });
  const onde = [b.maos_cps > FATOR * b.fundo_cps && 'mãos', b.pes_cps > FATOR * b.fundo_cps && 'pés'].filter(Boolean);
  return { id: l.id as string, ...b, contaminado, liberado: !contaminado, limite_cps: FATOR * b.fundo_cps,
    alerta: contaminado ? `Contaminação nas ${onde.join(' e ')}: lave, troque o calçado ou a sapatilha e repita a leitura` : null };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(`SELECT * FROM hand_foot_checks WHERE recorded_at >= now() - make_interval(days => $1::int) ORDER BY recorded_at DESC, id DESC LIMIT 500`, [q.dias]);
  const itens = rows.map((r: any) => ({ id: r.id, trabalhador: r.worker_name, fundo_cps: Number(r.background_cps), maos_cps: Number(r.hands_cps), pes_cps: Number(r.feet_cps),
    contaminado: r.contaminated, descontaminacao: r.decontamination, em: r.recorded_at, por: r.recorded_by }));
  const ultima = new Map<string, (typeof itens)[number]>();
  for (const i of itens) { const k = i.trabalhador.trim().toLowerCase(); if (!ultima.has(k)) ultima.set(k, i); }
  const pendentes = [...ultima.values()].filter((i) => i.contaminado);
  return { dias: q.dias, fator: FATOR, resumo: { leituras: itens.length, contaminacoes: itens.filter((i) => i.contaminado).length, pendentes: pendentes.length }, pendentes, itens };
}
