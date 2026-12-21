/**
 * Correlação radiopatológica (ADR-285).
 *  - Laudo liberado com BI-RADS 4 ou 5: a equipe abre o caso do exame (um por exame; só inserção).
 *  - Resultado da biópsia (um por caso; só inserção): data, resultado (maligno, alto risco, benigno, insuficiente) e a
 *    concordância calculada: insuficiente ou BI-RADS 5 com resultado benigno é discordante e exige a conduta na
 *    observação (repetir a biópsia, cirurgia).
 *  - Painel do período (casos abertos no período): por radiologista os casos, os com resultado, os malignos e o valor
 *    preditivo positivo (malignos e alto risco / com resultado); os discordantes; e os casos sem resultado além do prazo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const RESULTADOS: Record<string, string> = { maligno: 'Maligno', alto_risco: 'Alto risco (lesão precursora)', benigno: 'Benigno', insuficiente: 'Amostra insuficiente' };

export const casoSchema = z.object({ categoria: z.enum(['birads_4', 'birads_5']), observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const resultadoSchema = z.object({
  data_biopsia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), resultado: z.enum(['maligno', 'alto_risco', 'benigno', 'insuficiente']),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(30).max(730).default(365), prazo: z.coerce.number().int().min(7).max(180).default(30) }).strict();

export const concorda = (categoria: string, resultado: string) => !(resultado === 'insuficiente' || (categoria === 'birads_5' && resultado === 'benigno'));

export async function abrir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof casoSchema>) {
  const { rows: [r] } = await db.query(`SELECT status FROM exam_reports WHERE appointment_id = $1`, [appointmentId]);
  if (!r) throw notFound('Laudo do exame');
  if (r.status === 'em_laudo') throw new AppError(422, 'LAUDO_NAO_LIBERADO', 'O caso é aberto a partir do laudo liberado');
  const { rows: [dup] } = await db.query(`SELECT id FROM radpath_cases WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'CASO_EXISTENTE', 'Este exame já tem o caso aberto', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO radpath_cases (tenant_id, appointment_id, category, notes, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.categoria, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radpath_case', entityId: c.id, action: 'abertura', diff: { agendamento: appointmentId, ...b } });
  return { id: c.id as string, agendamento_id: appointmentId, ...b };
}

export async function resultado(db: Db, ctx: Ctx, caseId: string, b: z.infer<typeof resultadoSchema>) {
  const { rows: [c] } = await db.query(
    `SELECT c.id, c.category, least((a.start_at AT TIME ZONE $2)::date, (c.recorded_at AT TIME ZONE $2)::date)::text AS dia
       FROM radpath_cases c JOIN appointments a ON a.id = c.appointment_id WHERE c.id = $1 FOR UPDATE OF c`,
    [caseId, ctx.timezone]);
  if (!c) throw notFound('Caso');
  const { rows: [dup] } = await db.query(`SELECT id FROM radpath_results WHERE case_id = $1`, [caseId]);
  if (dup) throw new AppError(409, 'RESULTADO_EXISTENTE', 'Este caso já tem o resultado', { id: dup.id });
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (b.data_biopsia > hoje || b.data_biopsia < c.dia) throw new AppError(422, 'DATA_INVALIDA', `A data da biópsia vai de ${c.dia} (o exame ou a abertura do caso) até hoje`);
  const ok = concorda(c.category, b.resultado);
  if (!ok && !b.observacao) throw new AppError(422, 'CONDUTA_OBRIGATORIA', 'Resultado discordante: informe a conduta (repetir a biópsia, cirurgia) na observação');
  const { rows: [r] } = await db.query(
    `INSERT INTO radpath_results (tenant_id, case_id, biopsy_date, result, concordant, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, caseId, b.data_biopsia, b.resultado, ok, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radpath_result', entityId: r.id, action: 'registro', reason: ok ? undefined : b.observacao, diff: { caso: caseId, ...b, concordante: ok } });
  return { id: r.id as string, caso_id: caseId, ...b, concordante: ok };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { rows } = await db.query(
    `SELECT c.id, c.appointment_id, c.category, c.recorded_at, a.start_at, pr.name AS exame, p.name, p.medical_record,
            m.id AS rad_id, m.name AS radiologista, x.biopsy_date, x.result, x.concordant, x.notes AS conduta,
            (now() AT TIME ZONE $1)::date - (c.recorded_at AT TIME ZONE $1)::date AS dias_aberto
       FROM radpath_cases c JOIN appointments a ON a.id = c.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN patients p ON p.id = a.patient_id JOIN exam_reports er ON er.appointment_id = c.appointment_id
       LEFT JOIN professionals m ON m.id = er.reporting_professional_id LEFT JOIN radpath_results x ON x.case_id = c.id
      WHERE c.recorded_at >= now() - make_interval(days => $2::int)
      ORDER BY c.recorded_at DESC LIMIT 2000`, [ctx.timezone, q.dias]);
  const itens = rows.map((r: any) => ({ id: r.id, agendamento_id: r.appointment_id, categoria: r.category, aberto_em: r.recorded_at, exame: r.exame, inicio: r.start_at,
    paciente: { nome: r.name, prontuario: r.medical_record }, radiologista: r.rad_id ? { id: r.rad_id, nome: r.radiologista } : null,
    resultado: r.result ? { data_biopsia: r.biopsy_date, resultado: r.result, nome: RESULTADOS[r.result], concordante: r.concordant, conduta: r.conduta } : null,
    dias_aberto: Number(r.dias_aberto) }));
  const grupos = new Map<string, any>();
  for (const i of itens) {
    const k = i.radiologista?.id ?? '-';
    const g = grupos.get(k) ?? grupos.set(k, { radiologista: i.radiologista, casos: 0, com_resultado: 0, positivos: 0, discordantes: 0 }).get(k);
    g.casos++;
    if (i.resultado) { g.com_resultado++; if (['maligno', 'alto_risco'].includes(i.resultado.resultado)) g.positivos++; if (!i.resultado.concordante) g.discordantes++; }
  }
  const vpp = (g: any) => (g.com_resultado ? Math.round((1000 * g.positivos) / g.com_resultado) / 10 : null);
  const tot = itens.reduce((s, i) => ({ casos: s.casos + 1, com_resultado: s.com_resultado + (i.resultado ? 1 : 0),
    positivos: s.positivos + (i.resultado && ['maligno', 'alto_risco'].includes(i.resultado.resultado) ? 1 : 0) }), { casos: 0, com_resultado: 0, positivos: 0 });
  const atrasados = itens.filter((i) => !i.resultado && i.dias_aberto > q.prazo);
  return { dias: q.dias, prazo: q.prazo,
    resumo: { ...tot, vpp: vpp(tot), discordantes: itens.filter((i) => i.resultado && !i.resultado.concordante).length, sem_resultado: itens.filter((i) => !i.resultado).length, atrasados: atrasados.length },
    radiologistas: [...grupos.values()].map((g) => ({ ...g, vpp: vpp(g) })).sort((a, b) => b.casos - a.casos),
    discordantes: itens.filter((i) => i.resultado && !i.resultado.concordante), atrasados, itens: itens.slice(0, 200) };
}
