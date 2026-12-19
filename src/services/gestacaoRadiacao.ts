/**
 * Gestação e radiação (ADR-230).
 *  - Vale para o exame com radiação ionizante (tomografia, PET-CT, mamografia) ou com contraste, em paciente que não é do
 *    sexo masculino no cadastro, de 12 a 50 anos na data do exame (sem data de nascimento: vale).
 *  - Na marcação: aviso para confirmar a gestação no check-in.
 *  - No check-in: sem a confirmação, recusa (GESTACAO_NAO_CONFIRMADA). A recepção registra uma vez: não gestante
 *    (declaração), beta-hCG negativo, não se aplica (ex.: histerectomia, menopausa) ou gestante. Gestante bloqueia
 *    (GESTANTE_RADIACAO) até a liberação médica (admin: médico e motivo; definitiva).
 *  - Painel do dia: os exames do escopo e a situação de cada um.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADES = `('tomografia','pet_ct','mamografia')`;
const RESULTADO_TXT: Record<string, string> = { nao_gestante: 'não gestante (declaração)', beta_hcg_negativo: 'beta-hCG negativo',
  nao_se_aplica: 'não se aplica', gestante: 'gestante' };

export const registroSchema = z.object({
  resultado: z.enum(['nao_gestante', 'beta_hcg_negativo', 'nao_se_aplica', 'gestante']),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const liberarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Condição SQL do escopo, sobre a (appointments), pr (procedures), pp (preparos, LEFT JOIN), p (patients) e pd (patients_data). */
const ESCOPO = `(pr.exam_modality IN ${MODALIDADES} OR coalesce(pp.requires_contrast, false))
  AND coalesce(pd.sex, '') <> 'M'
  AND (p.birth_date IS NULL OR date_part('year', age((a.start_at AT TIME ZONE $2)::date, p.birth_date)) BETWEEN 12 AND 50)`;
const BASE = `FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id
  JOIN patients p ON p.id = a.patient_id JOIN patients_data pd ON pd.id = a.patient_id`;

async function noEscopo(db: Db, tz: string, appointmentId: string) {
  const { rows: [r] } = await db.query(`SELECT a.id, a.patient_id, a.status::text AS status, (${ESCOPO}) AS escopo ${BASE} WHERE a.id = $1`, [appointmentId, tz]);
  return r as { id: string; patient_id: string; status: string; escopo: boolean } | undefined;
}

/** Na marcação: só o aviso. */
export async function aviso(db: Db, ctx: Ctx, appointmentId: string) {
  return (await noEscopo(db, ctx.timezone, appointmentId))?.escopo
    ? 'Exame com radiação ou contraste: no check-in, confirme se a paciente está gestante (declaração ou beta-hCG).' : null;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const r = await noEscopo(db, ctx.timezone, appointmentId);
  if (!r) throw notFound('Agendamento');
  if (!r.escopo) throw new AppError(422, 'GESTACAO_NAO_SE_APLICA', 'Este exame não pede a confirmação de gestação para este paciente');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(r.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${r.status}`);
  const { rows: [ja] } = await db.query(`SELECT id FROM pregnancy_checks WHERE appointment_id = $1`, [appointmentId]);
  if (ja) throw new AppError(409, 'GESTACAO_JA_REGISTRADA', 'A confirmação deste exame já foi registrada', { id: ja.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO pregnancy_checks (tenant_id, appointment_id, patient_id, result, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, appointmentId, r.patient_id, b.resultado, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'pregnancy_check', entityId: c.id, action: 'registro', newStatus: b.resultado, reason: b.observacao });
  return { id: c.id as string, resultado: b.resultado, libera_checkin: b.resultado !== 'gestante' };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, result, released_at FROM pregnancy_checks WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Confirmação de gestação');
  if (c.result !== 'gestante' || c.released_at) throw new AppError(422, 'LIBERACAO_INVALIDA', 'Só a gestante ainda não liberada recebe a liberação médica');
  await db.query(`UPDATE pregnancy_checks SET released_physician = $2, released_reason = $3, released_by = $4, released_at = now() WHERE id = $1`,
    [id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'pregnancy_check', entityId: id, action: 'liberacao', reason: b.motivo, diff: { medico: b.medico } });
  return { id, liberado: true };
}

/** No check-in: no escopo, exige a confirmação; gestante, só com a liberação médica. */
export async function exigirNoCheckin(db: Db, tz: string, appointmentId: string) {
  const r = await noEscopo(db, tz, appointmentId);
  if (!r?.escopo) return;
  const { rows: [c] } = await db.query(`SELECT id, result, released_at FROM pregnancy_checks WHERE appointment_id = $1`, [appointmentId]);
  if (!c) throw new AppError(422, 'GESTACAO_NAO_CONFIRMADA', 'Exame com radiação ou contraste: registre a confirmação de gestação antes do check-in');
  if (c.result === 'gestante' && !c.released_at)
    throw new AppError(422, 'GESTANTE_RADIACAO', 'Paciente gestante: o exame só segue com a liberação médica', { confirmacao_id: c.id });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, p.birth_date::text AS nasc,
            c.id AS cid, c.result, c.notes, c.recorded_by, c.recorded_at, c.released_physician, c.released_reason, c.released_at
       ${BASE} LEFT JOIN pregnancy_checks c ON c.appointment_id = a.id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado') AND ${ESCOPO}
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record },
    confirmacao: r.cid ? { id: r.cid, resultado: r.result, resultado_texto: RESULTADO_TXT[r.result], observacao: r.notes, por: r.recorded_by, em: r.recorded_at,
      liberacao: r.released_at ? { medico: r.released_physician, motivo: r.released_reason, em: r.released_at } : null } : null,
    situacao: !r.cid ? 'a_confirmar' : r.result === 'gestante' && !r.released_at ? 'gestante' : 'liberada' }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, a_confirmar: conta('a_confirmar'), gestantes: conta('gestante'), liberadas: conta('liberada') }, itens };
}
