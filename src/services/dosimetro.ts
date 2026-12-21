/**
 * Dosímetro da equipe (ADR-281).
 *  - O admin define o limite anual de dose efetiva (padrão 20 mSv, CNEN) e o nível de investigação mensal; uma
 *    configuração ativa, só desativada.
 *  - A leitura mensal de cada trabalhador (nome e função; mês não futuro, dose 0 a 100 mSv) vem do laboratório de
 *    dosimetria. Uma por trabalhador e mês; só inserção (correção: o laboratório reemite e a leitura é registrada com
 *    a nota no mês seguinte).
 *  - Leitura acima do nível de investigação devolve o alerta; painel do ano por trabalhador: soma, meses acima do
 *    nível, percentual do limite anual (acima de 100% em destaque) e os meses sem leitura.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const configSchema = z.object({ limite_anual_msv: z.number().min(1).max(50), investigacao_msv: z.number().min(0.1).max(10) }).strict();
export const leituraSchema = z.object({ trabalhador: z.string().trim().min(3).max(120), funcao: z.string().trim().min(3).max(60),
  mes: z.string().regex(/^\d{4}-\d{2}$/, 'use AAAA-MM'), dose_msv: z.number().min(0).max(100) }).strict();
export const anoSchema = z.object({ ano: z.coerce.number().int().min(2000).max(2100).optional() }).strict();

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT *, annual_limit_msv::float AS lim, investigation_msv::float AS inv FROM dosimetry_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, limite_anual_msv: c.lim, investigacao_msv: c.inv, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM dosimetry_settings WHERE active`);
  if (dup) throw new AppError(409, 'CONFIGURACAO_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO dosimetry_settings (tenant_id, annual_limit_msv, investigation_msv, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.limite_anual_msv, b.investigacao_msv, ator(ctx)]);
  await audit(db, ctx, { entity: 'dosimetry_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM dosimetry_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da dosimetria');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE dosimetry_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'dosimetry_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

const cfgAtiva = async (db: Db) => (await db.query(`SELECT annual_limit_msv::float AS lim, investigation_msv::float AS inv FROM dosimetry_settings WHERE active LIMIT 1`)).rows[0] as
  { lim: number; inv: number } | undefined;

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof leituraSchema>) {
  const mesAtual = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 7);
  if (b.mes > mesAtual) throw new AppError(422, 'MES_FUTURO', 'O mês da leitura não pode ser futuro');
  const mes = `${b.mes}-01`;
  const { rows: [dup] } = await db.query(`SELECT id FROM dosimeter_readings WHERE lower(btrim(worker)) = lower(btrim($1)) AND month = $2`, [b.trabalhador, mes]);
  if (dup) throw new AppError(409, 'LEITURA_EXISTENTE', 'O trabalhador já tem a leitura desse mês', { id: dup.id });
  const { rows: [l] } = await db.query(
    `INSERT INTO dosimeter_readings (tenant_id, worker, worker_role, month, dose_msv, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.trabalhador, b.funcao, mes, b.dose_msv, ator(ctx)]);
  const c = await cfgAtiva(db);
  const { rows: [s] } = await db.query(`SELECT sum(dose_msv)::float AS soma FROM dosimeter_readings WHERE lower(btrim(worker)) = lower(btrim($1)) AND extract(year FROM month) = $2`,
    [b.trabalhador, Number(b.mes.slice(0, 4))]);
  const investigar = !!c && b.dose_msv > c.inv, limite = !!c && s.soma > c.lim;
  await audit(db, ctx, { entity: 'dosimeter_reading', entityId: l.id, action: 'registro', diff: { ...b, investigar, acima_do_limite: limite } });
  return { id: l.id as string, ...b, soma_ano_msv: Math.round(s.soma * 100) / 100, investigar, acima_do_limite_anual: limite,
    alerta: limite ? `Dose do ano acima do limite (${s.soma} > ${c!.lim} mSv): afaste da exposição e investigue` : investigar ? `Leitura acima do nível de investigação (${c!.inv} mSv): investigue a causa` : null };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof anoSchema>) {
  const ano = q.ano ?? Number(new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 4));
  const c = await cfgAtiva(db);
  const { rows } = await db.query(
    `SELECT min(worker) AS worker, min(worker_role) AS role, sum(dose_msv)::float AS soma, count(*)::int AS leituras,
            count(*) FILTER (WHERE dose_msv > $2)::int AS acima_inv, max(dose_msv)::float AS maior,
            array_agg(to_char(month, 'YYYY-MM') ORDER BY month) AS meses
       FROM dosimeter_readings WHERE extract(year FROM month) = $1 GROUP BY lower(btrim(worker)) ORDER BY 1`, [ano, c?.inv ?? 1e9]);
  const itens = rows.map((r: any) => {
    const pct = c ? Math.round((r.soma / c.lim) * 1000) / 10 : null;
    return { trabalhador: r.worker, funcao: r.role, soma_msv: Math.round(r.soma * 100) / 100, leituras: r.leituras, maior_msv: r.maior,
      meses_acima_investigacao: r.acima_inv, percentual_limite: pct, acima_do_limite: pct !== null && pct > 100, meses: r.meses };
  });
  return { ano, configuracao: c ? { limite_anual_msv: c.lim, investigacao_msv: c.inv } : null,
    resumo: { trabalhadores: itens.length, com_investigacao: itens.filter((i) => i.meses_acima_investigacao > 0).length, acima_do_limite: itens.filter((i) => i.acima_do_limite).length },
    itens };
}
