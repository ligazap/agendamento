/**
 * Aquecedor de contraste (ADR-307).
 *  - O admin cadastra a estufa com o prazo máximo do frasco aquecido (1 a 90 dias, conforme o fabricante); só desativada,
 *    e só sem frascos dentro.
 *  - A equipe registra a temperatura da estufa (35 a 40 °C; fora exige a conduta, o banco confere). Só inserção.
 *  - Frascos: entrada (produto, lote, quantidade) e retirada (uso, descarte pelo prazo ou outro descarte; uma vez só).
 *    Passado o prazo, o frasco não sai para uso (422 PRAZO_VENCIDO): só descarte.
 *  - Painel: estufas com a leitura do dia e os frascos dentro, com os dias e o vencimento.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const FAIXA = { min: 35, max: 40 };

export const estufaSchema = z.object({ nome: z.string().trim().min(3).max(80), prazo_dias: z.number().int().min(1).max(90).default(30) }).strict();
export const leituraSchema = z.object({ temp_c: z.number().min(0).max(80), conduta: z.string().trim().min(3).max(300).optional() }).strict();
export const frascoSchema = z.object({ produto: z.string().trim().min(2).max(80), lote: z.string().trim().min(2).max(40), quantidade: z.number().int().min(1).max(200) }).strict();
export const retiradaSchema = z.object({ motivo: z.enum(['uso', 'descarte_prazo', 'descarte_outro']) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

async function estufa(db: Db, id: string) {
  const { rows: [e] } = await db.query(`SELECT id, active, max_days FROM contrast_warmers WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Estufa');
  return e;
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof estufaSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_warmers WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'ESTUFA_EXISTENTE', 'Já existe uma estufa ativa com este nome', { id: dup.id });
  const { rows: [e] } = await db.query(`INSERT INTO contrast_warmers (tenant_id, name, max_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.prazo_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_warmer', entityId: e.id, action: 'criacao', diff: b });
  return { id: e.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const e = await estufa(db, id);
  if (!e.active) return { id, ativo: false, ja_desativada: true };
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM contrast_warmer_bottles WHERE warmer_id = $1 AND removed_at IS NULL`, [id]);
  if (n) throw new AppError(422, 'FRASCOS_NA_ESTUFA', `Retire os ${n} frasco(s) antes de desativar`);
  await db.query(`UPDATE contrast_warmers SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_warmer', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function ler(db: Db, ctx: Ctx, id: string, b: z.infer<typeof leituraSchema>) {
  const e = await estufa(db, id);
  if (!e.active) throw new AppError(422, 'ESTUFA_INATIVA', 'Estufa desativada');
  const naFaixa = b.temp_c >= FAIXA.min && b.temp_c <= FAIXA.max;
  if (!naFaixa && !b.conduta) throw new AppError(422, 'CONDUTA_OBRIGATORIA', `${b.temp_c.toLocaleString('pt-BR')} °C fora da faixa de ${FAIXA.min} a ${FAIXA.max} °C: descreva a conduta`);
  const { rows: [l] } = await db.query(`INSERT INTO contrast_warmer_readings (tenant_id, warmer_id, temp_c, in_range, action, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.temp_c, naFaixa, naFaixa ? null : b.conduta, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_warmer_reading', entityId: l.id, action: naFaixa ? 'registro' : 'fora_da_faixa', reason: naFaixa ? undefined : b.conduta, diff: { estufa: id, temp_c: b.temp_c } });
  return { id: l.id as string, estufa_id: id, temp_c: b.temp_c, na_faixa: naFaixa };
}

export async function colocar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof frascoSchema>) {
  const e = await estufa(db, id);
  if (!e.active) throw new AppError(422, 'ESTUFA_INATIVA', 'Estufa desativada');
  const { rows: [f] } = await db.query(`INSERT INTO contrast_warmer_bottles (tenant_id, warmer_id, product, batch, quantity, placed_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, placed_at`,
    [ctx.tenantId, id, b.produto, b.lote, b.quantidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_warmer_bottle', entityId: f.id, action: 'entrada', diff: { estufa: id, ...b } });
  return { id: f.id as string, estufa_id: id, ...b, vence_em: new Date(new Date(f.placed_at).getTime() + e.max_days * 86400000).toISOString() };
}

export async function retirar(db: Db, ctx: Ctx, frascoId: string, b: z.infer<typeof retiradaSchema>) {
  const { rows: [f] } = await db.query(
    `SELECT f.id, f.removed_at, f.placed_at + make_interval(days => w.max_days) < now() AS vencido FROM contrast_warmer_bottles f JOIN contrast_warmers w ON w.id = f.warmer_id
      WHERE f.id = $1 FOR UPDATE OF f`, [frascoId]);
  if (!f) throw notFound('Frasco');
  if (f.removed_at) throw new AppError(409, 'FRASCO_RETIRADO', 'Frasco já retirado');
  if (f.vencido && b.motivo === 'uso') throw new AppError(422, 'PRAZO_VENCIDO', 'Frasco além do prazo na estufa: descarte');
  await db.query(`UPDATE contrast_warmer_bottles SET removed_at = now(), removed_by = $2, removed_reason = $3 WHERE id = $1`, [frascoId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'contrast_warmer_bottle', entityId: frascoId, action: b.motivo === 'uso' ? 'retirada_uso' : 'descarte', diff: b });
  return { id: frascoId, motivo: b.motivo, vencido: f.vencido };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT w.*, r.temp_c, r.in_range, r.recorded_at AS lida_em, (r.recorded_at AT TIME ZONE $1)::date::text AS lida_dia,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'produto', f.product, 'lote', f.batch, 'quantidade', f.quantity, 'entrada', f.placed_at,
                      'dias', floor(extract(epoch FROM now() - f.placed_at) / 86400), 'vence_em', f.placed_at + make_interval(days => w.max_days),
                      'vencido', f.placed_at + make_interval(days => w.max_days) < now()) ORDER BY f.placed_at), '[]')
               FROM contrast_warmer_bottles f WHERE f.warmer_id = w.id AND f.removed_at IS NULL) AS frascos
       FROM contrast_warmers w LEFT JOIN LATERAL (SELECT * FROM contrast_warmer_readings x WHERE x.warmer_id = w.id ORDER BY x.recorded_at DESC LIMIT 1) r ON true
      WHERE w.active ORDER BY w.name LIMIT 100`, [ctx.timezone]);
  const dia = hoje(ctx);
  const itens = rows.map((r: any) => ({ id: r.id, nome: r.name, prazo_dias: r.max_days,
    ultima: r.lida_em ? { temp_c: Number(r.temp_c), na_faixa: r.in_range, em: r.lida_em } : null,
    situacao: r.lida_em && !r.in_range ? 'fora_da_faixa' : r.lida_dia === dia ? 'em_dia' : 'leitura_pendente',
    frascos: (r.frascos as any[]).map((f) => ({ ...f, dias: Number(f.dias) })) }));
  const frascos = itens.flatMap((i) => i.frascos);
  return { faixa: FAIXA, resumo: { estufas: itens.length, leitura_pendente: itens.filter((i) => i.situacao !== 'em_dia').length,
    frascos: frascos.reduce((s, f) => s + f.quantidade, 0), vencidos: frascos.filter((f) => f.vencido).length }, itens };
}
