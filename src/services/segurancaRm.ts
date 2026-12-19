/**
 * Segurança na ressonância (ADR-229).
 *  - Cada exame de ressonância (procedimento de modalidade ressonancia) abre, na marcação, o questionário de segurança.
 *    Na remarcação, as respostas do agendamento anterior seguem para o novo.
 *  - Respostas pelo bot (com o telefone do titular), pelo portal ou pela recepção. Sem item de risco: liberado. Com item
 *    de risco (marcapasso, neuroestimulador, implante coclear, clipe de aneurisma, metal no corpo, bomba implantada,
 *    prótese ou stent há menos de 6 semanas): o radiologista decide (aprovado ou contraindicado; definitivo).
 *    Claustrofobia não é risco: vira um aviso para a equipe.
 *  - Check-in: só liberado ou aprovado (RM_TRIAGEM_PENDENTE, RM_AGUARDA_RADIOLOGISTA, RM_CONTRAINDICADA).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment } from './appointments.js';   // importação circular: só dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const canal = (ctx: Ctx) => ((ctx as { actorType?: string }).actorType === 'paciente' ? 'portal' : ctx.isBot ? 'bot' : 'recepcao');

export const ITENS: Record<string, string> = {
  marcapasso: 'Marcapasso ou desfibrilador (CDI)',
  neuroestimulador: 'Neuroestimulador ou estimulador implantado',
  implante_coclear: 'Implante coclear',
  clipe_aneurisma: 'Clipe de aneurisma cerebral',
  metal_no_corpo: 'Fragmento metálico no corpo ou nos olhos',
  bomba_implantada: 'Bomba de infusão ou de insulina implantada',
  protese_recente: 'Cirurgia com prótese ou stent há menos de 6 semanas',
};
const sim = z.boolean();
export const respostaSchema = z.object({
  telefone: z.string().optional(), cpf: z.string().optional(),   // posse, como ownershipSchema
  respostas: z.object({ marcapasso: sim, neuroestimulador: sim, implante_coclear: sim, clipe_aneurisma: sim, metal_no_corpo: sim,
    bomba_implantada: sim, protese_recente: sim, claustrofobia: sim.default(false) }).strict(),
  observacao: z.string().trim().max(300).optional(),
}).strict();
export const revisaoSchema = z.object({
  decisao: z.enum(['aprovado', 'contraindicado']),
  radiologista: z.string().trim().min(3).max(120),
  motivo: z.string().trim().min(5).max(500),
}).strict();
export const painelSchema = z.object({ situacao: z.enum(['abertas', 'pendente', 'risco', 'liberado', 'aprovado', 'contraindicado', 'todas']).optional() });

/** Na marcação (criarAgendamento, depois do INSERT). Devolve o aviso, ou null se não é ressonância. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; modalidade: string | null; origemId?: string | null }) {
  if (a.modalidade !== 'ressonancia') return null;
  const { rows: [o] } = a.origemId ? await db.query(
    `SELECT status, answers, risk_items, answered_by, answered_at FROM mri_safety_screenings WHERE appointment_id = $1 AND status IN ('liberado','risco')`,
    [a.origemId]) : { rows: [] as any[] };
  await db.query(
    `INSERT INTO mri_safety_screenings (tenant_id, appointment_id, patient_id, status, answers, risk_items, answered_by, answered_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, a.appointmentId, a.patientId, o?.status ?? 'pendente', o?.answers ?? null, o?.risk_items ?? [], o?.answered_by ?? null, o?.answered_at ?? null]);
  return o ? null : 'Ressonância: responda o questionário de segurança (marcapasso, implantes, metal) antes do exame; sem ele, o check-in fica bloqueado.';
}

export async function responder(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof respostaSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const { rows: [t] } = await db.query(`SELECT id, status FROM mri_safety_screenings WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (!t) throw new AppError(422, 'TRIAGEM_NAO_EXIGIDA', 'Este exame não é de ressonância');
  if (['aprovado', 'contraindicado'].includes(t.status))
    throw new AppError(409, 'TRIAGEM_DECIDIDA', `O radiologista já decidiu: ${t.status}`);
  const riscos = Object.keys(ITENS).filter((k) => (b.respostas as Record<string, boolean>)[k]);
  const status = riscos.length ? 'risco' : 'liberado';
  await db.query(
    `UPDATE mri_safety_screenings SET status = $2, answers = $3, risk_items = $4, answered_by = $5, answered_at = now() WHERE id = $1`,
    [t.id, status, JSON.stringify({ ...b.respostas, ...(b.observacao ? { observacao: b.observacao } : {}), canal: canal(ctx) }), riscos, ator(ctx)]);
  await audit(db, ctx, { entity: 'mri_safety_screening', entityId: t.id, action: t.status === 'pendente' ? 'resposta' : 'troca',
    oldStatus: t.status, newStatus: status, diff: { riscos } });
  const nome = String(dto.paciente.nome ?? '').split(' ')[0];
  return { id: t.id as string, situacao: status, riscos: riscos.map((k) => ITENS[k]), claustrofobia: b.respostas.claustrofobia,
    mensagem_whatsapp: status === 'liberado'
      ? `Obrigado, ${nome}! Questionário da ressonância respondido. Retire objetos de metal antes do exame.`
      : `Obrigado, ${nome}. Pelo que você respondeu, o radiologista vai avaliar a segurança do exame e a equipe entra em contato antes da data.` };
}

export async function revisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisaoSchema>) {
  const { rows: [t] } = await db.query(`SELECT id, status FROM mri_safety_screenings WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Triagem da ressonância');
  if (t.status !== 'risco') throw new AppError(422, 'TRIAGEM_SEM_RISCO', `A triagem está ${t.status}: o radiologista decide só a que tem risco`);
  await db.query(`UPDATE mri_safety_screenings SET status = $2, reviewer = $3, review_reason = $4, reviewed_by = $5, reviewed_at = now() WHERE id = $1`,
    [id, b.decisao, b.radiologista, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'mri_safety_screening', entityId: id, action: 'revisao', oldStatus: 'risco', newStatus: b.decisao, reason: b.motivo,
    diff: { radiologista: b.radiologista } });
  return { id, situacao: b.decisao };
}

/** No check-in: só liberado ou aprovado. Agendamento sem triagem (anterior ao módulo) passa. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [t] } = await db.query(`SELECT id, status FROM mri_safety_screenings WHERE appointment_id = $1`, [appointmentId]);
  if (!t || ['liberado', 'aprovado'].includes(t.status)) return;
  const [codigo, msg] = t.status === 'pendente' ? ['RM_TRIAGEM_PENDENTE', 'Ressonância: responda o questionário de segurança antes do check-in']
    : t.status === 'risco' ? ['RM_AGUARDA_RADIOLOGISTA', 'Ressonância: o questionário tem item de risco e aguarda a decisão do radiologista']
    : ['RM_CONTRAINDICADA', 'Ressonância contraindicada pelo radiologista: remarque ou troque o exame'];
  throw new AppError(422, codigo, msg, { triagem_id: t.id });
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'abertas';
  const { rows } = await db.query(
    `SELECT t.*, a.protocol, a.start_at, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame
       FROM mri_safety_screenings t JOIN appointments a ON a.id = t.appointment_id JOIN patients p ON p.id = t.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ($1 = 'todas' OR t.status = $1 OR ($1 = 'abertas' AND t.status IN ('pendente','risco')))
        AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY (t.status = 'risco') DESC, a.start_at LIMIT 300`, [sit]);
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE t.status = 'pendente')::int AS pendentes, count(*) FILTER (WHERE t.status = 'risco')::int AS risco,
            count(*) FILTER (WHERE t.status = 'contraindicado')::int AS contraindicados
       FROM mri_safety_screenings t JOIN appointments a ON a.id = t.appointment_id
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() - interval '1 day'`);
  return { situacao: sit, resumo: r, itens: rows.map((t: any) => ({ id: t.id, situacao: t.status,
    riscos: (t.risk_items ?? []).map((k: string) => ITENS[k] ?? k), claustrofobia: t.answers?.claustrofobia === true, observacao: t.answers?.observacao ?? null,
    respondido: t.answered_at ? { por: t.answered_by, em: t.answered_at, canal: t.answers?.canal } : null,
    agendamento: { id: t.appointment_id, protocolo: t.protocol, inicio: t.start_at, status: t.ag_status, exame: t.exame },
    paciente: { nome: t.name, prontuario: t.medical_record },
    decisao: t.reviewed_at ? { radiologista: t.reviewer, motivo: t.review_reason, por: t.reviewed_by, em: t.reviewed_at } : null })) };
}
