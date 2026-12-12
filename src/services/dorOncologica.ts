/**
 * Controle da dor oncológica (ADR-116).
 *  - Plano analgésico (médico ativo): tipo de dor, analgésicos de horário (droga, dose, intervalo), resgate, adjuvante,
 *    laxante e antiemético, e a meta de dor (padrão ≤ 3). O degrau da escada da OMS vem das drogas (1 não opioide,
 *    2 opioide fraco, 3 opioide forte) e a dose diária é somada em equivalente de morfina oral (MME, fatores do CDC 2022;
 *    fentanil transdérmico: mcg/h × 2,4).
 *    Regras: opioide de horário pede laxante (ou o motivo de não usar); opioide fraco e forte juntos, não.
 *    Avisos: resgate fora de 10 a 20% da dose diária, dor neuropática sem adjuvante, MME ≥ 200.
 *    Um plano ativo por paciente; o novo substitui o anterior (o plano não muda).
 *  - Reavaliação (enfermeiro ou médico): dor de 0 a 10, resgates nas últimas 24 h, efeitos adversos e o local.
 *    Alertas: dor acima da meta, 3 ou mais resgates (rever a dose fixa), depressão respiratória. Próxima reavaliação:
 *    24 h com dor acima da meta, 72 h nos demais.
 *  - Conversão equianalgésica entre opioides com redução por tolerância cruzada incompleta (padrão 25%) e o resgate.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const r1 = (n: number) => Math.round(n * 10) / 10;

/** degrau da OMS e fator para MME (mg de morfina oral por mg da droga; o fentanil é por mcg/h). */
export const DROGAS = {
  paracetamol: { nome: 'Paracetamol', degrau: 1, mme: 0, unidade: 'mg' },
  dipirona: { nome: 'Dipirona', degrau: 1, mme: 0, unidade: 'mg' },
  aine: { nome: 'Anti-inflamatório (AINE)', degrau: 1, mme: 0, unidade: 'mg' },
  codeina_oral: { nome: 'Codeína oral', degrau: 2, mme: 0.15, unidade: 'mg' },
  tramadol_oral: { nome: 'Tramadol oral', degrau: 2, mme: 0.2, unidade: 'mg' },
  morfina_oral: { nome: 'Morfina oral', degrau: 3, mme: 1, unidade: 'mg' },
  morfina_parenteral: { nome: 'Morfina EV/SC', degrau: 3, mme: 3, unidade: 'mg' },
  oxicodona_oral: { nome: 'Oxicodona oral', degrau: 3, mme: 1.5, unidade: 'mg' },
  hidromorfona_oral: { nome: 'Hidromorfona oral', degrau: 3, mme: 5, unidade: 'mg' },
  fentanil_transdermico: { nome: 'Fentanil transdérmico', degrau: 3, mme: 2.4, unidade: 'mcg/h' },
} as const;
type Droga = keyof typeof DROGAS;
const opioide = (d: Droga) => DROGAS[d].degrau >= 2;
export const TIPOS_DOR = { nociceptiva_somatica: 'Nociceptiva somática', nociceptiva_visceral: 'Nociceptiva visceral', neuropatica: 'Neuropática', mista: 'Mista', incidental: 'Incidental' } as const;
export const EFEITOS = { constipacao: 'Constipação', nausea: 'Náusea', sonolencia: 'Sonolência', confusao: 'Confusão', mioclonia: 'Mioclonia', prurido: 'Prurido',
  retencao_urinaria: 'Retenção urinária', depressao_respiratoria: 'Depressão respiratória' } as const;

/** MME por dia de um item: dose × tomadas/dia × fator; fentanil: mcg/h × 2,4. */
export function mmeDia(droga: Droga, dose: number, intervaloH: number) {
  const d = DROGAS[droga];
  if (droga === 'fentanil_transdermico') return r1(dose * d.mme);
  return r1(dose * (24 / intervaloH) * d.mme);
}

const item = z.object({ droga: z.enum(k(DROGAS)), dose: z.number().positive().max(5000), intervalo_h: z.number().int().min(1).max(168) }).strict();
export const planoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  tipo_dor: z.enum(k(TIPOS_DOR)),
  horario: z.array(item).min(1).max(6),
  resgate: z.object({ droga: z.enum(k(DROGAS)), dose: z.number().positive().max(5000) }).strict().optional(),
  adjuvante: z.string().trim().min(3).max(300).optional(),
  laxante: z.string().trim().min(3).max(120).optional(),
  sem_laxante_motivo: z.string().trim().min(3).max(300).optional(),
  antiemetico: z.string().trim().min(3).max(120).optional(),
  meta: z.number().int().min(0).max(6).default(3),
  medico_id: z.string().uuid(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const encerrarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const avaliacaoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  dor: z.number().int().min(0).max(10),
  resgates_24h: z.number().int().min(0).max(24).default(0),
  efeitos: z.array(z.enum(k(EFEITOS))).max(8).default([]),
  local: z.string().trim().min(2).max(120).optional(),
  profissional_id: z.string().uuid(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const conversaoSchema = z.object({
  de: z.enum(k(DROGAS)), dose: z.coerce.number().positive().max(5000), intervalo_h: z.coerce.number().int().min(1).max(168).default(24),
  para: z.enum(k(DROGAS)), intervalo_para_h: z.coerce.number().int().min(1).max(168).optional(), reducao: z.coerce.number().int().min(0).max(50).default(25),
});
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

/** Conversão equianalgésica: MME/dia da droga atual, menos a redução, na droga nova; resgate de 10 a 15% da dose diária. */
export function converter(q: z.infer<typeof conversaoSchema>) {
  if (!opioide(q.de) || !opioide(q.para)) throw new AppError(422, 'NAO_OPIOIDE', 'A conversão é entre opioides');
  const mme = mmeDia(q.de, q.dose, q.intervalo_h);
  const alvoMme = mme * (1 - q.reducao / 100);
  if (q.para === 'fentanil_transdermico') {
    const mcgh = r1(alvoMme / DROGAS.fentanil_transdermico.mme);
    return { mme_dia: mme, reducao_pct: q.reducao, droga: DROGAS[q.para].nome, dose_dia: null, mcg_h: mcgh, intervalo_h: 72, por_tomada: mcgh,
      resgate: { droga: 'Morfina oral', min: r1(alvoMme * 0.1), max: r1(alvoMme * 0.15) } };
  }
  const doseDia = r1(alvoMme / DROGAS[q.para].mme);
  const iv = q.intervalo_para_h ?? 12;
  return { mme_dia: mme, reducao_pct: q.reducao, droga: DROGAS[q.para].nome, dose_dia: doseDia, mcg_h: null, intervalo_h: iv, por_tomada: r1(doseDia / (24 / iv)),
    resgate: { droga: DROGAS[q.para].nome, min: r1(doseDia * 0.1), max: r1(doseDia * 0.15) } };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `dor_${ano}`]);
  return `DOR-${ano}-${String(c.value).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- consultar

const P_SQL = `SELECT pl.*, p.name AS paciente, p.medical_record, m.name AS medico FROM pain_plans pl JOIN patients p ON p.id = pl.patient_id JOIN professionals m ON m.id = pl.prescriber_id`;
const A_SQL = `SELECT a.*, pr.name AS profissional FROM pain_assessments a JOIN professionals pr ON pr.id = a.professional_id`;

function avisosDoPlano(b: { tipo_dor: string; horario: z.infer<typeof item>[]; resgate?: { droga: Droga; dose: number } | null; adjuvante?: string | null }, mme: number) {
  const av: string[] = [];
  if (mme >= 200) av.push(`Dose alta: ${mme} mg/dia em morfina oral`);
  if (['neuropatica', 'mista'].includes(b.tipo_dor) && !b.adjuvante) av.push('Dor neuropática sem adjuvante (gabapentinoide ou antidepressivo)');
  if (b.resgate && opioide(b.resgate.droga) && mme > 0) {
    const r = mmeDia(b.resgate.droga, b.resgate.dose, 24);
    if (r < mme * 0.1 || r > mme * 0.2) av.push(`Resgate de ${r} mg em morfina oral: o usual é 10 a 20% da dose diária (${r1(mme * 0.1)} a ${r1(mme * 0.2)} mg)`);
  }
  if (b.horario.some((h) => opioide(h.droga)) && !b.resgate) av.push('Opioide de horário sem resgate prescrito');
  return av;
}

function planoView(pl: any) {
  const horario = pl.regular as z.infer<typeof item>[];
  return {
    id: pl.id as string, codigo: pl.code as string, situacao: pl.status as string,
    paciente: { id: pl.patient_id as string, nome: pl.paciente as string, prontuario: pl.medical_record as string },
    tipo_dor: pl.pain_type as keyof typeof TIPOS_DOR, degrau: pl.step as number,
    horario: horario.map((h) => ({ ...h, nome: DROGAS[h.droga].nome, unidade: DROGAS[h.droga].unidade, mme_dia: mmeDia(h.droga, h.dose, h.intervalo_h) })),
    resgate: pl.rescue ? { ...pl.rescue, nome: DROGAS[pl.rescue.droga as Droga].nome } : null,
    adjuvante: pl.adjuvants as string | null, laxante: pl.laxative as string | null, sem_laxante_motivo: pl.no_laxative_reason as string | null,
    antiemetico: pl.antiemetic as string | null, mme_dia: Number(pl.mme_day), meta: pl.goal as number, medico: pl.medico as string, observacao: pl.notes as string | null,
    inicio: { em: pl.started_at as Date, por: pl.started_by as string }, fim: pl.ended_at ? { em: pl.ended_at as Date, motivo: pl.end_reason as string } : null,
    avisos: avisosDoPlano({ tipo_dor: pl.pain_type, horario, resgate: pl.rescue, adjuvante: pl.adjuvants }, Number(pl.mme_day)),
  };
}

function alertasDaAvaliacao(a: any, meta: number) {
  const al: string[] = [];
  if (a.score > meta) al.push(`Dor não controlada (${a.score}/10, meta ≤ ${meta})`);
  if (a.rescues_24h >= 3) al.push(`${a.rescues_24h} resgates em 24 h: rever a dose de horário`);
  if ((a.side_effects as string[]).includes('depressao_respiratoria')) al.push('Depressão respiratória: avaliar naloxona e reduzir o opioide');
  return al;
}
function avView(a: any, meta = 3) {
  return {
    id: a.id as string, dor: a.score as number, resgates_24h: a.rescues_24h as number, efeitos: a.side_effects as string[], local: a.location as string | null,
    profissional: a.profissional as string, observacao: a.notes as string | null, em: a.assessed_at as Date, plano: a.plan_id as string | null,
    alertas: alertasDaAvaliacao(a, meta), proxima: new Date(new Date(a.assessed_at).getTime() + (a.score > meta ? 24 : 72) * 3_600_000),
  };
}

/** Resumo para o prontuário: plano ativo, última dor e alertas. */
export async function dorDoPaciente(db: Db, patientId: string) {
  const [{ rows: [pl] }, { rows: [a] }] = await Promise.all([
    db.query(`${P_SQL} WHERE pl.patient_id = $1 AND pl.status = 'ativo'`, [patientId]),
    db.query(`${A_SQL} WHERE a.patient_id = $1 ORDER BY a.assessed_at DESC LIMIT 1`, [patientId]),
  ]);
  if (!pl && !a) return null;
  const meta = pl?.goal ?? 3, ult = a ? avView(a, meta) : null;
  return { plano: pl ? { codigo: pl.code as string, degrau: pl.step as number, mme_dia: Number(pl.mme_day), meta } : null,
    ultima: ult ? { dor: ult.dor, em: ult.em } : null, alertas: ult?.alertas ?? [] };
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const [{ rows: pls }, { rows: as }] = await Promise.all([
    db.query(`${P_SQL} WHERE pl.patient_id = $1 ORDER BY pl.started_at DESC`, [p.id]),
    db.query(`${A_SQL} WHERE a.patient_id = $1 ORDER BY a.assessed_at DESC LIMIT 100`, [p.id]),
  ]);
  const planos = pls.map(planoView), ativo = planos.find((x) => x.situacao === 'ativo') ?? null;
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, plano: ativo,
    avaliacoes: as.map((a: any) => avView(a, pls.find((x: any) => x.id === a.plan_id)?.goal ?? ativo?.meta ?? 3)), planos_anteriores: planos.filter((x) => x.situacao !== 'ativo') };
}

export async function fila(db: Db) {
  const { rows: pls } = await db.query(`${P_SQL} WHERE pl.status = 'ativo' ORDER BY pl.started_at`);
  const ids = pls.map((x: any) => x.patient_id);
  const { rows: as } = ids.length ? await db.query(`SELECT DISTINCT ON (a.patient_id) a.*, pr.name AS profissional FROM pain_assessments a
    JOIN professionals pr ON pr.id = a.professional_id WHERE a.patient_id = ANY($1::uuid[]) ORDER BY a.patient_id, a.assessed_at DESC`, [ids]) : { rows: [] as any[] };
  const agora = new Date();
  const lista = pls.map((pl: any) => {
    const plano = planoView(pl), a = as.find((x: any) => x.patient_id === pl.patient_id);
    const ult = a ? avView(a, plano.meta) : null;
    const proxima = ult ? ult.proxima : new Date(new Date(pl.started_at).getTime() + 24 * 3_600_000);
    return { plano, ultima: ult, proxima, atrasada: proxima < agora, alertas: ult?.alertas ?? [] };
  });
  lista.sort((a: any, b: any) => (b.alertas.length > 0 ? 1 : 0) - (a.alertas.length > 0 ? 1 : 0) || Number(b.atrasada) - Number(a.atrasada) || +a.proxima - +b.proxima);
  const { rows: [i] } = await db.query(
    `WITH ult AS (SELECT DISTINCT ON (a.patient_id) a.patient_id, a.score, coalesce(pl.goal, 3) AS goal FROM pain_assessments a LEFT JOIN pain_plans pl ON pl.id = a.plan_id
                  WHERE a.assessed_at > now() - interval '30 days' ORDER BY a.patient_id, a.assessed_at DESC)
     SELECT (SELECT count(*) FROM pain_assessments WHERE assessed_at > now() - interval '30 days')::int AS avaliacoes,
            (SELECT count(*) FROM ult)::int AS pacientes, (SELECT count(*) FROM ult WHERE score <= goal)::int AS controlados,
            (SELECT count(*) FROM pain_plans WHERE status = 'ativo' AND step >= 2)::int AS com_opioide,
            (SELECT count(*) FROM pain_plans WHERE status = 'ativo' AND step >= 2 AND laxative IS NOT NULL)::int AS com_laxante`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return { pacientes: lista, contagem: { planos_ativos: lista.length, com_alerta: lista.filter((x) => x.alertas.length).length, atrasados: lista.filter((x) => x.atrasada).length },
    indicadores: { avaliacoes_30d: i.avaliacoes as number, dor_controlada_pct: pct(i.controlados, i.pacientes), opioide_com_laxante_pct: pct(i.com_laxante, i.com_opioide) } };
}

// ---------------------------------------------------------------- registrar

export async function prescrever(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'O plano analgésico é prescrito por um médico ativo');
  const degraus = b.horario.map((h) => DROGAS[h.droga].degrau);
  if (degraus.includes(2) && degraus.includes(3)) throw new AppError(422, 'OPIOIDES_DUPLOS', 'Não associe opioide fraco e forte de horário: use o forte');
  const temOpioide = degraus.some((d) => d >= 2);
  if (temOpioide && !b.laxante && !b.sem_laxante_motivo) throw new AppError(422, 'SEM_LAXANTE', 'Opioide de horário pede laxante (ou o motivo de não usar)');
  if (b.horario.some((h) => h.droga === 'fentanil_transdermico' && h.intervalo_h !== 72)) throw new AppError(422, 'INTERVALO', 'Fentanil transdérmico: troca a cada 72 h');
  const mme = r1(b.horario.reduce((s, h) => s + mmeDia(h.droga, h.dose, h.intervalo_h), 0));
  const { rows: [atual] } = await db.query(`SELECT id, code FROM pain_plans WHERE patient_id = $1 AND status = 'ativo' FOR UPDATE`, [p.id]);
  const code = await codigo(db, ctx);
  if (atual) await db.query(`UPDATE pain_plans SET status = 'substituido', ended_at = now(), end_reason = $2 WHERE id = $1`, [atual.id, `Substituído pelo plano ${code}`]);
  const { rows: [pl] } = await db.query(
    `INSERT INTO pain_plans (tenant_id, code, patient_id, pain_type, step, regular, rescue, adjuvants, laxative, no_laxative_reason, antiemetic, mme_day, goal, prescriber_id, notes, started_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ctx.tenantId, code, p.id, b.tipo_dor, Math.max(...degraus), JSON.stringify(b.horario), b.resgate ? JSON.stringify(b.resgate) : null, b.adjuvante ?? null,
     b.laxante ?? null, b.laxante ? null : (b.sem_laxante_motivo ?? null), b.antiemetico ?? null, mme, b.meta, b.medico_id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'pain_plan', entityId: pl.id, action: 'prescricao', newStatus: 'ativo',
    diff: { codigo: code, degrau: Math.max(...degraus), mme_dia: mme, substitui: atual?.code ?? null } });
  const { rows: [novo] } = await db.query(`${P_SQL} WHERE pl.id = $1`, [pl.id]);
  return { ...planoView(novo), substituiu: atual?.code ?? null };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [pl] } = await db.query(`SELECT * FROM pain_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!pl) throw notFound('Plano');
  if (pl.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano não está ativo');
  await db.query(`UPDATE pain_plans SET status = 'encerrado', ended_at = now(), end_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'pain_plan', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  const { rows: [x] } = await db.query(`${P_SQL} WHERE pl.id = $1`, [id]);
  return planoView(x);
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['enfermeiro', 'medico'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A reavaliação é de um enfermeiro ou médico ativo');
  const { rows: [pl] } = await db.query(`SELECT id, goal FROM pain_plans WHERE patient_id = $1 AND status = 'ativo'`, [p.id]);
  const { rows: [a] } = await db.query(
    `INSERT INTO pain_assessments (tenant_id, patient_id, plan_id, score, rescues_24h, side_effects, location, professional_id, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, p.id, pl?.id ?? null, b.dor, b.resgates_24h, [...new Set(b.efeitos)], b.local ?? null, b.profissional_id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'pain_plan', entityId: pl?.id ?? p.id, action: 'reavaliacao', diff: { avaliacao: a.id, dor: b.dor, resgates: b.resgates_24h, efeitos: b.efeitos } });
  const { rows: [x] } = await db.query(`${A_SQL} WHERE a.id = $1`, [a.id]);
  return avView(x, pl?.goal ?? 3);
}
