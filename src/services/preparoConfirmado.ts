/**
 * Preparo confirmado (ADR-214).
 *  - Regra por preparo (jejum, suspensão de remédio, contraste): uma ativa por preparo; só é desativada.
 *  - Véspera: o pg_cron pergunta ao paciente se fez o preparo (appointment.prep_check), uma vez por agendamento.
 *  - A resposta (confirmado, não fez, dúvida) vem pelo bot (com o telefone do titular), pelo portal ou pela recepção; pode
 *    ser trocada até o check-in.
 *  - Check-in (em atendimento) com a regra que bloqueia: exige o preparo confirmado (PREPARO_NAO_CONFIRMADO).
 *  - Painel do dia: confirmado, não fez, dúvida, sem resposta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment } from './appointments.js';   // importação circular: só dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const canal = (ctx: Ctx) => ((ctx as { actorType?: string }).actorType === 'paciente' ? 'portal' : ctx.isBot ? 'bot' : 'recepcao');
export const RESPOSTAS = ['confirmado', 'nao_fez', 'duvida'] as const;

export const regraSchema = z.object({ preparo_id: z.string().uuid(), bloqueia_checkin: z.boolean().default(true) }).strict();
export const respostaSchema = z.object({ telefone: z.string().optional(), cpf: z.string().optional(),   // posse, como ownershipSchema
  resposta: z.enum(RESPOSTAS), observacao: z.string().trim().max(300).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT r.*, p.title, p.code, (SELECT count(*)::int FROM procedures x WHERE x.preparo_id = r.preparo_id AND x.active) AS procedimentos
       FROM prep_confirmation_rules r JOIN preparos p ON p.id = r.preparo_id ORDER BY r.active DESC, p.title, r.created_at DESC LIMIT 200`);
  const { rows: preparos } = await db.query(`SELECT id, code, title FROM preparos ORDER BY title LIMIT 200`);
  return { preparos: preparos.map((p: any) => ({ id: p.id, codigo: p.code, titulo: p.title })),
    itens: rows.map((r: any) => ({ id: r.id, ativa: r.active, preparo: { id: r.preparo_id, codigo: r.code, titulo: r.title },
      procedimentos: r.procedimentos, bloqueia_checkin: r.block_checkin, criada: { em: r.created_at, por: r.created_by },
      desativada: r.deactivated_at ? { em: r.deactivated_at, por: r.deactivated_by } : null })) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, title FROM preparos WHERE id = $1`, [b.preparo_id]);
  if (!p) throw notFound('Preparo');
  const { rows: [dup] } = await db.query(`SELECT id FROM prep_confirmation_rules WHERE preparo_id = $1 AND active`, [p.id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', `Já existe regra ativa para ${p.title}: desative-a antes`, { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO prep_confirmation_rules (tenant_id, preparo_id, block_checkin, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, p.id, b.bloqueia_checkin, ator(ctx)]);
  await audit(db, ctx, { entity: 'prep_rule', entityId: r.id, action: 'criacao', diff: { preparo: p.title, bloqueia_checkin: b.bloqueia_checkin } });
  return { id: r.id as string, preparo: p.title, bloqueia_checkin: b.bloqueia_checkin, ativa: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM prep_confirmation_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de preparo');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE prep_confirmation_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'prep_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function regraDo(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT r.*, pp.title FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id
       JOIN prep_confirmation_rules r ON r.preparo_id = pp.id AND r.active WHERE a.id = $1`, [appointmentId]);
  return r ?? null;
}

export async function responder(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof respostaSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const regra = await regraDo(db, appointmentId);
  if (!regra) throw new AppError(422, 'PREPARO_NAO_EXIGIDO', 'Este procedimento não pede confirmação de preparo');
  const { rows: [ja] } = await db.query(`SELECT answer FROM prep_confirmations WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  await db.query(
    `INSERT INTO prep_confirmations (tenant_id, appointment_id, answer, channel, note, answered_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, appointment_id) DO UPDATE SET answer = excluded.answer, channel = excluded.channel, note = excluded.note,
        answered_by = excluded.answered_by, answered_at = now()`,
    [ctx.tenantId, appointmentId, b.resposta, canal(ctx), b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'prep_confirmation', entityId: appointmentId, action: ja ? 'troca' : 'resposta',
    oldStatus: ja?.answer, newStatus: b.resposta, reason: b.observacao });
  const nome = String(dto.paciente.nome ?? '').split(' ')[0];
  const mensagem = b.resposta === 'confirmado' ? `Obrigado, ${nome}! Preparo confirmado. Até amanhã.`
    : b.resposta === 'nao_fez' ? `Entendido, ${nome}. Sem o preparo, o exame pode não ser feito: a recepção vai falar com você para remarcar.`
    : `Certo, ${nome}. A equipe vai tirar a sua dúvida sobre o preparo em breve.`;
  return { agendamento: { id: appointmentId, protocolo: dto.protocolo }, preparo: regra.title, resposta: b.resposta,
    precisa_contato: b.resposta !== 'confirmado', mensagem_whatsapp: mensagem };
}

/** Check-in (→ em atendimento): com a regra que bloqueia, o preparo tem de estar confirmado. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT pp.title, c.answer FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id
       JOIN prep_confirmation_rules r ON r.preparo_id = pp.id AND r.active AND r.block_checkin
       LEFT JOIN prep_confirmations c ON c.appointment_id = a.id WHERE a.id = $1`, [appointmentId]);
  if (r && r.answer !== 'confirmado')
    throw new AppError(422, 'PREPARO_NAO_CONFIRMADO', `Confirme com o paciente o preparo (${r.title}) antes do check-in`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, p.name, p.medical_record, pr.name AS procedimento, pp.title AS preparo, r.block_checkin,
            c.answer, c.channel, c.note, c.answered_at, c.answered_by,
            (SELECT sent_at FROM prep_reminders x WHERE x.appointment_id = a.id) AS pergunta_em
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN preparos pp ON pp.id = pr.preparo_id JOIN prep_confirmation_rules r ON r.preparo_id = pp.id AND r.active
       LEFT JOIN prep_confirmations c ON c.appointment_id = a.id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY (c.answer IS DISTINCT FROM 'confirmado') DESC, a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status,
    paciente: { nome: r.name, prontuario: r.medical_record }, procedimento: r.procedimento, preparo: r.preparo, bloqueia_checkin: r.block_checkin,
    pergunta_em: r.pergunta_em, situacao: (r.answer ?? 'sem_resposta') as string,
    resposta: r.answer ? { canal: r.channel, observacao: r.note, em: r.answered_at, por: r.answered_by } : null }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, confirmados: conta('confirmado'), nao_fez: conta('nao_fez'), duvida: conta('duvida'),
    sem_resposta: conta('sem_resposta') }, itens };
}
