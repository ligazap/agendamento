/**
 * Escala de coma de Glasgow e pupilas (ADR-324).
 *  - A equipe registra abertura ocular (1–4), resposta verbal (1–5) e motora (1–6); o total vem do banco. Pupilas
 *    (isocóricas, anisocóricas, midríase, miose) e a reação à luz. Só inserção.
 *  - Alertas: total ≤ 8 (proteção da via aérea); queda de 2 pontos ou mais em relação à anterior (deterioração);
 *    anisocoria ou pupilas sem reação; aviso para acionar o médico.
 *  - Painel: a última avaliação de cada paciente nas últimas 24 horas, com a anterior e os alertas.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PUPILAS = { isocoricas: 'Isocóricas', anisocoricas: 'Anisocóricas', midriase: 'Midríase', miose: 'Miose' };

export const avaliacaoSchema = z.object({ paciente_id: z.string().uuid(), ocular: z.number().int().min(1).max(4), verbal: z.number().int().min(1).max(5), motora: z.number().int().min(1).max(6),
  pupilas: z.enum(['isocoricas', 'anisocoricas', 'midriase', 'miose']), fotorreagentes: z.boolean() }).strict();

const alertasDe = (total: number, anterior: number | null, pupilas: string, reag: boolean) => [total <= 8 && 'Glasgow ≤ 8: avalie a proteção da via aérea',
  anterior != null && anterior - total >= 2 && `queda de ${anterior - total} pontos desde a avaliação anterior`, pupilas === 'anisocoricas' && 'anisocoria',
  !reag && 'pupilas sem reação à luz'].filter(Boolean) as string[];

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [ant] } = await db.query(`SELECT total FROM neuro_assessments WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 1`, [b.paciente_id]);
  const { rows: [r] } = await db.query(
    `INSERT INTO neuro_assessments (tenant_id, patient_id, eye, verbal, motor, pupils, pupils_reactive, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, total`,
    [ctx.tenantId, b.paciente_id, b.ocular, b.verbal, b.motora, b.pupilas, b.fotorreagentes, ator(ctx)]);
  const alertas = alertasDe(r.total, ant?.total ?? null, b.pupilas, b.fotorreagentes);
  await audit(db, ctx, { entity: 'neuro_assessment', entityId: r.id, action: alertas.length ? 'avaliacao_com_alerta' : 'avaliacao', diff: { ...b, total: r.total } });
  return { id: r.id as string, ...b, total: r.total as number, anterior: ant?.total ?? null, alertas, acionar_medico: alertas.length > 0 };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (n.patient_id) n.*, p.name AS paciente,
            (SELECT x.total FROM neuro_assessments x WHERE x.patient_id = n.patient_id AND x.recorded_at < n.recorded_at ORDER BY x.recorded_at DESC LIMIT 1) AS anterior
       FROM neuro_assessments n JOIN patients p ON p.id = n.patient_id WHERE n.recorded_at >= now() - interval '24 hours'
      ORDER BY n.patient_id, n.recorded_at DESC LIMIT 200`);
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, ocular: r.eye, verbal: r.verbal, motora: r.motor, total: r.total, anterior: r.anterior,
    pupilas: r.pupils, fotorreagentes: r.pupils_reactive, em: r.recorded_at, por: r.recorded_by, alertas: alertasDe(r.total, r.anterior, r.pupils, r.pupils_reactive) }))
    .sort((a, b) => b.alertas.length - a.alertas.length || a.total - b.total);
  return { pupilas: PUPILAS, resumo: { pacientes: itens.length, com_alerta: itens.filter((i) => i.alertas.length).length }, itens };
}
