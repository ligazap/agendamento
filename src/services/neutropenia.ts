/**
 * Neutropenia no exame (ADR-249).
 *  - Paciente em quimioterapia com neutrófilos baixos corre risco de infecção na sala de espera. O admin define o
 *    mínimo (500 a 2.000/mm³) e a validade do hemograma (1 a 14 dias); uma configuração ativa, só desativada.
 *  - Vale para os exames (agendamentos do tipo exame). Neutrófilos = a última contagem liberada no laboratório.
 *  - Marcação: aviso com a precaução protetora (primeiro horário, sem espera, máscara) quando o último hemograma
 *    liberado na validade está abaixo do mínimo.
 *  - Check-in com neutrófilos abaixo do mínimo na validade antes do exame: 422 NEUTROPENIA_PENDENTE até a equipe
 *    registrar as medidas tomadas — uma vez por exame, só inserção.
 *  - Painel do dia: os exames de pacientes neutropênicos e as medidas.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const mil = (n: number) => n.toLocaleString('pt-BR');
export const MEDIDAS: Record<string, string> = {
  primeiro_horario: 'Primeiro horário do dia', sala_isolada: 'Espera em sala isolada', mascara: 'Máscara cirúrgica', sem_espera: 'Direto para a sala, sem espera',
};

export const configSchema = z.object({ minimo: z.number().int().min(500).max(2000), validade_dias: z.number().int().min(1).max(14) }).strict();
export const cienciaSchema = z.object({
  medidas: z.array(z.enum(['primeiro_horario', 'sala_isolada', 'mascara', 'sem_espera'])).min(1).max(4),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Última contagem de neutrófilos liberada do paciente `p` nos `$dias` antes de `t`. */
const NEUT = (p: string, t: string, dias: string) => `(SELECT jsonb_build_object('valor', r.value, 'em', o.released_at) FROM lab_results r JOIN lab_analytes la ON la.id = r.analyte_id
   JOIN lab_orders o ON o.id = r.order_id
  WHERE o.patient_id = ${p} AND o.status = 'liberado' AND la.code = 'NEUT' AND r.value IS NOT NULL
    AND o.released_at <= ${t} AND o.released_at > ${t} - make_interval(days => ${dias})
  ORDER BY o.released_at DESC LIMIT 1)`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, min_count, max_days FROM neutropenia_settings WHERE active LIMIT 1`);
  return c as { id: string; min_count: number; max_days: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM neutropenia_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, minimo: c.min_count, validade_dias: c.max_days, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO neutropenia_settings (tenant_id, min_count, max_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.minimo, b.validade_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'neutropenia_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM neutropenia_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da neutropenia');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE neutropenia_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'neutropenia_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; tipo: string }) {
  if (a.tipo !== 'exame') return null;
  const cfg = await config(db);
  if (!cfg) return null;
  const { rows: [r] } = await db.query(`SELECT ${NEUT('$1::uuid', 'now()', '$2::int')} AS n`, [a.patientId, cfg.max_days]);
  if (!r.n || Number(r.n.valor) >= cfg.min_count) return null;
  return `Neutropenia (neutrófilos ${mil(Number(r.n.valor))}/mm³): precaução protetora — de preferência o primeiro horário, sem espera na recepção e com máscara. O check-in pede o registro das medidas.`;
}

async function estado(db: Db, appointmentId: string, dias: number) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.type::text AS tipo, ${NEUT('a.patient_id', 'a.start_at', '$2::int')} AS neut,
            (SELECT jsonb_build_object('medidas', k.measures, 'por', k.acknowledged_by, 'em', k.acknowledged_at) FROM neutropenia_acks k WHERE k.appointment_id = a.id) AS ciencia
       FROM appointments a WHERE a.id = $1`, [appointmentId, dias]);
  return r;
}
const baixo = (e: any, min: number) => e?.tipo === 'exame' && !!e.neut && Number(e.neut.valor) < min;

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof cienciaSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const cfg = await config(db);
  const e = await estado(db, appointmentId, cfg?.max_days ?? 1);
  if (!e) throw notFound('Agendamento');
  if (!cfg || !baixo(e, cfg.min_count)) throw new AppError(422, 'NEUTROPENIA_NAO_EXIGIDA', 'O paciente não está com neutrófilos abaixo do mínimo para este exame');
  if (e.ciencia) throw new AppError(409, 'NEUTROPENIA_JA_REGISTRADA', 'As medidas da neutropenia deste exame já foram registradas', { ciencia: e.ciencia });
  const medidas = [...new Set(b.medidas)];
  const { rows: [k] } = await db.query(
    `INSERT INTO neutropenia_acks (tenant_id, appointment_id, neutrophils, measures, notes, acknowledged_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, appointmentId, Math.round(Number(e.neut.valor)), medidas, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'neutropenia_ack', entityId: k.id, action: 'ciencia', diff: { agendamento_id: appointmentId, medidas } });
  return { id: k.id as string, agendamento_id: appointmentId, neutrofilos: Number(e.neut.valor), medidas };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const cfg = await config(db);
  if (!cfg) return;
  const e = await estado(db, appointmentId, cfg.max_days);
  if (!baixo(e, cfg.min_count) || e.ciencia) return;
  throw new AppError(422, 'NEUTROPENIA_PENDENTE', `Neutrófilos ${mil(Number(e.neut.valor))}/mm³, abaixo de ${mil(cfg.min_count)}: registre as medidas de precaução antes do check-in`,
    { neutrofilos: Number(e.neut.valor), minimo: cfg.min_count });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, minimo: null, validade_dias: null, resumo: { exames: 0, sem_registro: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT * FROM (SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            ${NEUT('a.patient_id', 'a.start_at', '$3::int')} AS neut,
            (SELECT jsonb_build_object('medidas', k.measures, 'por', k.acknowledged_by, 'em', k.acknowledged_at) FROM neutropenia_acks k WHERE k.appointment_id = a.id) AS ciencia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.type = 'exame' AND (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')) x
      WHERE neut IS NOT NULL AND (neut->>'valor')::numeric < $4 ORDER BY start_at LIMIT 300`, [dia, ctx.timezone, cfg.max_days, cfg.min_count]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, neutrofilos: { valor: Number(r.neut.valor), em: r.neut.em }, ciencia: r.ciencia }));
  return { data: dia, minimo: cfg.min_count, validade_dias: cfg.max_days, resumo: { exames: itens.length, sem_registro: itens.filter((i) => !i.ciencia).length }, itens };
}
