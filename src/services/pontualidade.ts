/**
 * Pontualidade e duração real (ADR-179).
 *  - O banco grava o início (em atendimento) e o fim (realizado) de cada atendimento (migration 165).
 *  - Por profissional: atraso no início (mediana e p90, em minutos) e a parte atendida até 10 min do horário.
 *  - Por procedimento: duração real (mediana) x prevista; com 5 atendimentos ou mais e diferença de 20% ou mais,
 *    a sugestão de ajustar a duração na grade (múltiplo de 5 min).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const relatorioSchema = z.object({ de: dia.optional(), ate: dia.optional(), profissional_id: z.string().uuid().optional() });
const TOLERANCIA_MIN = 10, MIN_AMOSTRA = 5, DIFERENCA = 0.2;

const quantil = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(s[lo] + (s[hi] - s[lo]) * (i - lo));
};
function agrupar<T>(xs: T[], k: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of xs) { const c = k(x); const l = m.get(c); if (l) l.push(x); else m.set(c, [x]); }
  return m;
}

export async function relatorio(db: Db, ctx: Ctx, q: z.infer<typeof relatorioSchema>) {
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const ate = q.ate ?? hoje;
  const de = q.de ?? new Date(new Date(`${ate}T12:00:00Z`).getTime() - 29 * 864e5).toISOString().slice(0, 10);
  if (de > ate) throw new AppError(422, 'PERIODO_INVALIDO', 'O início do período é depois do fim');
  if ((new Date(ate).getTime() - new Date(de).getTime()) / 864e5 > 366) throw new AppError(422, 'PERIODO_INVALIDO', 'Período de até um ano');
  const { rows } = await db.query(
    `SELECT a.professional_id, pf.name AS profissional, a.procedure_id, pr.name AS procedimento, pr.duration_minutes,
            extract(epoch FROM (a.started_at - a.start_at)) / 60 AS atraso,
            extract(epoch FROM (a.finished_at - a.started_at)) / 60 AS real,
            extract(epoch FROM (a.end_at - a.start_at)) / 60 AS prevista
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.status = 'realizado' AND (a.start_at AT TIME ZONE $3)::date BETWEEN $1 AND $2 AND ($4::uuid IS NULL OR a.professional_id = $4)`,
    [de, ate, ctx.timezone, q.profissional_id ?? null]);
  const comInicio = rows.filter((r) => r.atraso !== null);
  const profissionais = [...agrupar(comInicio.filter((r) => r.professional_id), (r) => r.professional_id).values()].map((xs) => {
    const at = xs.map((r) => Math.max(0, Number(r.atraso)));
    return { profissional: { id: xs[0].professional_id, nome: xs[0].profissional }, atendimentos: xs.length,
      atraso_mediano_min: quantil(at, 0.5), atraso_p90_min: quantil(at, 0.9),
      pontuais_pct: Math.round((at.filter((x) => x <= TOLERANCIA_MIN).length / at.length) * 1000) / 10 };
  }).sort((a, b) => (b.atraso_mediano_min ?? 0) - (a.atraso_mediano_min ?? 0));
  // menos de 1 min entre o início e o fim é baixa direta, não duração
  const comDuracao = rows.filter((r) => r.real !== null && Number(r.real) >= 1);
  const procedimentos = [...agrupar(comDuracao, (r) => r.procedure_id).values()].map((xs) => {
    const real = quantil(xs.map((r) => Number(r.real)), 0.5)!, prevista = quantil(xs.map((r) => Number(r.prevista)), 0.5)!;
    const dif = prevista ? (real - prevista) / prevista : 0;
    const sugerida = Math.max(5, Math.round(real / 5) * 5);
    return { procedimento: { id: xs[0].procedure_id, nome: xs[0].procedimento }, atendimentos: xs.length, prevista_min: prevista, real_mediana_min: real,
      diferenca_pct: Math.round(dif * 1000) / 10,
      sugestao: xs.length >= MIN_AMOSTRA && Math.abs(dif) >= DIFERENCA && sugerida !== prevista
        ? `Ajustar a duração de ${prevista} para ${sugerida} min (${dif > 0 ? 'atendimentos mais longos' : 'atendimentos mais curtos'} que o previsto)` : null };
  }).sort((a, b) => Math.abs(b.diferenca_pct) - Math.abs(a.diferenca_pct));
  return { de, ate, tolerancia_min: TOLERANCIA_MIN, realizados: rows.length, sem_inicio_registrado: rows.length - comInicio.length,
    sem_fim_registrado: rows.length - comDuracao.length, profissionais, procedimentos };
}
