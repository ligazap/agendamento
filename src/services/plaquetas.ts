/**
 * Plaquetas antes da biópsia (ADR-246).
 *  - Vale para os procedimentos com risco de sangramento (procedures.bleeding_risk, ADR-233). O admin define o mínimo
 *    (20 mil a 150 mil/mm³) e a validade do hemograma (1 a 30 dias); uma configuração ativa, só desativada.
 *  - Na marcação: aviso do hemograma exigido.
 *  - Check-in: sem plaquetas liberadas no laboratório na validade → 422 PLAQUETAS_PENDENTE; abaixo do mínimo →
 *    422 PLAQUETAS_BAIXAS. A liberação médica (admin: médico e motivo; uma por agendamento, só inserção) dispensa.
 *  - Painel do dia: os procedimentos com a última contagem e a situação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const mil = (n: number) => n.toLocaleString('pt-BR');

export const configSchema = z.object({ minimo: z.number().int().min(20000).max(150000), validade_dias: z.number().int().min(1).max(30) }).strict();
export const liberarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Última contagem de plaquetas liberada do paciente da consulta `a`, nos `$dias` antes do início. */
const PLAQ = (dias: string) => `(SELECT jsonb_build_object('valor', r.value, 'em', o.released_at) FROM lab_results r JOIN lab_analytes la ON la.id = r.analyte_id
   JOIN lab_orders o ON o.id = r.order_id
  WHERE o.patient_id = a.patient_id AND o.status = 'liberado' AND la.code = 'PLAQ' AND r.value IS NOT NULL
    AND o.released_at <= a.start_at AND o.released_at > a.start_at - make_interval(days => ${dias})
  ORDER BY o.released_at DESC LIMIT 1)`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, min_count, max_days FROM platelet_settings WHERE active LIMIT 1`);
  return c as { id: string; min_count: number; max_days: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM platelet_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, minimo: c.min_count, validade_dias: c.max_days, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO platelet_settings (tenant_id, min_count, max_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.minimo, b.validade_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'platelet_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM platelet_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração das plaquetas');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE platelet_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'platelet_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { procedureId: string }) {
  const cfg = await config(db);
  if (!cfg) return null;
  const { rows: [p] } = await db.query(`SELECT bleeding_risk FROM procedures WHERE id = $1`, [a.procedureId]);
  if (!p?.bleeding_risk) return null;
  return `Plaquetas: traga o hemograma liberado até ${cfg.max_days} dia(s) antes; o procedimento exige no mínimo ${mil(cfg.min_count)}/mm³.`;
}

async function estado(db: Db, appointmentId: string, dias: number) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.status::text AS status, pr.bleeding_risk, ${PLAQ('$2::int')} AS plaq,
            (SELECT jsonb_build_object('id', l.id, 'medico', l.physician, 'motivo', l.reason, 'em', l.released_at) FROM platelet_releases l WHERE l.appointment_id = a.id) AS liberacao
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId, dias]);
  return r;
}

const situacao = (e: any, min: number) => e.liberacao ? 'liberado' : !e.plaq ? 'pendente' : Number(e.plaq.valor) < min ? 'baixa' : 'ok';

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const cfg = await config(db);
  if (!cfg) return;
  const e = await estado(db, appointmentId, cfg.max_days);
  if (!e?.bleeding_risk) return;
  const s = situacao(e, cfg.min_count);
  if (s === 'pendente') throw new AppError(422, 'PLAQUETAS_PENDENTE', `Sem plaquetas liberadas nos ${cfg.max_days} dia(s) antes do procedimento: peça o hemograma ou a liberação médica`);
  if (s === 'baixa') throw new AppError(422, 'PLAQUETAS_BAIXAS', `Plaquetas ${mil(Number(e.plaq.valor))}/mm³, abaixo do mínimo de ${mil(cfg.min_count)}: o procedimento só segue com a liberação médica`,
    { plaquetas: Number(e.plaq.valor), minimo: cfg.min_count });
}

export async function liberar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof liberarSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const cfg = await config(db);
  const e = await estado(db, appointmentId, cfg?.max_days ?? 1);
  if (!e) throw notFound('Agendamento');
  if (!cfg || !e.bleeding_risk) throw new AppError(422, 'PLAQUETAS_NAO_EXIGIDAS', 'Este procedimento não exige as plaquetas');
  if (e.liberacao) throw new AppError(409, 'PLAQUETAS_JA_LIBERADAS', 'As plaquetas deste procedimento já foram liberadas', { liberacao: e.liberacao });
  if (situacao(e, cfg.min_count) === 'ok') throw new AppError(422, 'LIBERACAO_INVALIDA', 'As plaquetas já estão no mínimo: não precisa de liberação');
  const valor = e.plaq ? Number(e.plaq.valor) : null;
  const { rows: [l] } = await db.query(
    `INSERT INTO platelet_releases (tenant_id, appointment_id, platelet_count, physician, reason, released_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, appointmentId, valor, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'platelet_release', entityId: l.id, action: 'liberacao', reason: b.motivo, diff: { agendamento_id: appointmentId, plaquetas: valor, medico: b.medico } });
  return { id: l.id as string, agendamento_id: appointmentId, plaquetas: valor, situacao: 'liberado' };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, minimo: null, validade_dias: null, resumo: { procedimentos: 0, pendentes: 0, baixas: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, ${PLAQ('$3::int')} AS plaq,
            (SELECT jsonb_build_object('id', l.id, 'medico', l.physician, 'motivo', l.reason, 'em', l.released_at) FROM platelet_releases l WHERE l.appointment_id = a.id) AS liberacao
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.bleeding_risk JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, cfg.max_days]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, plaquetas: r.plaq ? { valor: Number(r.plaq.valor), em: r.plaq.em } : null,
    liberacao: r.liberacao, situacao: situacao(r, cfg.min_count) }));
  const n = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, minimo: cfg.min_count, validade_dias: cfg.max_days, resumo: { procedimentos: itens.length, pendentes: n('pendente'), baixas: n('baixa') }, itens };
}
