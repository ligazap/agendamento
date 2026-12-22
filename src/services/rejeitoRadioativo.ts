/**
 * Rejeito radioativo em decaimento (ADR-295).
 *  - A equipe registra o rejeito da medicina nuclear: radionuclídeo (F-18, Tc-99m, Ga-68, I-131, Lu-177), tipo
 *    (seringa, frasco, perfurocortante, orgânico, outro), recipiente, taxa de dose inicial (µSv/h) e a data de
 *    armazenamento (até 60 dias atrás). A liberação prevista é o armazenamento + 10 meias-vidas. Só inserção.
 *  - Liberação: só depois da data prevista (422 DECAIMENTO_INCOMPLETO) e com a medida no contato não acima da radiação
 *    de fundo (422 ACIMA_DO_FUNDO: volta para o armazenamento). Destino: comum, infectante, perfurocortante ou químico.
 *  - Painel: em decaimento (com a data prevista e a taxa estimada), prontos para liberar e liberados no período.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
/** Meia-vida em horas. */
export const RADIONUCLIDEOS: Record<string, { nome: string; meia_vida_h: number }> = {
  f18: { nome: 'Flúor-18', meia_vida_h: 1.83 }, tc99m: { nome: 'Tecnécio-99m', meia_vida_h: 6.01 }, ga68: { nome: 'Gálio-68', meia_vida_h: 1.13 },
  i131: { nome: 'Iodo-131', meia_vida_h: 192.5 }, lu177: { nome: 'Lutécio-177', meia_vida_h: 159.5 } };
export const MEIAS_VIDAS = 10;

export const rejeitoSchema = z.object({ radionuclideo: z.enum(['f18', 'tc99m', 'ga68', 'i131', 'lu177']), tipo: z.enum(['seringa', 'frasco', 'perfurocortante', 'organico', 'outro']),
  recipiente: z.string().trim().min(2).max(40), taxa_inicial: z.number().positive().max(1e6), armazenado_em: z.string().datetime({ offset: true }).optional() }).strict();
export const liberacaoSchema = z.object({ medida: z.number().min(0).max(1e6), fundo: z.number().positive().max(1e3), destino: z.enum(['comum', 'infectante', 'perfurocortante', 'quimico']) }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof rejeitoSchema>) {
  const em = b.armazenado_em ? new Date(b.armazenado_em) : new Date();
  if (em.getTime() > Date.now() + 60_000) throw new AppError(400, 'VALIDACAO', 'O armazenamento não pode ser futuro');
  if (em.getTime() < Date.now() - 60 * 86400000) throw new AppError(400, 'VALIDACAO', 'Registre o rejeito em até 60 dias do armazenamento');
  const libera = new Date(em.getTime() + MEIAS_VIDAS * RADIONUCLIDEOS[b.radionuclideo].meia_vida_h * 3600000);
  const { rows: [r] } = await db.query(
    `INSERT INTO radioactive_waste (tenant_id, radionuclide, kind, container, initial_rate_usvh, stored_at, release_after, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.radionuclideo, b.tipo, b.recipiente, b.taxa_inicial, em.toISOString(), libera.toISOString(), ator(ctx)]);
  await audit(db, ctx, { entity: 'radioactive_waste', entityId: r.id, action: 'registro', diff: { ...b, liberacao_prevista: libera.toISOString() } });
  return { id: r.id as string, ...b, armazenado_em: em.toISOString(), liberacao_prevista: libera.toISOString() };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberacaoSchema>) {
  const { rows: [w] } = await db.query(`SELECT id, release_after, release_after > now() AS cedo FROM radioactive_waste WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Rejeito');
  const { rows: [dup] } = await db.query(`SELECT id FROM radioactive_waste_releases WHERE waste_id = $1`, [id]);
  if (dup) throw new AppError(409, 'REJEITO_JA_LIBERADO', 'O rejeito já foi liberado', { id: dup.id });
  if (w.cedo) throw new AppError(422, 'DECAIMENTO_INCOMPLETO', 'O decaimento ainda não completou 10 meias-vidas', { liberacao_prevista: w.release_after });
  if (b.medida > b.fundo) {
    throw new AppError(422, 'ACIMA_DO_FUNDO', `Medida ${b.medida} µSv/h acima do fundo (${b.fundo} µSv/h): mantenha no armazenamento`);
  }
  const { rows: [l] } = await db.query(
    `INSERT INTO radioactive_waste_releases (tenant_id, waste_id, measured_usvh, background_usvh, destination, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.medida, b.fundo, b.destino, ator(ctx)]);
  await audit(db, ctx, { entity: 'radioactive_waste_release', entityId: l.id, action: 'liberacao', diff: { rejeito: id, ...b } });
  return { id: l.id as string, rejeito_id: id, ...b };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT w.*, l.measured_usvh, l.background_usvh, l.destination, l.recorded_at AS liberado_em, l.recorded_by AS liberado_por, w.release_after <= now() AS pronto,
            extract(epoch FROM now() - w.stored_at) / 3600 AS horas
       FROM radioactive_waste w LEFT JOIN radioactive_waste_releases l ON l.waste_id = w.id
      WHERE l.id IS NULL OR l.recorded_at >= now() - make_interval(days => $1::int) ORDER BY w.release_after LIMIT 1000`, [q.dias]);
  const itens = rows.map((r: any) => {
    const rn = RADIONUCLIDEOS[r.radionuclide];
    return { id: r.id, radionuclideo: r.radionuclide, radionuclideo_nome: rn.nome, tipo: r.kind, recipiente: r.container, taxa_inicial: Number(r.initial_rate_usvh),
      taxa_estimada: Math.round(Number(r.initial_rate_usvh) * Math.pow(0.5, Number(r.horas) / rn.meia_vida_h) * 1000) / 1000,
      armazenado_em: r.stored_at, liberacao_prevista: r.release_after, situacao: r.liberado_em ? 'liberado' : r.pronto ? 'pronto' : 'em_decaimento',
      liberacao: r.liberado_em ? { medida: Number(r.measured_usvh), fundo: Number(r.background_usvh), destino: r.destination, em: r.liberado_em, por: r.liberado_por } : null };
  });
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { dias: q.dias, resumo: { em_decaimento: cont('em_decaimento'), prontos: cont('pronto'), liberados: cont('liberado') },
    radionuclideos: Object.entries(RADIONUCLIDEOS).map(([k, v]) => ({ id: k, ...v })), itens };
}
