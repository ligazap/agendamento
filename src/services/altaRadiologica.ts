/**
 * Alta radiológica (ADR-313).
 *  - O admin define o limite de taxa de dose a 1 metro para a liberação, por radionuclídeo (I-131, Lu-177, Ra-223,
 *    Y-90 ou outro). Um ativo por radionuclídeo; um novo substitui o anterior (desativado).
 *  - A equipe mede a taxa a 1 m do paciente. Até o limite, a alta é liberada e exige as orientações entregues
 *    (422 ORIENTACOES_PENDENTES); acima, segue internado para nova medição. Sem limite definido → 422 SEM_LIMITE.
 *    O banco guarda o limite usado e confere a liberação. Só inserção.
 *  - Painel: os limites, as medições do dia e os pacientes aguardando liberação (última medição dos 7 dias acima).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const RADIONUCLIDEOS: Record<string, string> = { i131: 'Iodo-131', lu177: 'Lutécio-177', ra223: 'Rádio-223', y90: 'Ítrio-90', outro: 'Outro' };
const rn = z.enum(['i131', 'lu177', 'ra223', 'y90', 'outro']);

export const limiteSchema = z.object({ radionuclideo: rn, limite_usvh: z.number().positive().max(500) }).strict();
export const medicaoSchema = z.object({ paciente_id: z.string().uuid(), radionuclideo: rn, taxa_1m_usvh: z.number().min(0).max(1e5), orientacoes_entregues: z.boolean(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict();

export async function definirLimite(db: Db, ctx: Ctx, b: z.infer<typeof limiteSchema>) {
  const { rows: [ant] } = await db.query(`SELECT id, limit_usvh FROM discharge_limits WHERE active AND radionuclide = $1 FOR UPDATE`, [b.radionuclideo]);
  if (ant) await db.query(`UPDATE discharge_limits SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [ant.id, ator(ctx)]);
  const { rows: [l] } = await db.query(`INSERT INTO discharge_limits (tenant_id, radionuclide, limit_usvh, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.radionuclideo, b.limite_usvh, ator(ctx)]);
  await audit(db, ctx, { entity: 'discharge_limit', entityId: l.id, action: ant ? 'substituicao' : 'criacao', diff: { ...b, anterior: ant ? Number(ant.limit_usvh) : null } });
  return { id: l.id as string, ...b, substituiu: ant?.id ?? null };
}

export async function medir(db: Db, ctx: Ctx, b: z.infer<typeof medicaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [l] } = await db.query(`SELECT limit_usvh FROM discharge_limits WHERE active AND radionuclide = $1`, [b.radionuclideo]);
  if (!l) throw new AppError(422, 'SEM_LIMITE', `Defina o limite de liberação para ${RADIONUCLIDEOS[b.radionuclideo]}`);
  const limite = Number(l.limit_usvh);
  const liberado = b.taxa_1m_usvh <= limite;
  if (liberado && !b.orientacoes_entregues) throw new AppError(422, 'ORIENTACOES_PENDENTES', 'Entregue as orientações de radioproteção antes da alta');
  const { rows: [m] } = await db.query(
    `INSERT INTO radiological_discharges (tenant_id, patient_id, radionuclide, rate_1m_usvh, limit_usvh, released, instructions_given, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.radionuclideo, b.taxa_1m_usvh, limite, liberado, b.orientacoes_entregues, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiological_discharge', entityId: m.id, action: liberado ? 'alta' : 'retencao', diff: { ...b, limite } });
  return { id: m.id as string, ...b, limite_usvh: limite, liberado,
    alerta: liberado ? null : `${b.taxa_1m_usvh.toLocaleString('pt-BR')} µSv/h a 1 m acima de ${limite.toLocaleString('pt-BR')}: mantenha o isolamento e meça de novo` };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows: lim } = await db.query(`SELECT id, radionuclide, limit_usvh, created_at, created_by FROM discharge_limits WHERE active ORDER BY radionuclide`);
  const { rows } = await db.query(
    `SELECT d.*, p.name AS paciente, (d.recorded_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date AS hoje,
            d.id = (SELECT x.id FROM radiological_discharges x WHERE x.patient_id = d.patient_id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1) AS ultima
       FROM radiological_discharges d JOIN patients p ON p.id = d.patient_id
      WHERE d.recorded_at >= now() - interval '7 days' ORDER BY d.recorded_at DESC LIMIT 500`, [ctx.timezone]);
  const map = (r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, radionuclideo: r.radionuclide, radionuclideo_nome: RADIONUCLIDEOS[r.radionuclide],
    taxa_1m_usvh: Number(r.rate_1m_usvh), limite_usvh: Number(r.limit_usvh), liberado: r.released, orientacoes: r.instructions_given, observacao: r.notes, em: r.recorded_at, por: r.recorded_by });
  const aguardando = rows.filter((r: any) => r.ultima && !r.released).map(map);
  const hoje = rows.filter((r: any) => r.hoje).map(map);
  return { limites: lim.map((l: any) => ({ id: l.id, radionuclideo: l.radionuclide, radionuclideo_nome: RADIONUCLIDEOS[l.radionuclide], limite_usvh: Number(l.limit_usvh), desde: l.created_at, por: l.created_by })),
    resumo: { medicoes_hoje: hoje.length, altas_hoje: hoje.filter((h) => h.liberado).length, aguardando: aguardando.length }, aguardando, hoje };
}
