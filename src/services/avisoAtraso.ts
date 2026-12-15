/**
 * Aviso de atraso (ADR-213).
 *  - O paciente avisa pelo bot (com o telefone do titular), pelo portal ou pela recepção quantos minutos vai se atrasar,
 *    nas 12 horas antes do horário (ou até 1 hora depois dele).
 *  - Dentro da tolerância (a do procedimento, senão a padrão do hospital, senão 15 minutos): o horário fica mantido e a
 *    recepção vê o aviso no painel do dia.
 *  - Fora dela: até 3 horários do mesmo profissional e procedimento a partir da chegada prevista (hoje ou nos próximos
 *    7 dias); o paciente remarca ali mesmo, ou a recepção decide receber assim mesmo (mantido).
 *  - Um aviso por agendamento: o segundo, ainda aberto, atualiza os minutos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure } from './catalog.js';
import { findSlots } from './availability.js';
import { assertOwnership, getAppointment, rescheduleAppointment } from './appointments.js';   // importação circular: só dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const PADRAO_MIN = 15;
const canal = (ctx: Ctx) => ((ctx as { actorType?: string }).actorType === 'paciente' ? 'portal' : ctx.isBot ? 'bot' : 'recepcao');
const fmt = (d: Date | string, tz: string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const toleranciaSchema = z.object({
  procedimento_id: z.string().uuid().optional(),
  minutos: z.number().int().min(5).max(60),
}).strict();
export const avisoSchema = z.object({ telefone: z.string().optional(), cpf: z.string().optional(),   // posse, como ownershipSchema
  minutos: z.number().int().min(1).max(240), observacao: z.string().trim().max(300).optional() }).strict();
export const remarcarSchema = z.object({ telefone: z.string().optional(), cpf: z.string().optional(), slot_token: z.string().min(10) }).strict();
export const manterSchema = z.object({ observacao: z.string().trim().max(300).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

// ---------------------------------------------------------------- tolerâncias
export async function tolerancias(db: Db) {
  const { rows } = await db.query(
    `SELECT t.*, p.name AS procedimento, p.code FROM late_tolerances t LEFT JOIN procedures p ON p.id = t.procedure_id
      ORDER BY t.active DESC, t.procedure_id IS NOT NULL, p.name, t.created_at DESC LIMIT 200`);
  return { padrao_sem_regra: PADRAO_MIN, itens: rows.map((t: any) => ({ id: t.id, ativa: t.active, minutos: t.tolerance_min,
    procedimento: t.procedure_id ? { id: t.procedure_id, codigo: t.code, nome: t.procedimento } : null,
    criada: { em: t.created_at, por: t.created_by }, desativada: t.deactivated_at ? { em: t.deactivated_at, por: t.deactivated_by } : null })) };
}

export async function criarTolerancia(db: Db, ctx: Ctx, b: z.infer<typeof toleranciaSchema>) {
  let nome = 'padrão do hospital';
  if (b.procedimento_id) {
    const { rows: [p] } = await db.query(`SELECT id, name FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
    if (!p) throw notFound('Procedimento');
    nome = p.name;
  }
  const { rows: [dup] } = await db.query(`SELECT id FROM late_tolerances WHERE procedure_id IS NOT DISTINCT FROM $1 AND active`, [b.procedimento_id ?? null]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', `Já existe tolerância ativa (${nome}): desative-a antes`, { id: dup.id });
  const { rows: [t] } = await db.query(
    `INSERT INTO late_tolerances (tenant_id, procedure_id, tolerance_min, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.procedimento_id ?? null, b.minutos, ator(ctx)]);
  await audit(db, ctx, { entity: 'late_tolerance', entityId: t.id, action: 'criacao', diff: { procedimento: nome, minutos: b.minutos } });
  return { id: t.id as string, procedimento: nome, minutos: b.minutos, ativa: true };
}

export async function desativarTolerancia(db: Db, ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`SELECT id, active FROM late_tolerances WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Tolerância de atraso');
  if (!t.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE late_tolerances SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'late_tolerance', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function toleranciaDe(db: Db, procedureId: string) {
  const { rows: [t] } = await db.query(
    `SELECT tolerance_min FROM late_tolerances WHERE active AND (procedure_id = $1 OR procedure_id IS NULL)
      ORDER BY procedure_id IS NULL LIMIT 1`, [procedureId]);
  return (t?.tolerance_min as number | undefined) ?? PADRAO_MIN;
}

// ---------------------------------------------------------------- aviso
/** Até 3 horários do mesmo profissional e procedimento a partir da chegada prevista. */
async function opcoes(db: Db, ctx: Ctx, a: { procedure_id: string; professional_id: string | null }, eta: Date) {
  const proc = await getProcedure(db, a.procedure_id);
  const dia = eta.toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const ate = new Date(Date.parse(`${dia}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const slots = await findSlots(db, { ...ctx, isBot: false }, { procedure: proc, protocol: null, professionalId: a.professional_id,
    from: dia, to: ate, limit: 3, perDay: 3, minStart: eta });
  return slots.slice(0, 3).map((s) => ({
    slot_token: encodeSlot({ tn: ctx.tenantId, pc: proc.id, tp: null, s: s.start_at.toISOString(), e: s.end_at.toISOString(),
      pf: s.professional_id, rm: s.room_id, eq: s.equipment_id, ch: s.chair_id, bd: s.bed_id }),
    inicio: s.start_at, inicio_local: fmt(s.start_at, ctx.timezone), profissional: s.professional_name, sala: s.room_name }));
}

export async function avisar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof avisoSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const inicio = new Date(dto.inicio), agora = Date.now();
  if (inicio.getTime() - agora > 12 * 3_600_000 || agora - inicio.getTime() > 3_600_000)
    throw new AppError(422, 'AVISO_FORA_DA_JANELA', 'O aviso de atraso vale nas 12 horas antes do horário (ou até 1 hora depois dele)');
  const { rows: [ja] } = await db.query(`SELECT id, status FROM late_arrival_notices WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (ja && ja.status !== 'aberto') throw new AppError(409, 'AVISO_ENCERRADO', 'O aviso de atraso deste agendamento já foi resolvido');
  const tol = await toleranciaDe(db, dto._internal.procedure_id);
  const eta = new Date(inicio.getTime() + b.minutos * 60_000);
  const decisao = b.minutos <= tol ? 'dentro' : 'fora';
  const { rows: [n] } = await db.query(
    `INSERT INTO late_arrival_notices (tenant_id, appointment_id, minutes, eta, channel, tolerance_min, decision, note, registered_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (tenant_id, appointment_id) DO UPDATE SET minutes = excluded.minutes, eta = excluded.eta, channel = excluded.channel,
        tolerance_min = excluded.tolerance_min, decision = excluded.decision, note = coalesce(excluded.note, late_arrival_notices.note),
        registered_by = excluded.registered_by, updated_at = now()
     RETURNING id`,
    [ctx.tenantId, appointmentId, b.minutos, eta, canal(ctx), tol, decisao, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'late_arrival_notice', entityId: n.id, action: ja ? 'atualizacao' : 'aviso', diff: { minutos: b.minutos, tolerancia: tol, decisao } });
  const ops = decisao === 'fora' ? await opcoes(db, ctx, { procedure_id: dto._internal.procedure_id, professional_id: dto._internal.professional_id }, eta) : [];
  const nome = String(dto.paciente.nome ?? '').split(' ')[0];
  const mensagem = decisao === 'dentro'
    ? `Tudo certo, ${nome}! Avisamos a recepção: seu horário das ${fmt(inicio, ctx.timezone).slice(-5)} fica mantido (tolerância de ${tol} minutos).`
    : `${nome}, ${b.minutos} minutos passa da tolerância de ${tol} minutos para ${dto.procedimento.nome}. `
      + (ops.length ? `Podemos remarcar para: ${ops.map((o, i) => `${i + 1}) ${o.inicio_local}`).join('; ')}. Qual prefere?`
                    : 'A recepção vai falar com você para combinar um novo horário.');
  return { id: n.id as string, agendamento: { id: appointmentId, protocolo: dto.protocolo, inicio: dto.inicio },
    minutos: b.minutos, tolerancia_minutos: tol, chegada_prevista: eta, decisao, opcoes: ops, mensagem_whatsapp: mensagem };
}

async function travar(db: Db, id: string) {
  const { rows: [n] } = await db.query(`SELECT * FROM late_arrival_notices WHERE id = $1 FOR UPDATE`, [id]);
  if (!n) throw notFound('Aviso de atraso');
  if (n.status !== 'aberto') throw new AppError(409, 'AVISO_ENCERRADO', 'O aviso de atraso já foi resolvido');
  return n;
}

/** Fora da tolerância: o paciente (ou a recepção) escolhe um dos horários a partir da chegada prevista. */
export async function remarcar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof remarcarSchema>) {
  const n = await travar(db, id);
  if (n.decision !== 'fora') throw new AppError(422, 'DENTRO_DA_TOLERANCIA', 'O atraso está dentro da tolerância: o horário fica mantido');
  const dto = await getAppointment(db, ctx, n.appointment_id, true);
  await assertOwnership(db, ctx, dto, b);
  // como na antecipação: a remarcação sai pela equipe (sem a antecedência mínima do bot)
  const r = await rescheduleAppointment(db, { ...ctx, isBot: false }, n.appointment_id, { slot_token: b.slot_token, motivo: `Atraso avisado de ${n.minutes} minutos` });
  const { rows: [novo] } = await db.query(`SELECT start_at, professional_id, procedure_id FROM appointments WHERE id = $1`, [r.novo_agendamento.id]);
  if (new Date(novo.start_at) < new Date(n.eta)) throw new AppError(422, 'HORARIO_ANTES_DA_CHEGADA', 'O novo horário é antes da chegada prevista');
  if (novo.procedure_id !== dto._internal.procedure_id || novo.professional_id !== dto._internal.professional_id)
    throw new AppError(422, 'HORARIO_DIFERENTE', 'O novo horário tem de ser do mesmo procedimento e profissional');
  await db.query(`UPDATE late_arrival_notices SET status = 'remarcado', new_appointment_id = $2, closed_at = now(), closed_by = $3, updated_at = now() WHERE id = $1`,
    [id, r.novo_agendamento.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'late_arrival_notice', entityId: id, action: 'remarcacao', oldStatus: 'aberto', newStatus: 'remarcado',
    diff: { de: dto.protocolo, para: r.novo_agendamento.protocolo } });
  return { id, status: 'remarcado', ...r };
}

/** A recepção decide receber o paciente assim mesmo (fora da tolerância) ou dá o aviso por visto. */
export async function manter(db: Db, ctx: Ctx, id: string, b: z.infer<typeof manterSchema>) {
  const n = await travar(db, id);
  await db.query(`UPDATE late_arrival_notices SET status = 'mantido', note = coalesce($2, note), closed_at = now(), closed_by = $3, updated_at = now() WHERE id = $1`,
    [id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'late_arrival_notice', entityId: id, action: 'mantido', oldStatus: 'aberto', newStatus: 'mantido', reason: b.observacao });
  return { id, status: 'mantido', decisao: n.decision };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT n.*, a.protocol, a.start_at, a.status AS ap_status, p.name, p.medical_record, pr.name AS procedimento, pf.name AS profissional,
            na.protocol AS novo_protocolo, na.start_at AS novo_inicio
       FROM late_arrival_notices n JOIN appointments a ON a.id = n.appointment_id JOIN patients p ON p.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN appointments na ON na.id = n.new_appointment_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date
      ORDER BY (n.status = 'aberto') DESC, a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((n: any) => ({ id: n.id, status: n.status, decisao: n.decision, minutos: n.minutes, tolerancia_minutos: n.tolerance_min,
    chegada_prevista: n.eta, canal: n.channel, observacao: n.note, avisado: { em: n.updated_at, por: n.registered_by },
    agendamento: { id: n.appointment_id, protocolo: n.protocol, inicio: n.start_at, status: n.ap_status },
    paciente: { nome: n.name, prontuario: n.medical_record }, procedimento: n.procedimento, profissional: n.profissional,
    novo_agendamento: n.new_appointment_id ? { id: n.new_appointment_id, protocolo: n.novo_protocolo, inicio: n.novo_inicio } : null,
    encerrado: n.closed_at ? { em: n.closed_at, por: n.closed_by } : null }));
  const conta = (f: (i: typeof itens[number]) => boolean) => itens.filter(f).length;
  return { data: dia, resumo: { total: itens.length, abertos: conta((i) => i.status === 'aberto'), fora_da_tolerancia: conta((i) => i.decisao === 'fora'),
    remarcados: conta((i) => i.status === 'remarcado'), mantidos: conta((i) => i.status === 'mantido') }, itens };
}
