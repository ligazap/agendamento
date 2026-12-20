/**
 * Entrega do radiofármaco (ADR-247).
 *  - O FDG tem meia-vida curta: o admin define por quantas horas a dose da entrega é usável (1 a 12; uma configuração
 *    ativa, só desativada) e cadastra as entregas (chegada e número de doses; só canceladas, e só sem exames).
 *  - Com a configuração ativa, o PET-CT só é marcado com o início dentro da janela de uma entrega ativa (chegada até
 *    chegada + horas) com dose livre: senão 422 RADIOFARMACO_SEM_ENTREGA ou 409 RADIOFARMACO_ESGOTADO, em todos os
 *    canais, e a busca não oferece o horário (filtro único da busca).
 *  - Painel do dia: as entregas, as doses usadas e os exames.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;
const MODALIDADE = 'pet_ct';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const configSchema = z.object({ horas_uso: z.number().int().min(1).max(12) }).strict();
export const entregaSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hora: z.string().regex(HORA, 'use HH:MM'),
  doses: z.number().int().min(1).max(100),
  fornecedor: z.string().trim().min(2).max(120).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

const FIM = (d: string, g: string) => `${d}.arrives_at + make_interval(hours => ${g}.usable_hours)`;
/** PET-CT ativos que começam na janela da entrega `d` (menos `ignorar`). */
const USADAS = (d: string, g: string, ignorar = 'NULL::uuid') => `(SELECT count(*) FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = '${MODALIDADE}'
   WHERE a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar} AND a2.start_at >= ${d}.arrives_at AND a2.start_at < ${FIM(d, g)})`;

/** Condição da busca (filtroBusca): c.start_at, $7 procedimento. */
export const CONDICAO_BUSCA = `EXISTS (SELECT 1 FROM procedures px JOIN radiopharm_settings g ON g.active
   WHERE px.id = $7 AND px.exam_modality = '${MODALIDADE}'
     AND NOT EXISTS (SELECT 1 FROM radiopharm_deliveries d WHERE d.active AND c.start_at >= d.arrives_at AND c.start_at < ${FIM('d', 'g')}
                       AND ${USADAS('d', 'g')} < d.doses))`;

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [g] } = await db.query(
    `SELECT g.usable_hours FROM procedures px JOIN radiopharm_settings g ON g.active WHERE px.id = $1 AND px.exam_modality = '${MODALIDADE}'`, [a.procedureId]);
  if (!g) return;
  const { rows } = await db.query(
    `SELECT d.id, d.doses, ${USADAS('d', 'g', '$2::uuid')}::int AS usadas FROM radiopharm_deliveries d JOIN radiopharm_settings g ON g.active
      WHERE d.active AND $1::timestamptz >= d.arrives_at AND $1::timestamptz < ${FIM('d', 'g')} ORDER BY d.arrives_at FOR UPDATE OF d`,
    [a.start, a.ignoreId ?? null]);
  if (!rows.length) throw new AppError(422, 'RADIOFARMACO_SEM_ENTREGA', 'Não há entrega do radiofármaco que cubra este horário do PET-CT: escolha outro horário');
  if (!rows.some((d: any) => d.usadas < d.doses))
    throw new AppError(409, 'RADIOFARMACO_ESGOTADO', 'As doses da entrega do radiofármaco deste horário acabaram: escolha outro horário',
      { entregas: rows.map((d: any) => ({ id: d.id, doses: d.doses, usadas: d.usadas })) });
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM radiopharm_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, horas_uso: c.usable_hours, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM radiopharm_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO radiopharm_settings (tenant_id, usable_hours, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.horas_uso, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiopharm_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM radiopharm_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do radiofármaco');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE radiopharm_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiopharm_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function criarEntrega(db: Db, ctx: Ctx, b: z.infer<typeof entregaSchema>) {
  const { rows: [t] } = await db.query(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS em`, [b.data, b.hora, ctx.timezone]);
  const { rows: [dup] } = await db.query(`SELECT id FROM radiopharm_deliveries WHERE active AND arrives_at = $1`, [t.em]);
  if (dup) throw new AppError(409, 'ENTREGA_EXISTENTE', 'Já existe uma entrega ativa neste horário', { id: dup.id });
  const { rows: [d] } = await db.query(
    `INSERT INTO radiopharm_deliveries (tenant_id, arrives_at, doses, supplier, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, t.em, b.doses, b.fornecedor ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiopharm_delivery', entityId: d.id, action: 'criacao', diff: b });
  return { id: d.id as string, ...b, chegada: t.em, ativa: true };
}

export async function cancelarEntrega(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(
    `SELECT d.*, ${USADAS('d', 'g')}::int AS usadas FROM radiopharm_deliveries d LEFT JOIN radiopharm_settings g ON g.active WHERE d.id = $1 FOR UPDATE OF d`, [id]);
  if (!d) throw notFound('Entrega do radiofármaco');
  if (!d.active) return { id, ativa: false, ja_cancelada: true };
  if (d.usadas > 0) throw new AppError(409, 'ENTREGA_COM_AGENDAMENTOS', `A entrega tem ${d.usadas} PET-CT marcado(s) na janela: remarque-os antes`, { exames: d.usadas });
  await db.query(`UPDATE radiopharm_deliveries SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiopharm_delivery', entityId: id, action: 'cancelamento' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [g] } = await db.query(`SELECT usable_hours FROM radiopharm_settings WHERE active LIMIT 1`);
  const horas = g?.usable_hours ?? 0;
  const { rows } = await db.query(
    `SELECT d.*, d.arrives_at + make_interval(hours => $3::int) AS ate,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'paciente', p.name, 'status', a.status) ORDER BY a.start_at)
               FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = '${MODALIDADE}' JOIN patients p ON p.id = a.patient_id
              WHERE a.status IN ${ATIVOS} AND a.start_at >= d.arrives_at AND a.start_at < d.arrives_at + make_interval(hours => $3::int)), '[]') AS exames
       FROM radiopharm_deliveries d WHERE (d.arrives_at AT TIME ZONE $2)::date = $1::date ORDER BY d.active DESC, d.arrives_at LIMIT 50`, [dia, ctx.timezone, horas]);
  const itens = rows.map((d: any) => ({ id: d.id, ativa: d.active, chegada: d.arrives_at, usavel_ate: g ? d.ate : null, doses: d.doses, fornecedor: d.supplier,
    usadas: d.exames.length, livres: d.active ? Math.max(0, d.doses - d.exames.length) : 0, exames: d.exames }));
  return { data: dia, horas_uso: g ? horas : null, resumo: { entregas: itens.filter((i) => i.ativa).length, doses: itens.reduce((n, i) => n + (i.ativa ? i.doses : 0), 0),
    livres: itens.reduce((n, i) => n + i.livres, 0) }, itens };
}
