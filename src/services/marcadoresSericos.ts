/**
 * Marcadores tumorais séricos (ADR-127).
 *  - Curva por marcador: os resultados liberados do laboratório do hospital (analitos CEA, CA125, CA153, CA199, PSA)
 *    e os de laboratório externo registrados aqui (inclui AFP). Data = coleta.
 *  - Alertas do último valor: elevação ≥ 25% sobre o anterior com o valor acima da referência; duas altas seguidas de
 *    ≥ 10%; PSA com tempo de duplicação < 10 meses (regressão do logaritmo com ≥ 3 valores em 12 meses).
 *  - Ciência do médico com a conduta: tira o alerta até o próximo resultado. O resultado externo errado é invalidado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const MARCADORES = {
  CEA: { nome: 'CEA', unidade: 'ng/mL', ref: 5 }, CA125: { nome: 'CA 125', unidade: 'U/mL', ref: 35 }, CA153: { nome: 'CA 15-3', unidade: 'U/mL', ref: 31 },
  CA199: { nome: 'CA 19-9', unidade: 'U/mL', ref: 37 }, PSA: { nome: 'PSA total', unidade: 'ng/mL', ref: 4 }, AFP: { nome: 'Alfafetoproteína', unidade: 'ng/mL', ref: 10 },
} as const;
type Marcador = keyof typeof MARCADORES;
export const CONDUTAS = { manter_seguimento: 'Manter o seguimento', repetir_exame: 'Repetir o exame', solicitar_imagem: 'Solicitar exame de imagem',
  rever_tratamento: 'Rever o tratamento', encaminhar: 'Encaminhar' } as const;
const marcador = z.enum(Object.keys(MARCADORES) as [Marcador]);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const externoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40), marcador, valor: z.number().min(0).max(10_000_000), data_coleta: data,
  laboratorio: z.string().trim().min(2).max(120), observacao: z.string().trim().max(500).optional(),
}).strict();
export const invalidarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const cienciaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40), marcador, medico_id: z.string().uuid(),
  conduta: z.enum(Object.keys(CONDUTAS) as [keyof typeof CONDUTAS]), observacao: z.string().trim().max(1000).optional(),
}).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

type Valor = { data: string; valor: number; origem: string; id: string | null; acima: boolean };
const pct = (a: number, b: number) => Math.round((100 * (b - a)) / a);
const br = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

/** Tempo de duplicação (meses) pela regressão de ln(valor) × dias; null se não sobe ou faltam pontos. */
export function tempoDuplicacao(vals: { data: string; valor: number }[]) {
  if (!vals.length) return null;
  const fim = Date.parse(vals.at(-1)!.data);
  const pts = vals.filter((v) => v.valor > 0 && fim - Date.parse(v.data) <= 365 * 86_400_000).map((v) => [(Date.parse(v.data) - fim) / 86_400_000, Math.log(v.valor)]);
  if (pts.length < 3) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const den = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  if (!den) return null;
  const k = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / den;
  return k > 0 ? Math.round((Math.LN2 / k / 30.4375) * 10) / 10 : null;
}

/** Alertas do último valor da série (ordenada por data). */
export function analisar(m: Marcador, vals: { data: string; valor: number }[], ref: number) {
  const alertas: string[] = [];
  const n = vals.length, u = vals[n - 1], a = vals[n - 2], b = vals[n - 3];
  if (u && a && a.valor > 0 && u.valor > ref && u.valor >= a.valor * 1.25) alertas.push(`Elevação de ${pct(a.valor, u.valor)}% (de ${br(a.valor)} para ${br(u.valor)}), acima da referência`);
  else if (u && a && b && b.valor > 0 && a.valor >= b.valor * 1.1 && u.valor >= a.valor * 1.1) alertas.push(`Duas altas seguidas (${br(b.valor)} → ${br(a.valor)} → ${br(u.valor)})`);
  const dt = m === 'PSA' ? tempoDuplicacao(vals) : null;
  if (dt !== null && dt < 10) alertas.push(`PSA dobrando em ${br(dt)} meses`);
  const nadir = n ? Math.min(...vals.map((v) => v.valor)) : null;
  return { alertas, tempo_duplicacao_meses: dt, nadir, variacao_nadir_pct: u && nadir ? pct(nadir, u.valor) : null };
}

/** Valores de todos os marcadores dos pacientes (laboratório do hospital + externos válidos). */
async function valoresDe(db: Db, ctx: Ctx, patientIds: string[]) {
  const { rows } = await db.query(
    `SELECT o.patient_id, a.code AS marker, r.value, (coalesce(o.collected_at, o.released_at) AT TIME ZONE $2)::date::text AS dia, o.code AS origem, NULL::uuid AS id, NULL::jsonb AS ciencia
       FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
      WHERE o.patient_id = ANY($1) AND o.status = 'liberado' AND a.code = ANY($3)
     UNION ALL
     SELECT s.patient_id, s.marker, s.value, s.collected_on::text, s.lab, s.id, NULL FROM serum_marker_results s
      WHERE s.patient_id = ANY($1) AND s.invalidated_at IS NULL
     UNION ALL
     SELECT r.patient_id, r.marker, NULL, '9999-12-31', NULL, NULL, row_to_json(r)::jsonb || jsonb_build_object('medico', p.name)
       FROM (SELECT DISTINCT ON (patient_id, marker) * FROM serum_marker_reviews WHERE patient_id = ANY($1) ORDER BY patient_id, marker, value_date DESC, reviewed_at DESC) r
       JOIN professionals p ON p.id = r.physician_id
     ORDER BY 4, 5`, [patientIds, ctx.timezone, Object.keys(MARCADORES)]);
  const rv = rows.filter((r: any) => r.ciencia).map((r: any) => r.ciencia);
  const out = new Map<string, Map<Marcador, { valores: Valor[]; ciencia: any }>>();
  for (const r of rows) {
    if (r.ciencia) continue;
    const m = r.marker as Marcador;
    if (!out.has(r.patient_id)) out.set(r.patient_id, new Map());
    const pm = out.get(r.patient_id)!;
    if (!pm.has(m)) pm.set(m, { valores: [], ciencia: null });
    pm.get(m)!.valores.push({ data: r.dia, valor: Number(r.value), origem: r.origem, id: r.id, acima: Number(r.value) > MARCADORES[m].ref });
  }
  for (const r of rv) out.get(r.patient_id)?.get(r.marker as Marcador) && (out.get(r.patient_id)!.get(r.marker as Marcador)!.ciencia = r);
  return out;
}
function series(pm: Map<Marcador, { valores: Valor[]; ciencia: any }> | undefined) {
  return [...(pm ?? new Map<Marcador, { valores: Valor[]; ciencia: any }>()).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, s]) => {
    const an = analisar(m, s.valores, MARCADORES[m].ref), u = s.valores.at(-1)!;
    const c = s.ciencia;
    const ciente = !!c && c.value_date >= u.data;
    return {
      marcador: m, nome: MARCADORES[m].nome, unidade: MARCADORES[m].unidade, referencia: MARCADORES[m].ref, valores: s.valores,
      ultimo: { data: u.data, valor: u.valor, acima: u.acima }, ...an, pendente: an.alertas.length > 0 && !ciente,
      ciencia: c ? { data_valor: c.value_date as string, medico: c.medico as string, conduta: c.conduct as string, conduta_nome: CONDUTAS[c.conduct as keyof typeof CONDUTAS],
        observacao: c.notes as string | null, em: c.reviewed_at as Date, por: c.reviewed_by as string } : null,
    };
  });
}

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${prontuario} não encontrado`);
  return p;
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, series: series((await valoresDe(db, ctx, [p.id])).get(p.id)) };
}

export async function registrarExterno(db: Db, ctx: Ctx, b: z.infer<typeof externoSchema>) {
  const p = await paciente(db, b.prontuario);
  if (b.data_coleta > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A coleta não pode ser futura');
  const { rows: [r] } = await db.query(
    `INSERT INTO serum_marker_results (tenant_id, patient_id, marker, value, collected_on, lab, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, p.id, b.marcador, b.valor, b.data_coleta, b.laboratorio, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'serum_marker_result', entityId: r.id, action: 'registro', diff: { marcador: b.marcador, valor: b.valor, data: b.data_coleta, laboratorio: b.laboratorio } });
  return doPaciente(db, ctx, { prontuario: b.prontuario });
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof invalidarSchema>) {
  const { rows: [x] } = await db.query(`SELECT s.invalidated_at, p.medical_record FROM serum_marker_results s JOIN patients p ON p.id = s.patient_id WHERE s.id = $1 FOR UPDATE OF s`, [id]);
  if (!x) throw notFound('Resultado');
  if (x.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O resultado já foi invalidado');
  await db.query(`UPDATE serum_marker_results SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'serum_marker_result', entityId: id, action: 'invalidacao', reason: b.motivo });
  return doPaciente(db, ctx, { prontuario: x.medical_record });
}

export async function registrarCiencia(db: Db, ctx: Ctx, b: z.infer<typeof cienciaSchema>) {
  const p = await paciente(db, b.prontuario);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'A ciência é registrada por um médico ativo');
  const s = series((await valoresDe(db, ctx, [p.id])).get(p.id)).find((x) => x.marcador === b.marcador);
  if (!s) throw new AppError(422, 'SEM_RESULTADO', `Sem resultado de ${MARCADORES[b.marcador].nome} para este paciente`);
  if (s.ciencia && s.ciencia.data_valor >= s.ultimo.data) throw new AppError(409, 'JA_CIENTE', `A ciência do resultado de ${s.ultimo.data.split('-').reverse().join('/')} já foi registrada`);
  const { rows: [r] } = await db.query(
    `INSERT INTO serum_marker_reviews (tenant_id, patient_id, marker, value_date, value, alerts, physician_id, conduct, notes, reviewed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, p.id, b.marcador, s.ultimo.data, s.ultimo.valor, s.alertas, b.medico_id, b.conduta, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'serum_marker_review', entityId: r.id, action: 'ciencia', diff: { marcador: b.marcador, valor: s.ultimo.valor, conduta: b.conduta, alertas: s.alertas } });
  return doPaciente(db, ctx, { prontuario: b.prontuario });
}

/** Painel: alertas sem ciência dos pacientes com resultado nos últimos 180 dias; resultados externos recentes. */
export async function painel(db: Db, ctx: Ctx) {
  const { rows: ps } = await db.query(
    `SELECT DISTINCT o.patient_id AS id FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
      WHERE o.status = 'liberado' AND a.code = ANY($1) AND coalesce(o.collected_at, o.released_at) > now() - interval '180 days'
     UNION SELECT patient_id FROM serum_marker_results WHERE invalidated_at IS NULL AND collected_on > ${HOJE_SQL} - 180 LIMIT 2000`, [Object.keys(MARCADORES)]);
  const ids = ps.map((r: any) => r.id as string);
  const vs = ids.length ? await valoresDe(db, ctx, ids) : new Map();
  const { rows: nomes } = ids.length ? await db.query(`SELECT id, name, medical_record FROM patients WHERE id = ANY($1)`, [ids]) : { rows: [] as any[] };
  const pendentes = nomes.flatMap((p: any) => series(vs.get(p.id)).filter((s) => s.pendente).map((s) => ({
    paciente: { nome: p.name as string, prontuario: p.medical_record as string }, marcador: s.marcador, nome: s.nome, unidade: s.unidade,
    ultimo: s.ultimo, alertas: s.alertas, tempo_duplicacao_meses: s.tempo_duplicacao_meses })))
    .sort((a, b) => b.ultimo.data.localeCompare(a.ultimo.data));
  const { rows: ext } = await db.query(
    `SELECT s.*, p.name AS paciente, p.medical_record FROM serum_marker_results s JOIN patients p ON p.id = s.patient_id
      WHERE s.recorded_at > now() - interval '30 days' ORDER BY s.recorded_at DESC LIMIT 100`);
  return {
    contagem: { pacientes_acompanhados: ids.length, alertas_pendentes: pendentes.length },
    pendentes,
    externos_30_dias: ext.map((s: any) => ({ id: s.id as string, paciente: { nome: s.paciente as string, prontuario: s.medical_record as string }, marcador: s.marker as string,
      valor: Number(s.value), data: s.collected_on as string, laboratorio: s.lab as string, registrado: { em: s.recorded_at as Date, por: s.recorded_by as string },
      invalidacao: s.invalidated_at ? { motivo: s.invalidate_reason as string } : null })),
  };
}

/** Prontuário: alertas sem ciência. */
export async function doProntuario(db: Db, ctx: Ctx, patientId: string) {
  const ss = series((await valoresDe(db, ctx, [patientId])).get(patientId)).filter((s) => s.pendente);
  return ss.length ? ss.map((s) => ({ marcador: s.marcador, nome: s.nome, ultimo: s.ultimo, alertas: s.alertas })) : null;
}
