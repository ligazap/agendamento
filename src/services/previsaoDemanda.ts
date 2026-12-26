/**
 * Previsão de demanda por especialidade (ADR-196). Relatório, sem tabela nova.
 *  - Procura semanal das últimas N semanas completas (segunda a domingo, no fuso do hospital): agendamentos criados
 *    (sem os remarcados, que voltam como novo agendamento) e entradas na lista de espera.
 *  - Projeção das próximas semanas (a atual incluída) pela tendência linear (mínimos quadrados), nunca abaixo de zero;
 *    tendência em alta/queda quando a inclinação passa de 5% da média por semana.
 *  - Oferta: vagas da grade ativa (minutos ÷ duração do horário) por semana; ocupadas: agendados e confirmados.
 *  - Saldo no horizonte: vagas livres − (procura prevista + lista de espera aguardando). Falta (saldo < 0), apertado
 *    (procura ≥ 90% das livres) ou folga.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';

const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
export const previsaoSchema = z.object({
  tipo: z.enum(['consulta', 'exame']).default('consulta'),
  semanas: z.coerce.number().int().min(4).max(26).default(8),
  horizonte: z.coerce.number().int().min(1).max(8).default(4),
  especialidade_id: z.string().uuid().optional(),
});

/** Inclinação e intercepto da reta por mínimos quadrados (x = 0..n-1). */
export function tendencia(y: number[]) {
  const n = y.length, mx = (n - 1) / 2, my = y.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  y.forEach((v, x) => { num += (x - mx) * (v - my); den += (x - mx) ** 2; });
  const b = den ? num / den : 0;
  return { a: my - b * mx, b, media: my };
}

export async function previsao(db: Db, ctx: Ctx, q: z.infer<typeof previsaoSchema>) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const dow = (new Date(hoje + 'T12:00:00Z').getUTCDay() + 6) % 7;            // 0 = segunda
  const semanaAtual = addD(hoje, -dow);
  const ini = addD(semanaAtual, -7 * q.semanas), fim = addD(semanaAtual, 7 * q.horizonte);
  const esp = q.especialidade_id ?? null;
  const SEM = (col: string) => `floor(((${col} AT TIME ZONE $4)::date - $1::date) / 7)::int`;
  const [ag, we, of, oc, fila, nomes] = await Promise.all([
    db.query(`SELECT a.specialty_id AS e, ${SEM('a.created_at')} AS w, count(*)::int AS n FROM appointments a
               WHERE a.type = $3::appointment_type AND a.status <> 'reagendado' AND a.created_at >= ($1::date::timestamp AT TIME ZONE $4)
                 AND a.created_at < ($2::date::timestamp AT TIME ZONE $4) AND ($5::uuid IS NULL OR a.specialty_id = $5) GROUP BY 1, 2`,
             [ini, semanaAtual, q.tipo, ctx.timezone, esp]),
    db.query(`SELECT w.specialty_id AS e, ${SEM('w.created_at')} AS w, count(*)::int AS n FROM waitlist w
               WHERE w.type = $3::appointment_type AND w.created_at >= ($1::date::timestamp AT TIME ZONE $4)
                 AND w.created_at < ($2::date::timestamp AT TIME ZONE $4) AND ($5::uuid IS NULL OR w.specialty_id = $5) GROUP BY 1, 2`,
             [ini, semanaAtual, q.tipo, ctx.timezone, esp]),
    db.query(`SELECT coalesce(t.specialty_id, pf.specialty_id) AS e, floor((d.dia::date - $1::date) / 7)::int AS w,
                     sum(floor(extract(epoch FROM t.end_time - t.start_time) / 60 / t.slot_minutes))::int AS n
                FROM schedule_templates t LEFT JOIN professionals pf ON pf.id = t.professional_id
                JOIN generate_series($1::date, $2::date - 1, interval '1 day') d(dia) ON extract(isodow FROM d.dia) = t.weekday
                 AND d.dia::date >= t.valid_from AND (t.valid_until IS NULL OR d.dia::date <= t.valid_until) AND grade_semana_ok(t.valid_from, t.week_interval, d.dia::date)
               WHERE t.active AND t.appointment_type = $3::appointment_type AND d.dia::date >= $5::date
                 AND ($4::uuid IS NULL OR coalesce(t.specialty_id, pf.specialty_id) = $4) GROUP BY 1, 2`,
             [semanaAtual, fim, q.tipo, esp, hoje]),
    db.query(`SELECT a.specialty_id AS e, floor(((a.start_at AT TIME ZONE $4)::date - $1::date) / 7)::int AS w, count(*)::int AS n
                FROM appointments a WHERE a.type = $3::appointment_type AND a.status IN ('agendado','confirmado')
                 AND a.start_at >= greatest(now(), $1::date::timestamp AT TIME ZONE $4) AND a.start_at < ($2::date::timestamp AT TIME ZONE $4)
                 AND ($5::uuid IS NULL OR a.specialty_id = $5) GROUP BY 1, 2`,
             [semanaAtual, fim, q.tipo, ctx.timezone, esp]),
    db.query(`SELECT specialty_id AS e, count(*)::int AS n FROM waitlist WHERE status = 'aguardando' AND type = $1::appointment_type
                 AND ($2::uuid IS NULL OR specialty_id = $2) GROUP BY 1`, [q.tipo, esp]),
    db.query(`SELECT id, name FROM specialties`),
  ]);
  const nome = new Map(nomes.rows.map((r: any) => [r.id as string, r.name as string]));
  const chave = (e: string | null) => e ?? '-';
  const ids = [...new Set([...ag.rows, ...we.rows, ...of.rows, ...oc.rows, ...fila.rows].map((r: any) => chave(r.e)))];
  const val = (rows: any[], e: string, w: number) => rows.filter((r) => chave(r.e) === e && r.w === w).reduce((n, r) => n + r.n, 0);
  const especialidades = ids.map((e) => {
    const historico = Array.from({ length: q.semanas }, (_, w) => {
      const agendamentos = val(ag.rows, e, w), lista_espera = val(we.rows, e, w);
      return { semana_inicio: addD(ini, 7 * w), agendamentos, lista_espera, procura: agendamentos + lista_espera };
    });
    const t = tendencia(historico.map((h) => h.procura));
    const projecao = Array.from({ length: q.horizonte }, (_, k) => {
      const oferta = val(of.rows, e, k), ocupadas = val(oc.rows, e, k);
      return { semana_inicio: addD(semanaAtual, 7 * k), procura_prevista: Math.max(0, Math.round(t.a + t.b * (q.semanas + k))),
        oferta_vagas: oferta, ja_ocupadas: ocupadas, livres: Math.max(0, oferta - ocupadas) };
    });
    const procura = projecao.reduce((n, p) => n + p.procura_prevista, 0), livres = projecao.reduce((n, p) => n + p.livres, 0);
    const espera = fila.rows.find((r: any) => chave(r.e) === e)?.n ?? 0, saldo = livres - procura - espera;
    return {
      especialidade: e === '-' ? null : { id: e, nome: nome.get(e) ?? 'Especialidade' },
      historico, media_semanal: Math.round(t.media * 10) / 10,
      tendencia: t.media && t.b > 0.05 * t.media ? 'alta' as const : t.media && t.b < -0.05 * t.media ? 'queda' as const : 'estavel' as const,
      variacao_semanal: Math.round(t.b * 10) / 10, projecao,
      horizonte: { procura_prevista: procura, lista_espera_atual: espera, vagas_livres: livres, saldo,
        situacao: saldo < 0 ? 'falta' as const : livres > 0 && procura + espera >= 0.9 * livres ? 'apertado' as const : 'folga' as const },
    };
  }).sort((a, b) => a.horizonte.saldo - b.horizonte.saldo);
  return {
    periodo: { tipo: q.tipo, historico_de: ini, historico_ate: addD(semanaAtual, -1), projecao_de: semanaAtual, projecao_ate: addD(fim, -1),
      semanas: q.semanas, horizonte: q.horizonte },
    especialidades,
    resumo: { falta: especialidades.filter((x) => x.horizonte.situacao === 'falta').length,
      apertado: especialidades.filter((x) => x.horizonte.situacao === 'apertado').length,
      em_alta: especialidades.filter((x) => x.tendencia === 'alta').length },
  };
}
