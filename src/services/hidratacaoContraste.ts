/**
 * Hidratação antes do contraste (ADR-282).
 *  - O admin define o corte da filtração (30 a 60 mL/min/1,73 m²); uma configuração ativa, só desativada. Usa a
 *    filtração que a checagem da função renal (ADR-226) calculou para o exame: sem a checagem, a regra não vale.
 *  - Filtração abaixo do corte: aviso na marcação e o check-in exige o protocolo registrado (422 HIDRATACAO_PENDENTE):
 *    soro fisiológico ou bicarbonato venoso (volume em mL), hidratação oral (volume) ou dispensada pelo médico (com a
 *    observação). Só inserção; vale o mais recente.
 *  - Painel do dia: os exames com a filtração abaixo do corte e a situação da hidratação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PROTOCOLOS: Record<string, string> = { soro_fisiologico_iv: 'Soro fisiológico venoso', bicarbonato_iv: 'Bicarbonato venoso', oral: 'Hidratação oral', dispensada: 'Dispensada pelo médico' };

export const configSchema = z.object({ tfg_abaixo_de: z.number().min(30).max(60) }).strict();
export const registroSchema = z.object({
  protocolo: z.enum(['soro_fisiologico_iv', 'bicarbonato_iv', 'oral', 'dispensada']), volume_ml: z.number().int().min(100).max(3000).optional(),
  medico: z.string().trim().min(3).max(120), observacao: z.string().trim().min(3).max(300).optional(),
}).strict().refine((b) => b.protocolo === 'dispensada' || !!b.volume_ml, { message: 'informe o volume', path: ['volume_ml'] })
  .refine((b) => b.protocolo !== 'dispensada' || !!b.observacao, { message: 'dispensada: informe o motivo na observação', path: ['observacao'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT *, egfr_below::float AS corte FROM contrast_hydration_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, tfg_abaixo_de: c.corte, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_hydration_settings WHERE active`);
  if (dup) throw new AppError(409, 'CONFIGURACAO_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO contrast_hydration_settings (tenant_id, egfr_below, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.tfg_abaixo_de, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_hydration_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM contrast_hydration_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da hidratação');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE contrast_hydration_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_hydration_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

const ULTIMA = (a: string) => `(SELECT jsonb_build_object('id', h.id, 'protocolo', h.protocol, 'volume_ml', h.volume_ml, 'medico', h.physician, 'observacao', h.notes, 'em', h.recorded_at, 'por', h.recorded_by)
   FROM contrast_hydrations h WHERE h.appointment_id = ${a} ORDER BY h.recorded_at DESC, h.id DESC LIMIT 1)`;

/** Filtração da checagem renal do exame, abaixo do corte ativo (ou nada). */
async function exige(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT k.egfr::float AS tfg, s.egfr_below::float AS corte, ${ULTIMA('k.appointment_id')} AS h
       FROM contrast_renal_checks k CROSS JOIN contrast_hydration_settings s
      WHERE k.appointment_id = $1 AND s.active AND k.egfr IS NOT NULL AND k.egfr < s.egfr_below`, [appointmentId]);
  return r as { tfg: number; corte: number; h: any } | undefined;
}

/** Na marcação (depois da checagem renal): aviso. */
export async function aoMarcar(db: Db, appointmentId: string) {
  const r = await exige(db, appointmentId);
  return r ? `Hidratação antes do contraste: filtração ${r.tfg} abaixo de ${r.corte}; registre o protocolo prescrito antes do check-in.` : null;
}

/** No check-in (depois da checagem renal refeita). */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const r = await exige(db, appointmentId);
  if (r && !r.h) throw new AppError(422, 'HIDRATACAO_PENDENTE', `Filtração ${r.tfg} abaixo de ${r.corte}: registre a hidratação prescrita (ou a dispensa médica) antes do check-in`,
    { tfg: r.tfg, corte: r.corte });
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const { rows: [k] } = await db.query(`SELECT 1 FROM contrast_renal_checks WHERE appointment_id = $1`, [appointmentId]);
  if (!k) throw new AppError(422, 'SEM_CHECAGEM_RENAL', 'O exame não tem a checagem da função renal do contraste');
  const { rows: [h] } = await db.query(
    `INSERT INTO contrast_hydrations (tenant_id, appointment_id, protocol, volume_ml, physician, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.protocolo, b.protocolo === 'dispensada' ? null : b.volume_ml, b.medico, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_hydration', entityId: h.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: h.id as string, agendamento_id: appointmentId, ...b };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [c] } = await db.query(`SELECT egfr_below::float AS corte FROM contrast_hydration_settings WHERE active LIMIT 1`);
  if (!c) return { dia, configuracao: null, resumo: { exames: 0, pendentes: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, k.egfr::float AS tfg, ${ULTIMA('a.id')} AS h
       FROM contrast_renal_checks k JOIN appointments a ON a.id = k.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE k.egfr < $3 AND a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date
      ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia, c.corte]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, tfg: r.tfg, hidratacao: r.h ? { ...r.h, protocolo_nome: PROTOCOLOS[r.h.protocolo] } : null, pendente: !r.h }));
  return { dia, configuracao: { tfg_abaixo_de: c.corte }, resumo: { exames: itens.length, pendentes: itens.filter((i) => i.pendente).length }, itens };
}
