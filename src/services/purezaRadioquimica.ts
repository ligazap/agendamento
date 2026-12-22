/**
 * Pureza radioquímica (ADR-304).
 *  - A radiofarmácia registra a cromatografia de cada lote marcado (kit, método ITLC, papel ou HPLC, e o % de pureza).
 *    O mínimo é o do kit (MDP, DTPA, DMSA e pertecnetato 95%, enxofre coloidal 92%, MIBI e MAA 90%); "outro" exige o
 *    mínimo informado. Abaixo do mínimo, o lote é reprovado e não pode ser usado. Um teste por lote; só inserção.
 *  - Consulta por lote: liberado, reprovado ou sem teste (o lote sem teste não está liberado).
 *  - Painel: os testes do período com a taxa de reprovação por kit.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const KITS: Record<string, { nome: string; minimo: number | null }> = {
  mdp: { nome: 'MDP (cintilografia óssea)', minimo: 95 }, mibi: { nome: 'MIBI (perfusão miocárdica)', minimo: 90 }, dtpa: { nome: 'DTPA (renal)', minimo: 95 },
  maa: { nome: 'MAA (perfusão pulmonar)', minimo: 90 }, dmsa: { nome: 'DMSA (córtex renal)', minimo: 95 }, pertecnetato: { nome: 'Pertecnetato (Tc-99m livre)', minimo: 95 },
  enxofre_coloidal: { nome: 'Enxofre coloidal (linfocintilografia)', minimo: 92 }, outro: { nome: 'Outro', minimo: null } };
export const METODOS: Record<string, string> = { itlc: 'ITLC', papel: 'Cromatografia em papel', hplc: 'HPLC' };

export const testeSchema = z.object({ kit: z.enum(['mdp', 'mibi', 'dtpa', 'maa', 'dmsa', 'pertecnetato', 'enxofre_coloidal', 'outro']), lote: z.string().trim().min(2).max(40),
  metodo: z.enum(['itlc', 'papel', 'hplc']), pureza_pct: z.number().min(0).max(100), minimo_pct: z.number().min(50).max(100).optional() }).strict();
export const loteSchema = z.object({ lote: z.string().trim().min(2).max(40) }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(1).max(365).default(7) }).strict();

export async function testar(db: Db, ctx: Ctx, b: z.infer<typeof testeSchema>) {
  const minimo = KITS[b.kit].minimo ?? b.minimo_pct;
  if (minimo == null) throw new AppError(400, 'VALIDACAO', 'Informe a pureza mínima do kit');
  const { rows: [dup] } = await db.query(`SELECT id, result FROM radiochemical_purity_tests WHERE upper(btrim(batch)) = upper(btrim($1))`, [b.lote]);
  if (dup) throw new AppError(409, 'LOTE_TESTADO', dup.result === 'reprovado' ? 'Lote reprovado: não pode ser usado nem retestado' : 'Lote já testado e aprovado', { id: dup.id, resultado: dup.result });
  const resultado = b.pureza_pct >= minimo ? 'aprovado' : 'reprovado';
  const { rows: [t] } = await db.query(
    `INSERT INTO radiochemical_purity_tests (tenant_id, kit, batch, method, purity_pct, min_pct, result, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.kit, b.lote, b.metodo, b.pureza_pct, minimo, resultado, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiochemical_purity_test', entityId: t.id, action: resultado, diff: { ...b, minimo_pct: minimo } });
  return { id: t.id as string, ...b, minimo_pct: minimo, resultado, liberado: resultado === 'aprovado',
    alerta: resultado === 'reprovado' ? `Pureza ${b.pureza_pct.toLocaleString('pt-BR')}% abaixo de ${minimo.toLocaleString('pt-BR')}%: não use o lote` : null };
}

export async function consultar(db: Db, q: z.infer<typeof loteSchema>) {
  const { rows: [t] } = await db.query(`SELECT id, kit, result, purity_pct, min_pct, recorded_at FROM radiochemical_purity_tests WHERE upper(btrim(batch)) = upper(btrim($1))`, [q.lote]);
  if (!t) return { lote: q.lote, situacao: 'sem_teste', liberado: false };
  return { lote: q.lote, id: t.id, kit: t.kit, situacao: t.result, liberado: t.result === 'aprovado', pureza_pct: Number(t.purity_pct), minimo_pct: Number(t.min_pct), em: t.recorded_at };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT * FROM radiochemical_purity_tests WHERE recorded_at >= now() - make_interval(days => $1::int) ORDER BY recorded_at DESC LIMIT 500`, [q.dias]);
  const itens = rows.map((r: any) => ({ id: r.id, kit: r.kit, kit_nome: KITS[r.kit].nome, lote: r.batch, metodo: r.method, metodo_nome: METODOS[r.method],
    pureza_pct: Number(r.purity_pct), minimo_pct: Number(r.min_pct), resultado: r.result, em: r.recorded_at, por: r.recorded_by }));
  const porKit: Record<string, { testes: number; reprovados: number }> = {};
  for (const i of itens) { porKit[i.kit] ??= { testes: 0, reprovados: 0 }; porKit[i.kit].testes++; if (i.resultado === 'reprovado') porKit[i.kit].reprovados++; }
  return { dias: q.dias, kits: Object.entries(KITS).map(([id, k]) => ({ id, ...k })),
    resumo: { testes: itens.length, reprovados: itens.filter((i) => i.resultado === 'reprovado').length },
    por_kit: Object.entries(porKit).map(([kit, v]) => ({ kit, kit_nome: KITS[kit].nome, ...v, taxa_reprovacao: Math.round((v.reprovados / v.testes) * 1000) / 10 })), itens };
}
