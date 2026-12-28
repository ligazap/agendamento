/**
 * Risco emetogênico do protocolo e esquema antiemético (ADR-135).
 *  - A farmácia define o risco emetogênico de cada protocolo: alto, moderado, baixo ou mínimo.
 *  - O esquema por paciente e protocolo registra o antagonista NK1, o 5-HT3, a dexametasona (dias), a olanzapina, outro
 *    agente e o resgate; o sistema compara com a MASCC/ESMO 2023:
 *      alto: NK1 + 5-HT3 + dexametasona + olanzapina;
 *      moderado: 5-HT3 + dexametasona (com NK1 quando o protocolo tem carboplatina);
 *      baixo: um agente (5-HT3, dexametasona ou dopaminérgico), sem NK1;
 *      mínimo: nenhuma profilaxia de rotina.
 *  - Fora da diretriz, com justificativa. O esquema não muda (o errado é invalidado).
 *  - Na prescrição de QT: protocolo de risco alto ou moderado sem esquema (180 dias); o esquema registrado.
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
export const RISCOS = { alto: 'Alto (> 90%)', moderado: 'Moderado (30 a 90%)', baixo: 'Baixo (10 a 30%)', minimo: 'Mínimo (< 10%)' } as const;
export const NK1 = { aprepitanto: 'Aprepitanto', fosaprepitanto: 'Fosaprepitanto', netupitanto: 'Netupitanto/palonosetrona' } as const;
export const HT3 = { ondansetrona: 'Ondansetrona', granisetrona: 'Granisetrona', palonosetrona: 'Palonosetrona' } as const;
export const OUTROS = { metoclopramida: 'Metoclopramida', proclorperazina: 'Proclorperazina' } as const;
export const DESVIOS = { sem_nk1: 'Sem antagonista NK1', sem_5ht3: 'Sem antagonista 5-HT3', sem_dexametasona: 'Sem dexametasona', sem_olanzapina: 'Sem olanzapina',
  sem_nk1_carboplatina: 'Sem NK1 com carboplatina', sem_agente: 'Sem nenhum antiemético', nk1_sem_indicacao: 'NK1 sem indicação no risco baixo',
  profilaxia_sem_indicacao: 'Profilaxia de rotina no risco mínimo' } as const;
const CARBOPLATINA = /carboplatin/i;

export const riscoProtocoloSchema = z.object({ risco: z.enum(Object.keys(RISCOS) as [keyof typeof RISCOS]).nullable() }).strict();
export const esquemaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  protocolo_id: z.string().uuid(),
  data: data,
  nk1: z.enum(Object.keys(NK1) as [keyof typeof NK1]).optional(),
  ht3: z.enum(Object.keys(HT3) as [keyof typeof HT3]).optional(),
  dexametasona_dias: z.number().int().min(0).max(4).default(0),
  olanzapina: z.boolean().default(false),
  outro: z.enum(Object.keys(OUTROS) as [keyof typeof OUTROS]).optional(),
  resgate: z.string().trim().min(3).max(200).optional(),
  justificativa: z.string().trim().min(5).max(500).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

type Esquema = { nk1?: string | null; ht3?: string | null; dexametasona_dias: number; olanzapina: boolean; outro?: string | null };
/** Desvios do esquema em relação à MASCC/ESMO para o risco. */
export function desvios(risco: keyof typeof RISCOS, e: Esquema, carboplatina: boolean): (keyof typeof DESVIOS)[] {
  const d: (keyof typeof DESVIOS)[] = [], dex = e.dexametasona_dias > 0;
  if (risco === 'alto') {
    if (!e.nk1) d.push('sem_nk1');
    if (!e.ht3) d.push('sem_5ht3');
    if (!dex) d.push('sem_dexametasona');
    if (!e.olanzapina) d.push('sem_olanzapina');
  } else if (risco === 'moderado') {
    if (!e.ht3) d.push('sem_5ht3');
    if (!dex) d.push('sem_dexametasona');
    if (carboplatina && !e.nk1) d.push('sem_nk1_carboplatina');
  } else if (risco === 'baixo') {
    if (!e.ht3 && !dex && !e.outro) d.push('sem_agente');
    if (e.nk1) d.push('nk1_sem_indicacao');
  } else if (e.nk1 || e.ht3 || dex || e.olanzapina || e.outro) d.push('profilaxia_sem_indicacao');
  return d;
}
export const descrever = (e: Esquema) => [e.nk1 && NK1[e.nk1 as keyof typeof NK1], e.ht3 && HT3[e.ht3 as keyof typeof HT3],
  e.dexametasona_dias > 0 && `dexametasona D1${e.dexametasona_dias > 1 ? `–D${e.dexametasona_dias}` : ''}`, e.olanzapina && 'olanzapina',
  e.outro && OUTROS[e.outro as keyof typeof OUTROS]].filter(Boolean).join(' + ') || 'sem profilaxia';

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `antiemese_${ano}`]);
  return `AEM-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => {
  const esq = { nk1: a.nk1, ht3: a.ht3, dexametasona_dias: a.dexamethasone_days as number, olanzapina: a.olanzapine as boolean, outro: a.other_agent };
  return {
    id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
    protocolo: { id: a.protocol_id as string, codigo: a.protocolo as string, nome: a.protocolo_nome as string }, data: a.planned_on as string,
    risco: a.emetogenic_risk as string, risco_nome: RISCOS[a.emetogenic_risk as keyof typeof RISCOS], ...esq, resgate: a.rescue as string | null,
    esquema: descrever(esq), aderente: a.adherent as boolean, desvios: (a.deviations as string[]).map((x) => DESVIOS[x as keyof typeof DESVIOS]),
    justificativa: a.justification as string | null, observacao: a.notes as string | null, registrado: { em: a.recorded_at as Date, por: a.recorded_by as string },
    invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
  };
};
const SQL = `SELECT e.*, p.name AS paciente, p.medical_record, t.code AS protocolo, t.name AS protocolo_nome
  FROM antiemetic_plans e JOIN patients p ON p.id = e.patient_id JOIN therapy_protocols t ON t.id = e.protocol_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE e.id = $1`, [id]);
  if (!a) throw notFound('Esquema antiemético');
  return view(a);
}

export async function definirRiscoProtocolo(db: Db, ctx: Ctx, protocoloId: string, b: z.infer<typeof riscoProtocoloSchema>) {
  const { rows: [t] } = await db.query(`SELECT code, emetogenic_risk FROM therapy_protocols WHERE id = $1 FOR UPDATE`, [protocoloId]);
  if (!t) throw notFound('Protocolo terapêutico');
  await db.query(`UPDATE therapy_protocols SET emetogenic_risk = $2 WHERE id = $1`, [protocoloId, b.risco]);
  await audit(db, ctx, { entity: 'therapy_protocol', entityId: protocoloId, action: 'risco_emetogenico', oldStatus: t.emetogenic_risk ?? undefined, newStatus: b.risco ?? undefined, diff: { protocolo: t.code } });
  return { id: protocoloId, codigo: t.code as string, risco_emetogenico: b.risco };
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof esquemaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [t] } = await db.query(
    `SELECT t.code, t.emetogenic_risk, EXISTS (SELECT 1 FROM protocol_drugs d WHERE d.protocol_id = t.id AND d.active AND d.drug ~* 'carboplatin') AS carbo
       FROM therapy_protocols t WHERE t.id = $1`, [b.protocolo_id]);
  if (!t) throw notFound('Protocolo terapêutico');
  if (!t.emetogenic_risk) throw new AppError(422, 'PROTOCOLO_SEM_RISCO', `O protocolo ${t.code} não tem o risco emetogênico definido (farmácia)`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data do esquema não pode ser futura');
  const ds = desvios(t.emetogenic_risk, b, t.carbo);
  if (ds.length && !b.justificativa)
    throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA', `Esquema fora da MASCC/ESMO para o risco ${t.emetogenic_risk}: ${ds.map((x) => DESVIOS[x].toLowerCase()).join(', ')}. Justifique`, ds);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO antiemetic_plans (tenant_id, code, patient_id, protocol_id, planned_on, emetogenic_risk, nk1, ht3, dexamethasone_days, olanzapine, other_agent, rescue,
       adherent, deviations, justification, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.protocolo_id, b.data, t.emetogenic_risk, b.nk1 ?? null, b.ht3 ?? null, b.dexametasona_dias, b.olanzapina, b.outro ?? null, b.resgate ?? null,
     !ds.length, ds, ds.length ? b.justificativa : null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'antiemetic_plan', entityId: r.id, action: 'esquema', newStatus: ds.length ? 'fora_da_diretriz' : 'aderente', diff: { codigo: cod, protocolo: t.code, desvios: ds } });
  return ver(db, r.id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM antiemetic_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Esquema antiemético');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O esquema já foi invalidado');
  await db.query(`UPDATE antiemetic_plans SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'antiemetic_plan', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE e.patient_id = $1 ORDER BY e.planned_on DESC, e.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, esquemas: rows.map(view) };
}

/** Painel: protocolos com o risco emetogênico e os esquemas válidos dos últimos 180 dias. */
export async function painel(db: Db) {
  const { rows: protocolos } = await db.query(`SELECT id, code, name, emetogenic_risk FROM therapy_protocols ORDER BY code`);
  const { rows } = await db.query(`${SQL} WHERE e.invalidated_at IS NULL AND e.planned_on > ${HOJE_SQL} - 180 ORDER BY e.adherent, e.planned_on DESC, e.recorded_at DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    protocolos: protocolos.map((t: any) => ({ id: t.id as string, codigo: t.code as string, nome: t.name as string, risco_emetogenico: t.emetogenic_risk as string | null })),
    contagem: { esquemas: lista.length, aderentes: lista.filter((a) => a.aderente).length, fora_da_diretriz: lista.filter((a) => !a.aderente).length,
      protocolos_sem_risco: protocolos.filter((t: any) => !t.emetogenic_risk).length },
    esquemas: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, protocoloId: string) {
  const { rows: [x] } = await db.query(
    `SELECT t.code, t.emetogenic_risk, e.code AS esquema, e.nk1, e.ht3, e.dexamethasone_days, e.olanzapine, e.other_agent, e.adherent
       FROM therapy_protocols t LEFT JOIN LATERAL (SELECT * FROM antiemetic_plans e WHERE e.patient_id = $1 AND e.protocol_id = t.id AND e.invalidated_at IS NULL
         AND e.planned_on > ${HOJE_SQL} - 180 ORDER BY e.planned_on DESC, e.recorded_at DESC LIMIT 1) e ON true
      WHERE t.id = $2`, [patientId, protocoloId]);
  if (!x) return [];
  if (!x.esquema) return x.emetogenic_risk === 'alto' || x.emetogenic_risk === 'moderado'
    ? [`Protocolo ${x.code} de risco emetogênico ${x.emetogenic_risk}: registrar o esquema antiemético`] : [];
  const esq = descrever({ nk1: x.nk1, ht3: x.ht3, dexametasona_dias: x.dexamethasone_days, olanzapina: x.olanzapine, outro: x.other_agent });
  return [`Antiemético (${x.esquema}): ${esq}${x.adherent ? '' : ' · fora da diretriz, justificado'}`];
}
