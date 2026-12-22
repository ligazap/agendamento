/**
 * Qualidade da água da hemodiálise (ADR-318).
 *  - A equipe registra as análises da água tratada (osmose reversa) por ponto (pós-osmose, loop, máquina):
 *    bactérias (UFC/mL; limite 100, ação a partir de 50), endotoxina (EU/mL; limite 0,25, ação a partir de 0,125) e
 *    cloro total (mg/L; limite 0,1). Até o nível de ação, conforme; entre a ação e o limite, alerta; acima, reprovado.
 *    Alerta e reprovado exigem a ação tomada. O banco guarda os limites e confere. Só inserção.
 *  - Periodicidade: bactérias e endotoxina mensais (31 dias); cloro total diário.
 *  - Painel: a situação de cada análise (em dia, vencida, reprovada) e as últimas análises.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ANALISES: Record<string, { nome: string; unidade: string; limite: number; acao: number | null; dias: number }> = {
  bacterias: { nome: 'Bactérias heterotróficas', unidade: 'UFC/mL', limite: 100, acao: 50, dias: 31 },
  endotoxina: { nome: 'Endotoxina', unidade: 'EU/mL', limite: 0.25, acao: 0.125, dias: 31 },
  cloro_total: { nome: 'Cloro total', unidade: 'mg/L', limite: 0.1, acao: null, dias: 1 } };

export const analiseSchema = z.object({ tipo: z.enum(['bacterias', 'endotoxina', 'cloro_total']), ponto: z.enum(['pos_osmose', 'loop', 'maquina']), valor: z.number().min(0).max(1e7),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), acao: z.string().trim().min(3).max(300).optional() }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof analiseSchema>) {
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data da coleta não pode ser futura');
  const a = ANALISES[b.tipo];
  const resultado = b.valor > a.limite ? 'reprovado' : a.acao != null && b.valor >= a.acao ? 'alerta' : 'conforme';
  if (resultado !== 'conforme' && !b.acao)
    throw new AppError(422, 'ACAO_OBRIGATORIA', `${a.nome} ${b.valor.toLocaleString('pt-BR')} ${a.unidade} (${resultado}): descreva a ação tomada`);
  const { rows: [r] } = await db.query(
    `INSERT INTO dialysis_water_tests (tenant_id, kind, point, value, limit_value, action_value, result, action, collected_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, b.tipo, b.ponto, b.valor, a.limite, a.acao, resultado, resultado === 'conforme' ? null : b.acao, dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'dialysis_water_test', entityId: r.id, action: resultado, reason: b.acao, diff: { ...b, data: dia } });
  return { id: r.id as string, ...b, data: dia, resultado, limite: a.limite, nivel_acao: a.acao,
    alerta: resultado === 'reprovado' ? 'Água reprovada: avalie suspender as sessões, desinfete o sistema e colete de novo' : null };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (kind) kind, value, result, collected_on::text AS dia, (now() AT TIME ZONE $1)::date - collected_on AS idade
       FROM dialysis_water_tests ORDER BY kind, collected_on DESC, recorded_at DESC`, [ctx.timezone]);
  const { rows: ult } = await db.query(`SELECT *, collected_on::text AS dia FROM dialysis_water_tests ORDER BY collected_on DESC, recorded_at DESC LIMIT 60`);
  const situacoes = Object.entries(ANALISES).map(([k, a]) => {
    const r = rows.find((x: any) => x.kind === k);
    return { tipo: k, ...a, ultima: r ? { data: r.dia, valor: Number(r.value), resultado: r.result } : null,
      situacao: !r || Number(r.idade) >= a.dias ? 'vencida' : r.result === 'reprovado' ? 'reprovada' : 'em_dia' };
  });
  return { situacoes, resumo: { vencidas: situacoes.filter((s) => s.situacao === 'vencida').length, reprovadas: situacoes.filter((s) => s.situacao === 'reprovada').length },
    ultimas: ult.map((r: any) => ({ id: r.id, tipo: r.kind, tipo_nome: ANALISES[r.kind].nome, ponto: r.point, valor: Number(r.value), unidade: ANALISES[r.kind].unidade,
      resultado: r.result, acao: r.action, data: r.dia, por: r.recorded_by })) };
}
