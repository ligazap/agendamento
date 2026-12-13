/**
 * Interconsulta: pedido de parecer (ADR-157).
 *  - O médico assistente pede o parecer de outra especialidade (paciente ambulatorial ou internado): pergunta,
 *    prioridade e, se quiser, o especialista. Prazo pela prioridade: urgente 24 h, prioritária 72 h, rotina 7 dias.
 *  - Agendar: uma consulta de parecer (subtipo parecer) da especialidade, pelo núcleo da agenda (o paciente é avisado).
 *  - Responder: o parecer do especialista, registrado uma vez (a recepção ou a secretaria transcreve o do médico).
 *  - Diferente do encaminhamento (ADR-101): o paciente continua com o médico assistente; o pedido tem prazo em horas.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { decodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure, resolveSpecialty } from './catalog.js';
import { resolvePatient } from './patients.js';
import { createAppointment, patientRefSchema } from './appointments.js';
import { MEDICOS } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PRAZO_HORAS = { urgente: 24, prioritaria: 72, rotina: 168 } as const;
export const PRIORIDADES = { urgente: 'Urgente', prioritaria: 'Prioritária', rotina: 'Rotina' } as const;

export const pedidoSchema = z.object({
  paciente: patientRefSchema,
  solicitante_id: z.string().uuid(),
  especialidade: z.string().trim().min(1).max(60),
  profissional_id: z.string().uuid().optional(),
  local: z.enum(['ambulatorial', 'internado']),
  leito: z.string().trim().min(2).max(80).optional(),
  prioridade: z.enum(['rotina', 'prioritaria', 'urgente']),
  pergunta: z.string().trim().min(10).max(2000),
}).strict();
export const agendarSchema = z.object({ slot_token: z.string().min(10), aceita_particular: z.boolean().default(false) }).strict();
export const respostaSchema = z.object({ profissional_id: z.string().uuid(), resposta: z.string().trim().min(10).max(4000) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const listaSchema = z.object({ status: z.enum(['abertas', 'respondida', 'cancelada', 'todas']).default('abertas'), especialidade_id: z.string().uuid().optional() });

const SQL = `SELECT c.*, p.name AS paciente, p.medical_record, s.name AS especialidade, rq.name AS solicitante, tg.name AS alvo, an.name AS respondente,
       a.protocol, a.start_at AS ag_inicio, a.status::text AS ag_status
  FROM consult_requests c JOIN patients p ON p.id = c.patient_id JOIN specialties s ON s.id = c.specialty_id JOIN professionals rq ON rq.id = c.requesting_professional_id
  LEFT JOIN professionals tg ON tg.id = c.target_professional_id LEFT JOIN professionals an ON an.id = c.answered_professional_id
  LEFT JOIN appointments a ON a.id = c.appointment_id`;
const ABERTA = ['pendente', 'agendada'];
const view = (c: any) => ({
  id: c.id as string, codigo: c.code as string, status: c.status as string,
  atrasada: ABERTA.includes(c.status) && new Date(c.due_at) < new Date(),
  paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
  solicitante: { id: c.requesting_professional_id as string, nome: c.solicitante as string },
  especialidade: { id: c.specialty_id as string, nome: c.especialidade as string },
  profissional: c.target_professional_id ? { id: c.target_professional_id as string, nome: c.alvo as string } : null,
  local: c.setting as string, leito: c.location as string | null, prioridade: c.priority as string, prioridade_nome: PRIORIDADES[c.priority as keyof typeof PRIORIDADES],
  pergunta: c.question as string, prazo: c.due_at as Date, pedido: { em: c.created_at as Date, por: c.created_by as string },
  agendamento: c.appointment_id ? { id: c.appointment_id as string, protocolo: c.protocol as string, inicio: c.ag_inicio as Date, status: c.ag_status as string } : null,
  resposta: c.answered_at ? { texto: c.answer as string, profissional: { id: c.answered_professional_id as string, nome: c.respondente as string },
    em: c.answered_at as Date, por: c.answered_by as string, horas: Math.round(((+new Date(c.answered_at) - +new Date(c.created_at)) / 3_600_000) * 10) / 10 } : null,
  cancelamento: c.cancelled_at ? { em: c.cancelled_at as Date, por: c.cancelled_by as string, motivo: c.cancel_reason as string } : null,
});

async function pedido(db: Db, id: string, lock = false) {
  if (lock) await db.query(`SELECT id FROM consult_requests WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [c] } = await db.query(`${SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Interconsulta');
  return c;
}
export async function ver(db: Db, id: string) { return view(await pedido(db, id)); }

async function codigo(db: Db, ctx: Ctx) {
  const ano = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `itc_${ano}`]);
  return `ITC-${ano}-${String(c.value).padStart(6, '0')}`;
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  const esp = await resolveSpecialty(db, b.especialidade);
  const { rows: [sol] } = await db.query(`SELECT kind, specialty_id, active FROM professionals WHERE id = $1`, [b.solicitante_id]);
  if (!sol) throw notFound('Médico solicitante');
  if (!sol.active || !MEDICOS.includes(sol.kind)) throw new AppError(422, 'SOLICITANTE_INVALIDO', 'A interconsulta é pedida por um médico ativo');
  if (sol.specialty_id === esp) throw new AppError(422, 'MESMA_ESPECIALIDADE', 'A interconsulta é para outra especialidade');
  if (b.profissional_id) {
    const { rows: [pf] } = await db.query(`SELECT specialty_id, active FROM professionals WHERE id = $1`, [b.profissional_id]);
    if (!pf) throw notFound('Especialista');
    if (!pf.active || pf.specialty_id !== esp) throw new AppError(422, 'ESPECIALISTA_INVALIDO', 'O especialista indicado não é da especialidade pedida');
  }
  if (b.local === 'internado' && !b.leito) throw new AppError(422, 'LEITO_OBRIGATORIO', 'Informe o leito do paciente internado');
  const pac = await resolvePatient(db, ctx, b.paciente as any);
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO consult_requests (tenant_id, code, patient_id, requesting_professional_id, specialty_id, target_professional_id, setting, location, priority, question, due_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(hours => $11), $12) RETURNING id`,
    [ctx.tenantId, code, pac.id, b.solicitante_id, esp, b.profissional_id ?? null, b.local, b.local === 'internado' ? b.leito : b.leito ?? null, b.prioridade, b.pergunta,
     PRAZO_HORAS[b.prioridade], ator(ctx)]);
  await audit(db, ctx, { entity: 'consult_request', entityId: r.id, action: 'pedido', newStatus: 'pendente',
    diff: { codigo: code, especialidade_id: esp, prioridade: b.prioridade, local: b.local } });
  return ver(db, r.id);
}

export async function agendar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof agendarSchema>) {
  const c = await pedido(db, id, true);
  const refazer = c.status === 'agendada' && ['cancelado', 'faltou', 'reagendado'].includes(c.ag_status);
  if (c.status !== 'pendente' && !refazer) throw new AppError(409, 'INTERCONSULTA_AGENDADA_OU_ENCERRADA', `A interconsulta ${c.code} está ${c.status}`);
  const s = decodeSlot(b.slot_token, ctx.tenantId);
  const p = await getProcedure(db, s.pc);
  if (p.appointment_type !== 'consulta' || p.specialty_id !== c.specialty_id)
    throw new AppError(422, 'PROCEDIMENTO_DE_OUTRA_ESPECIALIDADE', `O horário é de ${p.name}, não de uma consulta de ${c.especialidade}`);
  if (c.target_professional_id && s.pf !== c.target_professional_id)
    throw new AppError(422, 'PROFISSIONAL_DIFERENTE', `A interconsulta pede ${c.alvo}: escolha um horário dele`);
  const ap = await createAppointment(db, ctx, { slot_token: b.slot_token, paciente: { id: c.patient_id }, subtipo: 'parecer',
    aceita_particular: b.aceita_particular, observacoes: `Interconsulta ${c.code}` } as any);
  await db.query(`UPDATE consult_requests SET status = 'agendada', appointment_id = $2 WHERE id = $1`, [id, ap.id]);
  await audit(db, ctx, { entity: 'consult_request', entityId: id, action: 'agendamento', oldStatus: c.status, newStatus: 'agendada', diff: { agendamento: ap.protocolo } });
  return ver(db, id);
}

export async function responder(db: Db, ctx: Ctx, id: string, b: z.infer<typeof respostaSchema>) {
  const c = await pedido(db, id, true);
  if (!ABERTA.includes(c.status)) throw new AppError(409, 'INTERCONSULTA_ENCERRADA', `A interconsulta ${c.code} está ${c.status}`);
  const { rows: [pf] } = await db.query(`SELECT specialty_id, kind FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pf) throw notFound('Especialista');
  if (pf.specialty_id !== c.specialty_id) throw new AppError(422, 'ESPECIALISTA_INVALIDO', `O parecer é de um profissional de ${c.especialidade}`);
  await db.query(`UPDATE consult_requests SET status = 'respondida', answer = $2, answered_professional_id = $3, answered_at = now(), answered_by = $4 WHERE id = $1`,
    [id, b.resposta, b.profissional_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'consult_request', entityId: id, action: 'resposta', oldStatus: c.status, newStatus: 'respondida',
    diff: { codigo: c.code, profissional_id: b.profissional_id, no_prazo: new Date() <= new Date(c.due_at) } });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const c = await pedido(db, id, true);
  if (!ABERTA.includes(c.status)) throw new AppError(409, 'INTERCONSULTA_ENCERRADA', `A interconsulta ${c.code} está ${c.status}`);
  await db.query(`UPDATE consult_requests SET status = 'cancelada', cancel_reason = $2, cancelled_at = now(), cancelled_by = $3 WHERE id = $1`, [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'consult_request', entityId: id, action: 'cancelamento', oldStatus: c.status, newStatus: 'cancelada', reason: b.motivo });
  return ver(db, id);
}

export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const st = q.status === 'abertas' ? ABERTA : q.status === 'todas' ? null : [q.status];
  const { rows } = await db.query(
    `${SQL} WHERE ($1::text[] IS NULL OR c.status = ANY($1)) AND ($2::uuid IS NULL OR c.specialty_id = $2)
      AND (c.status = ANY($3) OR c.created_at > now() - interval '90 days')
      ORDER BY (c.status = ANY($3)) DESC, c.due_at LIMIT 300`, [st, q.especialidade_id ?? null, ABERTA]);
  const { rows: [k] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = ANY($1))::int AS abertas, count(*) FILTER (WHERE status = ANY($1) AND due_at < now())::int AS atrasadas,
            count(*) FILTER (WHERE status = ANY($1) AND priority = 'urgente')::int AS urgentes,
            count(*) FILTER (WHERE status = 'respondida' AND answered_at > now() - interval '30 days')::int AS respondidas_30,
            count(*) FILTER (WHERE status = 'respondida' AND answered_at > now() - interval '30 days' AND answered_at <= due_at)::int AS no_prazo_30,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM answered_at - created_at) / 3600)
              FILTER (WHERE status = 'respondida' AND answered_at > now() - interval '30 days') AS horas_mediana
       FROM consult_requests WHERE ($2::uuid IS NULL OR specialty_id = $2)`, [ABERTA, q.especialidade_id ?? null]);
  return { interconsultas: rows.map(view), contagem: { abertas: k.abertas, atrasadas: k.atrasadas, urgentes: k.urgentes, respondidas_30: k.respondidas_30,
    no_prazo_pct: k.respondidas_30 ? Math.round((k.no_prazo_30 / k.respondidas_30) * 100) : null,
    horas_ate_resposta: k.horas_mediana === null ? null : Math.round(Number(k.horas_mediana) * 10) / 10 } };
}
