/**
 * Grupo gerador (ADR-320).
 *  - O admin cadastra os geradores (nome único entre os ativos e a potência em kVA); só desativados.
 *  - A equipe registra os testes: semanal sem carga e mensal com carga (com o tempo de transferência; até 10 segundos
 *    é aprovado). Duração, combustível (%) e o resultado; reprovado exige a observação (o banco confere). Só inserção.
 *  - Situação por gerador: sem carga a cada 7 dias e com carga a cada 31; vencido sem o teste no prazo; reprovado se o
 *    último falhou; alerta de combustível abaixo de 50%.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TESTES: Record<string, { nome: string; dias: number }> = { sem_carga: { nome: 'Sem carga (semanal)', dias: 7 }, com_carga: { nome: 'Com carga (mensal)', dias: 31 } };
export const TRANSFERENCIA_MAX_S = 10;
export const COMBUSTIVEL_MIN = 50;

export const geradorSchema = z.object({ nome: z.string().trim().min(3).max(80), potencia_kva: z.number().positive().max(1e5) }).strict();
export const testeSchema = z.object({ tipo: z.enum(['sem_carga', 'com_carga']), duracao_min: z.number().int().min(5).max(240), transferencia_s: z.number().min(0).max(600).optional(),
  combustivel_pct: z.number().min(0).max(100), funcionou: z.boolean().default(true), observacao: z.string().trim().min(3).max(300).optional(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof geradorSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM generators WHERE active AND lower(btrim(name)) = lower(btrim($1))`, [b.nome]);
  if (dup) throw new AppError(409, 'GERADOR_EXISTENTE', 'Já existe um gerador ativo com este nome', { id: dup.id });
  const { rows: [g] } = await db.query(`INSERT INTO generators (tenant_id, name, power_kva, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.potencia_kva, ator(ctx)]);
  await audit(db, ctx, { entity: 'generator', entityId: g.id, action: 'criacao', diff: b });
  return { id: g.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [g] } = await db.query(`SELECT id, active FROM generators WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gerador');
  if (!g.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE generators SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'generator', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function testar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof testeSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, active FROM generators WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Gerador');
  if (!g.active) throw new AppError(422, 'GERADOR_INATIVO', 'Gerador desativado');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data do teste não pode ser futura');
  if (b.tipo === 'com_carga' && b.transferencia_s == null) throw new AppError(400, 'VALIDACAO', 'Informe o tempo de transferência do teste com carga');
  const transf = b.tipo === 'com_carga' ? b.transferencia_s! : null;
  const ok = b.funcionou && (transf == null || transf <= TRANSFERENCIA_MAX_S);
  if (!ok && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', transf != null && transf > TRANSFERENCIA_MAX_S
    ? `Transferência em ${transf.toLocaleString('pt-BR')} s (máximo ${TRANSFERENCIA_MAX_S}): descreva a ocorrência` : 'Teste com falha: descreva a ocorrência');
  const { rows: [t] } = await db.query(
    `INSERT INTO generator_tests (tenant_id, generator_id, kind, duration_min, transfer_seconds, fuel_pct, ok, notes, tested_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, b.tipo, b.duracao_min, transf, b.combustivel_pct, ok, b.observacao ?? null, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'generator_test', entityId: t.id, action: ok ? 'aprovado' : 'reprovado', reason: b.observacao, diff: { gerador: id, ...b, data: dia } });
  return { id: t.id as string, gerador_id: id, ...b, data: dia, aprovado: ok, alerta_combustivel: b.combustivel_pct < COMBUSTIVEL_MIN };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT g.id, g.name, g.power_kva,
            (SELECT coalesce(jsonb_object_agg(t.kind, jsonb_build_object('data', t.tested_on, 'ok', t.ok, 'transferencia_s', t.transfer_seconds, 'combustivel', t.fuel_pct,
                      'idade', (now() AT TIME ZONE $1)::date - t.tested_on)), '{}')
               FROM (SELECT DISTINCT ON (x.kind) x.* FROM generator_tests x WHERE x.generator_id = g.id ORDER BY x.kind, x.tested_on DESC, x.recorded_at DESC) t) AS ultimos,
            (SELECT x.fuel_pct FROM generator_tests x WHERE x.generator_id = g.id ORDER BY x.tested_on DESC, x.recorded_at DESC LIMIT 1) AS combustivel
       FROM generators g WHERE g.active ORDER BY g.name LIMIT 50`, [ctx.timezone]);
  const itens = rows.map((r: any) => {
    const testes = Object.entries(TESTES).map(([k, t]) => {
      const u = r.ultimos[k];
      return { tipo: k, nome: t.nome, ultimo: u ? { data: u.data, aprovado: u.ok, transferencia_s: u.transferencia_s == null ? null : Number(u.transferencia_s) } : null,
        situacao: !u || Number(u.idade) >= t.dias ? 'vencido' : !u.ok ? 'reprovado' : 'em_dia' };
    });
    return { id: r.id, nome: r.name, potencia_kva: Number(r.power_kva), combustivel_pct: r.combustivel == null ? null : Number(r.combustivel),
      alerta_combustivel: r.combustivel != null && Number(r.combustivel) < COMBUSTIVEL_MIN, apto: testes.every((t) => t.situacao === 'em_dia'), testes };
  });
  return { transferencia_max_s: TRANSFERENCIA_MAX_S, resumo: { geradores: itens.length, aptos: itens.filter((i) => i.apto).length }, itens };
}
