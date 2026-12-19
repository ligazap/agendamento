/**
 * Alergia a contraste na marcação (ADR-228).
 *  - Exame cujo preparo usa contraste, para paciente com alergia a contraste ativa no prontuário (patient_allergies,
 *    categoria contraste): o canal automático (bot e portal) não marca (ALERGIA_CONTRASTE); a recepção marca com a
 *    pendência da pré-medicação, que bloqueia o check-in (ALERGIA_CONTRASTE_PENDENTE).
 *  - A pendência se resolve com a pré-medicação registrada (médico e esquema; a equipe) ou com a dispensa (admin:
 *    médico e motivo, ex.: exame trocado por um sem contraste, risco avaliado). Resolvida uma vez, não muda.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const premedSchema = z.object({
  medico: z.string().trim().min(3).max(120),
  esquema: z.string().trim().min(5).max(500),
}).strict();
export const dispensaSchema = z.object({
  medico: z.string().trim().min(3).max(120),
  motivo: z.string().trim().min(5).max(500),
}).strict();
export const painelSchema = z.object({ situacao: z.enum(['pendente', 'premedicado', 'dispensado', 'todas']).optional() });

/** Na marcação (criarAgendamento, depois do INSERT): devolve o aviso, ou null se a regra não vale. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; preparoId: string | null }) {
  if (!a.preparoId) return null;
  const { rows: [r] } = await db.query(
    `SELECT string_agg(l.substance || ' (' || l.severity || ')', ', ' ORDER BY l.substance) AS alergias
       FROM preparos pp, patient_allergies l
      WHERE pp.id = $1 AND pp.requires_contrast AND l.patient_id = $2 AND l.category = 'contraste' AND l.status = 'ativa'`,
    [a.preparoId, a.patientId]);
  if (!r?.alergias) return null;
  if (ctx.isBot) throw new AppError(422, 'ALERGIA_CONTRASTE', 'Exame com contraste e alergia a contraste no prontuário: fale com a recepção para marcar com a equipe.');
  await db.query(`INSERT INTO contrast_allergy_premeds (tenant_id, appointment_id, patient_id, allergies) VALUES ($1,$2,$3,$4)`,
    [ctx.tenantId, a.appointmentId, a.patientId, r.alergias]);
  return `Alergia a contraste (${r.alergias}): registre a pré-medicação antes do exame; o check-in fica bloqueado até lá.`;
}

/** No check-in: a pendência bloqueia. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [p] } = await db.query(`SELECT id, status, allergies FROM contrast_allergy_premeds WHERE appointment_id = $1`, [appointmentId]);
  if (p?.status === 'pendente')
    throw new AppError(422, 'ALERGIA_CONTRASTE_PENDENTE', `Alergia a contraste (${p.allergies}): registre a pré-medicação ou a dispensa antes do check-in`, { pre_medicacao_id: p.id });
}

async function resolver(db: Db, ctx: Ctx, id: string, status: 'premedicado' | 'dispensado', medico: string, texto: string) {
  const { rows: [p] } = await db.query(`SELECT id, status FROM contrast_allergy_premeds WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Pré-medicação do contraste');
  if (p.status !== 'pendente') throw new AppError(422, 'PENDENCIA_RESOLVIDA', `A pendência já está ${p.status}`);
  await db.query(
    `UPDATE contrast_allergy_premeds SET status = $2, physician = $3, regimen = $4, reason = $5, resolved_by = $6, resolved_at = now() WHERE id = $1`,
    [id, status, medico, status === 'premedicado' ? texto : null, status === 'dispensado' ? texto : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_allergy_premed', entityId: id, action: status === 'premedicado' ? 'premedicacao' : 'dispensa',
    newStatus: status, reason: texto, diff: { medico } });
  return { id, situacao: status };
}
export const premedicar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof premedSchema>) => resolver(db, ctx, id, 'premedicado', b.medico, b.esquema);
export const dispensar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensaSchema>) => resolver(db, ctx, id, 'dispensado', b.medico, b.motivo);

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'pendente';
  const { rows } = await db.query(
    `SELECT k.*, a.protocol, a.start_at, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame
       FROM contrast_allergy_premeds k JOIN appointments a ON a.id = k.appointment_id JOIN patients p ON p.id = k.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ($1 = 'todas' OR k.status = $1) AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [sit]);
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE k.status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE k.status = 'pendente' AND a.start_at < now() + interval '2 days')::int AS pendentes_48h
       FROM contrast_allergy_premeds k JOIN appointments a ON a.id = k.appointment_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento')`);
  return { situacao: sit, resumo: r, itens: rows.map((k: any) => ({ id: k.id, situacao: k.status, alergias: k.allergies,
    agendamento: { id: k.appointment_id, protocolo: k.protocol, inicio: k.start_at, status: k.ag_status, exame: k.exame },
    paciente: { nome: k.name, prontuario: k.medical_record },
    resolucao: k.resolved_at ? { medico: k.physician, esquema: k.regimen, motivo: k.reason, por: k.resolved_by, em: k.resolved_at } : null })) };
}
