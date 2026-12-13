/**
 * Atendimento sem hora marcada (ADR-174).
 *  - Serviços de porta aberta (coleta de laboratório, vacina, curativo) atendem por ordem de chegada num horário do dia,
 *    com um limite de pacientes por dia: o paciente reserva o dia (bot, portal ou recepção), não um horário.
 *  - Na chegada, a recepção dá a senha (número sequencial do dia); depois marca o atendimento.
 *  - No fim do dia, as reservas sem chegada viram falta. A reserva não é um agendamento: não ocupa a grade.
 *  - O LigaZap recebe `walk_in.booked` com a mensagem de confirmação (dia, horário e orientações).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, forbidden, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { canalDe } from '../lib/canal.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { resolvePatient } from './patients.js';
import { patientRefSchema } from './appointments.js';
import * as obito from './registroObito.js';
import * as responsaveis from './responsaveis.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
const MAX_DIAS = 60;
export const servicoSchema = z.object({
  procedimento_id: z.string().uuid(),
  nome: z.string().trim().min(3).max(80),
  dias_semana: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  inicio: hora,
  fim: hora,
  vagas_dia: z.number().int().min(1).max(1000),
  bot_agenda: z.boolean().default(true),
  orientacoes: z.string().trim().min(1).max(300).optional(),
}).strict().refine((b) => b.fim > b.inicio, { message: 'O fim deve ser depois do início', path: ['fim'] });
export const disponibilidadeSchema = z.object({ servico_id: z.string().uuid().optional(), procedimento_id: z.string().uuid().optional(),
  de: dia.optional(), dias: z.coerce.number().int().min(1).max(30).default(14) });
export const reservaSchema = z.object({ servico_id: z.string().uuid(), dia, paciente: patientRefSchema }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300).optional(), telefone: z.string().optional(), cpf: z.string().optional() }).strict();
export const painelSchema = z.object({ dia: dia.optional(), servico_id: z.string().uuid().optional() });
export const fecharSchema = z.object({ servico_id: z.string().uuid(), dia }).strict();

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const ATIVAS = `('reservada','chegou','atendida')`;
const hhmm = (t: any) => String(t).slice(0, 5);
const viewServico = (r: any) => ({ id: r.id as string, nome: r.name as string, procedimento: { id: r.procedure_id, codigo: r.proc_code, nome: r.proc_name },
  dias_semana: r.weekdays as number[], dias_nome: (r.weekdays as number[]).map((d) => DIAS[d]).join(', '), inicio: hhmm(r.start_time), fim: hhmm(r.end_time),
  vagas_dia: r.daily_quota as number, bot_agenda: r.bot_bookable as boolean, orientacoes: r.instructions as string | null, ativo: r.active as boolean,
  criado: { em: r.created_at as Date, por: r.created_by as string } });
const SQL_SERV = `SELECT s.*, pr.code AS proc_code, pr.name AS proc_name FROM walkin_services s JOIN procedures pr ON pr.id = s.procedure_id`;
const viewReserva = (r: any, bot = false) => ({ id: r.id as string, servico: { id: r.service_id, nome: r.service_name }, dia: r.day as string,
  horario: `${hhmm(r.start_time)} às ${hhmm(r.end_time)}`, situacao: r.status as string, senha: r.ticket as number | null,
  paciente: { id: bot ? undefined : r.patient_id, nome: r.patient_name, prontuario: r.medical_record }, canal: r.channel as string,
  chegou_em: r.arrived_at as Date | null, atendido_em: r.finished_at as Date | null,
  encerrada: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string, motivo: r.close_reason as string | null } : null,
  criada: { em: r.created_at as Date, por: r.created_by as string } });
const SQL_RES = `SELECT b.*, s.name AS service_name, s.start_time, s.end_time, p.name AS patient_name, p.medical_record
  FROM walkin_bookings b JOIN walkin_services s ON s.id = b.service_id JOIN patients p ON p.id = b.patient_id`;

async function agora(db: Db, tz: string) {
  const { rows: [r] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje, to_char(now() AT TIME ZONE $1, 'HH24:MI') AS hora`, [tz]);
  return r as { hoje: string; hora: string };
}
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const soma = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- serviços (administração)
export async function servicos(db: Db, ctx: Ctx, todos = false) {
  const { rows } = await db.query(`${SQL_SERV} WHERE ($1 OR s.active) AND (NOT $2 OR s.bot_bookable) ORDER BY s.active DESC, s.name`, [todos && !ctx.isBot, ctx.isBot]);
  return { servicos: rows.map(viewServico) };
}
export async function criarServico(db: Db, ctx: Ctx, b: z.infer<typeof servicoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1 AND active`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const dias = [...new Set(b.dias_semana)].sort();
  const { rows: [r] } = await db.query(
    `INSERT INTO walkin_services (tenant_id, procedure_id, name, weekdays, start_time, end_time, daily_quota, bot_bookable, instructions, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.nome, dias, b.inicio, b.fim, b.vagas_dia, b.bot_agenda, b.orientacoes ?? null, ator(ctx)]);
  if (!r) throw new AppError(409, 'SERVICO_EXISTENTE', 'Já há um serviço sem hora marcada ativo para este procedimento');
  await audit(db, ctx, { entity: 'walkin_service', entityId: r.id, action: 'inclusao', diff: { ...b, dias_semana: dias } });
  return verServico(db, r.id);
}
async function verServico(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL_SERV} WHERE s.id = $1`, [id]);
  if (!r) throw notFound('Serviço sem hora marcada');
  return viewServico(r);
}
export async function desativarServico(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM walkin_services WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Serviço sem hora marcada');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'O serviço já está desativado');
  await db.query(`UPDATE walkin_services SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'walkin_service', entityId: id, action: 'desativacao' });
  return verServico(db, id);
}

// ---------------------------------------------------------------- disponibilidade e reserva
export async function disponibilidade(db: Db, ctx: Ctx, q: z.infer<typeof disponibilidadeSchema>) {
  const t = await agora(db, ctx.timezone);
  const de = q.de && q.de > t.hoje ? q.de : t.hoje;
  const ate = soma(de, q.dias - 1);
  const { rows: ss } = await db.query(`${SQL_SERV} WHERE s.active AND (NOT $1 OR s.bot_bookable) AND ($2::uuid IS NULL OR s.id = $2) AND ($3::uuid IS NULL OR s.procedure_id = $3) ORDER BY s.name`,
    [ctx.isBot, q.servico_id ?? null, q.procedimento_id ?? null]);
  const { rows: usados } = await db.query(
    `SELECT service_id, day::text, count(*)::int AS n FROM walkin_bookings WHERE service_id = ANY($1::uuid[]) AND day BETWEEN $2 AND $3 AND status IN ${ATIVAS} GROUP BY 1, 2`,
    [ss.map((s) => s.id), de, ate]);
  const uso = new Map(usados.map((u) => [`${u.service_id}:${u.day}`, u.n as number]));
  return { fuso_horario: ctx.timezone, servicos: ss.map((s) => {
    const dias: { dia: string; dia_semana: string; vagas_restantes: number }[] = [];
    for (let d = de; d <= ate; d = soma(d, 1)) {
      if (!s.weekdays.includes(dow(d)) || (d === t.hoje && t.hora >= hhmm(s.end_time))) continue;
      const rest = s.daily_quota - (uso.get(`${s.id}:${d}`) ?? 0);
      if (rest > 0) dias.push({ dia: d, dia_semana: DIAS[dow(d)], vagas_restantes: rest });
    }
    return { ...viewServico(s), dias };
  }) };
}

function mensagem(ctx: Ctx, r: any) {
  const d = String(r.day).split('-').reverse().join('/');
  return [`📅 *${ctx.tenantName}*`, `Olá, ${String(r.patient_name).split(' ')[0]}! Sua vaga para *${r.service_name}* está reservada em ${d} (${DIAS[dow(r.day)]}).`,
    `🕘 Atendimento por ordem de chegada, das ${hhmm(r.start_time)} às ${hhmm(r.end_time)}. Na recepção, você recebe a senha.`,
    ...(r.instructions ? [`ℹ️ ${r.instructions}`] : []), 'Se não puder vir, responda esta mensagem para cancelar.'].join('\n');
}

export async function reservar(db: Db, ctx: Ctx, b: z.infer<typeof reservaSchema>) {
  const { rows: [s] } = await db.query(`SELECT * FROM walkin_services WHERE id = $1 FOR UPDATE`, [b.servico_id]);
  if (!s || !s.active) throw notFound('Serviço sem hora marcada');
  if (ctx.isBot && !s.bot_bookable) throw new AppError(403, 'REQUER_ATENDIMENTO_HUMANO', `${s.name} é reservado somente pela recepção.`);
  const t = await agora(db, ctx.timezone);
  if (b.dia < t.hoje || b.dia > soma(t.hoje, MAX_DIAS)) throw new AppError(422, 'DIA_INVALIDO', `Reserve de hoje até ${MAX_DIAS} dias à frente`);
  if (!s.weekdays.includes(dow(b.dia))) throw new AppError(422, 'DIA_SEM_ATENDIMENTO', `${s.name} não atende neste dia da semana`);
  if (b.dia === t.hoje && t.hora >= hhmm(s.end_time)) throw new AppError(422, 'FORA_DO_HORARIO', `O atendimento de hoje terminou às ${hhmm(s.end_time)}`);
  const patient = await resolvePatient(db, ctx, b.paciente);
  await obito.verificar(db, patient.id);
  const { rows: [dup] } = await db.query(`SELECT id FROM walkin_bookings WHERE service_id = $1 AND patient_id = $2 AND day = $3 AND status IN ${ATIVAS}`, [s.id, patient.id, b.dia]);
  if (dup) throw new AppError(409, 'RESERVA_EXISTENTE', 'O paciente já tem reserva neste serviço e dia', { reserva_id: dup.id });
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM walkin_bookings WHERE service_id = $1 AND day = $2 AND status IN ${ATIVAS}`, [s.id, b.dia]);
  if (n >= s.daily_quota) throw new AppError(409, 'SEM_VAGAS_NO_DIA', `As ${s.daily_quota} vagas do dia acabaram. Escolha outro dia.`);
  const { rows: [r] } = await db.query(
    `INSERT INTO walkin_bookings (tenant_id, service_id, patient_id, day, channel, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, s.id, patient.id, b.dia, canalDe(ctx), ator(ctx)]);
  const { rows: [x] } = await db.query(`${SQL_RES.replace('s.end_time,', 's.end_time, s.instructions, p.phone_whatsapp,')} WHERE b.id = $1`, [r.id]);
  let avisado = false;
  if (x.phone_whatsapp) {
    await enqueue(db, ctx.tenantId, 'walk_in.booked', {
      reserva: { id: x.id, servico: x.service_name, dia: x.day, horario: `${hhmm(x.start_time)} às ${hhmm(x.end_time)}`, orientacoes: x.instructions },
      paciente: { nome: x.patient_name, telefone: x.phone_whatsapp, prontuario: x.medical_record },
      mensagem_whatsapp: mensagem(ctx, x),
    });
    avisado = true;
  }
  await audit(db, ctx, { entity: 'walkin_booking', entityId: r.id, action: 'inclusao', diff: { servico: s.name, dia: b.dia, prontuario: x.medical_record, canal: canalDe(ctx) } });
  return { ...viewReserva(x, ctx.isBot), vagas_restantes: s.daily_quota - n - 1, avisado };
}

async function reserva(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL_RES.replace('p.medical_record', 'p.medical_record, p.phone_whatsapp, p.cpf')} WHERE b.id = $1 FOR UPDATE OF b`, [id]);
  if (!r) throw notFound('Reserva');
  return r;
}
export async function ver(db: Db, ctx: Ctx, id: string) { return viewReserva(await reserva(db, id), ctx.isBot); }

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const r = await reserva(db, id);
  if (ctx.isBot) {
    const okPhone = b.telefone && r.phone_whatsapp === normalizePhone(b.telefone);
    const okCpf = b.cpf && r.cpf === b.cpf.replace(/\D/g, '');
    if (!okPhone && !okCpf && !(b.telefone && await responsaveis.telefoneAutorizado(db, r.patient_id, b.telefone)))
      throw forbidden('A reserva não pertence ao paciente desta conversa (informe telefone ou cpf do titular).');
  }
  if (r.status !== 'reservada') throw new AppError(409, 'SITUACAO_INVALIDA', `A reserva está ${r.status}`);
  const motivo = b.motivo ?? 'Cancelada pelo paciente';
  await db.query(`UPDATE walkin_bookings SET status = 'cancelada', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), motivo]);
  await audit(db, ctx, { entity: 'walkin_booking', entityId: id, action: 'cancelamento', oldStatus: 'reservada', newStatus: 'cancelada', reason: motivo });
  return ver(db, ctx, id);
}

export async function chegada(db: Db, ctx: Ctx, id: string) {
  const r = await reserva(db, id);
  if (r.status !== 'reservada') throw new AppError(409, 'SITUACAO_INVALIDA', `A reserva está ${r.status}`);
  const t = await agora(db, ctx.timezone);
  if (r.day !== t.hoje) throw new AppError(422, 'FORA_DO_DIA', `A reserva é para ${String(r.day).split('-').reverse().join('/')}`);
  await db.query(`SELECT 1 FROM walkin_services WHERE id = $1 FOR UPDATE`, [r.service_id]);
  const { rows: [{ senha }] } = await db.query(`SELECT coalesce(max(ticket), 0) + 1 AS senha FROM walkin_bookings WHERE service_id = $1 AND day = $2`, [r.service_id, r.day]);
  await db.query(`UPDATE walkin_bookings SET status = 'chegou', ticket = $2, arrived_at = now() WHERE id = $1`, [id, senha]);
  await audit(db, ctx, { entity: 'walkin_booking', entityId: id, action: 'chegada', oldStatus: 'reservada', newStatus: 'chegou', diff: { senha } });
  return ver(db, ctx, id);
}

export async function atender(db: Db, ctx: Ctx, id: string) {
  const r = await reserva(db, id);
  if (r.status !== 'chegou') throw new AppError(409, 'SITUACAO_INVALIDA', r.status === 'reservada' ? 'Registre a chegada antes' : `A reserva está ${r.status}`);
  await db.query(`UPDATE walkin_bookings SET status = 'atendida', finished_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'walkin_booking', entityId: id, action: 'atendimento', oldStatus: 'chegou', newStatus: 'atendida' });
  return ver(db, ctx, id);
}

/** Fim do dia: quem reservou e não chegou vira falta. */
export async function fecharDia(db: Db, ctx: Ctx, b: z.infer<typeof fecharSchema>) {
  const { rows: [s] } = await db.query(`SELECT name, end_time FROM walkin_services WHERE id = $1`, [b.servico_id]);
  if (!s) throw notFound('Serviço sem hora marcada');
  const t = await agora(db, ctx.timezone);
  if (b.dia > t.hoje || (b.dia === t.hoje && t.hora < hhmm(s.end_time)))
    throw new AppError(422, 'DIA_EM_ANDAMENTO', `O dia só fecha depois das ${hhmm(s.end_time)}`);
  const { rows } = await db.query(
    `UPDATE walkin_bookings SET status = 'faltou', closed_at = now(), closed_by = $3, close_reason = 'Não compareceu'
      WHERE service_id = $1 AND day = $2 AND status = 'reservada' RETURNING id`, [b.servico_id, b.dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'walkin_service', entityId: b.servico_id, action: 'fechamento_dia', diff: { dia: b.dia, faltas: rows.length } });
  return { servico: s.name, dia: b.dia, faltas: rows.length };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const d = q.dia ?? (await agora(db, ctx.timezone)).hoje;
  const { rows } = await db.query(`${SQL_RES} WHERE b.day = $1 AND ($2::uuid IS NULL OR b.service_id = $2)
    ORDER BY s.name, b.ticket NULLS LAST, b.created_at`, [d, q.servico_id ?? null]);
  const { rows: ss } = await db.query(`${SQL_SERV} WHERE s.active AND ($1::uuid IS NULL OR s.id = $1) ORDER BY s.name`, [q.servico_id ?? null]);
  const reservas = rows.map((r) => viewReserva(r));
  const conta = (sid: string, st: string[]) => reservas.filter((r) => r.servico.id === sid && st.includes(r.situacao)).length;
  return { dia: d, servicos: ss.map((s) => ({ id: s.id, nome: s.name, vagas_dia: s.daily_quota, atende_hoje: s.weekdays.includes(dow(d)),
    reservadas: conta(s.id, ['reservada']), na_fila: conta(s.id, ['chegou']), atendidas: conta(s.id, ['atendida']), faltas: conta(s.id, ['faltou']),
    vagas_restantes: s.daily_quota - conta(s.id, ['reservada', 'chegou', 'atendida']) })), reservas };
}
