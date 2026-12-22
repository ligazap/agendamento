/**
 * Gerador de tecnécio: eluições e o teste de molibdênio (ADR-298).
 *  - Cadastro (farmácia, admin): gerador Mo-99/Tc-99m com o lote (único entre os ativos), o fabricante, a atividade
 *    calibrada de Mo-99 (mCi) com a data e a validade; só desativado.
 *  - Eluição: atividade de Tc-99m (mCi), Mo-99 no eluato (µCi), volume e o teste de alumina. O ativímetro precisa da
 *    constância aprovada no dia (ADR-299). Gerador vencido → 422 GERADOR_VENCIDO.
 *  - Liberação: Mo-99 até 0,15 µCi por mCi de Tc-99m e alumina adequada; fora disso o eluato fica bloqueado (registrado,
 *    não liberado). Só inserção.
 *  - Painel: geradores com a atividade de Mo-99 estimada (meia-vida de 66 h), a última eluição e as eluições do período.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { exigirConstancia } from './ativimetro.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const LIMITE_MO = 0.15;
const MEIA_VIDA_MO_H = 66;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const geradorSchema = z.object({ lote: z.string().trim().min(2).max(40), fabricante: z.string().trim().min(2).max(80), atividade_mci: z.number().positive().max(10000),
  calibrado_em: z.string().datetime({ offset: true }), validade: data }).strict();
export const eluicaoSchema = z.object({ ativimetro_id: z.string().uuid(), atividade_mci: z.number().positive().max(10000), mo99_uci: z.number().min(0).max(1e6),
  volume_ml: z.number().positive().max(100), alumina_ok: z.boolean() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof geradorSchema>) {
  if (b.validade < hoje(ctx)) throw new AppError(422, 'GERADOR_VENCIDO', 'A validade já passou');
  const { rows: [dup] } = await db.query(`SELECT id FROM tc_generators WHERE active AND upper(btrim(lot)) = upper(btrim($1))`, [b.lote]);
  if (dup) throw new AppError(409, 'LOTE_EXISTENTE', 'Já existe um gerador ativo com este lote', { id: dup.id });
  const { rows: [g] } = await db.query(
    `INSERT INTO tc_generators (tenant_id, lot, manufacturer, calibrated_mci, calibrated_at, expires_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.lote, b.fabricante, b.atividade_mci, b.calibrado_em, b.validade, ator(ctx)]);
  await audit(db, ctx, { entity: 'tc_generator', entityId: g.id, action: 'criacao', diff: b });
  return { id: g.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [g] } = await db.query(`SELECT id, active FROM tc_generators WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gerador');
  if (!g.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE tc_generators SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'tc_generator', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function eluir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof eluicaoSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, lot, active, expires_on::text AS validade FROM tc_generators WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gerador');
  if (!g.active) throw new AppError(422, 'GERADOR_INATIVO', 'Gerador desativado');
  if (g.validade < hoje(ctx)) throw new AppError(422, 'GERADOR_VENCIDO', `Gerador ${g.lot} venceu em ${g.validade}`);
  await exigirConstancia(db, ctx, b.ativimetro_id);
  const razao = b.mo99_uci / b.atividade_mci;
  const motivos = [...(razao > LIMITE_MO ? [`molibdênio ${(Math.round(razao * 1000) / 1000).toLocaleString('pt-BR')} µCi/mCi acima de 0,15`] : []), ...(!b.alumina_ok ? ['alumina fora do limite'] : [])];
  const liberado = motivos.length === 0;
  const { rows: [e] } = await db.query(
    `INSERT INTO tc_elutions (tenant_id, generator_id, calibrator_id, activity_mci, mo99_uci, volume_ml, alumina_ok, released, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, id, b.ativimetro_id, b.atividade_mci, b.mo99_uci, b.volume_ml, b.alumina_ok, liberado, ator(ctx)]);
  await audit(db, ctx, { entity: 'tc_elution', entityId: e.id, action: liberado ? 'liberacao' : 'bloqueio', diff: { gerador: id, ...b, motivos } });
  return { id: e.id as string, gerador_id: id, ...b, razao_mo: Math.round(razao * 10000) / 10000, liberado, motivos,
    concentracao_mci_ml: Math.round((b.atividade_mci / b.volume_ml) * 100) / 100 };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const { rows: gs } = await db.query(
    `SELECT g.*, g.expires_on::text AS validade, extract(epoch FROM now() - g.calibrated_at) / 3600 AS horas FROM tc_generators g WHERE g.active ORDER BY g.calibrated_at DESC LIMIT 50`);
  const { rows: es } = await db.query(
    `SELECT e.*, g.lot, c.name AS ativimetro FROM tc_elutions e JOIN tc_generators g ON g.id = e.generator_id JOIN dose_calibrators c ON c.id = e.calibrator_id
      WHERE e.recorded_at >= now() - make_interval(days => $1::int) ORDER BY e.recorded_at DESC LIMIT 500`, [q.dias]);
  const eluicoes = es.map((e: any) => ({ id: e.id, gerador_id: e.generator_id, lote: e.lot, ativimetro: e.ativimetro, atividade_mci: Number(e.activity_mci), mo99_uci: Number(e.mo99_uci),
    razao_mo: Math.round((Number(e.mo99_uci) / Number(e.activity_mci)) * 10000) / 10000, volume_ml: Number(e.volume_ml), alumina_ok: e.alumina_ok, liberado: e.released,
    em: e.recorded_at, por: e.recorded_by }));
  const itens = gs.map((g: any) => ({ id: g.id, lote: g.lot, fabricante: g.manufacturer, atividade_calibrada_mci: Number(g.calibrated_mci), calibrado_em: g.calibrated_at,
    validade: g.validade, vencido: g.validade < hoje(ctx),
    mo99_estimado_mci: Math.round(Number(g.calibrated_mci) * Math.pow(0.5, Math.max(0, Number(g.horas)) / MEIA_VIDA_MO_H) * 100) / 100,
    ultima_eluicao: eluicoes.find((e) => e.gerador_id === g.id) ?? null }));
  return { dias: q.dias, limite_mo: LIMITE_MO, resumo: { geradores: itens.length, eluicoes: eluicoes.length, bloqueadas: eluicoes.filter((e) => !e.liberado).length }, itens, eluicoes };
}
