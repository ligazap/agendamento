/**
 * Anticoagulante no procedimento invasivo (ADR-233).
 *  - O admin marca os procedimentos com risco de sangramento (biópsia, punção, cirurgia): procedures.bleeding_risk.
 *  - Na marcação de um deles abre a checagem (pendente) e devolve um aviso.
 *  - A recepção registra uma vez: não usa anticoagulante, ou usa (classe, medicamento, data da última dose antes do dia do
 *    procedimento e o médico que orientou a suspensão).
 *  - Check-in: pendente → 422 ANTICOAGULANTE_PENDENTE. Na varfarina, exige o INR liberado no laboratório até 7 dias antes
 *    e de até 1,5 (INR_PENDENTE). A liberação médica (admin: médico e motivo; definitiva) dispensa as duas exigências.
 *  - Painel: checagens abertas (pendente ou aguardando o INR).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const INR_MAX = 1.5;
export const INR_DIAS = 7;
export const CLASSES: Record<string, string> = { varfarina: 'Varfarina', doac: 'Anticoagulante oral direto (rivaroxabana, apixabana, dabigatrana, edoxabana)',
  heparina: 'Heparina', antiagregante: 'Antiagregante (clopidogrel, ticagrelor, prasugrel)', outro: 'Outro' };

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const registroSchema = z.discriminatedUnion('usa', [
  z.object({ usa: z.literal(false) }).strict(),
  z.object({ usa: z.literal(true), classe: z.enum(['varfarina', 'doac', 'heparina', 'antiagregante', 'outro']),
    medicamento: z.string().trim().min(2).max(120), ultima_dose: dia, medico: z.string().trim().min(3).max(120) }).strict(),
]);
export const liberarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const riscoSchema = z.object({ risco_sangramento: z.boolean() }).strict();
export const painelSchema = z.object({ situacao: z.enum(['abertas', 'todas']).optional() });

/** INR válido: liberado até INR_DIAS antes do início (e não depois dele). */
const INR = `(SELECT jsonb_build_object('valor', r.value, 'em', o.released_at) FROM lab_results r JOIN lab_analytes la ON la.id = r.analyte_id
   JOIN lab_orders o ON o.id = r.order_id
  WHERE o.patient_id = a.patient_id AND o.status = 'liberado' AND la.code = 'INR' AND r.value IS NOT NULL
    AND o.released_at <= a.start_at AND o.released_at > a.start_at - interval '${INR_DIAS} days'
  ORDER BY o.released_at DESC LIMIT 1)`;

function situacao(k: any) {
  if (k.status === 'pendente') return 'pendente';
  if (k.status === 'suspenso' && k.drug_class === 'varfarina' && !(k.inr && Number(k.inr.valor) <= INR_MAX)) return 'aguarda_inr';
  return 'ok';
}

/** Na marcação (depois do INSERT): abre a checagem se o procedimento tem risco de sangramento. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string }) {
  const { rows: [p] } = await db.query(`SELECT bleeding_risk FROM procedures WHERE id = $1`, [a.procedureId]);
  if (!p?.bleeding_risk) return null;
  await db.query(`INSERT INTO anticoagulation_checks (tenant_id, appointment_id, patient_id) VALUES ($1,$2,$3)`, [ctx.tenantId, a.appointmentId, a.patientId]);
  return 'Procedimento com risco de sangramento: pergunte se o paciente usa anticoagulante ou antiagregante (com a orientação de suspensão do médico); o check-in exige o registro.';
}

async function checagem(db: Db, appointmentId: string, lock = false) {
  const { rows: [k] } = await db.query(
    `SELECT k.*, a.start_at, a.status::text AS ag_status, ${INR} AS inr FROM anticoagulation_checks k JOIN appointments a ON a.id = k.appointment_id
      WHERE k.appointment_id = $1 ${lock ? 'FOR UPDATE OF k' : ''}`, [appointmentId]);
  return k;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const k = await checagem(db, appointmentId, true);
  if (!k) throw new AppError(422, 'ANTICOAGULANTE_NAO_EXIGIDO', 'Este procedimento não tem risco de sangramento cadastrado');
  if (!['agendado', 'confirmado'].includes(k.ag_status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${k.ag_status}`);
  if (k.status !== 'pendente') throw new AppError(409, 'ANTICOAGULANTE_JA_REGISTRADO', 'A checagem deste procedimento já foi registrada', { id: k.id });
  if (b.usa) {
    const { rows: [d] } = await db.query(`SELECT ($1::timestamptz AT TIME ZONE $2)::date::text AS dia`, [k.start_at, ctx.timezone]);
    if (b.ultima_dose >= d.dia) throw new AppError(422, 'SUSPENSAO_INVALIDA', 'A última dose precisa ser antes do dia do procedimento', { dia_do_procedimento: d.dia });
  }
  const status = b.usa ? 'suspenso' : 'sem_anticoagulante';
  await db.query(
    `UPDATE anticoagulation_checks SET status = $2, drug_class = $3, drug = $4, last_dose_on = $5, physician = $6, recorded_by = $7, recorded_at = now() WHERE id = $1`,
    [k.id, status, b.usa ? b.classe : null, b.usa ? b.medicamento : null, b.usa ? b.ultima_dose : null, b.usa ? b.medico : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'anticoagulation_check', entityId: k.id, action: 'registro', newStatus: status,
    diff: b.usa ? { classe: b.classe, medicamento: b.medicamento, ultima_dose: b.ultima_dose, medico: b.medico } : { usa: false } });
  const exigeInr = b.usa && b.classe === 'varfarina';
  return { id: k.id as string, situacao: status, exige_inr: exigeInr,
    ...(exigeInr ? { orientacao: `Varfarina: o check-in exige INR de até ${String(INR_MAX).replace('.', ',')} liberado nos ${INR_DIAS} dias antes do procedimento.` } : {}) };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [k] } = await db.query(`SELECT id, status FROM anticoagulation_checks WHERE id = $1 FOR UPDATE`, [id]);
  if (!k) throw notFound('Checagem do anticoagulante');
  if (!['pendente', 'suspenso'].includes(k.status)) throw new AppError(422, 'LIBERACAO_INVALIDA', `A checagem está ${k.status}`);
  await db.query(`UPDATE anticoagulation_checks SET status = 'liberado', released_physician = $2, released_reason = $3, released_by = $4, released_at = now() WHERE id = $1`,
    [id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'anticoagulation_check', entityId: id, action: 'liberacao', oldStatus: k.status, newStatus: 'liberado', reason: b.motivo, diff: { medico: b.medico } });
  return { id, situacao: 'liberado' };
}

/** No check-in. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const k = await checagem(db, appointmentId);
  if (!k) return;
  const s = situacao(k);
  if (s === 'pendente') throw new AppError(422, 'ANTICOAGULANTE_PENDENTE', 'Procedimento com risco de sangramento: registre o uso de anticoagulante antes do check-in', { checagem_id: k.id });
  if (s === 'aguarda_inr') throw new AppError(422, 'INR_PENDENTE',
    k.inr ? `INR ${String(k.inr.valor).replace('.', ',')} acima de ${String(INR_MAX).replace('.', ',')}: o procedimento só segue com a liberação médica`
      : `Varfarina: falta o INR liberado nos ${INR_DIAS} dias antes do procedimento`, { checagem_id: k.id, inr: k.inr ? Number(k.inr.valor) : null });
}

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT id, code, name, appointment_type, bleeding_risk FROM procedures WHERE active AND appointment_type IN ('exame','cirurgia')
      ORDER BY bleeding_risk DESC, name LIMIT 300`);
  return { itens: rows.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, tipo: p.appointment_type, risco_sangramento: p.bleeding_risk })) };
}

export async function definirRisco(db: Db, ctx: Ctx, id: string, b: z.infer<typeof riscoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, bleeding_risk FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.bleeding_risk !== b.risco_sangramento) {
    await db.query(`UPDATE procedures SET bleeding_risk = $2 WHERE id = $1`, [id, b.risco_sangramento]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'risco_sangramento', diff: { de: p.bleeding_risk, para: b.risco_sangramento } });
  }
  return { id, nome: p.name, risco_sangramento: b.risco_sangramento };
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'abertas';
  const { rows } = await db.query(
    `SELECT k.*, a.start_at, a.protocol, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame, ${INR} AS inr
       FROM anticoagulation_checks k JOIN appointments a ON a.id = k.appointment_id JOIN patients p ON p.id = k.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ($1 = 'todas' OR (a.status IN ('agendado','confirmado') AND (k.status = 'pendente' OR (k.status = 'suspenso' AND k.drug_class = 'varfarina'))))
      ORDER BY a.start_at LIMIT 300`, [sit]);
  const itens = rows.map((k: any) => ({ id: k.id, situacao: situacao(k), status: k.status,
    agendamento: { id: k.appointment_id, protocolo: k.protocol, inicio: k.start_at, status: k.ag_status, exame: k.exame },
    paciente: { nome: k.name, prontuario: k.medical_record },
    anticoagulante: k.drug ? { classe: k.drug_class, classe_nome: CLASSES[k.drug_class], medicamento: k.drug, ultima_dose: k.last_dose_on, medico: k.physician } : null,
    inr: k.inr ? { valor: Number(k.inr.valor), em: k.inr.em } : null,
    registro: k.recorded_at ? { por: k.recorded_by, em: k.recorded_at } : null,
    liberacao: k.released_at ? { medico: k.released_physician, motivo: k.released_reason, em: k.released_at } : null }))
    .filter((i) => sit === 'todas' || i.situacao !== 'ok');
  return { situacao: sit, inr_max: INR_MAX, inr_dias: INR_DIAS,
    resumo: { pendentes: itens.filter((i) => i.situacao === 'pendente').length, aguardando_inr: itens.filter((i) => i.situacao === 'aguarda_inr').length }, itens };
}
