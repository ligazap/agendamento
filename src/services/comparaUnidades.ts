/**
 * Comparar unidades (ADR-730). Só leitura: as mesmas contas das outras telas, uma coluna por unidade.
 *  - O mês contra o anterior (no mês em andamento, o anterior é cortado no mesmo dia), com as regras da produção por profissional (ADR-703).
 *  - Mostra todas as unidades que a pessoa acessa, mesmo com uma escolhida no topo.
 *  - Os números de cada unidade são os que as outras telas mostram com ela escolhida: ocupação (Indicadores), glosa (Painel do Faturamento), caixa (Caixa por período).
 *  - "Precisa de atenção" só aponta diferença grande e com volume: poucos atendimentos variam muito por acaso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { anterior, fechar, FONTE_DO_PERIODO, NUMEROS, periodo, producaoSchema, VAZIA } from './producaoProfissional.js';
import { GRADE_SQL, JANELA, OCUPA } from './gestao.js';
import { daSessao } from './unidades.js';

export const compararSchema = producaoSchema;
export const ATENCAO = { volume: 20, faltas_pp: 5, ocupacao_pp: 15, queda_pct: 20, glosa_pp: 5, contas: 10 };
const r2 = (v: number) => Math.round(v * 100) / 100, r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (n: number, d: number) => (d > 0 ? r1((n / d) * 100) : null);
const pt = (v: number) => String(v).replace('.', ',');
const TIPOS = ['consulta', 'exame', 'cirurgia', 'medicacao'] as const;

/** Os números de um intervalo, por unidade e no total (`id` nulo). */
async function numeros(db: Db, tz: string, de: string, ate: string) {
  const args = [de, ate, tz], dia = (c: string) => `(${c} AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`, q = async (sql: string) => (await db.query(sql, args)).rows as any[];
  const base = await q(`SELECT a.branch_id AS id, ${TIPOS.map((t) => `count(*) FILTER (WHERE a.status = 'realizado' AND a.type = '${t}')::int AS ${t}`).join(', ')}, ${NUMEROS}
      ${FONTE_DO_PERIODO} AND in_branch(a.branch_id) GROUP BY GROUPING SETS ((a.branch_id), ())`);
  const grade = await q(`SELECT rm.branch_id AS id, ${GRADE_SQL('rm')} AND in_branch(rm.branch_id) GROUP BY GROUPING SETS ((rm.branch_id), ())`);
  const uso = await q(`SELECT a.branch_id AS id, sum(extract(epoch FROM a.end_at - a.start_at) / 60) AS minutos FROM appointments a
      WHERE ${dia('a.start_at')} AND a.status IN ${OCUPA} AND in_branch(a.branch_id) GROUP BY GROUPING SETS ((a.branch_id), ())`);
  const leitos = await q(`SELECT b.branch_id AS id, count(*)::int AS leitos, sum(coalesce(o.horas, 0)) AS horas, extract(epoch FROM upper(${JANELA}) - lower(${JANELA})) / 3600 AS periodo
      FROM beds b LEFT JOIN LATERAL (SELECT sum(extract(epoch FROM upper(br.period * ${JANELA}) - lower(br.period * ${JANELA}))) / 3600 AS horas
        FROM bed_reservations br WHERE br.bed_id = b.id AND br.status <> 'liberado' AND br.period && ${JANELA}) o ON true
     WHERE b.active AND in_branch(b.branch_id) GROUP BY GROUPING SETS ((b.branch_id), ())`);
  const nps = await q(`SELECT a.branch_id AS id, count(*)::int AS n, count(*) FILTER (WHERE s.score >= 9)::int AS prom, count(*) FILTER (WHERE s.score <= 6)::int AS det
      FROM satisfaction_surveys s JOIN appointments a ON a.id = s.appointment_id WHERE ${dia('s.created_at')} AND in_branch(a.branch_id) GROUP BY GROUPING SETS ((a.branch_id), ())`);
  const caixa = await q(`SELECT r.branch_id AS id, sum(CASE WHEN m.kind IN ('recebimento', 'adiantamento') THEN m.amount WHEN m.kind IN ('estorno', 'devolucao') THEN -m.amount ELSE 0 END)::float AS total
      FROM cash_movements m JOIN cash_sessions s ON s.id = m.session_id JOIN cash_registers r ON r.id = s.register_id WHERE ${dia('m.created_at')} AND in_branch(r.branch_id) GROUP BY GROUPING SETS ((r.branch_id), ())`);
  const conv = await q(`SELECT a.branch_id AS id, count(*)::int AS contas, sum(f.amount_expected)::float AS faturado, sum(coalesce((SELECT sum(g.amount) FROM claim_denials g WHERE g.financial_record_id = f.id), 0))::float AS glosado
      FROM financial_records f JOIN insurers i ON i.id = f.insurer_id AND i.kind = 'convenio' JOIN appointments a ON a.id = f.appointment_id
     WHERE f.status = 'faturado' AND f.amount_expected > 0 AND ${dia('f.billed_at')} AND in_branch(a.branch_id) GROUP BY GROUPING SETS ((a.branch_id), ())`);
  return (id: string | null) => {
    const de1 = (l: any[]) => l.find((x) => x.id === id), b = de1(base), g = Number(de1(grade)?.minutos ?? 0), l = de1(leitos), n = de1(nps), c = de1(conv);
    return { ...fechar(b ?? VAZIA), por_tipo: Object.fromEntries(TIPOS.map((t) => [t, (b?.[t] ?? 0) as number])) as Record<(typeof TIPOS)[number], number>,
      cancelados_pct: pct(b?.cancelados ?? 0, b?.agendados ?? 0), ocupacao_pct: pct(Number(de1(uso)?.minutos ?? 0), g),
      leitos: (l?.leitos ?? 0) as number, leitos_pct: l ? pct(Number(l.horas), l.leitos * Number(l.periodo)) : null,
      respostas: (n?.n ?? 0) as number, nps: n?.n ? Math.round(((n.prom - n.det) / n.n) * 100) : null,
      caixa: r2(de1(caixa)?.total ?? 0), contas: (c?.contas ?? 0) as number, faturado: r2(c?.faturado ?? 0), glosa_pct: c ? pct(c.glosado, c.faturado) : null };
  };
}

export async function comparar(db: Db, ctx: Ctx, q: z.infer<typeof compararSchema>) {
  const p = periodo(ctx, q.mes), acesso = (await daSessao(db)).unidades;
  if (acesso.length < 2) return { periodo: p, unidades: [], total: null, meses: [], atencao: [], restrito: false };
  // a comparação é entre todas as que a pessoa acessa: a escolhida no topo não corta
  const { rows: [s] } = await db.query(`SELECT set_config('app.branch_scope', coalesce(current_setting('app.branch_allowed', true), ''), true) <> '' AS restrito`);
  const { rows: us } = await db.query(`SELECT id, name AS nome, short_code AS sigla, is_main AS principal, active AS ativa FROM branches WHERE in_branch(id) ORDER BY active DESC, is_main DESC, name`);
  const agora = await numeros(db, ctx.timezone, p.de, p.ate), antes = await numeros(db, ctx.timezone, p.de_anterior, p.ate_anterior);
  // o estoque é o de agora, com a situação da tela de Estoque
  const { rows: est } = await db.query(`SELECT b.id, count(*) FILTER (WHERE x.saldo - x.reservado < x.minimo)::int AS abaixo,
        (SELECT count(*)::int FROM inventory_lots l WHERE l.branch_id = b.id AND l.quantity > 0 AND l.expires_on <= (now() AT TIME ZONE $1)::date + 30) AS vencendo
      FROM branches b CROSS JOIN inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id, b.id) x WHERE i.active AND b.active AND in_branch(b.id) GROUP BY b.id`, [ctx.timezone]);
  const unidades = us.map((u: any) => ({ ...(u as { id: string; nome: string; sigla: string; principal: boolean; ativa: boolean }), atual: agora(u.id), anterior: antes(u.id),
    estoque: (({ abaixo = 0, vencendo = 0 }: any) => ({ abaixo: abaixo as number, vencendo: vencendo as number }))(est.find((e: any) => e.id === u.id) ?? {}) }))
    .filter((u) => u.ativa || u.atual.agendados || u.anterior.agendados || u.atual.caixa || u.atual.contas);   // a desativada só aparece enquanto tem movimento
  const total = { atual: agora(null), anterior: antes(null) };

  let ini = p.mes; const lista = [ini]; while (lista.length < 6) lista.unshift(ini = anterior(ini));
  const { rows: ms } = await db.query(`SELECT to_char(a.start_at AT TIME ZONE $3, 'YYYY-MM') AS mes, a.branch_id AS id, ${NUMEROS} ${FONTE_DO_PERIODO} AND in_branch(a.branch_id) GROUP BY 1, 2`, [`${ini}-01`, p.ate, ctx.timezone]);
  const meses = lista.map((mes) => ({ mes, unidades: Object.fromEntries(unidades.map((u) => { const x = fechar(ms.find((m: any) => m.mes === mes && m.id === u.id) ?? VAZIA); return [u.id, { realizados: x.realizados, faltas_pct: x.faltas_pct, receita: x.receita }]; })) }));

  const atencao: { unidade_id: string; unidade: string; assunto: 'faltas' | 'ocupacao' | 'queda' | 'glosa'; texto: string }[] = [];
  for (const u of unidades.filter((x) => x.ativa)) {
    const a = u.atual, b = u.anterior, t = total.atual, diz = (assunto: (typeof atencao)[number]['assunto'], texto: string) => atencao.push({ unidade_id: u.id, unidade: u.nome, assunto, texto });
    if (a.realizados + a.faltas >= ATENCAO.volume && a.faltas_pct! - t.faltas_pct! >= ATENCAO.faltas_pp) diz('faltas', `${pt(a.faltas_pct!)}% de faltas, contra ${pt(t.faltas_pct!)}% no conjunto`);
    if (a.ocupacao_pct != null && t.ocupacao_pct! - a.ocupacao_pct >= ATENCAO.ocupacao_pp) diz('ocupacao', `agenda com ${pt(a.ocupacao_pct)}% de ocupação, contra ${pt(t.ocupacao_pct!)}% no conjunto`);
    if (b.realizados >= ATENCAO.volume && (1 - a.realizados / b.realizados) * 100 >= ATENCAO.queda_pct) diz('queda', `${a.realizados} atendimentos, contra ${b.realizados} no período anterior`);
    if (a.contas >= ATENCAO.contas && a.glosa_pct! - t.glosa_pct! >= ATENCAO.glosa_pp) diz('glosa', `${pt(a.glosa_pct!)}% de glosa, contra ${pt(t.glosa_pct!)}% no conjunto`);
  }
  return { periodo: p, unidades, total, meses, atencao, restrito: s.restrito as boolean };
}
