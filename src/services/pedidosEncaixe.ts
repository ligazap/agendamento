/**
 * Pedido de encaixe (ADR-153).
 *  - A recepção ou o bot pedem um encaixe: paciente, consulta, profissional, data desejada, turno, urgência e motivo.
 *    Um pedido pendente por paciente, profissional e data.
 *  - A coordenação (administração; o sistema não tem papel de médico) decide:
 *    aprova com o horário e a sala, e o encaixe é criado pelo núcleo da agenda (o paciente recebe a confirmação);
 *    ou recusa com motivo, e o paciente é avisado pelo WhatsApp (evento fit_in_request.declined).
 *  - A fila mostra os pendentes por urgência e data, com a ocupação do profissional no dia pedido.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { createAppointment, patientRefSchema } from './appointments.js';
import { resolvePatient } from './patients.js';
import { getProcedure } from './catalog.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const TURNOS = { manha: 'Manhã', tarde: 'Tarde', qualquer: 'Qualquer turno' } as const;

export const pedidoSchema = z.object({
  paciente: patientRefSchema,
  procedimento: z.string().trim().min(1).max(60),
  profissional_id: z.string().uuid(),
  data_desejada: data,
  turno: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
  urgencia: z.enum(['normal', 'urgente']).default('normal'),
  motivo: z.string().trim().min(5).max(300),
}).strict();
export const aprovarSchema = z.object({
  inicio: z.string().datetime({ offset: true }),
  sala_id: z.string().uuid().optional(),
  aceita_particular: z.boolean().default(false),
  observacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const listaSchema = z.object({ status: z.enum(['pendente', 'aprovado', 'recusado', 'cancelado', 'todos']).default('pendente') });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `pec_${ano}`]);
  return `PEC-${ano}-${String(c.value).padStart(6, '0')}`;
}

const SQL = `SELECT r.*, p.name AS paciente, p.medical_record, p.phone_whatsapp, pr.name AS procedimento, pf.name AS profissional, a.protocol, a.start_at AS ag_inicio,
       (SELECT count(*) FROM appointments x WHERE x.professional_id = r.professional_id AND x.status IN ('agendado','confirmado','em_atendimento','realizado')
           AND (x.start_at AT TIME ZONE $TZ)::date = r.desired_date)::int AS no_dia,
       (SELECT count(*) FROM appointments x WHERE x.professional_id = r.professional_id AND x.subtype = 'encaixe' AND x.status IN ('agendado','confirmado','em_atendimento','realizado')
           AND (x.start_at AT TIME ZONE $TZ)::date = r.desired_date)::int AS encaixes_no_dia
  FROM fit_in_requests r JOIN patients p ON p.id = r.patient_id JOIN procedures pr ON pr.id = r.procedure_id JOIN professionals pf ON pf.id = r.professional_id
  LEFT JOIN appointments a ON a.id = r.appointment_id`;
/** n = posição do parâmetro do fuso horário na consulta. */
const sql = (n: number, where: string) => SQL.replaceAll('$TZ', `$${n}`) + ' ' + where;

const view = (r: any, hoje: string) => ({
  id: r.id as string, codigo: r.code as string, status: r.status as string,
  vencido: r.status === 'pendente' && String(r.desired_date) < hoje,
  paciente: { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string },
  procedimento: { id: r.procedure_id as string, nome: r.procedimento as string }, profissional: { id: r.professional_id as string, nome: r.profissional as string },
  data_desejada: r.desired_date as string, turno: r.shift as string, turno_nome: TURNOS[r.shift as keyof typeof TURNOS], urgencia: r.urgency as string,
  motivo: r.reason as string, origem: r.source as string, ocupacao_no_dia: { agendamentos: r.no_dia as number, encaixes: r.encaixes_no_dia as number },
  pedido: { em: r.created_at as Date, por: r.created_by as string },
  decisao: r.decided_at ? { em: r.decided_at as Date, por: r.decided_by as string, observacao: r.decision_note as string | null } : null,
  agendamento: r.appointment_id ? { id: r.appointment_id as string, protocolo: r.protocol as string, inicio: r.ag_inicio as Date } : null,
});

async function pedido(db: Db, ctx: Ctx, id: string, lock = false) {
  if (lock) await db.query(`SELECT id FROM fit_in_requests WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [r] } = await db.query(sql(2, 'WHERE r.id = $1'), [id, ctx.timezone]);
  if (!r) throw notFound('Pedido de encaixe');
  return r;
}
export async function ver(db: Db, ctx: Ctx, id: string) { return view(await pedido(db, ctx, id), hojeDe(ctx)); }

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  const p = await getProcedure(db, b.procedimento).catch(() => null);
  if (!p) throw notFound('Procedimento');
  if (p.appointment_type !== 'consulta') throw new AppError(422, 'ENCAIXE_INVALIDO', 'Encaixe aplica-se a consultas');
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  if (b.data_desejada < hojeDe(ctx)) throw new AppError(422, 'DATA_PASSADA', 'A data desejada já passou');
  const pac = await resolvePatient(db, ctx, b.paciente as any);
  if ((await db.query(`SELECT 1 FROM fit_in_requests WHERE patient_id = $1 AND professional_id = $2 AND desired_date = $3 AND status = 'pendente'`,
    [pac.id, b.profissional_id, b.data_desejada])).rowCount)
    throw new AppError(409, 'PEDIDO_EXISTENTE', 'Já há um pedido de encaixe pendente deste paciente com este profissional nesta data');
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO fit_in_requests (tenant_id, code, patient_id, procedure_id, professional_id, desired_date, shift, urgency, reason, source, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, code, pac.id, p.id, b.profissional_id, b.data_desejada, b.turno, b.urgencia, b.motivo, ctx.isBot ? 'bot' : 'recepcao', ator(ctx)]);
  await audit(db, ctx, { entity: 'fit_in_request', entityId: r.id, action: 'pedido', newStatus: 'pendente', reason: b.motivo,
                         diff: { codigo: code, procedimento: p.code, profissional_id: b.profissional_id, data: b.data_desejada, urgencia: b.urgencia } });
  return ver(db, ctx, r.id);
}

export async function aprovar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aprovarSchema>) {
  const r = await pedido(db, ctx, id, true);
  if (r.status !== 'pendente') throw new AppError(409, 'PEDIDO_DECIDIDO', `O pedido ${r.code} está ${r.status}`);
  let sala = b.sala_id ?? null;
  if (!sala) {
    const { rows: [t] } = await db.query(
      `SELECT room_id FROM schedule_templates WHERE professional_id = $1 AND active AND appointment_type = 'consulta'
          AND weekday = extract(isodow FROM ($2::timestamptz AT TIME ZONE $3))::int ORDER BY start_time LIMIT 1`, [r.professional_id, b.inicio, ctx.timezone]);
    sala = t?.room_id ?? null;
  }
  if (!sala) throw new AppError(422, 'SALA_OBRIGATORIA', 'O profissional não tem grade nesse dia: escolha a sala');
  const ap = await createAppointment(db, ctx, { procedimento_id: r.procedure_id, inicio: b.inicio, profissional_id: r.professional_id, sala_id: sala,
    subtipo: 'encaixe', paciente: { id: r.patient_id }, aceita_particular: b.aceita_particular,
    encaixe_motivo: `Pedido ${r.code}: ${r.reason}`.slice(0, 500) });
  await db.query(`UPDATE fit_in_requests SET status = 'aprovado', appointment_id = $2, decided_at = now(), decided_by = $3, decision_note = $4 WHERE id = $1`,
    [id, ap.id, ator(ctx), b.observacao ?? null]);
  await audit(db, ctx, { entity: 'fit_in_request', entityId: id, action: 'aprovacao', oldStatus: 'pendente', newStatus: 'aprovado',
                         diff: { codigo: r.code, agendamento: ap.protocolo, inicio: b.inicio } });
  return ver(db, ctx, id);
}

export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const r = await pedido(db, ctx, id, true);
  if (r.status !== 'pendente') throw new AppError(409, 'PEDIDO_DECIDIDO', `O pedido ${r.code} está ${r.status}`);
  await db.query(`UPDATE fit_in_requests SET status = 'recusado', decided_at = now(), decided_by = $2, decision_note = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  let avisado = false;
  if (r.phone_whatsapp) {
    const dia = String(r.desired_date).split('-').reverse().join('/');
    await enqueue(db, ctx.tenantId, 'fit_in_request.declined', {
      pedido: { codigo: r.code, data_desejada: r.desired_date, profissional: r.profissional, procedimento: r.procedimento, motivo: b.motivo },
      paciente: { nome: r.paciente, telefone: r.phone_whatsapp, prontuario: r.medical_record },
      mensagem_whatsapp: [`📅 *${ctx.tenantName}*`, `Olá, ${String(r.paciente).split(' ')[0]}! Não foi possível encaixar sua consulta com ${r.profissional} em ${dia}.`,
        'Responda esta mensagem para escolher outro horário ou entrar na lista de espera.'].join('\n'),
    });
    avisado = true;
  }
  await audit(db, ctx, { entity: 'fit_in_request', entityId: id, action: 'recusa', oldStatus: 'pendente', newStatus: 'recusado', reason: b.motivo, diff: { codigo: r.code, avisado } });
  return { ...(await ver(db, ctx, id)), avisado };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const r = await pedido(db, ctx, id, true);
  if (r.status !== 'pendente') throw new AppError(409, 'PEDIDO_DECIDIDO', `O pedido ${r.code} está ${r.status}`);
  await db.query(`UPDATE fit_in_requests SET status = 'cancelado', decided_at = now(), decided_by = $2, decision_note = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'fit_in_request', entityId: id, action: 'cancelamento', oldStatus: 'pendente', newStatus: 'cancelado', reason: b.motivo, diff: { codigo: r.code } });
  return ver(db, ctx, id);
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(sql(2, `WHERE ($1 = 'todos' OR r.status = $1) AND (r.status = 'pendente' OR r.created_at > now() - interval '60 days')
    ORDER BY r.status = 'pendente' DESC, r.urgency = 'urgente' DESC, r.desired_date, r.created_at LIMIT 300`), [q.status, ctx.timezone]);
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pendente')::int AS pendentes, count(*) FILTER (WHERE status = 'pendente' AND urgency = 'urgente')::int AS urgentes,
            count(*) FILTER (WHERE status = 'pendente' AND desired_date < $1)::int AS vencidos,
            count(*) FILTER (WHERE status = 'aprovado' AND decided_at > now() - interval '30 days')::int AS aprovados_30,
            count(*) FILTER (WHERE status = 'recusado' AND decided_at > now() - interval '30 days')::int AS recusados_30,
            round(avg(extract(epoch FROM decided_at - created_at) / 3600) FILTER (WHERE status IN ('aprovado','recusado') AND decided_at > now() - interval '30 days')::numeric, 1)::float AS horas_ate_decisao
       FROM fit_in_requests`, [hoje]);
  return { pedidos: rows.map((r: any) => view(r, hoje)), contagem: c };
}
