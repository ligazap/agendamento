/**
 * Protocolo do exame (ADR-284).
 *  - O admin escolhe as modalidades que pedem o protocolo do radiologista antes do exame (PET-CT, tomografia,
 *    ressonância, ultrassom, mamografia); uma regra ativa por modalidade, só desativada.
 *  - O radiologista registra o protocolo do exame marcado: contraste (sem, com, sem e com), o protocolo (fases,
 *    sequências) e a observação. Só inserção; vale o mais recente (o protocolo pode ser revisto até o check-in).
 *  - Na marcação: aviso. No check-in sem protocolo: 422 PROTOCOLO_PENDENTE.
 *  - Fila: os exames dos próximos dias nas modalidades da regra, a protocolar primeiro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADES = ['pet_ct', 'tomografia', 'ressonancia', 'ultrassom', 'mamografia'] as const;
export const CONTRASTE: Record<string, string> = { sem: 'Sem contraste', com: 'Com contraste', sem_e_com: 'Sem e com contraste' };

export const regraSchema = z.object({ modalidade: z.enum(MODALIDADES) }).strict();
export const protocoloSchema = z.object({
  contraste: z.enum(['sem', 'com', 'sem_e_com']), protocolo: z.string().trim().min(3).max(300),
  radiologista_id: z.string().uuid(), observacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const filaSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) }).strict();

export async function regras(db: Db) {
  const { rows } = await db.query(`SELECT * FROM exam_protocol_rules ORDER BY active DESC, modality, created_at DESC LIMIT 100`);
  return { itens: rows.map((r: any) => ({ id: r.id, modalidade: r.modality, ativa: r.active, criada: { em: r.created_at, por: r.created_by } })) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM exam_protocol_rules WHERE active AND modality = $1`, [b.modalidade]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma regra ativa para esta modalidade', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO exam_protocol_rules (tenant_id, modality, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.modalidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_protocol_rule', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM exam_protocol_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra do protocolo');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE exam_protocol_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_protocol_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

const ULTIMO = (a: string) => `(SELECT jsonb_build_object('id', x.id, 'contraste', x.contrast, 'protocolo', x.protocol, 'observacao', x.notes,
    'radiologista', (SELECT name FROM professionals WHERE id = x.radiologist_id), 'em', x.recorded_at, 'por', x.recorded_by)
   FROM exam_protocols x WHERE x.appointment_id = ${a} ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1)`;

/** Na marcação: aviso quando a modalidade pede o protocolo. */
export async function aoMarcar(db: Db, o: { modalidade: string | null }) {
  if (!o.modalidade) return null;
  const { rows: [r] } = await db.query(`SELECT 1 FROM exam_protocol_rules WHERE active AND modality = $1`, [o.modalidade]);
  return r ? 'Protocolo do exame: o radiologista define o protocolo antes do dia; sem ele, o check-in fica bloqueado.' : null;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT ${ULTIMO('a.id')} AS p FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      JOIN exam_protocol_rules g ON g.active AND g.modality = pr.exam_modality WHERE a.id = $1`, [appointmentId]);
  if (r && !r.p) throw new AppError(422, 'PROTOCOLO_PENDENTE', 'O radiologista ainda não definiu o protocolo deste exame');
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof protocoloSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.status::text AS status, pr.exam_modality AS modalidade FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}: o protocolo é definido antes do check-in`);
  const { rows: [g] } = await db.query(`SELECT 1 FROM exam_protocol_rules WHERE active AND modality = $1`, [a.modalidade]);
  if (!g) throw new AppError(422, 'MODALIDADE_SEM_PROTOCOLO', 'A modalidade deste exame não pede protocolo');
  const { rows: [m] } = await db.query(`SELECT name FROM professionals WHERE id = $1`, [b.radiologista_id]);
  if (!m) throw notFound('Radiologista');
  const { rows: [p] } = await db.query(
    `INSERT INTO exam_protocols (tenant_id, appointment_id, contrast, protocol, radiologist_id, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.contraste, b.protocolo, b.radiologista_id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_protocol', entityId: p.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: p.id as string, agendamento_id: appointmentId, ...b, radiologista: m.name };
}

export async function fila(db: Db, ctx: Ctx, q: z.infer<typeof filaSchema>) {
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, a.status::text AS status, pr.name AS exame, pr.exam_modality AS modalidade, p.name, p.medical_record, ${ULTIMO('a.id')} AS p
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
       JOIN exam_protocol_rules g ON g.active AND g.modality = pr.exam_modality
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1
        AND a.start_at < (date_trunc('day', now() AT TIME ZONE $1) + make_interval(days => $2::int + 1)) AT TIME ZONE $1
      ORDER BY (${ULTIMO('a.id')} IS NOT NULL), a.start_at LIMIT 500`, [ctx.timezone, q.dias]);
  const itens = rows.map((r: any) => ({ id: r.id, inicio: r.start_at, status: r.status, exame: r.exame, modalidade: r.modalidade,
    paciente: { nome: r.name, prontuario: r.medical_record }, protocolo: r.p ? { ...r.p, contraste_nome: CONTRASTE[r.p.contraste] } : null, pendente: !r.p }));
  return { dias: q.dias, resumo: { exames: itens.length, a_protocolar: itens.filter((i) => i.pendente).length }, itens };
}
