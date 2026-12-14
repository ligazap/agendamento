/**
 * Agendamento recorrente (ADR-147).
 *  - Série de N sessões de consulta ou exame (psico-oncologia, nutrição, fisioterapia, curativo) nos dias da semana
 *    escolhidos, no horário livre mais perto do preferido, com o profissional escolhido ou qualquer um da grade.
 *  - Dia sem vaga passa para o próximo dia da série (a sessão não se perde); a tela mostra os dias pulados.
 *  - Alterar os dias ou o horário a partir de uma data remarca as sessões futuras (as antigas ficam como reagendadas).
 *  - Encerrar cancela as sessões futuras. O paciente recebe a confirmação da 1ª sessão; as demais vão no cronograma.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure } from './catalog.js';
import { findSlots } from './availability.js';
import { createAppointmentResumo, releaseAppointments, type Memo } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const dow = (d: string) => new Date(d + 'T12:00:00Z').getUTCDay();
const br = (d: string) => d.split('-').reverse().join('/');
const PENDENTE = ['agendado', 'confirmado'];
export const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diasSchema = z.array(z.number().int().min(0).max(6)).min(1).max(6).transform((a) => [...new Set(a)].sort());

export const serieSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  procedimento: z.string().trim().min(1).max(40),
  profissional_id: z.string().uuid().optional(),
  dias_semana: diasSchema,
  horario: hora,
  data_inicio: data,
  sessoes: z.number().int().min(2).max(60),
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  aceita_particular: z.boolean().default(false),
  observacoes: z.string().trim().max(500).optional(),
}).strict();
export const alterarSchema = z.object({ a_partir_de: data, dias_semana: diasSchema, horario: hora, motivo: z.string().trim().min(5).max(300) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `ser_${ano}`]);
  return `SER-${ano}-${String(c.value).padStart(6, '0')}`;
}

interface Extras { convenio_id?: string; plano_id?: string; aceita_particular: boolean }
const local = (d: Date, tz: string) => (([h, m]) => h * 60 + m)(d.toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).split(':').map(Number));

/** Agenda `n` sessões (numeradas a partir de `primeira`) desde a data, nos dias da semana da série. */
async function agendar(db: Db, ctx: Ctx, s: { id: string; code: string; patient_id: string; procedure_id: string; professional_id: string | null },
                       dias: number[], horario: string, desde: string, primeira: number, n: number, extras: Extras) {
  const proc = await getProcedure(db, s.procedure_id);
  const [ph, pm] = horario.split(':').map(Number);
  const pref = ph * 60 + pm;
  const memo: Memo = new Map();
  const criadas: { sessao: number; protocolo: string; inicio: string }[] = [];
  const pulados: string[] = [];
  let dia = desde;
  for (let tentativas = 0; criadas.length < n; dia = addD(dia, 1)) {
    if (!dias.includes(dow(dia))) continue;
    if (++tentativas > n * 3) throw new AppError(409, 'SEM_HORARIO_SERIE', `Sem vaga para ${n - criadas.length} sessão(ões) até ${br(dia)}: escolha outros dias ou horário`);
    const slots = await findSlots(db, ctx, { procedure: proc, protocol: null, professionalId: s.professional_id, from: dia, to: dia, patientId: s.patient_id, limit: 200, perDay: 200 });
    if (!slots.length) { pulados.push(dia); continue; }
    const x = slots.sort((a, z) => Math.abs(local(new Date(a.start_at), ctx.timezone) - pref) - Math.abs(local(new Date(z.start_at), ctx.timezone) - pref))[0];
    const token = encodeSlot({ tn: ctx.tenantId, pc: proc.id, tp: null, s: new Date(x.start_at).toISOString(), e: new Date(x.end_at).toISOString(),
      pf: x.professional_id, rm: x.room_id, eq: x.equipment_id, ch: x.chair_id, bd: x.bed_id });
    const sessao = primeira + criadas.length;
    const ap = await createAppointmentResumo(db, ctx, { slot_token: token, paciente: { id: s.patient_id }, convenio_id: extras.convenio_id, plano_id: extras.plano_id,
      aceita_particular: extras.aceita_particular, observacoes: `Série ${s.code}: sessão ${sessao}` }, { silent: criadas.length > 0 || primeira > 1, memo });
    await db.query(`UPDATE appointments SET series_id = $2, series_session = $3 WHERE id = $1`, [ap.id, s.id, sessao]);
    criadas.push({ sessao, protocolo: ap.protocolo, inicio: ap.inicio });
  }
  return { criadas, pulados };
}

const SQL = `SELECT s.*, p.name AS paciente, p.medical_record, pr.code AS procedimento_codigo, pr.name AS procedimento, pf.name AS profissional FROM appointment_series s
               JOIN patients p ON p.id = s.patient_id JOIN procedures pr ON pr.id = s.procedure_id LEFT JOIN professionals pf ON pf.id = s.professional_id`;
const view = (s: any, aps: any[]) => {
  const validas = aps.filter((a) => !['cancelado', 'reagendado'].includes(a.status));
  const proxima = validas.find((a) => PENDENTE.includes(a.status) && new Date(a.start_at) > new Date());
  return {
    id: s.id as string, codigo: s.code as string, paciente: { id: s.patient_id as string, nome: s.paciente as string, prontuario: s.medical_record as string },
    procedimento: { id: s.procedure_id as string, codigo: s.procedimento_codigo as string, nome: s.procedimento as string },
    profissional: s.professional_id ? { id: s.professional_id as string, nome: s.profissional as string } : null,
    dias_semana: s.weekdays as number[], dias_semana_nome: (s.weekdays as number[]).map((d) => DIAS[d]).join(', '), horario: String(s.preferred_time).slice(0, 5),
    data_inicio: s.start_date as string, sessoes: s.sessions as number, observacoes: s.notes as string | null, status: s.status as string,
    criada: { em: s.created_at as Date, por: s.created_by as string },
    encerramento: s.closed_at ? { em: s.closed_at as Date, por: s.closed_by as string, motivo: s.close_reason as string } : null,
    contagem: { sessoes: validas.length, realizadas: validas.filter((a) => a.status === 'realizado').length, faltas: validas.filter((a) => a.status === 'faltou').length,
      pendentes: validas.filter((a) => PENDENTE.includes(a.status)).length },
    proxima: proxima ? { protocolo: proxima.protocol as string, inicio: proxima.start_at as Date, sessao: proxima.series_session as number } : null,
    agendamentos: aps.map((a) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, status: a.status as string,
      sessao: a.series_session as number, profissional: a.profissional as string | null })),
  };
};
async function comAgendamentos(db: Db, series: any[]) {
  if (!series.length) return [];
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, a.series_session, a.series_id, pf.name AS profissional
       FROM appointments a LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE a.series_id = ANY($1) ORDER BY a.start_at`, [series.map((s) => s.id)]);
  return series.map((s) => view(s, rows.filter((a: any) => a.series_id === s.id)));
}

export async function ver(db: Db, id: string) {
  const { rows: [s] } = await db.query(`${SQL} WHERE s.id = $1`, [id]);
  if (!s) throw notFound('Série de agendamentos');
  return (await comAgendamentos(db, [s]))[0];
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof serieSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1) FOR UPDATE`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [pr] } = await db.query(`SELECT id, code, appointment_type FROM procedures WHERE (code = $1 OR id::text = $1) AND active`, [b.procedimento]);
  if (!pr) throw new AppError(404, 'PROCEDIMENTO_NAO_ENCONTRADO', `Procedimento ${b.procedimento} não encontrado`);
  if (!['consulta', 'exame'].includes(pr.appointment_type))
    throw new AppError(422, 'PROCEDIMENTO_INVALIDO', `Série vale para consulta ou exame; ${pr.appointment_type === 'medicacao' ? 'quimioterapia usa o plano de ciclos' : 'cirurgia usa a fila cirúrgica'}`);
  if (b.data_inicio < hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A série não pode começar no passado');
  const { rows: [dup] } = await db.query(`SELECT code FROM appointment_series WHERE patient_id = $1 AND procedure_id = $2 AND status = 'ativa'`, [p.id, pr.id]);
  if (dup) throw new AppError(409, 'SERIE_ATIVA', `O paciente já tem a série ${dup.code} ativa neste procedimento`);
  const cod = await codigo(db, ctx);
  const { rows: [s] } = await db.query(
    `INSERT INTO appointment_series (tenant_id, code, patient_id, procedure_id, professional_id, weekdays, preferred_time, start_date, sessions, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, cod, p.id, pr.id, b.profissional_id ?? null, b.dias_semana, b.horario, b.data_inicio, b.sessoes, b.observacoes ?? null, ator(ctx)]);
  const r = await agendar(db, ctx, s, b.dias_semana, b.horario, b.data_inicio, 1, b.sessoes, { convenio_id: b.convenio_id, plano_id: b.plano_id, aceita_particular: b.aceita_particular });
  await audit(db, ctx, { entity: 'appointment_series', entityId: s.id, action: 'criacao', newStatus: 'ativa',
    diff: { codigo: cod, procedimento: pr.code, sessoes: b.sessoes, dias: b.dias_semana, pulados: r.pulados } });
  return { ...(await ver(db, s.id)), pulados: r.pulados };
}

async function travar(db: Db, id: string) {
  const { rows: [s] } = await db.query(`SELECT * FROM appointment_series WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Série de agendamentos');
  if (s.status !== 'ativa') throw new AppError(409, 'SERIE_ENCERRADA', 'A série foi encerrada');
  return s;
}

export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const s = await travar(db, id);
  if (b.a_partir_de < hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A alteração não pode começar no passado');
  const { rows: fut } = await db.query(
    `SELECT a.id, a.series_session, f.insurer_id, f.plan_id FROM appointments a LEFT JOIN financial_records f ON f.appointment_id = a.id
      WHERE a.series_id = $1 AND a.status IN ('agendado','confirmado') AND a.start_at >= ($2::date)::timestamp AT TIME ZONE $3 ORDER BY a.start_at`, [id, b.a_partir_de, ctx.timezone]);
  if (!fut.length) throw new AppError(422, 'SEM_SESSOES', `Não há sessões pendentes a partir de ${br(b.a_partir_de)}`);
  await releaseAppointments(db, ctx, fut.map((a: any) => a.id), 'reagendado', `Série ${s.code}: ${b.motivo}`);
  await db.query(`UPDATE appointment_series SET weekdays = $2, preferred_time = $3 WHERE id = $1`, [id, b.dias_semana, b.horario]);
  const f = fut[0];
  const r = await agendar(db, ctx, s, b.dias_semana, b.horario, b.a_partir_de, Math.min(...fut.map((a: any) => a.series_session)), fut.length,
    { convenio_id: f.insurer_id ?? undefined, plano_id: f.plan_id ?? undefined, aceita_particular: !f.insurer_id });
  await audit(db, ctx, { entity: 'appointment_series', entityId: id, action: 'alteracao', reason: b.motivo,
    diff: { a_partir_de: b.a_partir_de, de: { dias: s.weekdays, horario: String(s.preferred_time).slice(0, 5) }, para: { dias: b.dias_semana, horario: b.horario },
      remarcadas: fut.length, pulados: r.pulados } });
  return { ...(await ver(db, id)), pulados: r.pulados };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const s = await travar(db, id);
  const { rows: fut } = await db.query(`SELECT id FROM appointments WHERE series_id = $1 AND status IN ('agendado','confirmado') AND start_at > now()`, [id]);
  await releaseAppointments(db, ctx, fut.map((a: any) => a.id), 'cancelado', `Série ${s.code} encerrada: ${b.motivo}`);
  await db.query(`UPDATE appointment_series SET status = 'encerrada', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'appointment_series', entityId: id, action: 'encerramento', oldStatus: 'ativa', newStatus: 'encerrada', reason: b.motivo, diff: { canceladas: fut.length } });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE s.patient_id = $1 ORDER BY s.status, s.created_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, series: await comAgendamentos(db, rows) };
}

/** Painel: séries ativas com a próxima sessão. */
export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE s.status = 'ativa' ORDER BY s.start_date LIMIT 200`);
  const series = await comAgendamentos(db, rows);
  const semana = Date.now() + 7 * 86_400_000;
  return {
    contagem: { series: series.length, sessoes_pendentes: series.reduce((s, x) => s + x.contagem.pendentes, 0),
      proximos_7_dias: series.filter((x) => x.proxima && new Date(x.proxima.inicio).getTime() < semana).length,
      com_falta: series.filter((x) => x.contagem.faltas > 0).length },
    series, dias_semana: DIAS,
  };
}
