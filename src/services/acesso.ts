/**
 * Indicadores de acesso à agenda de consultas (ADR-151).
 *  - Terceira vaga livre (third next available): dias até o terceiro horário livre, sem sobreposição, do procedimento
 *    de consulta mais agendado de cada profissional nos últimos 90 dias. É o indicador clássico de acesso: a primeira e
 *    a segunda vaga costumam ser sobras de cancelamento.
 *  - Por semana (as N últimas, da segunda ao domingo) e por profissional: ocupação da grade, faltas, cancelamentos com
 *    menos de 24 h, antecedência mediana entre a marcação e a consulta, e espera na recepção (da chegada à primeira
 *    chamada no painel).
 *  - Vagas perdidas = faltas + cancelamentos tardios: horários que dificilmente são reocupados.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { findSlots } from './availability.js';
import { getProcedure } from './catalog.js';

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const entre = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
export const HORIZONTE = 60;

export const acessoSchema = z.object({
  semanas: z.coerce.number().int().min(1).max(12).default(4),
  profissional_id: z.string().uuid().optional(),
});

/** Terceiro horário livre sem sobreposição (os candidatos da grade se sobrepõem quando o passo é menor que a duração). */
export function terceira(slots: { start_at: Date; end_at: Date }[]) {
  let n = 0, fim = 0;
  for (const s of [...slots].sort((a, b) => +new Date(a.start_at) - +new Date(b.start_at)))
    if (+new Date(s.start_at) >= fim) { if (++n === 3) return s; fim = +new Date(s.end_at); }
  return null;
}

export async function indicadores(db: Db, ctx: Ctx, q: z.infer<typeof acessoSchema>) {
  const hoje = hojeDe(ctx);
  const dow = new Date(hoje + 'T12:00:00Z').getUTCDay();
  const ini = addD(hoje, -((dow + 6) % 7) - 7 * (q.semanas - 1)), fim = hoje;
  const { rows: profs } = await db.query(
    `SELECT DISTINCT ON (pf.id) pf.id, pf.name, t.procedure_ids, t.specialty_id FROM schedule_templates t JOIN professionals pf ON pf.id = t.professional_id
      WHERE t.active AND t.appointment_type = 'consulta' AND pf.active AND ($1::uuid IS NULL OR pf.id = $1) ORDER BY pf.id, t.created_at`, [q.profissional_id ?? null]);
  const ids = profs.map((p: any) => p.id);
  const args = [ini, fim, ctx.timezone, ids];
  const { rows: cap } = await db.query(
    `SELECT t.professional_id, date_trunc('week', d.dia)::date::text AS semana, sum(extract(epoch FROM t.end_time - t.start_time) / 60)::int AS minutos
       FROM schedule_templates t JOIN generate_series($1::date, $2::date, interval '1 day') d(dia) ON extract(isodow FROM d.dia) = t.weekday
      WHERE t.active AND t.appointment_type = 'consulta' AND t.professional_id = ANY($4) AND d.dia::date >= t.valid_from AND (t.valid_until IS NULL OR d.dia::date <= t.valid_until)
        AND grade_semana_ok(t.valid_from, t.week_interval, d.dia::date)
        AND $3::text IS NOT NULL
      GROUP BY 1, 2`, args);
  const { rows: uso } = await db.query(
    `SELECT a.professional_id, date_trunc('week', (a.start_at AT TIME ZONE $3))::date::text AS semana,
            count(*) FILTER (WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado','faltou'))::int AS consultas,
            coalesce(sum(extract(epoch FROM a.end_at - a.start_at) / 60) FILTER (WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado')), 0)::int AS minutos,
            count(*) FILTER (WHERE a.status = 'faltou')::int AS faltas,
            count(*) FILTER (WHERE a.status = 'cancelado' AND a.updated_at > a.start_at - interval '24 hours')::int AS cancel_tardios,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.start_at - a.created_at) / 86400)
              FILTER (WHERE a.status <> 'cancelado' AND a.start_at > a.created_at) AS antecedencia
       FROM appointments a
      WHERE a.type = 'consulta' AND a.professional_id = ANY($4) AND (a.start_at AT TIME ZONE $3)::date BETWEEN $1 AND $2
      GROUP BY 1, 2`, args);
  const { rows: esp } = await db.query(
    `SELECT a.professional_id, date_trunc('week', (a.start_at AT TIME ZONE $3))::date::text AS semana,
            avg(extract(epoch FROM q.first_called_at - q.arrived_at) / 60) AS espera, count(*)::int AS chamados
       FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id
      WHERE q.first_called_at IS NOT NULL AND a.type = 'consulta' AND a.professional_id = ANY($4) AND (a.start_at AT TIME ZONE $3)::date BETWEEN $1 AND $2
      GROUP BY 1, 2`, args);
  const { rows: principal } = await db.query(
    `SELECT DISTINCT ON (professional_id) professional_id, procedure_id FROM appointments
      WHERE type = 'consulta' AND professional_id = ANY($1) AND start_at > now() - interval '90 days' AND subtype IS DISTINCT FROM 'encaixe'
      GROUP BY 1, 2 ORDER BY professional_id, count(*) DESC, procedure_id`, [ids]);

  const semanas = Array.from({ length: q.semanas }, (_, i) => addD(ini, 7 * i));
  const soma = (rows: any[], pf: string | null, sem: string | null, k: string) =>
    rows.filter((r) => (!pf || r.professional_id === pf) && (!sem || r.semana === sem)).reduce((n, r) => n + Number(r[k] ?? 0), 0);
  const med = (rows: any[], pf: string | null, sem: string | null, k: string, peso: string) => {
    const xs = rows.filter((r) => (!pf || r.professional_id === pf) && (!sem || r.semana === sem) && r[k] !== null);
    const w = xs.reduce((n, r) => n + Number(r[peso]), 0);
    return w ? Math.round((xs.reduce((n, r) => n + Number(r[k]) * Number(r[peso]), 0) / w) * 10) / 10 : null;
  };
  const bloco = (pf: string | null, sem: string | null) => {
    const grade = soma(cap, pf, sem, 'minutos'), ocup = soma(uso, pf, sem, 'minutos'), cons = soma(uso, pf, sem, 'consultas');
    const faltas = soma(uso, pf, sem, 'faltas'), tard = soma(uso, pf, sem, 'cancel_tardios');
    return { minutos_grade: grade, minutos_ocupados: ocup, ocupacao_pct: pct(ocup, grade), consultas: cons, faltas, faltas_pct: pct(faltas, cons),
      cancelamentos_tardios: tard, vagas_perdidas: faltas + tard, antecedencia_mediana_dias: med(uso, pf, sem, 'antecedencia', 'consultas'),
      espera_recepcao_minutos: med(esp, pf, sem, 'espera', 'chamados') };
  };

  const profissionais = [];
  for (const p of profs) {
    let procId = principal.find((x: any) => x.professional_id === p.id)?.procedure_id ?? p.procedure_ids?.[0] ?? null;
    if (!procId) procId = (await db.query(
      `SELECT id FROM procedures WHERE active AND appointment_type = 'consulta' AND ($1::uuid IS NULL OR specialty_id = $1) ORDER BY name LIMIT 1`, [p.specialty_id])).rows[0]?.id ?? null;
    let vaga: { procedimento: string; dias: number | null; inicio: Date | null } | null = null;
    if (procId) {
      const proc = await getProcedure(db, procId);
      const s = terceira(await findSlots(db, ctx, { procedure: proc, protocol: null, professionalId: p.id, from: hoje, to: addD(hoje, HORIZONTE), limit: 60, perDay: 20 }));
      vaga = { procedimento: proc.name, dias: s ? entre(hoje, new Date(s.start_at).toLocaleDateString('sv-SE', { timeZone: ctx.timezone })) : null, inicio: s?.start_at ?? null };
    }
    profissionais.push({ profissional: { id: p.id as string, nome: p.name as string }, terceira_vaga: vaga, periodo: bloco(p.id, null) });
  }
  profissionais.sort((a, b) => (b.terceira_vaga?.dias ?? HORIZONTE + 1) - (a.terceira_vaga?.dias ?? HORIZONTE + 1) || a.profissional.nome.localeCompare(b.profissional.nome));
  const dias = profissionais.map((p) => p.terceira_vaga?.dias).filter((d): d is number => d !== null && d !== undefined);
  return { periodo: { de: ini, ate: fim, semanas: q.semanas }, horizonte_dias: HORIZONTE,
    resumo: { ...bloco(null, null), terceira_vaga_media_dias: dias.length ? Math.round((dias.reduce((n, d) => n + d, 0) / dias.length) * 10) / 10 : null,
              sem_terceira_vaga: profissionais.filter((p) => p.terceira_vaga && p.terceira_vaga.dias === null).length },
    semanas: semanas.map((s) => ({ semana: s, ...bloco(null, s) })), profissionais };
}
