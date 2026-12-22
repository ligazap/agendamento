/**
 * Aventais de chumbo e EPIs de proteção radiológica (ADR-294).
 *  - Inventário (admin): código (único entre os ativos), tipo (avental, saiote, protetor de tireoide, óculos, luva,
 *    protetor de gônadas), equivalência em chumbo (mm) e o local. Só desativado.
 *  - Inspeção (equipe): método (visual e tátil, fluoroscopia, radiografia), resultado e a data; reprovado exige a
 *    observação e tira o EPI de uso (desativa). Só inserção; data futura → 400.
 *  - Situação: em dia, a vencer (30 dias) ou vencido (sem inspeção ou a última há mais de um ano).
 *  - Painel: os EPIs em uso com a próxima inspeção e os retirados.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TIPOS: Record<string, string> = { avental: 'Avental', saiote: 'Saiote', protetor_tireoide: 'Protetor de tireoide', oculos: 'Óculos plumbífero', luva: 'Luva plumbífera', protetor_gonadas: 'Protetor de gônadas' };
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const epiSchema = z.object({ codigo: z.string().trim().min(2).max(30), tipo: z.enum(['avental', 'saiote', 'protetor_tireoide', 'oculos', 'luva', 'protetor_gonadas']),
  equivalencia_mm: z.number().positive().max(2), local: z.string().trim().min(2).max(80).optional() }).strict();
export const inspecaoSchema = z.object({ metodo: z.enum(['visual_tatil', 'fluoroscopia', 'radiografia']), resultado: z.enum(['aprovado', 'reprovado']), data: data.optional(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.resultado === 'aprovado' || !!b.observacao, { message: 'reprovado: descreva o defeito', path: ['observacao'] });

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof epiSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM radiation_ppe WHERE active AND upper(btrim(code)) = upper(btrim($1))`, [b.codigo]);
  if (dup) throw new AppError(409, 'CODIGO_EXISTENTE', 'Já existe um EPI ativo com este código', { id: dup.id });
  const { rows: [e] } = await db.query(`INSERT INTO radiation_ppe (tenant_id, code, kind, lead_equiv_mm, location, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.codigo, b.tipo, b.equivalencia_mm, b.local ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_ppe', entityId: e.id, action: 'criacao', diff: b });
  return { id: e.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [e] } = await db.query(`SELECT id, active FROM radiation_ppe WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('EPI');
  if (!e.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE radiation_ppe SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_ppe', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function inspecionar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inspecaoSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, active, (created_at AT TIME ZONE $2)::date::text AS desde FROM radiation_ppe WHERE id = $1 FOR UPDATE`, [id, ctx.timezone]);
  if (!e) throw notFound('EPI');
  if (!e.active) throw new AppError(422, 'EPI_INATIVO', 'EPI fora de uso');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data da inspeção não pode ser futura');
  const { rows: [i] } = await db.query(
    `INSERT INTO radiation_ppe_inspections (tenant_id, ppe_id, method, result, notes, inspected_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.metodo, b.resultado, b.observacao ?? null, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_ppe_inspection', entityId: i.id, action: 'registro', reason: b.observacao, diff: { epi: id, ...b, data: dia } });
  if (b.resultado === 'reprovado') {
    await db.query(`UPDATE radiation_ppe SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
    await audit(db, ctx, { entity: 'radiation_ppe', entityId: id, action: 'retirada', reason: b.observacao });
  }
  return { id: i.id as string, epi_id: id, ...b, data: dia, retirado: b.resultado === 'reprovado' };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT e.*, i.inspected_on::text AS ultima, i.result, i.method, i.notes AS obs,
            (i.inspected_on + 365)::text AS proxima, (i.inspected_on + 365) - (now() AT TIME ZONE $1)::date AS dias
       FROM radiation_ppe e LEFT JOIN LATERAL (SELECT * FROM radiation_ppe_inspections x WHERE x.ppe_id = e.id ORDER BY x.inspected_on DESC, x.recorded_at DESC LIMIT 1) i ON true
      ORDER BY e.active DESC, e.code LIMIT 500`, [ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, codigo: r.code, tipo: r.kind, tipo_nome: TIPOS[r.kind], equivalencia_mm: Number(r.lead_equiv_mm), local: r.location, ativo: r.active,
    ultima_inspecao: r.ultima ? { data: r.ultima, resultado: r.result, metodo: r.method, observacao: r.obs } : null, proxima: r.proxima, dias: r.dias === null ? null : Number(r.dias),
    situacao: !r.active ? 'retirado' : r.dias === null || Number(r.dias) < 0 ? 'vencido' : Number(r.dias) <= 30 ? 'a_vencer' : 'em_dia' }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { resumo: { em_uso: itens.filter((i) => i.ativo).length, vencidos: cont('vencido'), a_vencer: cont('a_vencer'), retirados: cont('retirado') },
    itens: itens.filter((i) => i.ativo), retirados: itens.filter((i) => !i.ativo).slice(0, 100) };
}
