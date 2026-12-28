/**
 * Síndrome de lise tumoral: risco e profilaxia (ADR-134).
 *  - Risco pela doença e pela carga tumoral (Cairo-Coiffier 2010, simplificado):
 *    Burkitt e LLA: alto com LDH ≥ 2 × LSN ou leucócitos ≥ 100.000, senão intermediário; LMA: alto com leucócitos
 *    ≥ 100.000, intermediário com ≥ 25.000 ou LDH ≥ 2 × LSN; linfoma agressivo com LDH > LSN: alto com massa
 *    volumosa, senão intermediário; LLC com leucócitos ≥ 50.000: intermediário; tumor sólido volumoso com LDH > LSN:
 *    intermediário; o resto, baixo. Intermediário com disfunção renal sobe para alto; SLT laboratorial é alto.
 *  - SLT laboratorial (Cairo-Bishop): ≥ 2 de ácido úrico ≥ 8, potássio ≥ 6, fósforo ≥ 4,5 e cálcio ≤ 7 mg/dL; clínica
 *    com creatinina ≥ 1,5 × o limite.
 *  - Profilaxia recomendada: baixo, hidratação e monitoramento; intermediário, alopurinol (ou febuxostate); alto,
 *    rasburicase (alopurinol na deficiência de G6PD, em que a rasburicase é contraindicada).
 *  - O plano é registrado uma vez; sem o agente recomendado, com motivo.
 *  - Na prescrição de QT: 1º ciclo de esquema hematológico sem avaliação (30 dias); risco intermediário ou alto sem
 *    plano; SLT laboratorial; o plano registrado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const HEMATO = /rituximab|citarabin|venetoclax|daunorrubicin|idarrubicin|vincristin|obinutuzumab|fludarabin|bendamustin/i;
export const DOENCAS = { tumor_solido: 'Tumor sólido', mieloma: 'Mieloma', lmc: 'LMC', linfoma_indolente: 'Linfoma indolente', llc: 'LLC',
  linfoma_agressivo: 'Linfoma agressivo (DLBCL, manto, T)', lma: 'LMA', lla: 'LLA', burkitt: 'Linfoma de Burkitt' } as const;
export const RISCOS = { baixo: 'Baixo', intermediario: 'Intermediário', alto: 'Alto' } as const;
export const MEDIDAS = { hidratacao: 'Hidratação venosa', alopurinol: 'Alopurinol', rasburicase: 'Rasburicase', febuxostate: 'Febuxostate', monitoramento: 'Eletrólitos a cada 8 a 24 h' } as const;
export const CRITERIOS = { acido_urico: 'Ácido úrico ≥ 8', potassio: 'Potássio ≥ 6', fosforo: 'Fósforo ≥ 4,5', calcio: 'Cálcio ≤ 7' } as const;

export const avaliacaoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data: data,
  doenca: z.enum(Object.keys(DOENCAS) as [keyof typeof DOENCAS]),
  massa_volumosa: z.boolean(),
  ldh_vezes_lsn: z.number().min(0.1).max(50),
  leucocitos: z.number().int().min(100).max(1_000_000),
  creatinina: z.number().min(0.1).max(20),
  creatinina_lsn: z.number().min(0.5).max(2).default(1.2),
  acido_urico: z.number().min(0.5).max(40),
  potassio: z.number().min(1).max(12),
  fosforo: z.number().min(0.5).max(20),
  calcio: z.number().min(3).max(20),
  disfuncao_renal: z.boolean(),
  deficiencia_g6pd: z.boolean().default(false),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const planoSchema = z.object({
  medidas: z.array(z.enum(Object.keys(MEDIDAS) as [keyof typeof MEDIDAS])).min(1).max(5),
  motivo: z.string().trim().min(5).max(500).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

type Entrada = { doenca: keyof typeof DOENCAS; massa_volumosa: boolean; ldh_vezes_lsn: number; leucocitos: number; creatinina: number; creatinina_lsn: number;
  acido_urico: number; potassio: number; fosforo: number; calcio: number; disfuncao_renal: boolean; deficiencia_g6pd: boolean };
/** Risco, critérios de Cairo-Bishop e a profilaxia recomendada. */
export function avaliarRisco(x: Entrada) {
  const criterios: (keyof typeof CRITERIOS)[] = [];
  if (x.acido_urico >= 8) criterios.push('acido_urico');
  if (x.potassio >= 6) criterios.push('potassio');
  if (x.fosforo >= 4.5) criterios.push('fosforo');
  if (x.calcio <= 7) criterios.push('calcio');
  const laboratorial = criterios.length >= 2, clinica = laboratorial && x.creatinina >= 1.5 * x.creatinina_lsn;
  let risco: keyof typeof RISCOS;
  switch (x.doenca) {
    case 'burkitt': case 'lla': risco = x.ldh_vezes_lsn >= 2 || x.leucocitos >= 100_000 ? 'alto' : 'intermediario'; break;
    case 'lma': risco = x.leucocitos >= 100_000 ? 'alto' : x.leucocitos >= 25_000 || x.ldh_vezes_lsn >= 2 ? 'intermediario' : 'baixo'; break;
    case 'linfoma_agressivo': risco = x.ldh_vezes_lsn > 1 ? (x.massa_volumosa ? 'alto' : 'intermediario') : 'baixo'; break;
    case 'llc': risco = x.leucocitos >= 50_000 ? 'intermediario' : 'baixo'; break;
    case 'tumor_solido': risco = x.massa_volumosa && x.ldh_vezes_lsn > 1 ? 'intermediario' : 'baixo'; break;
    default: risco = 'baixo';
  }
  if ((risco === 'intermediario' && x.disfuncao_renal) || laboratorial) risco = 'alto';
  const recomendada: 'hidratacao' | 'alopurinol' | 'rasburicase' = risco === 'baixo' ? 'hidratacao' : risco === 'intermediario' || x.deficiencia_g6pd ? 'alopurinol' : 'rasburicase';
  return { criterios, laboratorial, clinica, risco, recomendada };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `lise_${ano}`]);
  return `SLT-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => {
  const alertas: string[] = [];
  if (!a.invalidated_at) {
    if (a.clinical_tls) alertas.push('SLT clínica (Cairo-Bishop): tratar e avaliar nefrologia');
    else if (a.lab_tls) alertas.push('SLT laboratorial (Cairo-Bishop): tratar antes de seguir');
    if (a.risk !== 'baixo' && !a.decided_at) alertas.push(`Risco ${RISCOS[a.risk as keyof typeof RISCOS].toLowerCase()} de lise tumoral: registrar o plano de profilaxia`);
  }
  return {
    id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
    data: a.assessed_on as string, doenca: a.disease as string, doenca_nome: DOENCAS[a.disease as keyof typeof DOENCAS], massa_volumosa: a.bulky as boolean,
    ldh_vezes_lsn: Number(a.ldh_ratio), leucocitos: a.wbc as number, creatinina: Number(a.creatinine), acido_urico: Number(a.uric_acid), potassio: Number(a.potassium),
    fosforo: Number(a.phosphorus), calcio: Number(a.calcium), disfuncao_renal: a.renal_impairment as boolean, deficiencia_g6pd: a.g6pd_deficiency as boolean,
    criterios: (a.lab_criteria as string[]).map((c) => CRITERIOS[c as keyof typeof CRITERIOS]), slt_laboratorial: a.lab_tls as boolean, slt_clinica: a.clinical_tls as boolean,
    risco: a.risk as string, risco_nome: RISCOS[a.risk as keyof typeof RISCOS], recomendada: a.recommended as string, recomendada_nome: MEDIDAS[a.recommended as keyof typeof MEDIDAS],
    observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
    plano: a.decided_at ? { medidas: a.plan as string[], medidas_nomes: (a.plan as string[]).map((m) => MEDIDAS[m as keyof typeof MEDIDAS]), motivo: a.decision_reason as string | null,
      em: a.decided_at as Date, por: a.decided_by as string } : null,
    alertas,
    invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
  };
};
const SQL = `SELECT t.*, p.name AS paciente, p.medical_record FROM tls_assessments t JOIN patients p ON p.id = t.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!a) throw notFound('Avaliação de lise tumoral');
  return view(a);
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da avaliação não pode ser futura');
  const r = avaliarRisco(b);
  const cod = await codigo(db, ctx);
  const { rows: [x] } = await db.query(
    `INSERT INTO tls_assessments (tenant_id, code, patient_id, assessed_on, disease, bulky, ldh_ratio, wbc, creatinine, creatinine_uln, uric_acid, potassium, phosphorus,
       calcium, renal_impairment, g6pd_deficiency, lab_criteria, lab_tls, clinical_tls, risk, recommended, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.data, b.doenca, b.massa_volumosa, b.ldh_vezes_lsn, b.leucocitos, b.creatinina, b.creatinina_lsn, b.acido_urico, b.potassio, b.fosforo,
     b.calcio, b.disfuncao_renal, b.deficiencia_g6pd, r.criterios, r.laboratorial, r.clinica, r.risco, r.recomendada, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'tls_assessment', entityId: x.id, action: 'avaliacao', newStatus: r.risco, diff: { codigo: cod, criterios: r.criterios, recomendada: r.recomendada } });
  return ver(db, x.id);
}

export async function planejar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof planoSchema>) {
  const { rows: [a] } = await db.query(`SELECT recommended, g6pd_deficiency, decided_at, invalidated_at FROM tls_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de lise tumoral');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADA', 'A avaliação foi invalidada');
  if (a.decided_at) throw new AppError(409, 'JA_PLANEJADA', 'O plano de profilaxia já foi registrado');
  const medidas = Object.keys(MEDIDAS).filter((m) => b.medidas.includes(m as keyof typeof MEDIDAS));
  if (a.g6pd_deficiency && medidas.includes('rasburicase')) throw new AppError(422, 'RASBURICASE_CONTRAINDICADA', 'Rasburicase é contraindicada na deficiência de G6PD');
  const cobre = medidas.includes(a.recommended) || (a.recommended === 'alopurinol' && medidas.includes('febuxostate'));
  if (!cobre && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', `O recomendado é ${MEDIDAS[a.recommended as keyof typeof MEDIDAS].toLowerCase()}: justifique o plano sem ele`);
  await db.query(`UPDATE tls_assessments SET plan = $2, decision_reason = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [id, medidas, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'tls_assessment', entityId: id, action: 'plano', reason: b.motivo, diff: { medidas } });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM tls_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de lise tumoral');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A avaliação já foi invalidada');
  await db.query(`UPDATE tls_assessments SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'tls_assessment', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE t.patient_id = $1 ORDER BY t.assessed_on DESC, t.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: rows.map(view) };
}

/** Painel: a avaliação válida mais recente de cada paciente (30 dias), com as pendências primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (t.patient_id) t.*, p.name AS paciente, p.medical_record FROM tls_assessments t JOIN patients p ON p.id = t.patient_id
       WHERE t.invalidated_at IS NULL AND t.assessed_on > ${HOJE_SQL} - 30 ORDER BY t.patient_id, t.assessed_on DESC, t.recorded_at DESC) x
      ORDER BY x.lab_tls DESC, (x.risk <> 'baixo' AND x.decided_at IS NULL) DESC, x.assessed_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { avaliados: lista.length, alto: lista.filter((a) => a.risco === 'alto').length, intermediario: lista.filter((a) => a.risco === 'intermediario').length,
      slt_laboratorial: lista.filter((a) => a.slt_laboratorial).length, sem_plano: lista.filter((a) => a.risco !== 'baixo' && !a.plano).length },
    avaliacoes: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[], ciclo: number | null) {
  const { rows: [t] } = await db.query(
    `SELECT code, risk, lab_tls, plan, decided_at FROM tls_assessments
      WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 30 ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  if (!t) return (ciclo ?? 1) <= 1 && drogas.some((d) => HEMATO.test(d)) ? ['Esquema hematológico sem avaliação de risco de lise tumoral nos últimos 30 dias'] : [];
  const alertas: string[] = [];
  if (t.lab_tls) alertas.push(`SLT LABORATORIAL (${t.code}): tratar antes da quimioterapia`);
  if (t.decided_at) alertas.push(`Profilaxia de lise tumoral (${t.code}): ${(t.plan as string[]).map((m) => MEDIDAS[m as keyof typeof MEDIDAS].toLowerCase()).join(', ')}`);
  else if (t.risk !== 'baixo') alertas.push(`Risco ${RISCOS[t.risk as keyof typeof RISCOS].toLowerCase()} de lise tumoral (${t.code}): registrar o plano de profilaxia`);
  return alertas;
}
