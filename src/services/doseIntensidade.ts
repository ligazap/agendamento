/**
 * Dose planejada e dose realizada (ADR-717): a intensidade de dose relativa de cada tratamento com quimioterapia.
 *  - Dose: o que foi dado sobre o que o protocolo manda, por droga e na média das drogas. Vale o que a enfermagem administrou; sem
 *    esse registro, a dose da prescrição validada de uma infusão realizada. O teto de dose do protocolo não conta como redução.
 *  - Tempo: os dias planejados para os ciclos feitos sobre os dias que passaram, do primeiro D1 ao último.
 *  - Intensidade relativa = dose × tempo. Abaixo de 85% o tratamento aparece em destaque. Via oral fica em Quimioterapia oral.
 *  - Os motivos vêm da avaliação de toxicidade, do adiamento do plano de ciclos ou do que a equipe registrar aqui.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { ALVO: 85, ATRASO_DIAS: 3, NOVO_TRATAMENTO_DIAS: 180 } as const;
export const MOTIVOS = { toxicidade: 'Efeito colateral', exames: 'Exames fora do limite', infeccao: 'Infecção', estado_geral: 'Estado geral do paciente', paciente: 'Escolha ou falta do paciente', falta_remedio: 'Falta do medicamento',
  autorizacao: 'Autorização do convênio', agenda: 'Agenda, feriado ou poltrona', outro: 'Outro' } as const;
export const painelSchema = z.object({ dias: z.coerce.number().int().min(30).max(1095).default(180), protocolo: z.string().uuid().optional(), abaixo: z.enum(['sim', 'nao']).default('nao') });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const motivoSchema = z.object({ infusao_id: z.string().uuid(), tipo: z.enum(['atraso', 'reducao', 'omissao']), motivo: z.enum(Object.keys(MOTIVOS) as [keyof typeof MOTIVOS, ...(keyof typeof MOTIVOS)[]]), nota: z.string().trim().min(2).max(500).optional() }).strict()
  .refine((b) => b.motivo !== 'outro' || b.nota, 'Explique o motivo');

/** "D1", "D1-D5", "D1 D8": os dias do ciclo. Sem entender o texto, devolve vazio e a regra dos dias não se aplica. */
export function diasDe(t: string): number[] {
  const s = new Set<number>();
  for (const m of t.toUpperCase().matchAll(/D\s*(\d{1,2})(?:\s*(?:-|–|A)\s*D?\s*(\d{1,2}))?/g)) for (let d = +m[1]; d <= +(m[2] ?? m[1]); d++) s.add(d);
  return [...s].sort((a, b) => a - b);
}
export type Item = { droga: string; dias: string; planejada: number; dada: number; unidade: string; interrompida: boolean };
export type Infusao = { id: string; dia: string; ciclo: number; dia_ciclo: number; itens: Item[]; administrada: boolean };
const dif = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), r1 = (n: number) => Math.round(n * 10) / 10;

/** A conta de um tratamento. `intervalo` em dias; `aplicacao` são os dias de infusão do ciclo (D1, D8...). */
export function calcular(infusoes: Infusao[], intervalo: number | null, aplicacao: number[], hoje: string) {
  const nums = [...new Set(infusoes.map((i) => i.ciclo))].sort((a, b) => a - b);
  const total = new Map<string, { planejada: number; dada: number; unidade: string }>();
  let antes: { n: number; dia: string } | null = null;
  const ciclos = nums.map((n) => {
    const l = infusoes.filter((i) => i.ciclo === n).sort((a, b) => a.dia.localeCompare(b.dia)), d1 = l[0].dia, dose = new Map<string, { planejada: number; dada: number; unidade: string; interrompida: boolean }>(), omitidas: { droga: string; dia: number }[] = []; let reduziu = false;
    const soma = (droga: string, p: number, d: number, unidade: string, interrompida = false) => { const x = dose.get(droga) ?? { planejada: 0, dada: 0, unidade, interrompida: false }; dose.set(droga, { planejada: x.planejada + p, dada: x.dada + d, unidade, interrompida: x.interrompida || interrompida }); };
    for (const i of l) for (const it of i.itens) { const ds = diasDe(it.dias); if (ds.length && !ds.includes(i.dia_ciclo) && it.dada === 0) continue; soma(it.droga, it.planejada, it.dada, it.unidade, it.interrompida); reduziu ||= it.dada < it.planejada * 0.98; }
    // dia de infusão que já passou sem acontecer (o D8, por exemplo): a dose planejada conta, a dada não
    const feitos = new Set(l.map((i) => i.dia_ciclo)), ref = l.find((i) => i.itens.length);
    if (ref && aplicacao.length > 1) for (const dia of aplicacao) { if (feitos.has(dia) || dif(d1, hoje) - (dia - l[0].dia_ciclo) <= REGRAS.ATRASO_DIAS) continue;
      for (const it of ref.itens) if (diasDe(it.dias).includes(dia)) { soma(it.droga, it.planejada, 0, it.unidade); omitidas.push({ droga: it.droga, dia }); } }
    for (const [k, v] of dose) { const t = total.get(k) ?? { planejada: 0, dada: 0, unidade: v.unidade }; total.set(k, { planejada: t.planejada + v.planejada, dada: t.dada + v.dada, unidade: v.unidade }); }
    const atraso = antes && intervalo ? dif(antes.dia, d1) - intervalo * (n - antes.n) : null; antes = { n, dia: d1 };
    const ds = [...dose].filter(([, v]) => v.planejada > 0).map(([droga, v]) => ({ droga, planejada: r1(v.planejada), dada: r1(v.dada), unidade: v.unidade, pct: Math.round((v.dada / v.planejada) * 100), interrompida: v.interrompida }));
    return { ciclo: n, infusao_id: l[0].id, infusoes: l.map((i) => i.id), inicio: d1, atraso_dias: atraso, atrasou: atraso !== null && atraso >= REGRAS.ATRASO_DIAS, drogas: ds, dose_pct: ds.length ? Math.round(ds.reduce((s, d) => s + d.dada / d.planejada, 0) / ds.length * 100) : null,
      reduziu, omitidas, sem_prescricao: !ds.length, so_prescrita: l.some((i) => i.itens.length > 0 && !i.administrada) };
  });
  const drogas = [...total].filter(([, v]) => v.planejada > 0).map(([droga, v]) => ({ droga, planejada: r1(v.planejada), dada: r1(v.dada), unidade: v.unidade, pct: Math.round((v.dada / v.planejada) * 100) }));
  const dose = drogas.length ? [...total.values()].filter((v) => v.planejada > 0).reduce((s, v) => s + v.dada / v.planejada, 0) / drogas.length : null;
  // só dá para medir o tempo a partir do segundo ciclo
  const n0 = nums[0], n1 = nums.at(-1)!, passou = dif(ciclos[0].inicio, ciclos.at(-1)!.inicio), tempo = intervalo ? (n1 > n0 ? (n1 - n0 + 1) * intervalo / (passou + intervalo) : 1) : null;
  const rel = dose !== null && tempo !== null ? Math.round(dose * tempo * 100) : null;
  return { ciclos, drogas, dose_pct: dose === null ? null : Math.round(dose * 100), tempo_pct: tempo === null ? null : Math.round(tempo * 100), intensidade_pct: rel, abaixo: rel !== null && rel < REGRAS.ALVO,
    dias_planejados: intervalo ? (n1 - n0 + 1) * intervalo : null, dias_passados: intervalo ? passou + intervalo : null };
}

type Linha = { id: string; dia: string; patient_id: string; paciente: string; medical_record: string; protocol_id: string; protocolo: string; ciclo_ag: number | null; ciclo_pq: number | null; cycle_day: number | null; plan_id: string | null; plano: string | null; intervalo: number | null; aplicacao: number[]; itens: Item[] | null; administrada: boolean };
async function linhas(db: Db, tz: string, onde: string, params: unknown[]) {
  const { rows } = await db.query(`SELECT a.id, (a.start_at AT TIME ZONE $1)::date::text AS dia, a.patient_id, p.name AS paciente, p.medical_record, t.id AS protocol_id, t.name AS protocolo, a.cycle_number AS ciclo_ag, q.cycle AS ciclo_pq, a.cycle_day, a.cycle_plan_id AS plan_id, c.code AS plano,
      coalesce(c.cycle_days, t.cycle_days) AS intervalo, coalesce(c.application_days, t.application_days) AS aplicacao, i.itens, coalesce(i.administrada, false) AS administrada
    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN therapy_protocols t ON t.id = a.therapy_protocol_id LEFT JOIN chemo_cycle_plans c ON c.id = a.cycle_plan_id
    LEFT JOIN chemo_prescriptions q ON q.appointment_id = a.id AND q.status = 'validada'
    LEFT JOIN LATERAL (SELECT bool_or(d.tem) AS administrada, json_agg(json_build_object('droga', x.drug, 'dias', x.days, 'unidade', CASE x.dose_unit WHEN 'UI/m2' THEN 'UI' ELSE 'mg' END, 'planejada', LEAST(x.calculated_mg, CASE WHEN x.dose_unit <> 'UI/m2' THEN pd.max_dose_mg END),
          'dada', CASE WHEN w0.algum THEN coalesce(d.dada, 0) ELSE x.final_mg END, 'interrompida', coalesce(d.interrompida, false)) ORDER BY x.position, x.drug) AS itens
        FROM chemo_prescription_items x JOIN protocol_drugs pd ON pd.id = x.protocol_drug_id
        CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM drug_administrations w WHERE w.appointment_id = a.id) AS algum) w0
        LEFT JOIN LATERAL (SELECT true AS tem, sum(w.dose_mg) FILTER (WHERE w.status = 'concluida') AS dada, bool_or(w.status = 'interrompida') AND NOT bool_or(w.status = 'concluida') AS interrompida FROM drug_administrations w WHERE w.prescription_item_id = x.id HAVING count(*) > 0) d ON true
       WHERE x.prescription_id = q.id AND x.route <> 'VO') i ON true
   WHERE a.type = 'medicacao' AND a.status = 'realizado' AND ${onde} ORDER BY a.patient_id, t.id, a.start_at`, [tz, ...params]);
  return rows as Linha[];
}
/** Separa em tratamentos: mesmo paciente e protocolo; recomeça quando o ciclo volta atrás ou depois de 180 dias parado. */
function tratamentos(rows: Linha[]) {
  const out: { l: Linha[]; inf: Infusao[] }[] = []; let ult: Linha | null = null, ciclo = 0;
  for (const r of rows) {
    const mesmo = ult && ult.patient_id === r.patient_id && ult.protocol_id === r.protocol_id && dif(ult.dia, r.dia) <= REGRAS.NOVO_TRATAMENTO_DIAS, dc = r.cycle_day ?? 1, informado = r.ciclo_ag ?? r.ciclo_pq;
    // sem número informado, um D1 novo abre o ciclo seguinte
    let n = informado ?? (mesmo ? (dc > 1 ? ciclo : ciclo + 1) : 1);
    if (!mesmo || n < ciclo) { out.push({ l: [], inf: [] }); n = informado ?? 1; }
    const t = out.at(-1)!; t.l.push(r); t.inf.push({ id: r.id, dia: r.dia, ciclo: n, dia_ciclo: dc, itens: (r.itens ?? []).map((i) => ({ ...i, planejada: Number(i.planejada), dada: Number(i.dada) })), administrada: r.administrada });
    ult = r; ciclo = n;
  }
  return out;
}
async function montar(db: Db, ctx: Ctx, rows: Linha[]) {
  const hoje = diaIso(new Date(), ctx.timezone), ts = tratamentos(rows), ids = rows.map((r) => r.id), pacs = [...new Set(rows.map((r) => r.patient_id))];
  const { rows: ms } = await db.query(`SELECT DISTINCT ON (appointment_id, kind) appointment_id, kind, reason, note, created_by, created_at FROM chemo_dose_reasons WHERE appointment_id = ANY($1::uuid[]) ORDER BY appointment_id, kind, created_at DESC`, [ids]);
  const { rows: tx } = await db.query(`SELECT patient_id, protocol_id, cycle, appointment_id, decision, reduction_pct, postpone_days, max_grade, (assessed_at AT TIME ZONE $2)::date::text AS dia FROM chemo_toxicity_assessments WHERE patient_id = ANY($1::uuid[]) AND decision IN ('reduzir','adiar') ORDER BY assessed_at`, [pacs, ctx.timezone]);
  const { rows: rm } = await db.query(`SELECT cycle_plan_id, cycle_number, cancel_reason FROM appointments WHERE cycle_plan_id = ANY($1::uuid[]) AND status = 'reagendado' AND cancel_reason IS NOT NULL ORDER BY updated_at`, [[...new Set(rows.map((r) => r.plan_id).filter(Boolean))]]);
  return ts.map(({ l, inf }) => {
    const u = l.at(-1)!, c = calcular(inf, u.intervalo, u.aplicacao, hoje);
    const ciclos = c.ciclos.map((k, i) => {
      const dito = (tipo: string) => { const m = ms.find((x: any) => k.infusoes.includes(x.appointment_id) && x.kind === tipo); return m ? { texto: MOTIVOS[m.reason as keyof typeof MOTIVOS] as string, nota: m.note as string | null, chave: m.reason as string, origem: 'equipe' } : null; };
      const ant = i ? c.ciclos[i - 1].inicio : null, meus = tx.filter((x: any) => x.patient_id === u.patient_id && x.protocol_id === u.protocol_id);
      const ad = meus.filter((x: any) => x.decision === 'adiar' && ant && x.dia > ant && x.dia <= k.inicio).at(-1), rd = meus.filter((x: any) => x.decision === 'reduzir' && k.infusoes.includes(x.appointment_id)).at(-1);
      const pl = rm.filter((x: any) => u.plan_id && x.cycle_plan_id === u.plan_id && x.cycle_number === k.ciclo).at(-1);
      const tox = (x: any, t: string) => ({ texto: `${MOTIVOS.toxicidade}: ${t}`, nota: x.max_grade ? `evento de grau ${x.max_grade}` : null, chave: 'toxicidade', origem: 'toxicidade' });
      return { ...k, motivos: { atraso: !k.atrasou ? null : dito('atraso') ?? (ad ? tox(ad, `adiado ${ad.postpone_days} dia(s)`) : pl ? { texto: String(pl.cancel_reason).replace(/^Plano \S+: /, ''), nota: null, chave: 'agenda', origem: 'plano' } : null),
        reducao: !k.reduziu ? null : dito('reducao') ?? (rd ? tox(rd, `redução de ${rd.reduction_pct}%`) : null), omissao: !k.omitidas.length ? null : dito('omissao') } };
    });
    return { paciente: { nome: u.paciente, prontuario: u.medical_record }, protocolo: { id: u.protocol_id, nome: u.protocolo }, plano: u.plano, intervalo_dias: u.intervalo, primeira: inf[0].dia, ultima: inf.at(-1)!.dia, ...c, ciclos,
      sem_motivo: ciclos.reduce((s, k) => s + Number(k.atrasou && !k.motivos.atraso) + Number(k.reduziu && !k.motivos.reducao) + Number(k.omitidas.length > 0 && !k.motivos.omissao), 0) };
  });
}
export type Tratamento = Awaited<ReturnType<typeof montar>>[number];

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const rows = await linhas(db, ctx.timezone, `a.start_at > now() - interval '3 years' AND ($3::uuid IS NULL OR t.id = $3) AND EXISTS (SELECT 1 FROM appointments r WHERE r.patient_id = a.patient_id AND r.therapy_protocol_id = a.therapy_protocol_id AND r.type = 'medicacao' AND r.status = 'realizado' AND r.start_at > now() - make_interval(days => $2))`, [q.dias, q.protocolo ?? null]);
  const de = new Date(Date.parse(`${diaIso(new Date(), ctx.timezone)}T12:00:00Z`) - q.dias * 864e5).toISOString().slice(0, 10), todos = (await montar(db, ctx, rows)).filter((t) => t.ultima >= de), medidos = todos.filter((t) => t.intensidade_pct !== null && t.ciclos.length > 1);
  const mediana = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? Math.round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2) : null; }, por = new Map<string, { nome: string; v: number[] }>(), conta = new Map<string, number>();
  for (const t of medidos) por.set(t.protocolo.id, { nome: t.protocolo.nome, v: [...(por.get(t.protocolo.id)?.v ?? []), t.intensidade_pct!] });
  for (const t of todos) for (const c of t.ciclos) for (const [tipo, m] of Object.entries(c.motivos)) if (m || (tipo === 'atraso' ? c.atrasou : tipo === 'reducao' ? c.reduziu : c.omitidas.length)) { const k = m ? MOTIVOS[m.chave as keyof typeof MOTIVOS] : 'Sem motivo registrado'; conta.set(k, (conta.get(k) ?? 0) + 1); }
  const { rows: pr } = await db.query(`SELECT id, name FROM therapy_protocols ORDER BY name`);
  return { itens: todos.filter((t) => q.abaixo === 'nao' || t.abaixo).sort((a, b) => (a.intensidade_pct ?? 999) - (b.intensidade_pct ?? 999)).slice(0, 200),
    resumo: { tratamentos: todos.length, medidos: medidos.length, abaixo: medidos.filter((t) => t.abaixo).length, mediana: mediana(medidos.map((t) => t.intensidade_pct!)), sem_intervalo: todos.filter((t) => !t.intervalo_dias).length, sem_motivo: todos.reduce((s, t) => s + t.sem_motivo, 0) },
    protocolos: [...por].map(([id, x]) => ({ id, nome: x.nome, tratamentos: x.v.length, mediana: mediana(x.v)!, abaixo: x.v.filter((n) => n < REGRAS.ALVO).length })).sort((a, b) => a.mediana - b.mediana),
    motivos: [...conta].map(([nome, n]) => ({ nome, n })).sort((a, b) => b.n - a.n), opcoes: { protocolos: pr.map((p: any) => ({ id: p.id as string, nome: p.name as string })), motivos: MOTIVOS }, regras: REGRAS };
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]); if (!p) throw notFound('Paciente');
  const ts = await montar(db, ctx, await linhas(db, ctx.timezone, 'a.patient_id = $2', [p.id]));
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, tratamentos: ts.sort((a, b) => b.ultima.localeCompare(a.ultima)), opcoes: { motivos: MOTIVOS }, regras: REGRAS };
}
export async function registrarMotivo(db: Db, ctx: Ctx, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT a.id, a.protocol, a.type, a.status, p.medical_record FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [b.infusao_id]);
  if (!a) throw notFound('Infusão');
  if (a.type !== 'medicacao' || a.status !== 'realizado') throw new AppError(422, 'INFUSAO_INVALIDA', 'O motivo é de uma infusão realizada');
  const { rows: [r] } = await db.query(`INSERT INTO chemo_dose_reasons (tenant_id, appointment_id, kind, reason, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [ctx.tenantId, a.id, b.tipo, b.motivo, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_dose_reason', entityId: r.id, action: b.tipo, diff: { atendimento: a.protocol, motivo: b.motivo } });
  return doPaciente(db, ctx, { prontuario: a.medical_record });
}
