/**
 * Controle integrado de pragas (ADR-341), conforme a RDC 622/2022.
 *  - Serviço da empresa (admin): empresa, licença sanitária, data (não futura), áreas tratadas, produtos e a validade do
 *    certificado (até 180 dias). Só inserção.
 *  - Avistamento (equipe): área, praga, horário (não futuro) e descrição. Resolvido uma vez, com a ação
 *    (trava `so_completa`). Barata, roedor ou escorpião em área crítica (cozinha, centro cirúrgico, UTI, farmácia, CME)
 *    gera o alerta de acionar a empresa.
 *  - Painel: o certificado vigente (vigente, a vencer em 15 dias ou vencido), os avistamentos abertos (os mais antigos
 *    primeiro) e a contagem por praga em 90 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const PRAGAS: Record<string, string> = { barata: 'Barata', roedor: 'Roedor', formiga: 'Formiga', mosca: 'Mosca', mosquito: 'Mosquito', pombo: 'Pombo', escorpiao: 'Escorpião', outro: 'Outro' };
const CRITICAS = /cozinha|lactario|lactário|centro cir|uti|farm[aá]cia|cme|isolamento|nutri/i;

export const servicoSchema = z.object({ empresa: z.string().trim().min(3).max(120), licenca: z.string().trim().min(3).max(40), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validade_dias: z.number().int().min(1).max(180), areas: z.array(z.string().trim().min(2).max(80)).min(1).max(50), produtos: z.string().trim().min(3).max(300) }).strict();
export const avistamentoSchema = z.object({ area: z.string().trim().min(2).max(80), praga: z.enum(Object.keys(PRAGAS) as [string, ...string[]]),
  em: z.string().datetime({ offset: true }).optional(), descricao: z.string().trim().min(3).max(300).optional() }).strict();
export const resolucaoSchema = z.object({ acao: z.string().trim().min(3).max(300) }).strict();

export async function servico(db: Db, ctx: Ctx, b: z.infer<typeof servicoSchema>) {
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [r] } = await db.query(
    `INSERT INTO pest_services (tenant_id, company, sanitary_license, done_on, valid_until, areas, products, recorded_by) VALUES ($1,$2,$3,$4::date,$4::date + $5::int,$6,$7,$8) RETURNING id, valid_until::text AS validade`,
    [ctx.tenantId, b.empresa, b.licenca, b.data, b.validade_dias, [...new Set(b.areas)], b.produtos, ator(ctx)]);
  await audit(db, ctx, { entity: 'pest_service', entityId: r.id, action: 'servico', diff: b });
  return { id: r.id as string, validade: r.validade };
}

export async function avistar(db: Db, ctx: Ctx, b: z.infer<typeof avistamentoSchema>) {
  const em = b.em ? new Date(b.em) : new Date();
  if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário não pode ser futuro');
  const { rows: [r] } = await db.query(`INSERT INTO pest_sightings (tenant_id, area, pest, seen_at, description, reported_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.area, b.praga, em.toISOString(), b.descricao ?? null, ator(ctx)]);
  const critico = CRITICAS.test(b.area) && ['barata', 'roedor', 'escorpiao'].includes(b.praga);
  await audit(db, ctx, { entity: 'pest_sighting', entityId: r.id, action: critico ? 'avistamento_critico' : 'avistamento', diff: b });
  return { id: r.id as string, ...b, critico, alerta: critico ? `${PRAGAS[b.praga]} em área crítica: acione a empresa controladora e a CCIH` : null };
}

export async function resolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolucaoSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, resolved_at FROM pest_sightings WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Avistamento');
  if (s.resolved_at) throw new AppError(409, 'AVISTAMENTO_RESOLVIDO', 'O avistamento já foi resolvido');
  await db.query(`UPDATE pest_sightings SET resolved_at = now(), resolved_by = $2, resolution = $3 WHERE id = $1`, [id, ator(ctx), b.acao]);
  await audit(db, ctx, { entity: 'pest_sighting', entityId: id, action: 'resolucao', reason: b.acao });
  return { id, resolvido: true };
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows: [c] } = await db.query(`SELECT id, company, sanitary_license, done_on::text AS data, valid_until::text AS validade, areas FROM pest_services ORDER BY valid_until DESC, recorded_at DESC LIMIT 1`);
  const { rows } = await db.query(
    `SELECT *, extract(epoch FROM now() - seen_at) / 86400 AS dias FROM pest_sightings WHERE resolved_at IS NULL OR seen_at >= now() - interval '90 days' ORDER BY resolved_at IS NOT NULL, seen_at LIMIT 500`);
  const itens = rows.map((r: any) => ({ id: r.id, area: r.area, praga: r.pest, praga_nome: PRAGAS[r.pest], em: r.seen_at, descricao: r.description, resolvido: !!r.resolved_at, acao: r.resolution,
    dias_aberto: r.resolved_at ? null : Math.floor(Number(r.dias)), critico: CRITICAS.test(r.area) && ['barata', 'roedor', 'escorpiao'].includes(r.pest) }));
  const dias = c ? Math.round((Date.parse(c.validade) - Date.parse(h)) / 86400000) : null;
  const por: Record<string, number> = {};
  for (const i of itens) por[i.praga_nome] = (por[i.praga_nome] ?? 0) + 1;
  return { pragas: PRAGAS, certificado: c ? { empresa: c.company, licenca: c.sanitary_license, data: c.data, validade: c.validade, areas: c.areas, dias,
      situacao: dias! < 0 ? 'vencido' : dias! <= 15 ? 'a_vencer' : 'vigente' } : null,
    resumo: { abertos: itens.filter((i) => !i.resolvido).length, criticos_abertos: itens.filter((i) => !i.resolvido && i.critico).length }, por_praga_90d: por, itens };
}
