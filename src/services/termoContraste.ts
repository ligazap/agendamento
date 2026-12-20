/**
 * Termo do contraste (ADR-254).
 *  - O admin define a validade do termo (1 a 24 meses); uma configuração ativa, só desativada. Sem ela, a regra não vale.
 *  - Exame com contraste (preparo com contraste): gadolínio na ressonância, iodado nos demais.
 *  - A equipe registra o termo assinado por paciente e tipo de contraste (papel ou eletrônico; quem assinou e o vínculo,
 *    se responsável); vale até a data calculada na assinatura; só inserção (um novo termo substitui o vencido).
 *  - Marcação sem termo válido na data do exame: aviso. Check-in: 422 TERMO_CONTRASTE_PENDENTE.
 *  - Painel do dia: os exames com contraste e a situação do termo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const NOME: Record<string, string> = { iodado: 'contraste iodado', gadolinio: 'gadolínio' };

export const configSchema = z.object({ validade_meses: z.number().int().min(1).max(24) }).strict();
export const termoSchema = z.object({
  contraste: z.enum(['iodado', 'gadolinio']), canal: z.enum(['papel', 'eletronico']),
  assinado_por: z.string().trim().min(3).max(120), vinculo: z.string().trim().min(3).max(60).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Tipo de contraste do agendamento `a` (procedimento `pr`, preparo `pp`). */
const TIPO = `(CASE WHEN pr.exam_modality = 'ressonancia' THEN 'gadolinio' ELSE 'iodado' END)`;
/** Termo válido do paciente para o contraste na data local do exame. */
const TERMO = (tz: string) => `(SELECT jsonb_build_object('id', t.id, 'canal', t.channel, 'assinado_por', t.signed_by, 'valido_ate', t.valid_until)
   FROM contrast_consents t WHERE t.patient_id = a.patient_id AND t.contrast = ${TIPO} AND t.valid_until >= (a.start_at AT TIME ZONE ${tz})::date
  ORDER BY t.valid_until DESC LIMIT 1)`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, validity_months FROM contrast_consent_settings WHERE active LIMIT 1`);
  return c as { id: string; validity_months: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM contrast_consent_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, validade_meses: c.validity_months, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO contrast_consent_settings (tenant_id, validity_months, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.validade_meses, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_consent_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM contrast_consent_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do termo do contraste');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE contrast_consent_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_consent_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function registrar(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof termoSchema>) {
  const cfg = await config(db);
  if (!cfg) throw new AppError(422, 'TERMO_NAO_CONFIGURADO', 'Configure a validade do termo do contraste antes de registrar');
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [patientId]);
  if (!p) throw notFound('Paciente');
  const { rows: [t] } = await db.query(
    `INSERT INTO contrast_consents (tenant_id, patient_id, contrast, channel, signed_by, relationship, valid_until, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,(now() AT TIME ZONE $8)::date + make_interval(months => $9::int),$7) RETURNING id, valid_until::text AS ate`,
    [ctx.tenantId, patientId, b.contraste, b.canal, b.assinado_por, b.vinculo ?? null, ator(ctx), ctx.timezone, cfg.validity_months]);
  await audit(db, ctx, { entity: 'contrast_consent', entityId: t.id, action: 'assinatura', diff: { paciente_id: patientId, ...b } });
  return { id: t.id as string, paciente_id: patientId, ...b, valido_ate: t.ate as string };
}

export async function historico(db: Db, patientId: string) {
  const { rows } = await db.query(`SELECT *, valid_until::text AS ate FROM contrast_consents WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 50`, [patientId]);
  return { itens: rows.map((t: any) => ({ id: t.id, contraste: t.contrast, canal: t.channel, assinado_por: t.signed_by, vinculo: t.relationship,
    valido_ate: t.ate, registrado: { em: t.recorded_at, por: t.recorded_by } })) };
}

async function estado(db: Db, appointmentId: string, tz: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, pp.requires_contrast, ${TIPO} AS tipo, ${TERMO('$2')} AS termo
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id WHERE a.id = $1`, [appointmentId, tz]);
  return r;
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, ctx: Ctx, appointmentId: string) {
  if (!(await config(db))) return null;
  const e = await estado(db, appointmentId, ctx.timezone);
  if (!e?.requires_contrast || e.termo) return null;
  return `Termo do ${NOME[e.tipo]}: o paciente assina na recepção antes do exame; sem ele, o check-in fica bloqueado.`;
}

export async function exigirNoCheckin(db: Db, tz: string, appointmentId: string) {
  if (!(await config(db))) return;
  const e = await estado(db, appointmentId, tz);
  if (!e?.requires_contrast || e.termo) return;
  throw new AppError(422, 'TERMO_CONTRASTE_PENDENTE', `Falta o termo de consentimento do ${NOME[e.tipo]} válido na data do exame`, { contraste: e.tipo });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, validade_meses: null, resumo: { exames: 0, sem_termo: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, a.patient_id, p.name, p.medical_record, pr.name AS exame, ${TIPO} AS tipo, ${TERMO('$2')} AS termo
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id AND pp.requires_contrast
       JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { id: r.patient_id, nome: r.name, prontuario: r.medical_record }, contraste: r.tipo, termo: r.termo }));
  return { data: dia, validade_meses: cfg.validity_months, resumo: { exames: itens.length, sem_termo: itens.filter((i) => !i.termo).length }, itens };
}
