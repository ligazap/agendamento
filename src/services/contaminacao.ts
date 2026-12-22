/**
 * Contaminação radioativa (ADR-300).
 *  - A equipe registra a ocorrência: local, radionuclídeo, tipo (derramamento, contaminação de superfície ou pessoal) e
 *    a descrição. A área fica interditada. Só inserção.
 *  - Cada descontaminação registra a ação e o teste de esfregaço (Bq/cm²). Até 3 Bq/cm² a área é liberada; acima,
 *    segue interditada para nova descontaminação. Depois de liberada → 409 AREA_LIBERADA. Só inserção.
 *  - Painel: interditadas (com as horas e o último esfregaço) e liberadas no período (com o tempo até a liberação).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const LIMITE_BQCM2 = 3;
export const RADIONUCLIDEOS: Record<string, string> = { f18: 'Flúor-18', tc99m: 'Tecnécio-99m', ga68: 'Gálio-68', i131: 'Iodo-131', lu177: 'Lutécio-177', outro: 'Outro' };

export const ocorrenciaSchema = z.object({ local: z.string().trim().min(2).max(80), radionuclideo: z.enum(['f18', 'tc99m', 'ga68', 'i131', 'lu177', 'outro']),
  tipo: z.enum(['derramamento', 'superficie', 'pessoal']), descricao: z.string().trim().min(5).max(500) }).strict();
export const esfregacoSchema = z.object({ acao: z.string().trim().min(3).max(300), medida_bqcm2: z.number().min(0).max(1e6) }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof ocorrenciaSchema>) {
  const { rows: [r] } = await db.query(`INSERT INTO radiation_spills (tenant_id, location, radionuclide, kind, description, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.local, b.radionuclideo, b.tipo, b.descricao, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiation_spill', entityId: r.id, action: 'registro', diff: b });
  return { id: r.id as string, ...b, situacao: 'interditada' };
}

export async function esfregaco(db: Db, ctx: Ctx, spillId: string, b: z.infer<typeof esfregacoSchema>) {
  const { rows: [s] } = await db.query(`SELECT id FROM radiation_spills WHERE id = $1 FOR UPDATE`, [spillId]);
  if (!s) throw notFound('Ocorrência');
  const { rows: [lib] } = await db.query(`SELECT id FROM spill_wipe_tests WHERE spill_id = $1 AND released`, [spillId]);
  if (lib) throw new AppError(409, 'AREA_LIBERADA', 'A área já foi liberada', { id: lib.id });
  const liberada = b.medida_bqcm2 <= LIMITE_BQCM2;
  const { rows: [t] } = await db.query(`INSERT INTO spill_wipe_tests (tenant_id, spill_id, action, measured_bqcm2, released, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, spillId, b.acao, b.medida_bqcm2, liberada, ator(ctx)]);
  await audit(db, ctx, { entity: 'spill_wipe_test', entityId: t.id, action: liberada ? 'liberacao' : 'descontaminacao', diff: { ocorrencia: spillId, ...b } });
  return { id: t.id as string, ocorrencia_id: spillId, ...b, liberada, limite_bqcm2: LIMITE_BQCM2 };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT s.*, extract(epoch FROM now() - s.recorded_at) / 3600 AS horas,
            (SELECT jsonb_build_object('acao', w.action, 'medida', w.measured_bqcm2, 'liberada', w.released, 'em', w.recorded_at, 'por', w.recorded_by)
               FROM spill_wipe_tests w WHERE w.spill_id = s.id ORDER BY w.recorded_at DESC, w.id DESC LIMIT 1) AS ultimo,
            (SELECT count(*)::int FROM spill_wipe_tests w WHERE w.spill_id = s.id) AS testes
       FROM radiation_spills s
      WHERE NOT EXISTS (SELECT 1 FROM spill_wipe_tests w WHERE w.spill_id = s.id AND w.released) OR s.recorded_at >= now() - make_interval(days => $1::int)
      ORDER BY s.recorded_at DESC LIMIT 500`, [q.dias]);
  const itens = rows.map((r: any) => {
    const lib = r.ultimo?.liberada === true;
    return { id: r.id, local: r.location, radionuclideo: r.radionuclide, radionuclideo_nome: RADIONUCLIDEOS[r.radionuclide], tipo: r.kind, descricao: r.description,
      em: r.recorded_at, por: r.recorded_by, situacao: lib ? 'liberada' : 'interditada', testes: r.testes,
      ultimo_esfregaco: r.ultimo ? { ...r.ultimo, medida: Number(r.ultimo.medida) } : null,
      horas: lib ? Math.round(((new Date(r.ultimo.em).getTime() - new Date(r.recorded_at).getTime()) / 3600000) * 10) / 10 : Math.round(Number(r.horas) * 10) / 10 };
  });
  return { dias: q.dias, limite_bqcm2: LIMITE_BQCM2, resumo: { interditadas: itens.filter((i) => i.situacao === 'interditada').length, liberadas: itens.filter((i) => i.situacao === 'liberada').length },
    itens };
}
