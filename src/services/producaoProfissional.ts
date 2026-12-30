/**
 * Produção por profissional (ADR-703). Só leitura.
 *  - O mês contra o anterior. No mês em andamento, o anterior é cortado no mesmo dia: comparar 10 dias com 30 diria que todos caíram.
 *  - Receita: o previsto das contas dos atendimentos realizados no período (convênio e coparticipação) e quanto delas já entrou.
 *  - Tempo: mediana entre o início e o fim, com a regra da pontualidade (menos de 1 minuto é baixa direta, não duração).
 *  - Repasse: o já apurado na competência e o que falta apurar, pelas regras de honorários. É do mês inteiro: não se compara em mês aberto.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { partesDoFaturado } from './glosas.js';
import { previa } from './honorarios.js';

export const producaoSchema = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM').optional() }).strict();
const r2 = (v: number) => Math.round(v * 100) / 100, r1 = (v: number) => Math.round(v * 10) / 10;
export const anterior = (c: string) => { const [a, m] = c.split('-').map(Number); return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`; };
const ultimoDia = (c: string) => { const [a, m] = c.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };

/** Os números do período por profissional (linha sem profissional: `total`). `$1` a `$3`: início, fim e fuso. */
export const NUMEROS = `count(*) FILTER (WHERE a.status <> 'reagendado')::int AS agendados, count(*) FILTER (WHERE a.status = 'realizado')::int AS realizados, count(*) FILTER (WHERE a.status = 'faltou')::int AS faltas,
  count(*) FILTER (WHERE a.status = 'cancelado')::int AS cancelados, count(*) FILTER (WHERE a.status IN ('agendado','confirmado','em_atendimento'))::int AS em_aberto,
  count(DISTINCT a.patient_id) FILTER (WHERE a.status = 'realizado')::int AS pacientes,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.finished_at - a.started_at) / 60) FILTER (WHERE a.status = 'realizado' AND a.finished_at - a.started_at >= interval '1 minute'))::int AS minutos,
  count(*) FILTER (WHERE a.status = 'realizado' AND a.finished_at - a.started_at >= interval '1 minute')::int AS com_tempo,
  coalesce(sum(x.receita) FILTER (WHERE a.status = 'realizado'), 0)::float AS receita, coalesce(sum(x.recebido) FILTER (WHERE a.status = 'realizado'), 0)::float AS recebido`;
export const FONTE_DO_PERIODO = `FROM appointments a LEFT JOIN LATERAL (
    SELECT sum(y.faturado + y.copart) AS receita, sum(CASE WHEN y.particular THEN CASE WHEN y.status = 'particular_pago' THEN y.faturado ELSE 0 END ELSE y.pago END) AS recebido
      FROM (SELECT ${partesDoFaturado('f')}, coalesce(f.copay_amount, 0) AS copart, f.status::text AS status, (i.id IS NULL OR i.kind NOT IN ('convenio','sus')) AS particular
              FROM financial_records f LEFT JOIN insurers i ON i.id = f.insurer_id WHERE f.appointment_id = a.id AND f.status NOT IN ('cancelado','negado')) y) x ON a.status = 'realizado'
  WHERE (a.start_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`;
const FONTE = FONTE_DO_PERIODO.replace('WHERE (a.start_at', 'WHERE a.professional_id IS NOT NULL AND (a.start_at');

type Linha = { agendados: number; realizados: number; faltas: number; cancelados: number; em_aberto: number; pacientes: number; minutos: number | null; com_tempo: number; receita: number; recebido: number };
export const VAZIA: Linha = { agendados: 0, realizados: 0, faltas: 0, cancelados: 0, em_aberto: 0, pacientes: 0, minutos: null, com_tempo: 0, receita: 0, recebido: 0 };
export const fechar = (l: Linha) => ({ agendados: l.agendados, realizados: l.realizados, faltas: l.faltas, cancelados: l.cancelados, em_aberto: l.em_aberto, pacientes: l.pacientes, minutos: l.minutos, com_tempo: l.com_tempo,
  // falta sobre quem deveria ter vindo: o cancelado avisou, e o em aberto ainda não chegou
  faltas_pct: l.realizados + l.faltas ? r1((l.faltas / (l.realizados + l.faltas)) * 100) : null, receita: r2(l.receita), recebido: r2(l.recebido), ticket: l.realizados ? r2(l.receita / l.realizados) : null });

export function periodo(ctx: Ctx, mesPedido?: string) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }), mes = mesPedido ?? hoje.slice(0, 7), ant = anterior(mes);
  if (mes > hoje.slice(0, 7)) throw new AppError(422, 'MES_FUTURO', 'Escolha um mês já iniciado');
  const parcial = mes === hoje.slice(0, 7) && hoje < ultimoDia(mes), corte = `${ant}-${hoje.slice(8)}`;
  return { mes, parcial, de: `${mes}-01`, ate: parcial ? hoje : ultimoDia(mes), mes_anterior: ant, de_anterior: `${ant}-01`, ate_anterior: parcial && corte < ultimoDia(ant) ? corte : ultimoDia(ant) };
}

export async function producao(db: Db, ctx: Ctx, q: z.infer<typeof producaoSchema>) {
  const p = periodo(ctx, q.mes);
  const numeros = async (de: string, ate: string) => (await db.query(`SELECT a.professional_id AS id, ${NUMEROS} ${FONTE} GROUP BY GROUPING SETS ((a.professional_id), ())`, [de, ate, ctx.timezone])).rows;
  const agora = await numeros(p.de, p.ate), antes = await numeros(p.de_anterior, p.ate_anterior);
  const { rows: apurado } = await db.query(`SELECT professional_id AS id, competence AS mes, sum(total)::float AS total FROM fee_statements WHERE status = 'fechado' AND competence = ANY($1) GROUP BY 1, 2`, [[p.mes, p.mes_anterior]]);
  const falta = await previa(db, ctx, { competencia: p.mes });
  const ids = [...new Set([...agora, ...antes, ...apurado].map((x: any) => x.id).concat(falta.profissionais.map((x) => x.profissional_id)).filter(Boolean))];
  const { rows: profs } = await db.query(`SELECT pf.id, pf.name AS nome, pf.council AS conselho, pf.kind::text AS tipo, s.name AS especialidade FROM professionals pf LEFT JOIN specialties s ON s.id = pf.specialty_id WHERE pf.id = ANY($1::uuid[])`, [ids]);
  const linha = (l: any[], id: string | null) => fechar(l.find((x) => x.id === id) ?? VAZIA);
  const repasse = (id: string, mes: string) => r2(apurado.filter((x: any) => x.id === id && x.mes === mes).reduce((s: number, x: any) => s + x.total, 0));
  const profissionais = profs.map((f: any) => ({ ...f, atual: linha(agora, f.id), anterior: linha(antes, f.id),
    repasse: { apurado: repasse(f.id, p.mes), a_apurar: falta.profissionais.find((x) => x.profissional_id === f.id)?.total ?? 0, anterior: repasse(f.id, p.mes_anterior) } }))
    .sort((a: any, b: any) => b.atual.receita - a.atual.receita || b.atual.realizados - a.atual.realizados || a.nome.localeCompare(b.nome));
  const soma = (k: 'apurado' | 'a_apurar' | 'anterior') => r2(profissionais.reduce((s: number, x: any) => s + x.repasse[k], 0));
  return { periodo: p, total: { atual: linha(agora, null), anterior: linha(antes, null), repasse: { apurado: soma('apurado'), a_apurar: soma('a_apurar'), anterior: soma('anterior') } }, profissionais, sem_regra_repasse: falta.sem_regra_total };
}

/** O detalhe de um profissional: por procedimento, por convênio e os últimos seis meses. */
export async function detalhe(db: Db, ctx: Ctx, id: string, q: z.infer<typeof producaoSchema>) {
  const p = periodo(ctx, q.mes);
  const { rows: [prof] } = await db.query(`SELECT id, name AS nome FROM professionals WHERE id = $1`, [id]);
  if (!prof) throw new AppError(404, 'NAO_ENCONTRADO', 'Profissional não encontrado');
  const por = async (coluna: string, junta: string) => (await db.query(`SELECT ${coluna} AS nome, ${NUMEROS} ${FONTE.replace('WHERE a.professional_id IS NOT NULL', `${junta} WHERE a.professional_id = $4`)} GROUP BY 1`, [p.de, p.ate, ctx.timezone, id])).rows
    .map((r: any) => ({ nome: r.nome as string, ...fechar(r) })).sort((a: any, b: any) => b.receita - a.receita || b.realizados - a.realizados || a.nome.localeCompare(b.nome));
  const procedimentos = await por('pr.name', 'JOIN procedures pr ON pr.id = a.procedure_id');
  const convenios = await por(`CASE WHEN cv.id IS NULL THEN 'Sem conta' WHEN ii.kind IN ('convenio','sus') THEN ii.name ELSE 'Particular' END`,
    'LEFT JOIN LATERAL (SELECT f.id, f.insurer_id FROM financial_records f WHERE f.appointment_id = a.id ORDER BY f.created_at DESC LIMIT 1) cv ON true LEFT JOIN insurers ii ON ii.id = cv.insurer_id');
  let ini = p.mes; for (let i = 0; i < 5; i++) ini = anterior(ini);
  const { rows: meses } = await db.query(`SELECT to_char(a.start_at AT TIME ZONE $3, 'YYYY-MM') AS mes, ${NUMEROS} ${FONTE} AND a.professional_id = $4 GROUP BY 1`, [`${ini}-01`, p.ate, ctx.timezone, id]);
  const lista: string[] = []; for (let m = p.mes, i = 0; i < 6; i++, m = anterior(m)) lista.unshift(m);
  return { periodo: p, profissional: prof, procedimentos, convenios, meses: lista.map((m) => ({ mes: m, ...fechar(meses.find((x: any) => x.mes === m) ?? VAZIA) })) };
}
