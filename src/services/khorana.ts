/**
 * Risco de trombose antes da quimioterapia: escore de Khorana (ADR-130).
 *  - Sítio do tumor: estômago e pâncreas 2 pontos; pulmão, linfoma, ginecológico, bexiga e testículo 1.
 *  - Plaquetas ≥ 350.000/mm³, hemoglobina < 10 g/dL ou eritropoetina, leucócitos > 11.000/mm³ e IMC ≥ 35: 1 ponto cada.
 *  - Exames do laboratório (liberados há até 30 dias) quando não informados.
 *  - Risco: 0 baixo, 1 a 2 intermediário, ≥ 3 alto. Escore ≥ 2 sugere profilaxia (ASCO 2023): a decisão é registrada
 *    uma vez (profilaxia com o anticoagulante, sem profilaxia ou contraindicada, com motivo).
 *  - Na prescrição de QT: 1º ciclo sem Khorana nos últimos 90 dias; escore ≥ 2 sem decisão.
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
export const SITIOS = { estomago: 'Estômago', pancreas: 'Pâncreas', pulmao: 'Pulmão', linfoma: 'Linfoma', ginecologico: 'Ginecológico', bexiga: 'Bexiga',
  testiculo: 'Testículo', outro: 'Outro' } as const;
export const RISCOS = { baixo: 'Baixo', intermediario: 'Intermediário', alto: 'Alto' } as const;
export const DECISOES = { profilaxia: 'Profilaxia', sem_profilaxia: 'Sem profilaxia', contraindicada: 'Contraindicada' } as const;
export const ANTICOAGULANTES = { apixabana: 'Apixabana 2,5 mg 12/12 h', rivaroxabana: 'Rivaroxabana 10 mg/dia', enoxaparina: 'Enoxaparina 40 mg/dia', dalteparina: 'Dalteparina 5.000 UI/dia' } as const;
export const ITENS = { sitio_muito_alto: 'Sítio de risco muito alto (2)', sitio_alto: 'Sítio de risco alto (1)', plaquetas: 'Plaquetas ≥ 350.000', hemoglobina: 'Hb < 10 g/dL ou eritropoetina',
  leucocitos: 'Leucócitos > 11.000', imc: 'IMC ≥ 35' } as const;

export const avaliacaoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data: data,
  sitio: z.enum(Object.keys(SITIOS) as [keyof typeof SITIOS]),
  peso: z.number().min(20).max(350),
  altura: z.number().min(100).max(230),
  plaquetas: z.number().int().min(1000).max(2_000_000).optional(),
  hemoglobina: z.number().min(2).max(25).optional(),
  leucocitos: z.number().int().min(100).max(500_000).optional(),
  eritropoetina: z.boolean().default(false),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const decisaoSchema = z.object({
  decisao: z.enum(Object.keys(DECISOES) as [keyof typeof DECISOES]),
  anticoagulante: z.enum(Object.keys(ANTICOAGULANTES) as [keyof typeof ANTICOAGULANTES]).optional(),
  motivo: z.string().trim().min(5).max(500).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

/** Escore de Khorana a partir dos dados da avaliação. */
export function escore(x: { sitio: keyof typeof SITIOS; plaquetas: number; hemoglobina: number; eritropoetina: boolean; leucocitos: number; imc: number }) {
  const itens: (keyof typeof ITENS)[] = [];
  if (x.sitio === 'estomago' || x.sitio === 'pancreas') itens.push('sitio_muito_alto');
  else if (x.sitio !== 'outro') itens.push('sitio_alto');
  if (x.plaquetas >= 350_000) itens.push('plaquetas');
  if (x.hemoglobina < 10 || x.eritropoetina) itens.push('hemoglobina');
  if (x.leucocitos > 11_000) itens.push('leucocitos');
  if (x.imc >= 35) itens.push('imc');
  const pontos = itens.reduce((s, i) => s + (i === 'sitio_muito_alto' ? 2 : 1), 0);
  return { itens, pontos, risco: (pontos >= 3 ? 'alto' : pontos >= 1 ? 'intermediario' : 'baixo') as keyof typeof RISCOS };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `khorana_${ano}`]);
  return `KHO-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => {
  const pontos = a.score as number;
  const pendente = !a.invalidated_at && pontos >= 2 && !a.decided_at;
  return {
    id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
    data: a.assessed_on as string, sitio: a.tumor_site as string, sitio_nome: SITIOS[a.tumor_site as keyof typeof SITIOS],
    plaquetas: a.platelets as number, hemoglobina: Number(a.hemoglobin), eritropoetina: a.uses_esa as boolean, leucocitos: a.leukocytes as number,
    peso: Number(a.weight_kg), altura: Number(a.height_cm), imc: Number(a.bmi), origem_exames: a.lab_source as string, pedidos: a.lab_orders as string[],
    itens: (a.score_items as string[]).map((i) => ITENS[i as keyof typeof ITENS]), pontos, risco: a.risk as string, risco_nome: RISCOS[a.risk as keyof typeof RISCOS],
    sugere_profilaxia: pontos >= 2, observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
    decisao: a.decided_at ? { decisao: a.decision as string, decisao_nome: DECISOES[a.decision as keyof typeof DECISOES], anticoagulante: a.anticoagulant as string | null,
      anticoagulante_nome: a.anticoagulant ? ANTICOAGULANTES[a.anticoagulant as keyof typeof ANTICOAGULANTES] : null, motivo: a.decision_reason as string | null,
      em: a.decided_at as Date, por: a.decided_by as string } : null,
    alertas: pendente ? [`Khorana ${pontos}: registrar a decisão sobre a profilaxia de trombose`] : [],
    invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
  };
};
const SQL = `SELECT k.*, p.name AS paciente, p.medical_record FROM khorana_assessments k JOIN patients p ON p.id = k.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE k.id = $1`, [id]);
  if (!a) throw notFound('Avaliação de Khorana');
  return view(a);
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da avaliação não pode ser futura');
  let origem: 'laboratorio' | 'informado' = 'informado';
  const pedidos = new Set<string>();
  let { plaquetas, hemoglobina, leucocitos } = b;
  if (plaquetas === undefined || hemoglobina === undefined || leucocitos === undefined) {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (a.code) a.code, r.value, o.code AS pedido
         FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
        WHERE o.patient_id = $1 AND o.status = 'liberado' AND o.released_at > now() - interval '30 days' AND a.code IN ('PLAQ','HB','LEUC')
        ORDER BY a.code, o.released_at DESC`, [p.id]);
    const lab = Object.fromEntries(rows.map((r: any) => [r.code, r]));
    const usa = (atual: number | undefined, cod: string) => {
      if (atual !== undefined) return atual;
      if (!lab[cod]) return undefined;
      origem = 'laboratorio'; pedidos.add(lab[cod].pedido);
      return Number(lab[cod].value);
    };
    plaquetas = usa(plaquetas, 'PLAQ'); hemoglobina = usa(hemoglobina, 'HB'); leucocitos = usa(leucocitos, 'LEUC');
    const falta = [plaquetas === undefined && 'plaquetas', hemoglobina === undefined && 'hemoglobina', leucocitos === undefined && 'leucócitos'].filter(Boolean);
    if (falta.length) throw new AppError(422, 'EXAMES_OBRIGATORIOS', `Sem hemograma liberado nos últimos 30 dias: informe ${falta.join(', ')}`);
  }
  const imc = Math.round((b.peso / (b.altura / 100) ** 2) * 10) / 10;
  const e = escore({ sitio: b.sitio, plaquetas: plaquetas!, hemoglobina: hemoglobina!, eritropoetina: b.eritropoetina, leucocitos: leucocitos!, imc });
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO khorana_assessments (tenant_id, code, patient_id, assessed_on, tumor_site, platelets, hemoglobin, uses_esa, leukocytes, weight_kg, height_cm, bmi,
       lab_source, lab_orders, score_items, score, risk, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.data, b.sitio, plaquetas, hemoglobina, b.eritropoetina, leucocitos, b.peso, b.altura, imc, origem, [...pedidos], e.itens, e.pontos, e.risco,
     b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'khorana_assessment', entityId: r.id, action: 'avaliacao', newStatus: e.risco, diff: { codigo: cod, pontos: e.pontos, itens: e.itens } });
  return ver(db, r.id);
}

export async function decidir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof decisaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT decided_at, invalidated_at FROM khorana_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de Khorana');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADA', 'A avaliação foi invalidada');
  if (a.decided_at) throw new AppError(409, 'JA_DECIDIDA', 'A decisão sobre a profilaxia já foi registrada');
  if (b.decisao === 'profilaxia' && !b.anticoagulante) throw new AppError(422, 'ANTICOAGULANTE_OBRIGATORIO', 'Informe o anticoagulante da profilaxia');
  if (b.decisao !== 'profilaxia' && b.anticoagulante) throw new AppError(422, 'ANTICOAGULANTE_INDEVIDO', 'Anticoagulante só com a decisão de profilaxia');
  if (b.decisao !== 'profilaxia' && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo de não fazer a profilaxia');
  await db.query(`UPDATE khorana_assessments SET decision = $2, anticoagulant = $3, decision_reason = $4, decided_by = $5, decided_at = now() WHERE id = $1`,
    [id, b.decisao, b.anticoagulante ?? null, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'khorana_assessment', entityId: id, action: 'decisao', newStatus: b.decisao, reason: b.motivo, diff: { anticoagulante: b.anticoagulante ?? null } });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM khorana_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Avaliação de Khorana');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A avaliação já foi invalidada');
  await db.query(`UPDATE khorana_assessments SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'khorana_assessment', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE k.patient_id = $1 ORDER BY k.assessed_on DESC, k.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: rows.map(view) };
}

/** Painel: avaliações válidas dos últimos 90 dias (a mais recente de cada paciente). */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (k.patient_id) k.*, p.name AS paciente, p.medical_record FROM khorana_assessments k JOIN patients p ON p.id = k.patient_id
       WHERE k.invalidated_at IS NULL AND k.assessed_on > ${HOJE_SQL} - 90 ORDER BY k.patient_id, k.assessed_on DESC, k.recorded_at DESC) x
      ORDER BY (x.score >= 2 AND x.decided_at IS NULL) DESC, x.assessed_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { avaliados: lista.length, baixo: lista.filter((a) => a.risco === 'baixo').length, intermediario: lista.filter((a) => a.risco === 'intermediario').length,
      alto: lista.filter((a) => a.risco === 'alto').length, sem_decisao: lista.filter((a) => a.alertas.length).length,
      em_profilaxia: lista.filter((a) => a.decisao?.decisao === 'profilaxia').length },
    avaliacoes: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, ciclo: number | null) {
  const { rows: [k] } = await db.query(
    `SELECT code, score, decided_at, decision, anticoagulant, assessed_on FROM khorana_assessments
      WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 90 ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  if (!k) return (ciclo ?? 1) <= 1 ? ['Sem escore de Khorana nos últimos 90 dias: avaliar o risco de trombose antes do 1º ciclo'] : [];
  if (k.score >= 2 && !k.decided_at) return [`Khorana ${k.score} (${k.code}, ${br(k.assessed_on)}): registrar a decisão sobre a profilaxia de trombose`];
  if (k.decision === 'profilaxia') return [`Profilaxia de trombose em curso (${k.code}): ${ANTICOAGULANTES[k.anticoagulant as keyof typeof ANTICOAGULANTES]}`];
  return [];
}
