/**
 * Hub de dashboards analíticos por área (ADR-638), inspirado no Conceive.
 *  - Reúne num só lugar os números-chave de cada área a partir de dados que já existem (somente leitura, sem tabela nova):
 *    Agendamentos (do dia), Assistência (em atendimento, contas particulares em aberto), Exames (do dia) e Repasse médico
 *    (honorários da competência). Visão de gestão: faturamento e admin.
 */
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function hub(db: Db, ctx: Ctx) {
  const hoje = hojeDe(ctx);
  const competencia = hoje.slice(0, 7);
  const { rows: ag } = await db.query(
    `SELECT type, status, count(*)::int AS n FROM appointments WHERE (start_at AT TIME ZONE $1)::date = $2 AND in_branch(branch_id) GROUP BY type, status`, [ctx.timezone, hoje]);
  const soma = (f: (r: any) => boolean) => ag.filter(f).reduce((s, r) => s + r.n, 0);
  const vivo = (r: any) => !['cancelado', 'reagendado'].includes(r.status);

  const { rows: [pend] } = await db.query(`SELECT count(*)::int AS n FROM financial_records f JOIN appointments a ON a.id = f.appointment_id WHERE f.status = 'particular_pendente' AND in_branch(a.branch_id)`);
  const { rows: [oa] } = await db.query(`SELECT count(*)::int AS n FROM quick_quotes WHERE status = 'aberto'`);
  const { rows: [rep] } = await db.query(
    `SELECT coalesce(sum(x.fee_amount),0)::float AS total, count(*)::int AS n
       FROM fee_statements s JOIN fee_items x ON x.statement_id = s.id AND x.active WHERE s.status = 'fechado' AND s.competence = $1`, [competencia]);

  return {
    data: hoje, competencia,
    areas: {
      agendamentos: {
        hoje: soma(vivo),
        previstos: soma((r) => ['agendado', 'confirmado'].includes(r.status)),
        realizados: soma((r) => r.status === 'realizado'),
        faltas: soma((r) => r.status === 'faltou'),
        orcamentos_avulsos_abertos: oa.n,
      },
      assistencia: {
        em_atendimento: soma((r) => r.status === 'em_atendimento'),
        contas_particulares_pendentes: pend.n,
      },
      exames: {
        hoje: soma((r) => r.type === 'exame' && vivo(r)),
        realizados: soma((r) => r.type === 'exame' && r.status === 'realizado'),
      },
      repasse: {
        competencia,
        total: r2(rep.total),
        atendimentos: rep.n,
      },
    },
  };
}
