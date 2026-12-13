/**
 * Plano de ciclos de quimioterapia (ADR-141).
 *  - O protocolo terapêutico tem o intervalo do ciclo (dias) e os dias de aplicação (D1, D8, D15...), definidos pela farmácia.
 *  - O plano por paciente agenda N ciclos de uma vez: cada aplicação vai para o horário livre (poltrona ou leito) mais
 *    perto do horário preferido; sem horário no dia, passa para o seguinte (até 3 dias). Tudo ou nada.
 *  - Adiar um ciclo remarca ele e os seguintes a partir da nova data do D1 (os agendamentos antigos ficam como reagendados).
 *  - Encerrar cancela os agendamentos futuros. O paciente recebe a confirmação da 1ª aplicação; as demais vão no cronograma.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure, getProtocol } from './catalog.js';
import { findSlots } from './availability.js';
import { createAppointmentResumo, releaseAppointments, type Memo } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const br = (d: string) => d.split('-').reverse().join('/');
const PENDENTE = ['agendado', 'confirmado'];

export const protocoloSchema = z.object({
  intervalo_dias: z.number().int().min(7).max(84),
  dias_aplicacao: z.array(z.number().int().min(1).max(84)).min(1).max(7),
}).strict().refine((b) => b.dias_aplicacao[0] === 1 && b.dias_aplicacao.every((d, i, a) => i === 0 || d > a[i - 1]) && b.dias_aplicacao.at(-1)! <= b.intervalo_dias,
  { message: 'Os dias de aplicação começam no D1, em ordem crescente, dentro do intervalo do ciclo', path: ['dias_aplicacao'] });
export const planoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  protocolo: z.string().trim().min(1).max(60),
  ciclos: z.number().int().min(1).max(24),
  primeiro_ciclo: z.number().int().min(1).max(99).default(1),
  data_inicio: data,
  horario: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM'),
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  aceita_particular: z.boolean().default(false),
  observacoes: z.string().trim().max(500).optional(),
}).strict();
export const adiarSchema = z.object({ ciclo: z.number().int().min(1).max(99), nova_data: data, motivo: z.string().trim().min(5).max(300) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `cic_${ano}`]);
  return `CIC-${ano}-${String(c.value).padStart(6, '0')}`;
}

export async function protocolos(db: Db) {
  const { rows } = await db.query(`SELECT id, code, name, cycle_days, application_days, infusion_minutes, premedication_minutes, observation_minutes, requires_bed
                                     FROM therapy_protocols ORDER BY code`);
  return rows.map((p: any) => ({ id: p.id as string, codigo: p.code as string, nome: p.name as string, intervalo_dias: p.cycle_days as number | null,
    dias_aplicacao: p.application_days as number[], duracao_min: p.infusion_minutes + p.premedication_minutes + p.observation_minutes, leito: p.requires_bed as boolean }));
}

export async function definirProtocolo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof protocoloSchema>) {
  const { rows: [p] } = await db.query(`SELECT code, cycle_days, application_days FROM therapy_protocols WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Protocolo terapêutico');
  await db.query(`UPDATE therapy_protocols SET cycle_days = $2, application_days = $3 WHERE id = $1`, [id, b.intervalo_dias, b.dias_aplicacao]);
  await audit(db, ctx, { entity: 'therapy_protocol', entityId: id, action: 'ciclo', diff: { protocolo: p.code, antes: { intervalo: p.cycle_days, dias: p.application_days },
    depois: { intervalo: b.intervalo_dias, dias: b.dias_aplicacao } } });
  return (await protocolos(db)).find((x) => x.id === id)!;
}

interface Extras { convenio_id?: string; plano_id?: string; aceita_particular: boolean }
const local = (d: Date, tz: string) => ({ dia: d.toLocaleDateString('sv-SE', { timeZone: tz }),
  min: (([h, m]) => h * 60 + m)(d.toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).split(':').map(Number)) });

/** Agenda os ciclos `desde`..último a partir do D1 `d1`. Tudo ou nada (a transação desfaz se faltar horário). */
async function agendar(db: Db, ctx: Ctx, plano: any, desde: number, d1: string, extras: Extras) {
  const protocolo = await getProtocol(db, plano.protocol_id);
  const proc = await getProcedure(db, protocolo.procedure_id);
  const [ph, pm] = String(plano.preferred_time).slice(0, 5).split(':').map(Number);
  const pref = ph * 60 + pm;
  const ultimo = plano.first_cycle + plano.cycles - 1;
  const memo: Memo = new Map();
  const criados: { ciclo: number; dia: number; protocolo: string; inicio: string }[] = [];
  const deslocados: { ciclo: number; dia: number; previsto: string; agendado: string }[] = [];
  for (let c = desde; c <= ultimo; c++) {
    const base = addD(d1, (c - desde) * plano.cycle_days);
    for (const dia of plano.application_days as number[]) {
      const alvo = addD(base, dia - 1);
      const slots = await findSlots(db, ctx, { procedure: proc, protocol: protocolo, from: alvo, to: addD(alvo, 3), patientId: plano.patient_id, limit: 400, perDay: 100 });
      const porDia = new Map<string, typeof slots>();
      for (const s of slots) { const k = local(new Date(s.start_at), ctx.timezone).dia; porDia.set(k, [...(porDia.get(k) ?? []), s]); }
      const dias = [...porDia.keys()].sort();
      if (!dias.length) throw new AppError(409, 'SEM_HORARIO_CICLO', `Sem poltrona livre para o ciclo ${c} D${dia} entre ${br(alvo)} e ${br(addD(alvo, 3))}`);
      const s = porDia.get(dias[0])!.sort((a, z) => Math.abs(local(new Date(a.start_at), ctx.timezone).min - pref) - Math.abs(local(new Date(z.start_at), ctx.timezone).min - pref))[0];
      const token = encodeSlot({ tn: ctx.tenantId, pc: proc.id, tp: protocolo.id, s: new Date(s.start_at).toISOString(), e: new Date(s.end_at).toISOString(),
        pf: s.professional_id, rm: s.room_id, eq: s.equipment_id, ch: s.chair_id, bd: s.bed_id });
      const ap = await createAppointmentResumo(db, ctx, { slot_token: token, paciente: { id: plano.patient_id }, ciclo: c, convenio_id: extras.convenio_id, plano_id: extras.plano_id,
        aceita_particular: extras.aceita_particular, observacoes: `Plano ${plano.code}: ciclo ${c} D${dia}` }, { silent: criados.length > 0, memo });
      await db.query(`UPDATE appointments SET cycle_plan_id = $2, cycle_day = $3 WHERE id = $1`, [ap.id, plano.id, dia]);
      criados.push({ ciclo: c, dia, protocolo: ap.protocolo, inicio: ap.inicio });
      if (dias[0] !== alvo) deslocados.push({ ciclo: c, dia, previsto: alvo, agendado: dias[0] });
    }
  }
  return { criados, deslocados };
}

const SQL = `SELECT c.*, p.name AS paciente, p.medical_record, t.code AS protocolo_codigo, t.name AS protocolo_nome FROM chemo_cycle_plans c
               JOIN patients p ON p.id = c.patient_id JOIN therapy_protocols t ON t.id = c.protocol_id`;
const view = (c: any, aps: any[]) => {
  const validos = aps.filter((a) => !['cancelado', 'reagendado'].includes(a.status));
  const proximo = validos.find((a) => PENDENTE.includes(a.status) && new Date(a.start_at) > new Date());
  return {
    id: c.id as string, codigo: c.code as string, paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    protocolo: { id: c.protocol_id as string, codigo: c.protocolo_codigo as string, nome: c.protocolo_nome as string },
    ciclos: c.cycles as number, primeiro_ciclo: c.first_cycle as number, intervalo_dias: c.cycle_days as number, dias_aplicacao: c.application_days as number[],
    data_inicio: c.start_date as string, horario: String(c.preferred_time).slice(0, 5), observacoes: c.notes as string | null, status: c.status as string,
    criado: { em: c.created_at as Date, por: c.created_by as string },
    encerramento: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, motivo: c.close_reason as string } : null,
    contagem: { aplicacoes: validos.length, realizadas: validos.filter((a) => a.status === 'realizado').length, faltas: validos.filter((a) => a.status === 'faltou').length,
      pendentes: validos.filter((a) => PENDENTE.includes(a.status)).length },
    proximo: proximo ? { protocolo: proximo.protocol as string, inicio: proximo.start_at as Date, ciclo: proximo.cycle_number as number, dia: proximo.cycle_day as number } : null,
    agendamentos: aps.map((a) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, status: a.status as string,
      ciclo: a.cycle_number as number, dia: a.cycle_day as number, poltrona: a.poltrona as string | null })),
  };
};
async function comAgendamentos(db: Db, planos: any[]) {
  if (!planos.length) return [];
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status, a.cycle_number, a.cycle_day, a.cycle_plan_id, ch.code AS poltrona
       FROM appointments a LEFT JOIN chairs ch ON ch.id = a.chair_id WHERE a.cycle_plan_id = ANY($1) ORDER BY a.start_at`, [planos.map((p) => p.id)]);
  return planos.map((p) => view(p, rows.filter((a: any) => a.cycle_plan_id === p.id)));
}

export async function ver(db: Db, id: string) {
  const { rows: [c] } = await db.query(`${SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Plano de ciclos');
  return (await comAgendamentos(db, [c]))[0];
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1) FOR UPDATE`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const t = await getProtocol(db, b.protocolo);
  const { rows: [tp] } = await db.query(`SELECT cycle_days, application_days FROM therapy_protocols WHERE id = $1`, [t.id]);
  if (!tp.cycle_days) throw new AppError(422, 'PROTOCOLO_SEM_CICLO', `O protocolo ${t.code} não tem o intervalo do ciclo: a farmácia define na aba Ciclos de QT`);
  if (b.data_inicio < hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'O primeiro ciclo não pode ser no passado');
  const { rows: [dup] } = await db.query(`SELECT code FROM chemo_cycle_plans WHERE patient_id = $1 AND protocol_id = $2 AND status = 'ativo'`, [p.id, t.id]);
  if (dup) throw new AppError(409, 'PLANO_ATIVO', `O paciente já tem o plano ${dup.code} ativo neste protocolo: adie ou encerre-o`);
  const cod = await codigo(db, ctx);
  const { rows: [c] } = await db.query(
    `INSERT INTO chemo_cycle_plans (tenant_id, code, patient_id, protocol_id, cycles, first_cycle, cycle_days, application_days, start_date, preferred_time, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, cod, p.id, t.id, b.ciclos, b.primeiro_ciclo, tp.cycle_days, tp.application_days, b.data_inicio, b.horario, b.observacoes ?? null, ator(ctx)]);
  const r = await agendar(db, ctx, c, b.primeiro_ciclo, b.data_inicio, { convenio_id: b.convenio_id, plano_id: b.plano_id, aceita_particular: b.aceita_particular });
  await audit(db, ctx, { entity: 'chemo_cycle_plan', entityId: c.id, action: 'criacao', newStatus: 'ativo',
    diff: { codigo: cod, protocolo: t.code, ciclos: b.ciclos, agendamentos: r.criados.length, deslocados: r.deslocados } });
  return { ...(await ver(db, c.id)), deslocados: r.deslocados };
}

export async function adiar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof adiarSchema>) {
  const { rows: [c] } = await db.query(`SELECT * FROM chemo_cycle_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Plano de ciclos');
  if (c.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano foi encerrado');
  if (b.ciclo < c.first_cycle || b.ciclo > c.first_cycle + c.cycles - 1) throw new AppError(422, 'CICLO_INVALIDO', `O plano vai do ciclo ${c.first_cycle} ao ${c.first_cycle + c.cycles - 1}`);
  if (b.nova_data < hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A nova data não pode ser no passado');
  const { rows: aps } = await db.query(
    `SELECT a.id, a.status, a.start_at, a.cycle_number, f.insurer_id, f.plan_id, f.status AS fin
       FROM appointments a LEFT JOIN financial_records f ON f.appointment_id = a.id
      WHERE a.cycle_plan_id = $1 AND a.cycle_number >= $2 AND a.status NOT IN ('cancelado','reagendado') ORDER BY a.start_at`, [id, b.ciclo]);
  const iniciado = aps.find((a: any) => !PENDENTE.includes(a.status));
  if (iniciado) throw new AppError(409, 'CICLO_INICIADO', `O ciclo ${iniciado.cycle_number} já tem aplicação ${iniciado.status}: adie a partir do ciclo seguinte`);
  const f = aps[0];
  await releaseAppointments(db, ctx, aps.map((a: any) => a.id), 'reagendado', `Plano ${c.code}: ${b.motivo}`);
  const r = await agendar(db, ctx, c, b.ciclo, b.nova_data, { convenio_id: f?.insurer_id ?? undefined, plano_id: f?.plan_id ?? undefined, aceita_particular: !f || !f.insurer_id });
  await audit(db, ctx, { entity: 'chemo_cycle_plan', entityId: id, action: 'adiamento', reason: b.motivo,
    diff: { ciclo: b.ciclo, nova_data: b.nova_data, remarcados: aps.length, criados: r.criados.length, deslocados: r.deslocados } });
  return { ...(await ver(db, id)), deslocados: r.deslocados };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [c] } = await db.query(`SELECT code, status FROM chemo_cycle_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Plano de ciclos');
  if (c.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano já foi encerrado');
  const { rows: fut } = await db.query(`SELECT id FROM appointments WHERE cycle_plan_id = $1 AND status IN ('agendado','confirmado') AND start_at > now()`, [id]);
  await releaseAppointments(db, ctx, fut.map((a: any) => a.id), 'cancelado', `Plano ${c.code} encerrado: ${b.motivo}`);
  await db.query(`UPDATE chemo_cycle_plans SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'chemo_cycle_plan', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo, diff: { cancelados: fut.length } });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE c.patient_id = $1 ORDER BY c.status, c.created_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, planos: await comAgendamentos(db, rows) };
}

/** Painel: planos ativos, com o próximo agendamento. */
export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE c.status = 'ativo' ORDER BY c.start_date LIMIT 200`);
  const planos = await comAgendamentos(db, rows);
  const semana = Date.now() + 7 * 86_400_000;
  return {
    contagem: { planos: planos.length, aplicacoes_pendentes: planos.reduce((s, p) => s + p.contagem.pendentes, 0),
      proximos_7_dias: planos.filter((p) => p.proximo && new Date(p.proximo.inicio).getTime() < semana).length,
      com_falta: planos.filter((p) => p.contagem.faltas > 0).length },
    planos,
    protocolos: await protocolos(db),
  };
}
