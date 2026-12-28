/**
 * ECG com QTc antes de drogas que prolongam o QT (ADR-138).
 *  - QTc de Fridericia: QT / ∛RR, com RR = 60 / FC (s). Variação sobre o 1º ECG válido do paciente (base).
 *  - Classificação: normal (< 450 ms no homem, < 460 ms na mulher); limítrofe; prolongado (≥ 470 ms no homem, ≥ 480 ms na
 *    mulher); crítico (> 500 ms ou aumento > 60 ms sobre a base).
 *  - Potássio e magnésio: informados, ou os do laboratório dos últimos 7 dias. K < 3,5 ou Mg < 1,8 avisa (corrigir antes).
 *  - Prescrição de QT com droga de risco: sem ECG nos últimos 30 dias avisa; o último ECG crítico sem liberação médica bloqueia.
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
const num = (x: number) => String(x).replace('.', ',');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DROGAS_QT = /ribociclib|ars[eê]ni|arsenic|vandetanib|nilotinib|vemurafenib|osimertinib|crizotinib|lapatinib|sunitinib|dasatinib|encorafenib|romidepsin|panobinostat|toremifen|gilteritinib|ivosidenib|quizartinib|glasdegib/i;
export const OUTRAS = { ondansetrona: 'Ondansetrona', haloperidol: 'Haloperidol', metadona: 'Metadona', azitromicina: 'Azitromicina', levofloxacino: 'Levofloxacino',
  fluconazol: 'Fluconazol', amiodarona: 'Amiodarona', domperidona: 'Domperidona', citalopram: 'Citalopram', quetiapina: 'Quetiapina' } as const;
export const CLASSES = { normal: 'Normal', limitrofe: 'Limítrofe', prolongado: 'Prolongado', critico: 'Crítico' } as const;

export const ecgSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data: data,
  sexo: z.enum(['F', 'M']),
  fc: z.number().int().min(30).max(220),
  qt: z.number().int().min(200).max(700),
  potassio: z.number().min(1).max(10).optional(),
  magnesio: z.number().min(0.2).max(10).optional(),
  outras_drogas: z.array(z.enum(Object.keys(OUTRAS) as [keyof typeof OUTRAS])).max(10).default([]),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const liberacaoSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export const fridericia = (qt: number, fc: number) => Math.round(qt / Math.cbrt(60 / fc));
export function classificar(qtc: number, sexo: 'F' | 'M', delta: number | null): keyof typeof CLASSES {
  if (qtc > 500 || (delta !== null && delta > 60)) return 'critico';
  const [lim, prol] = sexo === 'F' ? [460, 480] : [450, 470];
  return qtc >= prol ? 'prolongado' : qtc >= lim ? 'limitrofe' : 'normal';
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `qtc_${ano}`]);
  return `QTC-${ano}-${String(c.value).padStart(6, '0')}`;
}

function alertasDe(a: any) {
  const out: string[] = [];
  if (a.classification === 'critico' && !a.released_at) out.push(`QTc ${a.qtc_ms} ms${a.delta_ms !== null && a.delta_ms > 60 ? ` (+${a.delta_ms} ms)` : ''}: suspender a droga de risco, liberação médica`);
  else if (a.classification === 'prolongado') out.push(`QTc ${a.qtc_ms} ms prolongado: ECG antes de cada ciclo e revisar as outras drogas`);
  if (a.potassium !== null && Number(a.potassium) < 3.5) out.push(`Potássio ${num(Number(a.potassium))}: corrigir`);
  if (a.magnesium !== null && Number(a.magnesium) < 1.8) out.push(`Magnésio ${num(Number(a.magnesium))}: corrigir`);
  if ((a.qt_drugs ?? []).length && a.classification !== 'normal') out.push(`Outras drogas que prolongam o QT: ${a.qt_drugs.map((d: string) => OUTRAS[d as keyof typeof OUTRAS] ?? d).join(', ')}`);
  return out;
}
const view = (a: any) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  data: a.ecg_on as string, sexo: a.sex as string, fc: a.heart_rate as number, qt: a.qt_ms as number, qtc: a.qtc_ms as number,
  base: a.baseline_qtc_ms as number | null, variacao: a.delta_ms as number | null,
  potassio: a.potassium === null ? null : Number(a.potassium), magnesio: a.magnesium === null ? null : Number(a.magnesium),
  outras_drogas: (a.qt_drugs ?? []) as string[], classificacao: a.classification as string, classificacao_nome: CLASSES[a.classification as keyof typeof CLASSES],
  observacao: a.notes as string | null, registrado: { em: a.recorded_at as Date, por: a.recorded_by as string },
  liberacao: a.released_at ? { em: a.released_at as Date, por: a.released_by as string, motivo: a.release_reason as string } : null,
  alertas: a.invalidated_at ? [] : alertasDe(a),
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});
const SQL = `SELECT e.*, p.name AS paciente, p.medical_record FROM qtc_ecgs e JOIN patients p ON p.id = e.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE e.id = $1`, [id]);
  if (!a) throw notFound('ECG');
  return view(a);
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof ecgSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data do ECG não pode ser futura');
  const { rows: [base] } = await db.query(
    `SELECT qtc_ms FROM qtc_ecgs WHERE patient_id = $1 AND invalidated_at IS NULL AND ecg_on <= $2 ORDER BY ecg_on, recorded_at LIMIT 1`, [p.id, b.data]);
  const { rows: lab } = await db.query(
    `SELECT DISTINCT ON (a.code) a.code, r.value FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
      WHERE o.patient_id = $1 AND o.status = 'liberado' AND o.released_at > now() - interval '7 days' AND a.code IN ('K','MG') ORDER BY a.code, o.released_at DESC`, [p.id]);
  const k = b.potassio ?? (lab.find((l: any) => l.code === 'K') ? Number(lab.find((l: any) => l.code === 'K').value) : null);
  const mg = b.magnesio ?? (lab.find((l: any) => l.code === 'MG') ? Number(lab.find((l: any) => l.code === 'MG').value) : null);
  const qtc = fridericia(b.qt, b.fc);
  const delta = base ? qtc - base.qtc_ms : null;
  const classe = classificar(qtc, b.sexo, delta);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO qtc_ecgs (tenant_id, code, patient_id, ecg_on, sex, heart_rate, qt_ms, qtc_ms, baseline_qtc_ms, delta_ms, potassium, magnesium, qt_drugs, classification, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.data, b.sexo, b.fc, b.qt, qtc, base?.qtc_ms ?? null, delta, k, mg, b.outras_drogas, classe, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'qtc_ecg', entityId: r.id, action: 'registro', newStatus: classe, diff: { codigo: cod, qtc, variacao: delta } });
  return ver(db, r.id);
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberacaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT classification, released_at, invalidated_at FROM qtc_ecgs WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('ECG');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADO', 'O ECG foi invalidado');
  if (a.classification !== 'critico') throw new AppError(422, 'NAO_CRITICO', 'Só o QTc crítico precisa de liberação');
  if (a.released_at) throw new AppError(409, 'JA_LIBERADO', 'O ECG já foi liberado');
  await db.query(`UPDATE qtc_ecgs SET released_at = now(), released_by = $2, release_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'qtc_ecg', entityId: id, action: 'liberacao', reason: b.motivo });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM qtc_ecgs WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('ECG');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O ECG já foi invalidado');
  await db.query(`UPDATE qtc_ecgs SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'qtc_ecg', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE e.patient_id = $1 ORDER BY e.ecg_on DESC, e.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, ecgs: rows.map(view) };
}

/** Painel: o último ECG válido de cada paciente (90 dias), os críticos sem liberação primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (e.patient_id) e.*, p.name AS paciente, p.medical_record FROM qtc_ecgs e JOIN patients p ON p.id = e.patient_id
       WHERE e.invalidated_at IS NULL AND e.ecg_on > ${HOJE_SQL} - 90 ORDER BY e.patient_id, e.ecg_on DESC, e.recorded_at DESC) x
      ORDER BY (x.classification = 'critico' AND x.released_at IS NULL) DESC, x.qtc_ms DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { pacientes: lista.length, criticos: lista.filter((a) => a.classificacao === 'critico' && !a.liberacao).length,
      prolongados: lista.filter((a) => a.classificacao === 'prolongado').length, liberados: lista.filter((a) => a.liberacao).length,
      eletrolitos: lista.filter((a) => (a.potassio !== null && a.potassio < 3.5) || (a.magnesio !== null && a.magnesio < 1.8)).length },
    ecgs: lista,
  };
}

/** Alertas e bloqueio para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const risco = drogas.filter((d) => DROGAS_QT.test(d));
  const { rows: [e] } = await db.query(
    `SELECT code, ecg_on, qtc_ms, delta_ms, potassium, magnesium, qt_drugs, classification, released_at, ecg_on > ${HOJE_SQL} - 30 AS recente
       FROM qtc_ecgs WHERE patient_id = $1 AND invalidated_at IS NULL ORDER BY ecg_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  if (!risco.length) {
    return { alertas: e?.recente && e.classification === 'critico' && !e.released_at ? [`QTc ${e.qtc_ms} ms (${e.code}, ${br(e.ecg_on)}): crítico`] : [], bloqueio: null as string | null };
  }
  if (e && e.classification === 'critico' && !e.released_at) {
    const bloqueio = `${risco.join(', ')} com QTc ${e.qtc_ms} ms${e.delta_ms > 60 ? ` (+${e.delta_ms} ms sobre a base)` : ''} (${e.code}, ${br(e.ecg_on)})`;
    return { alertas: [`QTc: ${bloqueio}`, ...alertasDe(e).slice(1)], bloqueio };
  }
  if (!e?.recente) return { alertas: [`${risco.join(', ')} prolonga o QT: sem ECG nos últimos 30 dias`], bloqueio: null as string | null };
  const alertas = alertasDe(e).map((x) => `${x} (${e.code})`);
  if (e.classification === 'critico') alertas.unshift(`QTc ${e.qtc_ms} ms (${e.code}) liberado pelo médico`);
  return { alertas, bloqueio: null as string | null };
}
