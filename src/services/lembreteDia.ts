/**
 * Lembrete do dia (ADR-192).
 *  - Regra do hospital: N horas antes (1 a 12) e os tipos de atendimento. O envio é do worker (pg_cron no Supabase):
 *    enqueue_same_day_reminders() manda o evento appointment.same_day_reminder só para quem continua 'agendado' (não
 *    confirmou), no mesmo dia, marcado antes da janela; deduplicado em notification_log (kind 'same_day').
 *  - Painel da recepção (dia): lembrete enviado e sem resposta, confirmou depois do lembrete, a enviar e vaga liberada.
 *  - "Liberar vaga": cancela o agendamento não confirmado depois do lembrete (o horário volta para encaixe e a fila de
 *    espera é avisada, como em todo cancelamento). Só com o lembrete enviado e antes do início.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { cancelAppointment } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
// ADR-681: quem pediu "sem lembretes" fica no notification_log, mas o envio foi barrado na mesma transação (mesmo created_at)
const SUPRIMIDO = `EXISTS (SELECT 1 FROM patient_message_suppressions s WHERE s.patient_id = a.patient_id
  AND s.event_type = 'appointment.same_day_reminder' AND s.created_at = n.created_at)`;
const ENVIADO = `CASE WHEN NOT ${SUPRIMIDO} THEN n.created_at END AS lembrete_em`;
export const MOTIVO_LIBERACAO = 'Sem confirmação no dia: vaga liberada para encaixe';
const TIPO = z.enum(['consulta', 'exame', 'cirurgia', 'medicacao']);
export const regraSchema = z.object({
  horas_antes: z.number().int().min(1).max(12),
  tipos: z.array(TIPO).min(1).max(4).default(['consulta', 'exame']),
}).strict();
export const painelSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export const liberarSchema = z.object({
  motivo: z.string().trim().min(3).max(200).optional(),
  motivo_id: z.string().uuid().optional(),
}).strict();

const viewRegra = (r: any) => r && ({ id: r.id as string, horas_antes: r.hours_before as number, tipos: r.types as string[], ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM same_day_reminder_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}

/** Nova regra: a atual (se houver) é desativada na mesma transação. */
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const tipos = [...new Set(b.tipos)];
  const { rows: [atual] } = await db.query(`SELECT id FROM same_day_reminder_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE same_day_reminder_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO same_day_reminder_rules (tenant_id, hours_before, types, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.horas_antes, tipos, ator(ctx)]);
  await audit(db, ctx, { entity: 'same_day_reminder_rule', entityId: r.id, action: 'inclusao', diff: { ...b, tipos, substitui: atual?.id ?? null } });
  return config(db);
}

export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM same_day_reminder_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'O lembrete do dia já está desligado');
  await db.query(`UPDATE same_day_reminder_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'same_day_reminder_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const dia = q.data ?? hojeDe(ctx);
  const { regra } = await config(db);
  const tipos = regra?.tipos ?? ['consulta', 'exame'];
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.type, a.status, a.start_at, a.cancel_reason, p.name AS paciente, p.phone_whatsapp, p.medical_record,
            pr.name AS procedimento, pf.name AS profissional, ${ENVIADO}, ${SUPRIMIDO} AS sem_lembretes
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN notification_log n ON n.appointment_id = a.id AND n.kind = 'same_day'
      WHERE (a.start_at AT TIME ZONE $1)::date = $2::date AND a.type::text = ANY($3::text[])
        AND (a.status IN ('agendado','confirmado') OR (a.status = 'cancelado' AND n.appointment_id IS NOT NULL))
      ORDER BY a.start_at LIMIT 500`, [ctx.timezone, dia, tipos]);
  const agora = Date.now();
  const situacao = (r: any) => (r.status === 'cancelado' ? (String(r.cancel_reason ?? '').startsWith(MOTIVO_LIBERACAO) ? 'liberada' : 'cancelou')
    : r.status === 'confirmado' ? (r.lembrete_em ? 'confirmou_apos_lembrete' : 'confirmado')
    : r.lembrete_em ? 'sem_resposta' : r.sem_lembretes ? 'sem_lembretes' : new Date(r.start_at).getTime() <= agora ? 'passou' : 'a_enviar');
  const itens = rows.map((r: any) => ({
    id: r.id, protocolo: r.protocol, tipo: r.type, status: r.status, inicio: r.start_at,
    paciente: { nome: r.paciente, telefone: r.phone_whatsapp, prontuario: r.medical_record },
    procedimento: r.procedimento, profissional: r.profissional, lembrete_em: r.lembrete_em, situacao: situacao(r),
    pode_liberar: r.status === 'agendado' && !!r.lembrete_em && new Date(r.start_at).getTime() > agora,
  }));
  const conta = (s: string) => itens.filter((x: any) => x.situacao === s).length;
  return { data: dia, regra, itens,
    resumo: { lembretes: itens.filter((x: any) => x.lembrete_em).length, sem_resposta: conta('sem_resposta'),
      confirmaram: conta('confirmou_apos_lembrete'), liberadas: conta('liberada'), a_enviar: conta('a_enviar') } };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.status, a.start_at, ${ENVIADO}, ${SUPRIMIDO} AS sem_lembretes FROM appointments a
       LEFT JOIN notification_log n ON n.appointment_id = a.id AND n.kind = 'same_day' WHERE a.id = $1`, [id]);
  if (!a) throw notFound('Agendamento');
  if (a.sem_lembretes) throw new AppError(422, 'LEMBRETE_NAO_ENVIADO', 'O paciente pediu para não receber lembretes e não foi avisado: confirme por telefone');
  if (!a.lembrete_em) throw new AppError(422, 'LEMBRETE_NAO_ENVIADO', 'O lembrete do dia ainda não foi enviado para este agendamento');
  if (a.status === 'confirmado') throw new AppError(409, 'JA_CONFIRMADO', 'O paciente confirmou: a vaga não é liberada');
  if (a.status !== 'agendado') throw new AppError(409, 'STATUS_INVALIDO', `O agendamento está ${a.status}`);
  if (new Date(a.start_at).getTime() <= Date.now()) throw new AppError(422, 'HORARIO_PASSADO', 'O horário já começou: registre a falta na agenda');
  const motivo = `${MOTIVO_LIBERACAO}${b.motivo ? ` (${b.motivo})` : ''}`;
  const r = await cancelAppointment(db, ctx, id, { motivo, motivo_id: b.motivo_id } as any);
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'liberacao_lembrete_dia', reason: motivo });
  return r;
}
