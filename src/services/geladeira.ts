/**
 * Temperatura da geladeira (ADR-305).
 *  - O admin cadastra os refrigeradores (nome único entre os ativos, conteúdo: medicamentos, contraste, vacinas ou
 *    reagentes) com a faixa (padrão 2 a 8 °C); só desativados.
 *  - A equipe registra a temperatura. Fora da faixa é excursão e exige a conduta (o banco confere). Só inserção.
 *  - Situação: em dia, leitura pendente (sem leitura há mais de 12 horas) ou excursão (a última leitura fora da faixa).
 *  - Painel: refrigeradores com a última leitura e as excursões dos últimos 7 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const INTERVALO_H = 12;
export const CONTEUDOS: Record<string, string> = { medicamentos: 'Medicamentos', contraste: 'Contraste', vacinas: 'Vacinas', reagentes: 'Reagentes' };

export const geladeiraSchema = z.object({ nome: z.string().trim().min(3).max(80), conteudo: z.enum(['medicamentos', 'contraste', 'vacinas', 'reagentes']),
  min_c: z.number().min(-30).max(30).default(2), max_c: z.number().min(-30).max(30).default(8) }).strict()
  .refine((b) => b.min_c < b.max_c, { message: 'A mínima deve ser menor que a máxima', path: ['max_c'] });
export const leituraSchema = z.object({ temp_c: z.number().min(-50).max(60), conduta: z.string().trim().min(3).max(300).optional() }).strict();

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof geladeiraSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM fridges WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'GELADEIRA_EXISTENTE', 'Já existe um refrigerador ativo com este nome', { id: dup.id });
  const { rows: [g] } = await db.query(`INSERT INTO fridges (tenant_id, name, content, min_c, max_c, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, b.conteudo, b.min_c, b.max_c, ator(ctx)]);
  await audit(db, ctx, { entity: 'fridge', entityId: g.id, action: 'criacao', diff: b });
  return { id: g.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [g] } = await db.query(`SELECT id, active FROM fridges WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Refrigerador');
  if (!g.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE fridges SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'fridge', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function ler(db: Db, ctx: Ctx, id: string, b: z.infer<typeof leituraSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, active, min_c, max_c FROM fridges WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Refrigerador');
  if (!g.active) throw new AppError(422, 'GELADEIRA_INATIVA', 'Refrigerador desativado');
  const [min, max] = [Number(g.min_c), Number(g.max_c)];
  const naFaixa = b.temp_c >= min && b.temp_c <= max;
  const br = (n: number) => n.toLocaleString('pt-BR');
  if (!naFaixa && !b.conduta) throw new AppError(422, 'CONDUTA_OBRIGATORIA', `${br(b.temp_c)} °C fora da faixa de ${br(min)} a ${br(max)} °C: descreva a conduta`);
  const { rows: [l] } = await db.query(`INSERT INTO fridge_readings (tenant_id, fridge_id, temp_c, in_range, action, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.temp_c, naFaixa, naFaixa ? null : b.conduta, ator(ctx)]);
  await audit(db, ctx, { entity: 'fridge_reading', entityId: l.id, action: naFaixa ? 'registro' : 'excursao', reason: naFaixa ? undefined : b.conduta, diff: { geladeira: id, temp_c: b.temp_c } });
  return { id: l.id as string, geladeira_id: id, temp_c: b.temp_c, na_faixa: naFaixa, min_c: min, max_c: max };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT g.*, r.temp_c, r.in_range, r.recorded_at AS lida_em, r.recorded_by AS lida_por, extract(epoch FROM now() - r.recorded_at) / 3600 AS horas,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('temp_c', x.temp_c, 'conduta', x.action, 'em', x.recorded_at) ORDER BY x.recorded_at DESC), '[]')
               FROM fridge_readings x WHERE x.fridge_id = g.id AND NOT x.in_range AND x.recorded_at >= now() - interval '7 days') AS excursoes
       FROM fridges g LEFT JOIN LATERAL (SELECT * FROM fridge_readings x WHERE x.fridge_id = g.id ORDER BY x.recorded_at DESC LIMIT 1) r ON true
      WHERE g.active ORDER BY g.name LIMIT 200`);
  const itens = rows.map((r: any) => ({ id: r.id, nome: r.name, conteudo: r.content, conteudo_nome: CONTEUDOS[r.content], min_c: Number(r.min_c), max_c: Number(r.max_c),
    ultima: r.lida_em ? { temp_c: Number(r.temp_c), na_faixa: r.in_range, em: r.lida_em, por: r.lida_por } : null,
    situacao: r.lida_em && !r.in_range ? 'excursao' : !r.lida_em || Number(r.horas) > INTERVALO_H ? 'pendente' : 'em_dia',
    excursoes_7d: (r.excursoes as any[]).map((e) => ({ ...e, temp_c: Number(e.temp_c) })) }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { intervalo_h: INTERVALO_H, resumo: { geladeiras: itens.length, em_dia: cont('em_dia'), pendentes: cont('pendente'), excursao: cont('excursao') }, itens };
}
