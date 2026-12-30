/**
 * Mapa de ocupação da agenda (ADR-158): mapa de calor por dia da semana e hora, calculado da grade e dos agendamentos
 * (sem tabela nova).
 *  - Capacidade: minutos de grade ativa em cada hora.
 *  - Ocupação: minutos de agendamento iniciados na hora (o encaixe conta), faltas e agendamentos.
 *  - Passado: as N últimas semanas até ontem (realizados, em atendimento e faltas). Futuro: de hoje às N próximas
 *    semanas (agendados e confirmados), para ver onde ainda há vaga.
 *  - Destaques: as horas mais cheias e as mais ociosas; e a ocupação por profissional.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';

const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
export const DIAS = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

export const mapaSchema = z.object({
  tipo: z.enum(['consulta', 'exame', 'medicacao']).default('consulta'),
  periodo: z.enum(['passado', 'futuro']).default('passado'),
  semanas: z.coerce.number().int().min(1).max(12).default(4),
  profissional_id: z.string().uuid().optional(),
});

export async function mapa(db: Db, ctx: Ctx, q: z.infer<typeof mapaSchema>) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const [de, ate] = q.periodo === 'passado' ? [addD(hoje, -7 * q.semanas), addD(hoje, -1)] : [hoje, addD(hoje, 7 * q.semanas - 1)];
  const st = q.periodo === 'passado' ? ['realizado', 'em_atendimento', 'faltou'] : ['agendado', 'confirmado'];
  const args = [q.tipo, de, ate, q.profissional_id ?? null];
  const { rows: cap } = await db.query(
    `SELECT extract(isodow FROM d.dia)::int AS dia, h.h AS hora, t.professional_id,
            sum(extract(epoch FROM least(t.end_time::interval, make_interval(hours => h.h + 1)) - greatest(t.start_time::interval, make_interval(hours => h.h))) / 60)::int AS minutos
       FROM schedule_templates t
       JOIN generate_series($2::date, $3::date, interval '1 day') d(dia) ON extract(isodow FROM d.dia) = t.weekday
        AND d.dia::date >= t.valid_from AND (t.valid_until IS NULL OR d.dia::date <= t.valid_until) AND grade_semana_ok(t.valid_from, t.week_interval, d.dia::date)
       CROSS JOIN generate_series(0, 23) h(h)
      WHERE t.active AND room_in_branch(t.room_id) AND t.appointment_type = $1::appointment_type AND ($4::uuid IS NULL OR t.professional_id = $4)
        AND t.start_time::interval < make_interval(hours => h.h + 1) AND t.end_time::interval > make_interval(hours => h.h)
      GROUP BY 1, 2, 3`, args);
  const { rows: uso } = await db.query(
    `SELECT extract(isodow FROM a.start_at AT TIME ZONE $5)::int AS dia, extract(hour FROM a.start_at AT TIME ZONE $5)::int AS hora, a.professional_id,
            coalesce(sum(extract(epoch FROM a.end_at - a.start_at) / 60) FILTER (WHERE a.status <> 'faltou'), 0)::int AS minutos,
            count(*) FILTER (WHERE a.status <> 'faltou')::int AS agendamentos, count(*) FILTER (WHERE a.status = 'faltou')::int AS faltas
       FROM appointments a
      WHERE in_branch(a.branch_id) AND a.type = $1::appointment_type AND a.status::text = ANY($6) AND ($4::uuid IS NULL OR a.professional_id = $4)
        AND (a.start_at AT TIME ZONE $5)::date BETWEEN $2 AND $3
      GROUP BY 1, 2, 3`, [...args, ctx.timezone, st]);
  const { rows: nomes } = await db.query(`SELECT id, name FROM professionals WHERE id = ANY($1)`,
    [[...new Set([...cap, ...uso].map((r: any) => r.professional_id).filter(Boolean))]]);

  const soma = (rows: any[], f: (r: any) => boolean, k: string) => rows.filter(f).reduce((n, r) => n + Number(r[k]), 0);
  const horas = [...new Set([...cap, ...uso].map((r: any) => r.hora as number))].sort((a, b) => a - b);
  const dias = [...new Set([...cap, ...uso].map((r: any) => r.dia as number))].sort((a, b) => a - b);
  const celulas = dias.flatMap((d) => horas.map((h) => {
    const f = (r: any) => r.dia === d && r.hora === h;
    const capacidade = soma(cap, f, 'minutos'), ocupado = soma(uso, f, 'minutos');
    return { dia: d, dia_nome: DIAS[d], hora: h, capacidade_minutos: capacidade, ocupado_minutos: ocupado, ocupacao_pct: pct(ocupado, capacidade),
      agendamentos: soma(uso, f, 'agendamentos'), faltas: soma(uso, f, 'faltas'), fora_da_grade: capacidade === 0 && ocupado > 0 };
  })).filter((c) => c.capacidade_minutos > 0 || c.ocupado_minutos > 0 || c.faltas > 0);
  const comGrade = celulas.filter((c) => c.capacidade_minutos >= 30);
  const ord = [...comGrade].sort((a, b) => (a.ocupacao_pct ?? 0) - (b.ocupacao_pct ?? 0));
  const profissionais = nomes.map((n: any) => {
    const f = (r: any) => r.professional_id === n.id;
    const capacidade = soma(cap, f, 'minutos'), ocupado = soma(uso, f, 'minutos'), ag = soma(uso, f, 'agendamentos'), faltas = soma(uso, f, 'faltas');
    return { profissional: { id: n.id as string, nome: n.name as string }, capacidade_minutos: capacidade, ocupado_minutos: ocupado, ocupacao_pct: pct(ocupado, capacidade),
      agendamentos: ag, faltas, faltas_pct: q.periodo === 'passado' ? pct(faltas, ag + faltas) : null };
  }).sort((a, b) => (b.ocupacao_pct ?? -1) - (a.ocupacao_pct ?? -1));
  const capT = soma(cap, () => true, 'minutos'), ocT = soma(uso, () => true, 'minutos'), agT = soma(uso, () => true, 'agendamentos'), faT = soma(uso, () => true, 'faltas');
  return {
    periodo: { tipo: q.tipo, periodo: q.periodo, de, ate, semanas: q.semanas },
    resumo: { capacidade_horas: Math.round(capT / 6) / 10, ocupado_horas: Math.round(ocT / 6) / 10, ocupacao_pct: pct(ocT, capT), agendamentos: agT, faltas: faT,
      faltas_pct: q.periodo === 'passado' ? pct(faT, agT + faT) : null, horas_ociosas: Math.max(0, Math.round((capT - ocT) / 6) / 10) },
    dias: dias.map((d) => ({ dia: d, nome: DIAS[d] })), horas, celulas,
    destaques: { mais_cheias: ord.filter((c) => (c.ocupacao_pct ?? 0) > 0).slice(-5).reverse(), mais_ociosas: ord.slice(0, 5) },
    profissionais,
  };
}
