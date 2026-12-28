/**
 * Imunoterapia: eventos adversos imunomediados (irAE) (ADR-137).
 *  - Evento por órgão e grau CTCAE de anti-PD-1, anti-PD-L1 ou anti-CTLA-4.
 *  - Conduta recomendada (ASCO 2021, simplificada): manter no grau 1; suspender com corticoide nos graus 2 e 3; descontinuar
 *    de vez no grau 4, na miocardite a partir do grau 2 e na pneumonite, nefrite, hepatite e neurológico a partir do grau 3;
 *    reposição hormonal nas endocrinopatias (tireoide, hipófise, adrenal, diabetes) a partir do grau 2. Pele: grau 2 mantém.
 *  - Conduta diferente da recomendada exige motivo. A resolução (grau 0 ou 1) é registrada uma vez.
 *  - Na prescrição de QT com inibidor de checkpoint: evento suspenso sem resolução ou imunoterapia descontinuada bloqueia;
 *    sem TSH, TGP, creatinina ou glicemia nos últimos 30 dias, avisa.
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
export const CHECKPOINT = /pembrolizumab|nivolumab|atezolizumab|durvalumab|avelumab|cemiplimab|dostarlimab|ipilimumab|tremelimumab/i;
export const ORGAOS = { pele: 'Pele (rash, prurido)', colite: 'Diarreia ou colite', hepatite: 'Hepatite', pneumonite: 'Pneumonite', tireoide: 'Tireoide',
  hipofise: 'Hipofisite', adrenal: 'Insuficiência adrenal', diabetes: 'Diabetes autoimune', nefrite: 'Nefrite', miocardite: 'Miocardite',
  neurologico: 'Neurológico (miastenia, Guillain-Barré, encefalite)', artrite: 'Artrite', outro: 'Outro' } as const;
export const CONDUTAS = { manter: 'Manter com monitoramento', suspender: 'Suspender até grau ≤ 1', suspender_corticoide: 'Suspender e iniciar corticoide',
  descontinuar: 'Descontinuar de vez', reposicao_hormonal: 'Reposição hormonal (suspender até estabilizar)' } as const;
type Orgao = keyof typeof ORGAOS;
type Conduta = keyof typeof CONDUTAS;
const ENDOCRINO = new Set<Orgao>(['tireoide', 'hipofise', 'adrenal', 'diabetes']);
const GRAVE_G3 = new Set<Orgao>(['pneumonite', 'nefrite', 'hepatite', 'neurologico']);

export const eventoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  inicio: data,
  orgao: z.enum(Object.keys(ORGAOS) as [Orgao]),
  grau: z.number().int().min(1).max(4),
  descricao: z.string().trim().max(500).optional(),
  conduta: z.enum(Object.keys(CONDUTAS) as [Conduta]).optional(),
  corticoide: z.string().trim().min(3).max(200).optional(),
  motivo: z.string().trim().min(5).max(500).optional(),
}).strict();
export const resolucaoSchema = z.object({ data: data, grau: z.number().int().min(0).max(1) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export function recomendar(orgao: Orgao, grau: number): { conduta: Conduta; corticoide: string | null } {
  let conduta: Conduta;
  if (grau === 1) conduta = orgao === 'miocardite' ? 'suspender' : 'manter';
  else if (ENDOCRINO.has(orgao)) conduta = 'reposicao_hormonal';
  else if (grau === 4 || (orgao === 'miocardite') || (grau === 3 && GRAVE_G3.has(orgao))) conduta = 'descontinuar';
  else if (orgao === 'pele' && grau === 2) conduta = 'manter';
  else conduta = 'suspender_corticoide';
  const corticoide = conduta === 'reposicao_hormonal' ? 'Reposição hormonal (levotiroxina, hidrocortisona ou insulina)'
    : orgao === 'miocardite' && grau >= 2 ? 'Metilprednisolona 500 a 1.000 mg/dia (pulso)'
    : ['suspender_corticoide', 'descontinuar'].includes(conduta) ? (grau === 2 ? 'Prednisona 0,5 a 1 mg/kg/dia' : 'Metilprednisolona 1 a 2 mg/kg/dia')
    : orgao === 'pele' && grau === 2 ? 'Corticoide tópico' : null;
  return { conduta, corticoide };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `ira_${ano}`]);
  return `IRA-${ano}-${String(c.value).padStart(6, '0')}`;
}

const SUSPENSO = new Set(['suspender', 'suspender_corticoide', 'reposicao_hormonal']);
const view = (a: any) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  inicio: a.onset_on as string, orgao: a.organ as string, orgao_nome: ORGAOS[a.organ as Orgao], grau: a.grade as number, descricao: a.description as string | null,
  recomendada: a.recommended as string, recomendada_nome: CONDUTAS[a.recommended as Conduta], recomendacao_corticoide: recomendar(a.organ, a.grade).corticoide,
  conduta: a.conduct as string, conduta_nome: CONDUTAS[a.conduct as Conduta], corticoide: a.steroid as string | null, motivo: a.conduct_reason as string | null,
  registrado: { em: a.recorded_at as Date, por: a.recorded_by as string },
  resolucao: a.resolved_at ? { data: a.resolved_on as string, grau: a.resolved_grade as number, em: a.resolved_at as Date, por: a.resolved_by as string } : null,
  situacao: a.invalidated_at ? 'invalidado' : a.conduct === 'descontinuar' ? 'descontinuada' : a.resolved_at ? 'resolvido' : SUSPENSO.has(a.conduct) ? 'suspensa' : 'em_acompanhamento',
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});
const SQL = `SELECT e.*, p.name AS paciente, p.medical_record FROM irae_events e JOIN patients p ON p.id = e.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE e.id = $1`, [id]);
  if (!a) throw notFound('Evento imunomediado');
  return view(a);
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof eventoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.inicio > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'O início não pode ser futuro');
  const rec = recomendar(b.orgao, b.grau);
  const conduta = b.conduta ?? rec.conduta;
  if (conduta !== rec.conduta && !b.motivo)
    throw new AppError(422, 'MOTIVO_OBRIGATORIO', `A conduta recomendada é ${CONDUTAS[rec.conduta].toLowerCase()}: justifique a diferente`);
  if (conduta === 'suspender_corticoide' && !b.corticoide && !rec.corticoide)
    throw new AppError(422, 'CORTICOIDE_OBRIGATORIO', 'Informe o corticoide e a dose');
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO irae_events (tenant_id, code, patient_id, onset_on, organ, grade, description, recommended, conduct, steroid, conduct_reason, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.inicio, b.orgao, b.grau, b.descricao ?? null, rec.conduta, conduta,
     b.corticoide ?? (['suspender_corticoide', 'descontinuar', 'reposicao_hormonal'].includes(conduta) ? rec.corticoide : null), b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'irae_event', entityId: r.id, action: 'registro', newStatus: conduta, reason: b.motivo, diff: { codigo: cod, orgao: b.orgao, grau: b.grau, recomendada: rec.conduta } });
  return ver(db, r.id);
}

export async function resolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolucaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT onset_on, resolved_at, invalidated_at FROM irae_events WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Evento imunomediado');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADO', 'O evento foi invalidado');
  if (a.resolved_at) throw new AppError(409, 'JA_RESOLVIDO', 'A resolução já foi registrada');
  if (b.data < a.onset_on || b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A resolução fica entre o início e hoje');
  await db.query(`UPDATE irae_events SET resolved_on = $2, resolved_grade = $3, resolved_by = $4, resolved_at = now() WHERE id = $1`, [id, b.data, b.grau, ator(ctx)]);
  await audit(db, ctx, { entity: 'irae_event', entityId: id, action: 'resolucao', newStatus: `grau ${b.grau}` });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM irae_events WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Evento imunomediado');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O evento já foi invalidado');
  await db.query(`UPDATE irae_events SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'irae_event', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE e.patient_id = $1 ORDER BY e.onset_on DESC, e.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, eventos: rows.map(view) };
}

/** Painel: eventos válidos sem resolução e os dos últimos 180 dias, os graves primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `${SQL} WHERE e.invalidated_at IS NULL AND (e.resolved_at IS NULL OR e.onset_on > ${HOJE_SQL} - 180)
      ORDER BY (e.resolved_at IS NULL) DESC, e.grade DESC, e.onset_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { eventos: lista.length, abertos: lista.filter((a) => !a.resolucao).length, graves: lista.filter((a) => a.grau >= 3 && !a.resolucao).length,
      suspensas: lista.filter((a) => a.situacao === 'suspensa').length, descontinuadas: new Set(lista.filter((a) => a.situacao === 'descontinuada').map((a) => a.paciente.id)).size },
    eventos: lista,
  };
}

/** Alertas e bloqueio para a prescrição de QT (duas consultas, só com inibidor de checkpoint). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const ici = drogas.filter((d) => CHECKPOINT.test(d));
  if (!ici.length) return { alertas: [] as string[], bloqueio: null as string | null };
  const { rows } = await db.query(
    `SELECT code, onset_on, organ, grade, conduct, resolved_at FROM irae_events
      WHERE patient_id = $1 AND invalidated_at IS NULL AND (conduct = 'descontinuar' OR resolved_at IS NULL) ORDER BY onset_on DESC`, [patientId]);
  const alertas: string[] = [];
  let bloqueio: string | null = null;
  const desc = rows.find((r: any) => r.conduct === 'descontinuar');
  const susp = rows.find((r: any) => ['suspender', 'suspender_corticoide'].includes(r.conduct));
  if (desc) bloqueio = `${ici.join(', ')}: imunoterapia descontinuada por ${ORGAOS[desc.organ as Orgao].toLowerCase()} grau ${desc.grade} (${desc.code}, ${br(desc.onset_on)})`;
  else if (susp) bloqueio = `${ici.join(', ')}: ${ORGAOS[susp.organ as Orgao].toLowerCase()} grau ${susp.grade} (${susp.code}) sem resolução para grau ≤ 1`;
  if (bloqueio) alertas.push(`IMUNOTERAPIA: ${bloqueio}`);
  for (const r of rows) {
    if (r.conduct === 'reposicao_hormonal') alertas.push(`${ORGAOS[r.organ as Orgao]} grau ${r.grade} (${r.code}): reposição hormonal, retomar com o quadro estável`);
    else if (r.conduct === 'manter') alertas.push(`${ORGAOS[r.organ as Orgao]} grau ${r.grade} (${r.code}) em acompanhamento`);
  }
  const { rows: labs } = await db.query(
    `SELECT DISTINCT a.code FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
      WHERE o.patient_id = $1 AND o.status = 'liberado' AND o.released_at > now() - interval '30 days' AND a.code IN ('TSH','TGP','CREAT','GLI')`, [patientId]);
  const tem = new Set(labs.map((l: any) => l.code));
  const faltam = [['TSH', 'TSH'], ['TGP', 'TGP'], ['CREAT', 'creatinina'], ['GLI', 'glicemia']].filter(([c]) => !tem.has(c)).map(([, n]) => n);
  if (faltam.length) alertas.push(`Imunoterapia sem ${faltam.join(', ')} nos últimos 30 dias: monitorar antes de cada dose`);
  return { alertas, bloqueio };
}
