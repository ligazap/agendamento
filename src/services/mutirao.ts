/**
 * Mutirão de atendimento (ADR-182).
 *  - Dia extra de um procedimento: o mutirão abre uma grade de um dia só (schedule_templates válida só naquele dia),
 *    com sala, profissional (opcional), horário e intervalo. A grade entra na busca normal (bot, portal e equipe).
 *  - Convocação em lote: quem aguarda aquele procedimento (ou a especialidade) na lista de espera recebe o convite
 *    pelo WhatsApp (evento task_force.invitation), por prioridade e ordem de chegada, até o número de vagas livres;
 *    fora: óbito, sem WhatsApp, já convidado, data desejada antes do mutirão. A entrada da lista vira "notificado".
 *  - Adesão: convidados que marcaram no mutirão. Cancelar desativa a grade, só sem agendamento ativo no mutirão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const criarSchema = z.object({
  nome: z.string().trim().min(3).max(80),
  procedimento_id: z.string().uuid(),
  profissional_id: z.string().uuid().optional(),
  sala_id: z.string().uuid(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  inicio: hhmm, fim: hhmm,
  intervalo_minutos: z.number().int().min(5).max(240),
  permite_bot: z.boolean().default(true),
}).strict().refine((b) => b.fim > b.inicio, { message: 'O fim deve ser depois do início' });
export const convocarSchema = z.object({ limite: z.number().int().min(1).max(200).default(50), simular: z.boolean().default(false) }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const brDia = (d: string) => d.split('-').reverse().join('/');
const ATIVOS = `a.status NOT IN ('cancelado','reagendado')`;
const NO_MUTIRAO = `a.procedure_id = m.procedure_id AND a.room_id = m.room_id
  AND a.start_at >= (m.day + m.start_time) AT TIME ZONE $TZ AND a.start_at < (m.day + m.end_time) AT TIME ZONE $TZ`;
const SQL = (tz: number) => `SELECT m.*, m.start_time::text AS ini, m.end_time::text AS fim, m.day::text AS dia, p.name AS procedure_name,
    p.duration_minutes, pf.name AS professional_name, r.name AS room_name,
    (SELECT count(*)::int FROM appointments a WHERE ${ATIVOS} AND ${NO_MUTIRAO.replaceAll('$TZ', `$${tz}`)}) AS ocupadas,
    (SELECT count(*)::int FROM task_force_invitations i WHERE i.task_force_id = m.id) AS convidados,
    (SELECT count(DISTINCT i.patient_id)::int FROM task_force_invitations i JOIN appointments a ON a.patient_id = i.patient_id
      WHERE i.task_force_id = m.id AND ${ATIVOS} AND ${NO_MUTIRAO.replaceAll('$TZ', `$${tz}`)}) AS aderiram
  FROM task_forces m JOIN procedures p ON p.id = m.procedure_id JOIN rooms r ON r.id = m.room_id LEFT JOIN professionals pf ON pf.id = m.professional_id`;
const vagas = (r: any) => {
  const total = min(r.fim) - min(r.ini), dur = Number(r.duration_minutes);
  return total < dur ? 0 : Math.floor((total - dur) / r.slot_minutes) + 1;
};
const view = (r: any) => {
  const v = vagas(r);
  return { id: r.id as string, nome: r.name as string, situacao: r.status as 'ativo' | 'cancelado',
    procedimento: { id: r.procedure_id, nome: r.procedure_name }, profissional: r.professional_id ? { id: r.professional_id, nome: r.professional_name } : null,
    sala: { id: r.room_id, nome: r.room_name }, data: r.dia as string, inicio: r.ini.slice(0, 5), fim: r.fim.slice(0, 5), intervalo_minutos: r.slot_minutes as number,
    vagas: v, ocupadas: r.ocupadas as number, livres: Math.max(0, v - r.ocupadas), convidados: r.convidados as number, aderiram: r.aderiram as number,
    adesao_pct: r.convidados ? Math.round((r.aderiram / r.convidados) * 1000) / 10 : 0,
    criado: { em: r.created_at as Date, por: r.created_by as string },
    cancelamento: r.cancelled_at ? { em: r.cancelled_at as Date, por: r.cancelled_by as string, motivo: r.cancel_reason as string } : null };
};
export type Mutirao = ReturnType<typeof view>;

export async function lista(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL(1)} ORDER BY m.status, m.day DESC LIMIT 200`, [ctx.timezone]);
  return { mutiroes: rows.map(view) };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL(1)} WHERE m.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Mutirão');
  return view(r);
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, appointment_type, specialty_id, duration_minutes FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  if (!['consulta', 'exame'].includes(p.appointment_type)) throw new AppError(422, 'MUTIRAO_TIPO', 'O mutirão vale para consultas e exames');
  const { rows: [sala] } = await db.query(`SELECT id FROM rooms WHERE id = $1`, [b.sala_id]);
  if (!sala) throw notFound('Sala');
  if (b.profissional_id) {
    const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1`, [b.profissional_id]);
    if (!pf) throw notFound('Profissional');
  } else if (p.appointment_type === 'consulta') throw new AppError(422, 'SEM_PROFISSIONAL', 'Mutirão de consulta precisa do profissional');
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  if (b.data < hoje) throw new AppError(422, 'DATA_PASSADA', 'O mutirão precisa ser de hoje em diante');
  if (min(b.fim) - min(b.inicio) < p.duration_minutes) throw new AppError(422, 'SEM_VAGAS', 'O horário não comporta nenhum atendimento do procedimento');
  const dow = new Date(`${b.data}T12:00:00Z`).getUTCDay() || 7;
  const { rows: [t] } = await db.query(
    `INSERT INTO schedule_templates (tenant_id, name, appointment_type, professional_id, specialty_id, room_id, procedure_ids, weekday,
                                     start_time, end_time, slot_minutes, allow_bot, valid_from, valid_until)
     VALUES ($1,$2,$3,$4,$5,$6,ARRAY[$7::uuid],$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
    [ctx.tenantId, `Mutirão: ${b.nome}`.slice(0, 120), p.appointment_type, b.profissional_id ?? null, p.specialty_id, b.sala_id, p.id, dow,
     b.inicio, b.fim, b.intervalo_minutos, b.permite_bot, b.data]);
  const { rows: [m] } = await db.query(
    `INSERT INTO task_forces (tenant_id, name, procedure_id, professional_id, room_id, day, start_time, end_time, slot_minutes, template_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, b.nome, p.id, b.profissional_id ?? null, b.sala_id, b.data, b.inicio, b.fim, b.intervalo_minutos, t.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'task_force', entityId: m.id, action: 'inclusao', diff: { ...b, grade: t.id } });
  return ver(db, ctx, m.id);
}

async function candidatos(db: Db, ctx: Ctx, m: any) {
  const { rows } = await db.query(
    `SELECT w.id AS waitlist_id, w.patient_id, w.priority, p.name, p.phone_whatsapp, p.medical_record,
            EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = w.patient_id AND d.revoked_at IS NULL) AS obito,
            EXISTS (SELECT 1 FROM task_force_invitations i WHERE i.task_force_id = $1 AND i.patient_id = w.patient_id) AS convidado
       FROM waitlist w JOIN patients p ON p.id = w.patient_id
      WHERE w.status = 'aguardando' AND w.type = $2::appointment_type
        AND (w.procedure_id = $3 OR (w.procedure_id IS NULL AND w.specialty_id IS NOT DISTINCT FROM $4))
        AND (w.professional_id IS NULL OR w.professional_id IS NOT DISTINCT FROM $5)
        AND (w.desired_until IS NULL OR w.desired_until >= $6::date)
      ORDER BY CASE w.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, w.created_at LIMIT 1000`,
    [m.id, m.appointment_type, m.procedure_id, m.specialty_id, m.professional_id, m.day]);
  // um convite por paciente, mesmo com duas entradas na lista
  const vistos = new Set<string>();
  return rows.filter((r) => !vistos.has(r.patient_id) && vistos.add(r.patient_id))
    .map((r) => ({ r, fora: r.obito ? 'obito' : r.convidado ? 'ja_convidado' : !r.phone_whatsapp ? 'sem_whatsapp' : null }));
}
async function base(db: Db, id: string, lock = false) {
  const { rows: [m] } = await db.query(
    `SELECT m.*, m.day::text AS day, p.appointment_type, p.specialty_id FROM task_forces m JOIN procedures p ON p.id = m.procedure_id
      WHERE m.id = $1${lock ? ' FOR UPDATE OF m' : ''}`, [id]);
  if (!m) throw notFound('Mutirão');
  return m;
}
const contaFora = (xs: { fora: string | null }[]) => xs.reduce((o, x) => (x.fora ? { ...o, [x.fora]: (o[x.fora] ?? 0) + 1 } : o), {} as Record<string, number>);

export async function convocar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof convocarSchema>) {
  const m = await base(db, id, !b.simular);
  if (m.status !== 'ativo') throw new AppError(409, 'MUTIRAO_CANCELADO', 'O mutirão foi cancelado');
  const v = await ver(db, ctx, id);
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  if (m.day < hoje) throw new AppError(422, 'MUTIRAO_PASSADO', 'O mutirão já passou');
  const xs = await candidatos(db, ctx, m);
  const aptos = xs.filter((x) => !x.fora).slice(0, Math.min(b.limite, v.livres));
  if (!b.simular) {
    const quando = `${brDia(v.data)}, das ${v.inicio} às ${v.fim}`;
    for (const { r } of aptos) {
      await db.query(`INSERT INTO task_force_invitations (tenant_id, task_force_id, patient_id, waitlist_id, sent_by) VALUES ($1,$2,$3,$4,$5)`,
        [ctx.tenantId, id, r.patient_id, r.waitlist_id, ator(ctx)]);
      await db.query(`UPDATE waitlist SET status = 'notificado', notified_at = now() WHERE id = $1`, [r.waitlist_id]);
      await enqueue(db, ctx.tenantId, 'task_force.invitation', {
        mutirao_id: id, waitlist_id: r.waitlist_id, paciente: { nome: r.name, telefone: r.phone_whatsapp, prontuario: r.medical_record },
        mutirao: { nome: v.nome, procedimento_id: v.procedimento.id, procedimento: v.procedimento.nome, data: v.data, inicio: v.inicio, fim: v.fim },
        mensagem_whatsapp: [`📣 *${ctx.tenantName}: mutirão de ${v.procedimento.nome}*`,
          `Olá, ${String(r.name).split(' ')[0]}! Você está na nossa lista de espera e abrimos vagas extras em ${quando}.`,
          'Quer garantir o seu horário? Responda esta mensagem que marcamos para você. As vagas são limitadas.'].join('\n'),
        acao_sugerida: 'Oferecer os horários do mutirão: GET /api/v1/availability com o procedimento e a data, e agendar com waitlist_id.',
      });
    }
    if (aptos.length) await audit(db, ctx, { entity: 'task_force', entityId: id, action: 'convocacao', diff: { convidados: aptos.length } });
  }
  return { simulacao: b.simular, convidados: b.simular ? 0 : aptos.length, aptos: xs.filter((x) => !x.fora).length, livres: v.livres,
    fora: contaFora(xs), lista: aptos.slice(0, 50).map(({ r }) => ({ nome: r.name, prontuario: r.medical_record, prioridade: r.priority })) };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const m = await base(db, id, true);
  if (m.status !== 'ativo') throw new AppError(409, 'JA_CANCELADO', 'O mutirão já foi cancelado');
  const v = await ver(db, ctx, id);
  if (v.ocupadas > 0) throw new AppError(409, 'MUTIRAO_COM_AGENDAMENTOS', `O mutirão tem ${v.ocupadas} agendamento(s) ativo(s): remarque ou cancele antes`);
  await db.query(`UPDATE schedule_templates SET active = false WHERE id = $1`, [m.template_id]);
  await db.query(`UPDATE task_forces SET status = 'cancelado', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'task_force', entityId: id, action: 'cancelamento', oldStatus: 'ativo', newStatus: 'cancelado', reason: b.motivo });
  return ver(db, ctx, id);
}

/** Convidados e se marcaram no mutirão. */
export async function convidados(db: Db, ctx: Ctx, id: string) {
  await base(db, id);
  const { rows } = await db.query(
    `SELECT i.sent_at, p.name, p.medical_record,
            (SELECT a.protocol FROM appointments a, task_forces m WHERE m.id = i.task_force_id AND a.patient_id = i.patient_id AND ${ATIVOS}
               AND ${NO_MUTIRAO.replaceAll('$TZ', '$2')} LIMIT 1) AS protocolo
       FROM task_force_invitations i JOIN patients p ON p.id = i.patient_id WHERE i.task_force_id = $1 ORDER BY i.sent_at, p.name`, [id, ctx.timezone]);
  return { convidados: rows.map((r) => ({ nome: r.name, prontuario: r.medical_record, convidado_em: r.sent_at, agendou: r.protocolo })) };
}
