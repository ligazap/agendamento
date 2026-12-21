/**
 * Tempo de laudo (ADR-283).
 *  - O admin define a meta em horas por modalidade (1 a 720), do fim do exame à liberação; uma ativa por modalidade,
 *    só desativada.
 *  - Painel do período (laudos liberados): por modalidade e por radiologista, os laudos, a mediana e o percentil 90 em
 *    horas e o percentual dentro da meta; os urgentes (ADR-272) à parte; e os laudos abertos que já passaram da meta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADES = ['pet_ct', 'tomografia', 'ressonancia', 'ultrassom', 'mamografia', 'outros'] as const;
const MOD = `(CASE WHEN pr.exam_modality = ANY('{pet_ct,tomografia,ressonancia,ultrassom,mamografia}') THEN pr.exam_modality ELSE 'outros' END)`;

export const metaSchema = z.object({ modalidade: z.enum(MODALIDADES), horas: z.number().int().min(1).max(720) }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

export async function metas(db: Db) {
  const { rows } = await db.query(`SELECT * FROM report_tat_targets ORDER BY active DESC, modality, created_at DESC LIMIT 100`);
  return { itens: rows.map((m: any) => ({ id: m.id, ativa: m.active, modalidade: m.modality, horas: m.target_hours, criada: { em: m.created_at, por: m.created_by } })) };
}

export async function criarMeta(db: Db, ctx: Ctx, b: z.infer<typeof metaSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM report_tat_targets WHERE modality = $1 AND active`, [b.modalidade]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'A modalidade já tem meta: desative-a antes', { id: dup.id });
  const { rows: [m] } = await db.query(`INSERT INTO report_tat_targets (tenant_id, modality, target_hours, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.modalidade, b.horas, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_tat_target', entityId: m.id, action: 'criacao', diff: b });
  return { id: m.id as string, ...b, ativa: true };
}

export async function desativarMeta(db: Db, ctx: Ctx, id: string) {
  const { rows: [m] } = await db.query(`SELECT id, active FROM report_tat_targets WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Meta do tempo de laudo');
  if (!m.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE report_tat_targets SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_tat_target', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Laudos liberados no período: horas do fim do exame à liberação (nunca negativo). */
const BASE = `WITH l AS (
  SELECT ${MOD} AS modalidade, r.reporting_professional_id AS prof,
         greatest(extract(epoch FROM r.released_at - a.end_at) / 3600, 0)::float AS horas,
         EXISTS (SELECT 1 FROM report_urgencies u WHERE u.appointment_id = a.id AND u.active) AS urgente,
         (SELECT m.target_hours FROM report_tat_targets m WHERE m.active AND m.modality = ${MOD}) AS meta
    FROM exam_reports r JOIN appointments a ON a.id = r.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
   WHERE r.released_at IS NOT NULL AND r.released_at > now() - make_interval(days => $1))`;
const AGG = `count(*)::int AS laudos, percentile_cont(0.5) WITHIN GROUP (ORDER BY horas)::float AS mediana,
   percentile_cont(0.9) WITHIN GROUP (ORDER BY horas)::float AS p90, count(*) FILTER (WHERE meta IS NOT NULL)::int AS com_meta,
   count(*) FILTER (WHERE meta IS NOT NULL AND horas <= meta)::int AS na_meta`;

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: mods } = await db.query(`${BASE} SELECT modalidade, min(meta) AS meta, ${AGG} FROM l WHERE NOT urgente GROUP BY modalidade ORDER BY modalidade`, [q.dias]);
  const { rows: rads } = await db.query(
    `${BASE} SELECT p.id, p.name, ${AGG} FROM l JOIN professionals p ON p.id = l.prof WHERE NOT urgente GROUP BY p.id, p.name ORDER BY p.name`, [q.dias]);
  const { rows: [urg] } = await db.query(`${BASE} SELECT ${AGG} FROM l WHERE urgente`, [q.dias]);
  const { rows: abertos } = await db.query(
    `SELECT a.id, a.protocol, a.end_at, pr.name AS exame, ${MOD} AS modalidade, p.name AS paciente, m.target_hours AS meta,
            round((extract(epoch FROM now() - a.end_at) / 3600)::numeric, 1)::float AS horas
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
       JOIN report_tat_targets m ON m.active AND m.modality = ${MOD}
      WHERE a.type = 'exame' AND a.status = 'realizado' AND coalesce(pr.exam_modality, '') <> 'radioterapia' AND a.start_at > now() - interval '180 days'
        AND NOT EXISTS (SELECT 1 FROM exam_reports r WHERE r.appointment_id = a.id AND r.status <> 'em_laudo')
        AND now() - a.end_at > make_interval(hours => m.target_hours)
      ORDER BY a.end_at LIMIT 200`);
  const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
  const fmt = (g: any) => ({ laudos: g.laudos, mediana_horas: r1(g.mediana), p90_horas: r1(g.p90), na_meta: g.na_meta, com_meta: g.com_meta,
    percentual_na_meta: g.com_meta ? Math.round((g.na_meta / g.com_meta) * 1000) / 10 : null });
  return {
    dias: q.dias,
    modalidades: mods.map((m: any) => ({ modalidade: m.modalidade, meta_horas: m.meta, ...fmt(m) })),
    radiologistas: rads.map((r: any) => ({ id: r.id, nome: r.name, ...fmt(r) })),
    urgentes: fmt(urg),
    abertos_fora_da_meta: abertos.map((a: any) => ({ id: a.id, protocolo: a.protocol, exame: a.exame, modalidade: a.modalidade, paciente: a.paciente,
      fim_do_exame: a.end_at, horas: a.horas, meta_horas: a.meta })),
  };
}
