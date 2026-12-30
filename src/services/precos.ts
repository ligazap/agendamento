import type { Db } from '../db.js';
import { feriadosNacionais } from './bloqueios.js';

/**
 * Preço particular de um atendimento (ADR-728). A regra de qual preço vale está no banco (`preco_de`); aqui entram a tabela do
 * paciente, a unidade da sala e o acréscimo de horário especial.
 */
export type Regras = { especial_pct: number; noite_de: string; noite_ate: string; sabado: boolean; domingo: boolean; feriado: boolean; tipos: string[]; auxiliares_pct: number[]; desconto_max: Record<string, number> };
export const REGRAS_PADRAO: Regras = { especial_pct: 0, noite_de: '19:00', noite_ate: '07:00', sabado: false, domingo: true, feriado: true, tipos: ['cirurgia'], auxiliares_pct: [30, 20, 20, 20], desconto_max: {} };
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

const REGRAS_SQL = `SELECT special_pct::float AS p, to_char(night_start, 'HH24:MI') AS de, to_char(night_end, 'HH24:MI') AS ate, saturday, sunday, holidays, special_types, assist_pcts::float[] AS aux, discount_max FROM price_settings`;
const lerRegras = (s: any): Regras => (s ? { especial_pct: s.p, noite_de: s.de, noite_ate: s.ate, sabado: s.saturday, domingo: s.sunday, feriado: s.holidays, tipos: s.special_types, auxiliares_pct: s.aux, desconto_max: s.discount_max } : REGRAS_PADRAO);
export async function regras(db: Db): Promise<Regras> { return lerRegras((await db.query(REGRAS_SQL)).rows[0]); }

/** Desconto máximo (%) do perfil; null = sem limite. `padrao` é o que valia antes de o hospital configurar. */
export async function descontoMaximo(db: Db, papel: string, padrao: number): Promise<number | null> {
  if (papel === 'admin') return null;
  return (await regras(db)).desconto_max[papel] ?? padrao;
}

const localDe = (d: Date, tz: string) => { const s = d.toLocaleString('sv-SE', { timeZone: tz }); return { dia: s.slice(0, 10), hora: s.slice(11, 16) }; };
async function feriadosEm(db: Db, dias: string[]) {
  const { rows } = await db.query(`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d, recurring FROM tenant_holidays WHERE active`);
  const fixos = new Set(rows.filter((r: any) => !r.recurring).map((r: any) => r.d)), anuais = new Set(rows.filter((r: any) => r.recurring).map((r: any) => String(r.d).slice(5)));
  return new Set(dias.filter((d) => fixos.has(d) || anuais.has(d.slice(5)) || feriadosNacionais(Number(d.slice(0, 4))).some((f) => f.tipo === 'nacional' && f.data === d)));
}
export function horarioEspecial(r: Regras, dia: string, hora: string, feriados: Set<string>): boolean {
  const s = new Date(`${dia}T12:00:00Z`).getUTCDay();
  const noite = r.noite_de === r.noite_ate ? false : r.noite_de > r.noite_ate ? hora >= r.noite_de || hora < r.noite_ate : hora >= r.noite_de && hora < r.noite_ate;
  return noite || (r.sabado && s === 6) || (r.domingo && s === 0) || (r.feriado && feriados.has(dia));
}

export interface Preco { base: number; valor: number; tabela: { id: string; nome: string } | null; tabela_id: string; origem: string | null; acrescimo_pct: number; varia: boolean; regras: Regras }
interface Args {
  procedureId: string; tipo: string; tz: string; start?: Date | null; patientId?: string | null; branchId?: string | null; roomId?: string | null;
  /** remarcação: o agendamento já feito mantém o preço e a tabela; só o acréscimo de horário é refeito */
  mantido?: { valor: number; tabelaId: string } | null;
}

// a unidade é a da sala; sem sala (busca), a única que está escolhida na tela
const UNIDADE = `coalesce($4::uuid, (SELECT branch_id FROM rooms WHERE id = $5::uuid), CASE WHEN current_setting('app.branch_scope', true) ~ '^[0-9a-f-]{36}$' THEN current_setting('app.branch_scope', true)::uuid END)`;
export async function particular(db: Db, a: Args): Promise<Preco> {
  const quando = a.start ?? new Date(), l = localDe(quando, a.tz);
  const { rows: [r] } = await db.query(
    `WITH t AS (SELECT * FROM price_tables WHERE active AND (is_default OR id = coalesce($6::uuid, (SELECT price_table_id FROM patients_data WHERE id = $3::uuid))) ORDER BY is_default LIMIT 1)
     SELECT t.id, t.name, t.is_default, (SELECT to_json(s) FROM (${REGRAS_SQL}) s) AS regras, x.preco::float AS preco, x.origem,
            (EXISTS (SELECT 1 FROM prices p WHERE p.procedure_id = $1 AND p.cancelled_at IS NULL AND (p.branch_id IS NOT NULL OR p.valid_until IS NOT NULL OR p.valid_from > $2::date))
             OR EXISTS (SELECT 1 FROM procedure_pricing g WHERE g.procedure_id = $1 AND g.surgical_item_id IS NOT NULL)) AS varia
       FROM t LEFT JOIN LATERAL preco_de($1, NULL, NULL, $2::date, ${UNIDADE}, t.id) x ON true`,
    [a.procedureId, l.dia, a.patientId ?? null, a.branchId ?? null, a.roomId ?? null, a.mantido?.tabelaId ?? null]);
  const cfg = lerRegras(r?.regras), usa = cfg.especial_pct > 0 && cfg.tipos.includes(a.tipo);   // na mesma consulta: a busca do portal já faz muitas
  const pct = usa && a.start && horarioEspecial(cfg, l.dia, l.hora, cfg.feriado ? await feriadosEm(db, [l.dia]) : new Set()) ? cfg.especial_pct : 0;
  const base = a.mantido?.valor ?? Number(r?.preco ?? 0);
  return { base, valor: r2(base * (1 + pct / 100)), tabela: r && !r.is_default ? { id: r.id, nome: r.name } : null, tabela_id: r?.id, origem: r?.origem ?? null, acrescimo_pct: pct, varia: usa || !!r?.varia, regras: cfg };
}

/** Valor de cada horário oferecido, quando o preço muda com o dia, a hora ou a unidade. Uma consulta para todos. */
export async function dosHorarios(db: Db, a: { procedureId: string; tipo: string; tz: string; tabelaId: string; regras: Regras }, slots: { start: Date; roomId: string }[]): Promise<number[]> {
  if (!slots.length) return [];
  const loc = slots.map((s) => localDe(s.start, a.tz)), cfg = a.regras, usa = cfg.especial_pct > 0 && cfg.tipos.includes(a.tipo);
  const { rows } = await db.query(
    `SELECT d.dia, d.sala, x.preco::float AS preco FROM (SELECT DISTINCT dia, sala FROM unnest($2::text[], $3::uuid[]) AS u(dia, sala)) d
       JOIN rooms r ON r.id = d.sala LEFT JOIN LATERAL preco_de($1, NULL, NULL, d.dia::date, r.branch_id, $4) x ON true`, [a.procedureId, loc.map((x) => x.dia), slots.map((s) => s.roomId), a.tabelaId]);
  const m = new Map(rows.map((r: any) => [`${r.dia}|${r.sala}`, Number(r.preco ?? 0)])), fer = usa && cfg.feriado ? await feriadosEm(db, [...new Set(loc.map((x) => x.dia))]) : new Set<string>();
  return slots.map((s, i) => r2((m.get(`${loc[i].dia}|${s.roomId}`) ?? 0) * (1 + (usa && horarioEspecial(cfg, loc[i].dia, loc[i].hora, fer) ? cfg.especial_pct : 0) / 100)));
}
