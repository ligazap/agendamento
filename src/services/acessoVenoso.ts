/**
 * Acesso venoso difícil (ADR-243).
 *  - A equipe marca o paciente com acesso venoso difícil (motivo; um ativo por paciente; só desativado).
 *  - O admin marca os exames que pedem punção (procedures.requires_iv: contraste, PET-CT) e a chegada antecipada
 *    (5 a 60 min; uma configuração ativa, só desativada).
 *  - Na marcação de exame com punção para o paciente marcado: aviso para chegar antes e para a enfermagem, com o último
 *    acesso que deu certo e o cateter de longa permanência ativo (ADR-113), se houver.
 *  - A enfermagem registra o acesso do exame uma vez (dispositivo, local, calibre, tentativas, guiado por ultrassom,
 *    sucesso): fica o histórico para a próxima punção. O check-in não é bloqueado.
 *  - Painel do dia: os exames com punção dos pacientes marcados, com o histórico e o que falta registrar.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const DISPOSITIVOS: Record<string, string> = { periferico: 'periférico', port_a_cath: 'port-a-cath', picc: 'PICC', tunelizado: 'cateter tunelizado' };

export const marcarSchema = z.object({ paciente_id: z.string().uuid(), motivo: z.string().trim().min(5).max(300) }).strict();
export const configSchema = z.object({ minutos_antes: z.number().int().min(5).max(60) }).strict();
export const exigeSchema = z.object({ exige_puncao: z.boolean() }).strict();
export const registroSchema = z.object({
  dispositivo: z.enum(Object.keys(DISPOSITIVOS) as [string, ...string[]]),
  local: z.string().trim().min(3).max(80),
  calibre: z.string().trim().min(1).max(20).optional(),
  tentativas: z.number().int().min(1).max(10),
  sucesso: z.boolean(),
  guiado_por_ultrassom: z.boolean().default(false),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Último acesso que deu certo e o cateter ativo do paciente `p`. */
const HISTORICO = (p: string) => `(SELECT jsonb_build_object('dispositivo', r.device, 'local', r.site, 'calibre', r.gauge, 'tentativas', r.attempts,
      'guiado_por_ultrassom', r.ultrasound_guided, 'em', r.recorded_at) FROM iv_access_records r WHERE r.patient_id = ${p} AND r.success
      ORDER BY r.recorded_at DESC LIMIT 1) AS ultimo,
   (SELECT jsonb_build_object('tipo', v.kind, 'local', v.site) FROM vascular_devices v WHERE v.patient_id = ${p} AND v.status = 'ativo'
      ORDER BY v.implanted_on DESC LIMIT 1) AS cateter`;
const historicoTexto = (u: any, c: any) => [c ? `cateter ${DISPOSITIVOS[c.tipo] ?? c.tipo} ativo (${c.local})` : '',
  u ? `último acesso que deu certo: ${DISPOSITIVOS[u.dispositivo]} em ${u.local}${u.calibre ? ` ${u.calibre}` : ''}${u.guiado_por_ultrassom ? ', guiado por ultrassom' : ''}` : '']
  .filter(Boolean).join('; ');

export async function pacientes(db: Db) {
  const { rows } = await db.query(
    `SELECT d.*, p.name, p.medical_record, ${HISTORICO('d.patient_id')} FROM difficult_iv_access d JOIN patients p ON p.id = d.patient_id
      WHERE d.active ORDER BY p.name LIMIT 300`);
  const { rows: [cfg] } = await db.query(`SELECT id, extra_minutes FROM iv_access_settings WHERE active LIMIT 1`);
  return { config: cfg ? { id: cfg.id, minutos_antes: cfg.extra_minutes } : null,
    itens: rows.map((d: any) => ({ id: d.id, paciente: { id: d.patient_id, nome: d.name, prontuario: d.medical_record }, motivo: d.reason,
      marcado: { em: d.created_at, por: d.created_by }, ultimo_acesso: d.ultimo, cateter: d.cateter })) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM difficult_iv_access WHERE active AND patient_id = $1`, [b.paciente_id]);
  if (dup) throw new AppError(409, 'ACESSO_DIFICIL_EXISTENTE', 'O paciente já está marcado com acesso venoso difícil', { id: dup.id });
  const { rows: [d] } = await db.query(
    `INSERT INTO difficult_iv_access (tenant_id, patient_id, reason, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'difficult_iv_access', entityId: d.id, action: 'criacao', diff: b });
  return { id: d.id as string, ...b, ativo: true };
}

export async function desmarcar(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(`SELECT id, active FROM difficult_iv_access WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Marcação de acesso difícil');
  if (!d.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE difficult_iv_access SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'difficult_iv_access', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM iv_access_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO iv_access_settings (tenant_id, extra_minutes, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.minutos_antes, ator(ctx)]);
  await audit(db, ctx, { entity: 'iv_access_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM iv_access_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do acesso venoso');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE iv_access_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'iv_access_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT id, code, name, exam_modality, requires_iv FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY requires_iv DESC, name LIMIT 300`);
  return { itens: rows.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality, exige_puncao: p.requires_iv })) };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exigeSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, appointment_type::text AS tipo, requires_iv FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A punção vale só para exames');
  if (p.requires_iv !== b.exige_puncao) {
    await db.query(`UPDATE procedures SET requires_iv = $2 WHERE id = $1`, [id, b.exige_puncao]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'exige_puncao', diff: { de: p.requires_iv, para: b.exige_puncao } });
  }
  return { id, nome: p.name, exige_puncao: b.exige_puncao };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; procedureId: string }) {
  const { rows: [r] } = await db.query(
    `SELECT d.reason, (SELECT extra_minutes FROM iv_access_settings WHERE active LIMIT 1) AS minutos, ${HISTORICO('d.patient_id')}
       FROM difficult_iv_access d JOIN procedures pr ON pr.id = $2 AND pr.requires_iv WHERE d.patient_id = $1 AND d.active`, [a.patientId, a.procedureId]);
  if (!r) return null;
  const h = historicoTexto(r.ultimo, r.cateter);
  return `Acesso venoso difícil (${r.reason}): ${r.minutos ? `chegar ${r.minutos} min antes; ` : ''}avisar a enfermagem${h ? `; ${h}` : ''}.`;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.patient_id, a.status::text AS status, pr.requires_iv FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`,
    [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!a.requires_iv) throw new AppError(422, 'PUNCAO_NAO_EXIGIDA', 'Este exame não está marcado como exame com punção');
  if (!['confirmado', 'em_atendimento', 'realizado', 'agendado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${a.status}`);
  const { rows: [dup] } = await db.query(`SELECT id FROM iv_access_records WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'ACESSO_JA_REGISTRADO', 'O acesso deste exame já foi registrado', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO iv_access_records (tenant_id, appointment_id, patient_id, device, site, gauge, attempts, success, ultrasound_guided, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, appointmentId, a.patient_id, b.dispositivo, b.local, b.calibre ?? null, b.tentativas, b.sucesso, b.guiado_por_ultrassom, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'iv_access_record', entityId: r.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  return { id: r.id as string, agendamento_id: appointmentId, ...b };
}

export async function historico(db: Db, patientId: string) {
  const { rows } = await db.query(
    `SELECT r.*, a.protocol, a.start_at, pr.name AS exame FROM iv_access_records r JOIN appointments a ON a.id = r.appointment_id
       JOIN procedures pr ON pr.id = a.procedure_id WHERE r.patient_id = $1 ORDER BY r.recorded_at DESC LIMIT 50`, [patientId]);
  const { rows: [d] } = await db.query(`SELECT id, reason FROM difficult_iv_access WHERE patient_id = $1 AND active`, [patientId]);
  return { acesso_dificil: d ? { id: d.id, motivo: d.reason } : null,
    itens: rows.map((r: any) => ({ id: r.id, em: r.recorded_at, exame: r.exame, protocolo: r.protocol, dispositivo: r.device, dispositivo_nome: DISPOSITIVOS[r.device],
      local: r.site, calibre: r.gauge, tentativas: r.attempts, sucesso: r.success, guiado_por_ultrassom: r.ultrasound_guided, observacao: r.notes, por: r.recorded_by })) };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, d.reason,
            (SELECT r.id FROM iv_access_records r WHERE r.appointment_id = a.id) AS registro_id, ${HISTORICO('a.patient_id')}
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.requires_iv
       JOIN difficult_iv_access d ON d.patient_id = a.patient_id AND d.active JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, motivo: r.reason,
    paciente: { nome: r.name, prontuario: r.medical_record }, ultimo_acesso: r.ultimo, cateter: r.cateter, registrado: !!r.registro_id }));
  return { data: dia, resumo: { exames: itens.length, sem_registro: itens.filter((i) => !i.registrado && ['em_atendimento', 'realizado'].includes(i.status)).length }, itens };
}
