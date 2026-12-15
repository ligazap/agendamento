/**
 * Acompanhante obrigatório (ADR-212).
 *  - Regra por procedimento: idade mínima (16 a 21; padrão 18), o motivo (sedação, anestesia...) e se o check-in fica
 *    bloqueado sem o acompanhante conferido. Uma regra ativa por procedimento; só é desativada.
 *  - Nome, parentesco e telefone (cifrado) do acompanhante vêm pelo bot (com o telefone do paciente) ou pela recepção;
 *    quem informa declara a idade mínima. Pode ser trocado até a conferência na chegada; depois, não muda.
 *  - Check-in (em atendimento) com a regra que bloqueia: exige o acompanhante conferido (ACOMPANHANTE_NAO_CONFERIDO).
 *  - Véspera: lembrete ao paciente pelo pg_cron (appointment.companion_reminder). Painel do dia: conferido, informado, faltando.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment } from './appointments.js';   // importação circular: só usado dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const regraSchema = z.object({
  procedimento_id: z.string().uuid(),
  idade_minima: z.number().int().min(16).max(21).default(18),
  motivo: z.string().trim().min(3).max(200),
  bloqueia_checkin: z.boolean().default(true),
}).strict();
const dados = {
  nome: z.string().trim().min(3).max(120),
  parentesco: z.string().trim().min(3).max(40),
  telefone_acompanhante: z.string().trim().transform((t) => normalizePhone(t)).refine((t) => /^\+\d{12,15}$/.test(t), 'telefone inválido').optional(),
};
export const informarSchema = z.object({ telefone: z.string().optional(), cpf: z.string().optional(),   // posse, como ownershipSchema
  ...dados, idade_minima_declarada: z.literal(true) }).strict();
export const conferirSchema = z.object({
  nome: dados.nome.optional(), parentesco: dados.parentesco.optional(), telefone_acompanhante: dados.telefone_acompanhante,
  observacao: z.string().trim().max(300).optional(),
}).strict();
export const diaSchema = z.object({ data: isoDia.optional() });

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT r.*, p.name AS procedimento, p.code FROM procedure_companion_rules r JOIN procedures p ON p.id = r.procedure_id
      ORDER BY r.active DESC, p.name, r.created_at DESC LIMIT 200`);
  return { itens: rows.map((r: any) => ({ id: r.id, ativa: r.active, procedimento: { id: r.procedure_id, codigo: r.code, nome: r.procedimento },
    idade_minima: r.min_age, motivo: r.reason, bloqueia_checkin: r.block_checkin, criada: { em: r.created_at, por: r.created_by },
    desativada: r.deactivated_at ? { em: r.deactivated_at, por: r.deactivated_by } : null })) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [proc] } = await db.query(`SELECT id, name FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
  if (!proc) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM procedure_companion_rules WHERE procedure_id = $1 AND active`, [proc.id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', `Já existe regra ativa para ${proc.name}: desative-a antes`, { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO procedure_companion_rules (tenant_id, procedure_id, min_age, reason, block_checkin, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, proc.id, b.idade_minima, b.motivo, b.bloqueia_checkin, ator(ctx)]);
  await audit(db, ctx, { entity: 'companion_rule', entityId: r.id, action: 'criacao',
    diff: { procedimento: proc.name, idade_minima: b.idade_minima, bloqueia_checkin: b.bloqueia_checkin } });
  return { id: r.id as string, procedimento: proc.name, idade_minima: b.idade_minima, motivo: b.motivo, bloqueia_checkin: b.bloqueia_checkin, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM procedure_companion_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de acompanhante');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE procedure_companion_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'companion_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function regraDo(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT r.* FROM appointments a JOIN procedure_companion_rules r ON r.procedure_id = a.procedure_id AND r.active WHERE a.id = $1`, [appointmentId]);
  return r ?? null;
}
const acompanhanteView = (c: any) => c ? { nome: c.name, parentesco: c.relationship, telefone: c.telefone ?? null,
  informado: { em: c.registered_at, por: c.registered_by }, conferido: c.checked_at ? { em: c.checked_at, por: c.checked_by, observacao: c.check_note } : null } : null;

async function gravar(db: Db, ctx: Ctx, appointmentId: string, d: { nome: string; parentesco: string; telefone?: string }) {
  await db.query(
    `INSERT INTO appointment_companions (tenant_id, appointment_id, name, relationship, phone_enc, adult_declared, registered_by)
     VALUES ($1,$2,$3,$4, CASE WHEN $5::text IS NULL THEN NULL ELSE private.pii_enc($5) END, true, $6)
     ON CONFLICT (tenant_id, appointment_id) DO UPDATE SET name = excluded.name, relationship = excluded.relationship,
        phone_enc = coalesce(excluded.phone_enc, appointment_companions.phone_enc), registered_by = excluded.registered_by, updated_at = now()`,
    [ctx.tenantId, appointmentId, d.nome, d.parentesco, d.telefone ?? null, ator(ctx)]);
}

export async function informar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof informarSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const regra = await regraDo(db, appointmentId);
  if (!regra) throw new AppError(422, 'ACOMPANHANTE_NAO_EXIGIDO', 'Este procedimento não exige acompanhante');
  const { rows: [ja] } = await db.query(`SELECT checked_at FROM appointment_companions WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (ja?.checked_at) throw new AppError(409, 'JA_CONFERIDO', 'O acompanhante já foi conferido na chegada');
  await gravar(db, ctx, appointmentId, { nome: b.nome, parentesco: b.parentesco, telefone: b.telefone_acompanhante });
  await audit(db, ctx, { entity: 'appointment_companion', entityId: appointmentId, action: ja ? 'troca' : 'informado',
    diff: { parentesco: b.parentesco } });
  return { agendamento: { id: appointmentId, protocolo: dto.protocolo }, acompanhante: { nome: b.nome, parentesco: b.parentesco },
           idade_minima: regra.min_age, motivo: regra.reason, conferido: false };
}

/** Na chegada: a recepção confere o documento do acompanhante (e pode corrigir ou informar os dados ali mesmo). */
export async function conferir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferirSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, protocol, status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${a.status}`);
  const regra = await regraDo(db, appointmentId);
  if (!regra) throw new AppError(422, 'ACOMPANHANTE_NAO_EXIGIDO', 'Este procedimento não exige acompanhante');
  const { rows: [c] } = await db.query(`SELECT * FROM appointment_companions WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (c?.checked_at) throw new AppError(409, 'JA_CONFERIDO', 'O acompanhante já foi conferido na chegada');
  if (!c && !(b.nome && b.parentesco)) throw new AppError(422, 'ACOMPANHANTE_NAO_INFORMADO', 'Informe o nome e o parentesco do acompanhante');
  if (b.nome || b.parentesco || b.telefone_acompanhante)
    await gravar(db, ctx, appointmentId, { nome: b.nome ?? c.name, parentesco: b.parentesco ?? c.relationship, telefone: b.telefone_acompanhante });
  await db.query(`UPDATE appointment_companions SET checked_at = now(), checked_by = $2, check_note = $3 WHERE appointment_id = $1`,
    [appointmentId, ator(ctx), b.observacao ?? null]);
  await audit(db, ctx, { entity: 'appointment_companion', entityId: appointmentId, action: 'conferido', reason: b.observacao });
  return { agendamento: { id: appointmentId, protocolo: a.protocol }, conferido: true };
}

/** Check-in (→ em atendimento): com a regra que bloqueia, o acompanhante tem de estar conferido. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT r.min_age, r.reason, c.checked_at FROM appointments a
       JOIN procedure_companion_rules r ON r.procedure_id = a.procedure_id AND r.active AND r.block_checkin
       LEFT JOIN appointment_companions c ON c.appointment_id = a.id WHERE a.id = $1`, [appointmentId]);
  if (r && !r.checked_at)
    throw new AppError(422, 'ACOMPANHANTE_NAO_CONFERIDO', `Procedimento exige acompanhante de ${r.min_age} anos ou mais (${r.reason}): confira o acompanhante antes do check-in`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, p.name, p.medical_record, pr.name AS procedimento, r.min_age, r.reason, r.block_checkin,
            c.name AS c_nome, c.relationship, c.registered_at, c.registered_by, c.checked_at, c.checked_by, c.check_note,
            CASE WHEN c.phone_enc IS NULL THEN NULL ELSE private.pii_dec(c.phone_enc) END AS telefone,
            (SELECT sent_at FROM companion_reminders x WHERE x.appointment_id = a.id) AS lembrete_em
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN procedure_companion_rules r ON r.procedure_id = a.procedure_id AND r.active
       LEFT JOIN appointment_companions c ON c.appointment_id = a.id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status,
    paciente: { nome: r.name, prontuario: r.medical_record }, procedimento: r.procedimento,
    exigencia: { idade_minima: r.min_age, motivo: r.reason, bloqueia_checkin: r.block_checkin }, lembrete_em: r.lembrete_em,
    acompanhante: acompanhanteView(r.c_nome ? { name: r.c_nome, relationship: r.relationship, telefone: r.telefone, registered_at: r.registered_at,
      registered_by: r.registered_by, checked_at: r.checked_at, checked_by: r.checked_by, check_note: r.check_note } : null),
    situacao: r.checked_at ? 'conferido' : r.c_nome ? 'informado' : 'faltando' }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, conferidos: conta('conferido'), informados: conta('informado'), faltando: conta('faltando') }, itens };
}
