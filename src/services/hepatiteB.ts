/**
 * Triagem de hepatite B antes da quimioterapia e da imunossupressão (ADR-133).
 *  - HBsAg, anti-HBc total e anti-HBs (e o HBV-DNA, se feito), com o risco de reativação da terapia: alto (anti-CD20,
 *    transplante), moderado (QT padrão, corticoide prolongado), baixo.
 *  - Categoria: infecção crônica (HBsAg+), resolvida (HBsAg−, anti-HBc+), imune por vacina (só anti-HBs+), suscetível.
 *  - Conduta indicada (ASCO 2020, AASLD): profilaxia antiviral com entecavir ou tenofovir (HBsAg+, ou anti-HBc+ com
 *    risco alto); monitoramento de HBV-DNA e ALT (anti-HBc+ com risco moderado ou baixo); vacinação (suscetível).
 *  - A decisão é registrada uma vez; diferente da indicação, com motivo.
 *  - Na prescrição de QT: anti-CD20 sem triagem nos últimos 12 meses bloqueia; outra QT sem triagem avisa; indicação
 *    sem decisão avisa; a profilaxia e o monitoramento aparecem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const br = (d: string) => d.split('-').reverse().join('/');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const ANTI_CD20 = /rituximab|obinutuzumab|ofatumumab/i;
export const RISCOS = { alto: 'Alto (anti-CD20, transplante)', moderado: 'Moderado (QT padrão, corticoide prolongado)', baixo: 'Baixo' } as const;
export const CATEGORIAS = { infeccao_cronica: 'Infecção crônica (HBsAg reagente)', infeccao_resolvida: 'Infecção resolvida (anti-HBc reagente)',
  imune_vacinal: 'Imune por vacina', suscetivel: 'Suscetível' } as const;
export const CONDUTAS = { profilaxia: 'Profilaxia antiviral', monitoramento: 'Monitoramento de HBV-DNA e ALT', vacinacao: 'Vacinação', nenhuma: 'Nenhuma', recusada: 'Recusada' } as const;
export const ANTIVIRAIS = { entecavir: 'Entecavir 0,5 mg/dia', tenofovir_df: 'Tenofovir (TDF) 300 mg/dia', tenofovir_af: 'Tenofovir alafenamida 25 mg/dia' } as const;

export const triagemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data_coleta: data,
  hbsag: z.boolean(),
  anti_hbc: z.boolean(),
  anti_hbs: z.boolean().optional(),
  hbv_dna: z.number().int().min(0).max(1e11).optional(),
  risco_terapia: z.enum(Object.keys(RISCOS) as [keyof typeof RISCOS]),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const decisaoSchema = z.object({
  decisao: z.enum(['profilaxia', 'monitoramento', 'vacinacao', 'recusada']),
  antiviral: z.enum(Object.keys(ANTIVIRAIS) as [keyof typeof ANTIVIRAIS]).optional(),
  motivo: z.string().trim().min(5).max(500).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export function classificar(x: { hbsag: boolean; anti_hbc: boolean; anti_hbs?: boolean; risco: keyof typeof RISCOS }) {
  const categoria: keyof typeof CATEGORIAS = x.hbsag ? 'infeccao_cronica' : x.anti_hbc ? 'infeccao_resolvida' : x.anti_hbs ? 'imune_vacinal' : 'suscetivel';
  const indicacao: 'profilaxia' | 'monitoramento' | 'vacinacao' | 'nenhuma' = categoria === 'infeccao_cronica' ? 'profilaxia'
    : categoria === 'infeccao_resolvida' ? (x.risco === 'alto' ? 'profilaxia' : 'monitoramento') : categoria === 'suscetivel' ? 'vacinacao' : 'nenhuma';
  return { categoria, indicacao };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `hbv_${ano}`]);
  return `HBV-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  data_coleta: a.collected_on as string, hbsag: a.hbsag as boolean, anti_hbc: a.anti_hbc as boolean, anti_hbs: a.anti_hbs as boolean | null,
  hbv_dna: a.hbv_dna_iu === null ? null : Number(a.hbv_dna_iu), risco_terapia: a.therapy_risk as string, risco_terapia_nome: RISCOS[a.therapy_risk as keyof typeof RISCOS],
  categoria: a.category as string, categoria_nome: CATEGORIAS[a.category as keyof typeof CATEGORIAS],
  indicacao: a.indication as string, indicacao_nome: CONDUTAS[a.indication as keyof typeof CONDUTAS],
  observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
  decisao: a.decided_at ? { decisao: a.decision as string, decisao_nome: CONDUTAS[a.decision as keyof typeof CONDUTAS], antiviral: a.antiviral as string | null,
    antiviral_nome: a.antiviral ? ANTIVIRAIS[a.antiviral as keyof typeof ANTIVIRAIS] : null, motivo: a.decision_reason as string | null,
    em: a.decided_at as Date, por: a.decided_by as string } : null,
  alertas: !a.invalidated_at && a.indication !== 'nenhuma' && !a.decided_at ? [`${CONDUTAS[a.indication as keyof typeof CONDUTAS]} indicada: registrar a decisão`] : [],
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});
const SQL = `SELECT h.*, p.name AS paciente, p.medical_record FROM hbv_screenings h JOIN patients p ON p.id = h.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE h.id = $1`, [id]);
  if (!a) throw notFound('Triagem de hepatite B');
  return view(a);
}

export async function triar(db: Db, ctx: Ctx, b: z.infer<typeof triagemSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data_coleta > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da coleta não pode ser futura');
  const { categoria, indicacao } = classificar({ hbsag: b.hbsag, anti_hbc: b.anti_hbc, anti_hbs: b.anti_hbs, risco: b.risco_terapia });
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO hbv_screenings (tenant_id, code, patient_id, collected_on, hbsag, anti_hbc, anti_hbs, hbv_dna_iu, therapy_risk, category, indication, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.data_coleta, b.hbsag, b.anti_hbc, b.anti_hbs ?? null, b.hbv_dna ?? null, b.risco_terapia, categoria, indicacao, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'hbv_screening', entityId: r.id, action: 'triagem', newStatus: categoria, diff: { codigo: cod, indicacao, risco: b.risco_terapia } });
  return ver(db, r.id);
}

export async function decidir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof decisaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT indication, decided_at, invalidated_at FROM hbv_screenings WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Triagem de hepatite B');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADA', 'A triagem foi invalidada');
  if (a.decided_at) throw new AppError(409, 'JA_DECIDIDA', 'A decisão já foi registrada');
  if (a.indication === 'nenhuma') throw new AppError(422, 'SEM_INDICACAO', 'Imune por vacina: não há conduta a registrar');
  if (b.decisao === 'profilaxia' && !b.antiviral) throw new AppError(422, 'ANTIVIRAL_OBRIGATORIO', 'Informe o antiviral (entecavir ou tenofovir)');
  if (b.decisao !== 'profilaxia' && b.antiviral) throw new AppError(422, 'ANTIVIRAL_INDEVIDO', 'Antiviral só com a decisão de profilaxia');
  if (b.decisao !== a.indication && !b.motivo)
    throw new AppError(422, 'MOTIVO_OBRIGATORIO', `A conduta indicada é ${CONDUTAS[a.indication as keyof typeof CONDUTAS].toLowerCase()}: justifique a diferente`);
  await db.query(`UPDATE hbv_screenings SET decision = $2, antiviral = $3, decision_reason = $4, decided_by = $5, decided_at = now() WHERE id = $1`,
    [id, b.decisao, b.antiviral ?? null, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'hbv_screening', entityId: id, action: 'decisao', newStatus: b.decisao, reason: b.motivo, diff: { antiviral: b.antiviral ?? null } });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM hbv_screenings WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Triagem de hepatite B');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A triagem já foi invalidada');
  await db.query(`UPDATE hbv_screenings SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'hbv_screening', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE h.patient_id = $1 ORDER BY h.collected_on DESC, h.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, triagens: rows.map(view) };
}

/** Painel: a triagem válida mais recente de cada paciente (12 meses), com as pendências primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (h.patient_id) h.*, p.name AS paciente, p.medical_record FROM hbv_screenings h JOIN patients p ON p.id = h.patient_id
       WHERE h.invalidated_at IS NULL AND h.collected_on > ${HOJE_SQL} - 365 ORDER BY h.patient_id, h.collected_on DESC, h.recorded_at DESC) x
      ORDER BY (x.indication <> 'nenhuma' AND x.decided_at IS NULL) DESC, x.collected_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { triados: lista.length, cronica: lista.filter((a) => a.categoria === 'infeccao_cronica').length, resolvida: lista.filter((a) => a.categoria === 'infeccao_resolvida').length,
      sem_decisao: lista.filter((a) => a.alertas.length).length, em_profilaxia: lista.filter((a) => a.decisao?.decisao === 'profilaxia').length },
    triagens: lista,
  };
}

/** Alertas e bloqueio para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const cd20 = drogas.filter((d) => ANTI_CD20.test(d));
  const { rows: [h] } = await db.query(
    `SELECT code, collected_on, indication, decision, antiviral, category FROM hbv_screenings
      WHERE patient_id = $1 AND invalidated_at IS NULL AND collected_on > ${HOJE_SQL} - 365 ORDER BY collected_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  if (!h) {
    if (cd20.length) {
      const bloqueio = `${cd20.join(', ')} sem triagem de hepatite B (HBsAg e anti-HBc) nos últimos 12 meses`;
      return { alertas: [`HEPATITE B: ${bloqueio}`], bloqueio };
    }
    return { alertas: ['Sem triagem de hepatite B (HBsAg e anti-HBc) nos últimos 12 meses'], bloqueio: null as string | null };
  }
  const alertas: string[] = [];
  const quando = `${h.code}, ${br(h.collected_on)}`;
  if (h.indication !== 'nenhuma' && !h.decision) alertas.push(`Hepatite B (${quando}): ${CONDUTAS[h.indication as keyof typeof CONDUTAS].toLowerCase()} indicada, sem decisão`);
  else if (h.decision === 'profilaxia') alertas.push(`Profilaxia antiviral para hepatite B (${h.code}): ${ANTIVIRAIS[h.antiviral as keyof typeof ANTIVIRAIS]}`);
  else if (h.decision === 'monitoramento') alertas.push(`Hepatite B resolvida (${h.code}): HBV-DNA e ALT a cada 1 a 3 meses`);
  else if (h.decision === 'recusada' && h.indication === 'profilaxia') alertas.push(`Profilaxia antiviral para hepatite B recusada (${h.code}): risco de reativação`);
  return { alertas, bloqueio: null as string | null };
}
