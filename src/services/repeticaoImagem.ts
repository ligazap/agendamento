/**
 * Repetição de imagem (ADR-271).
 *  - O técnico registra as imagens repetidas (rejeitadas) do exame em atendimento ou realizado: motivo
 *    (posicionamento, movimento, exposição, artefato, equipamento, outro com a observação), quantas imagens e o técnico;
 *    só inserção.
 *  - Meta (admin): taxa máxima de exames com repetição, em % (1 a 30); uma ativa, só desativada.
 *  - Painel do período (7 a 180 dias): por equipamento, os exames realizados, os com repetição, as imagens repetidas e
 *    a taxa (acima da meta em destaque); por técnico e por motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MOTIVOS: Record<string, string> = {
  posicionamento: 'Posicionamento', movimento: 'Movimento', exposicao: 'Exposição', artefato: 'Artefato', equipamento: 'Equipamento', outro: 'Outro',
};

export const metaSchema = z.object({ meta_percentual: z.number().min(1).max(30) }).strict();
export const repeticaoSchema = z.object({
  motivo: z.enum(['posicionamento', 'movimento', 'exposicao', 'artefato', 'equipamento', 'outro']), imagens: z.number().int().min(1).max(20),
  tecnico: z.string().trim().min(3).max(120), observacao: z.string().trim().min(3).max(300).optional(),
}).strict().refine((b) => b.motivo !== 'outro' || !!b.observacao, { message: 'descreva o motivo na observação', path: ['observacao'] });
export const painelSchema = z.object({ dias: z.coerce.number().int().min(7).max(180).default(30) });

async function meta(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, target_percent FROM retake_settings WHERE active LIMIT 1`);
  return c as { id: string; target_percent: string } | undefined;
}

export async function metas(db: Db) {
  const { rows } = await db.query(`SELECT * FROM retake_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, meta_percentual: Number(c.target_percent), criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarMeta(db: Db, ctx: Ctx, b: z.infer<typeof metaSchema>) {
  const dup = await meta(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma meta ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO retake_settings (tenant_id, target_percent, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.meta_percentual, ator(ctx)]);
  await audit(db, ctx, { entity: 'retake_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarMeta(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM retake_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Meta de repetição');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE retake_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'retake_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof repeticaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT a.id, a.status::text AS status, a.type::text AS tipo FROM appointments a WHERE a.id = $1`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A repetição de imagem vale só para exames');
  if (!['em_atendimento', 'realizado'].includes(a.status)) throw new AppError(422, 'EXAME_NAO_REALIZADO', `Agendamento ${a.status}: registre a repetição durante ou depois do exame`);
  const { rows: [r] } = await db.query(
    `INSERT INTO image_retakes (tenant_id, appointment_id, reason, images, technician, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.motivo, b.imagens, b.tecnico, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'image_retake', entityId: r.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: r.id as string, agendamento_id: appointmentId, ...b };
}

const taxa = (com: number, total: number) => (total ? Math.round((com / total) * 1000) / 10 : null);

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const m = await meta(db);
  const alvo = m ? Number(m.target_percent) : null;
  const { rows: eq } = await db.query(
    `WITH x AS (SELECT a.id, a.equipment_id FROM appointments a
                 WHERE a.type = 'exame' AND a.equipment_id IS NOT NULL
                   AND ((a.status IN ('em_atendimento','realizado') AND a.start_at > now() - make_interval(days => $1))
                     OR EXISTS (SELECT 1 FROM image_retakes r WHERE r.appointment_id = a.id AND r.recorded_at > now() - make_interval(days => $1))))
     SELECT e.id, e.name, e.modality, count(DISTINCT x.id)::int AS exames,
            count(DISTINCT r.appointment_id)::int AS com_repeticao, coalesce(sum(r.images), 0)::int AS imagens
       FROM x JOIN equipments e ON e.id = x.equipment_id
       LEFT JOIN image_retakes r ON r.appointment_id = x.id AND r.recorded_at > now() - make_interval(days => $1)
      GROUP BY e.id, e.name, e.modality ORDER BY e.name`, [q.dias]);
  const { rows: tec } = await db.query(
    `SELECT technician, count(DISTINCT appointment_id)::int AS exames, sum(images)::int AS imagens FROM image_retakes
      WHERE recorded_at > now() - make_interval(days => $1) GROUP BY technician ORDER BY imagens DESC LIMIT 50`, [q.dias]);
  const { rows: mot } = await db.query(
    `SELECT reason, count(*)::int AS registros, sum(images)::int AS imagens FROM image_retakes WHERE recorded_at > now() - make_interval(days => $1)
      GROUP BY reason ORDER BY imagens DESC`, [q.dias]);
  const equipamentos = eq.map((e: any) => {
    const t = taxa(e.com_repeticao, e.exames);
    return { id: e.id, nome: e.name, modalidade: e.modality, exames: e.exames, com_repeticao: e.com_repeticao, imagens: e.imagens, taxa: t,
      acima_da_meta: alvo !== null && t !== null && t > alvo };
  });
  const total = equipamentos.reduce((n, e) => n + e.exames, 0), com = equipamentos.reduce((n, e) => n + e.com_repeticao, 0);
  return {
    dias: q.dias, meta_percentual: alvo,
    resumo: { exames: total, com_repeticao: com, taxa: taxa(com, total), imagens: equipamentos.reduce((n, e) => n + e.imagens, 0),
      acima_da_meta: equipamentos.filter((e) => e.acima_da_meta).length },
    equipamentos,
    tecnicos: tec.map((t: any) => ({ tecnico: t.technician, exames: t.exames, imagens: t.imagens })),
    motivos: mot.map((r: any) => ({ motivo: r.reason, nome: MOTIVOS[r.reason], registros: r.registros, imagens: r.imagens })),
  };
}
