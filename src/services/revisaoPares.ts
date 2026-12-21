/**
 * Revisão por pares (ADR-279).
 *  - O admin define a amostra (1 a 20% dos laudos liberados) e a meta de discordância (0,5 a 30%); uma ativa, só
 *    desativada. A amostra é estável: o laudo entra pelo hash do exame, sem sorteio guardado.
 *  - Outro radiologista revisa o laudo liberado: nota 1 (concorda), 2 (discordância menor) ou 3 (discordância
 *    significativa, que pode mudar a conduta), com o comentário nas notas 2 e 3. Uma revisão por laudo; quem laudou
 *    não revisa (422 MESMO_MEDICO). Só inserção.
 *  - Painel do período: por radiologista, as revisões, as notas e a taxa de discordância (acima da meta em destaque)
 *    e as discordâncias recentes.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const NOTAS: Record<number, string> = { 1: 'Concorda', 2: 'Discordância menor', 3: 'Discordância significativa' };

export const configSchema = z.object({ amostra_percentual: z.number().int().min(1).max(20), meta_percentual: z.number().min(0.5).max(30) }).strict();
export const revisaoSchema = z.object({ revisor_id: z.string().uuid(), nota: z.number().int().min(1).max(3), comentario: z.string().trim().min(5).max(1000).optional() }).strict()
  .refine((b) => b.nota === 1 || !!b.comentario, { message: 'nas notas 2 e 3, descreva a discordância', path: ['comentario'] });
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90) }).strict();

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT *, target_percent::float AS meta FROM peer_review_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, amostra_percentual: c.sample_percent, meta_percentual: c.meta,
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM peer_review_settings WHERE active`);
  if (dup) throw new AppError(409, 'CONFIGURACAO_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO peer_review_settings (tenant_id, sample_percent, target_percent, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.amostra_percentual, b.meta_percentual, ator(ctx)]);
  await audit(db, ctx, { entity: 'peer_review_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM peer_review_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da revisão por pares');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE peer_review_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'peer_review_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Laudos liberados no período que caem na amostra e ainda não foram revisados. */
export async function amostra(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: [c] } = await db.query(`SELECT sample_percent FROM peer_review_settings WHERE active LIMIT 1`);
  if (!c) return { amostra_percentual: null, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, pr.name AS exame, coalesce(pr.exam_modality, 'outros') AS modalidade, p.name AS paciente, r.released_at,
            lau.id AS laudador_id, lau.name AS laudador
       FROM exam_reports r JOIN appointments a ON a.id = r.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
       JOIN professionals lau ON lau.id = r.reporting_professional_id
      WHERE r.status IN ('liberado','entregue') AND r.released_at > now() - make_interval(days => $1)
        AND abs(hashtext(a.id::text)) % 100 < $2
        AND NOT EXISTS (SELECT 1 FROM peer_reviews v WHERE v.appointment_id = a.id)
      ORDER BY r.released_at DESC LIMIT 200`, [q.dias, c.sample_percent]);
  return { amostra_percentual: c.sample_percent, itens: rows.map((x: any) => ({ id: x.id, protocolo: x.protocol, inicio: x.start_at, exame: x.exame, modalidade: x.modalidade,
    paciente: x.paciente, liberado_em: x.released_at, laudador: { id: x.laudador_id, nome: x.laudador } })) };
}

export async function revisar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof revisaoSchema>) {
  const { rows: [r] } = await db.query(`SELECT status, reporting_professional_id AS lau FROM exam_reports WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (!r || r.status === 'em_laudo') throw new AppError(422, 'LAUDO_NAO_LIBERADO', 'Só o laudo liberado é revisado');
  if (!r.lau) throw new AppError(422, 'LAUDO_SEM_MEDICO', 'O laudo não tem o médico laudador registrado');
  const { rows: [p] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND kind = 'medico'`, [b.revisor_id]);
  if (!p) throw notFound('Médico revisor');
  if (b.revisor_id === r.lau) throw new AppError(422, 'MESMO_MEDICO', 'Quem laudou não revisa o próprio laudo');
  const { rows: [dup] } = await db.query(`SELECT id FROM peer_reviews WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'JA_REVISADO', 'O laudo já foi revisado', { id: dup.id });
  const { rows: [v] } = await db.query(
    `INSERT INTO peer_reviews (tenant_id, appointment_id, reviewer_id, reported_by_id, score, comment, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.revisor_id, r.lau, b.nota, b.comentario ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'peer_review', entityId: v.id, action: 'revisao', diff: { agendamento: appointmentId, ...b, laudador: r.lau } });
  return { id: v.id as string, agendamento_id: appointmentId, ...b, laudador_id: r.lau as string };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: [c] } = await db.query(`SELECT sample_percent, target_percent::float AS meta FROM peer_review_settings WHERE active LIMIT 1`);
  const { rows: por } = await db.query(
    `SELECT p.id, p.name, count(*)::int AS revisoes, count(*) FILTER (WHERE v.score = 1)::int AS n1,
            count(*) FILTER (WHERE v.score = 2)::int AS n2, count(*) FILTER (WHERE v.score = 3)::int AS n3
       FROM peer_reviews v JOIN professionals p ON p.id = v.reported_by_id
      WHERE v.created_at > now() - make_interval(days => $1) GROUP BY p.id, p.name ORDER BY p.name`, [q.dias]);
  const { rows: disc } = await db.query(
    `SELECT v.id, v.appointment_id, v.score, v.comment, v.created_at, a.protocol, pr.name AS exame, lau.name AS laudador, rev.name AS revisor
       FROM peer_reviews v JOIN appointments a ON a.id = v.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN professionals lau ON lau.id = v.reported_by_id JOIN professionals rev ON rev.id = v.reviewer_id
      WHERE v.score > 1 AND v.created_at > now() - make_interval(days => $1) ORDER BY v.score DESC, v.created_at DESC LIMIT 100`, [q.dias]);
  const taxa = (d: number, t: number) => (t ? Math.round((d / t) * 1000) / 10 : null);
  const rads = por.map((r: any) => {
    const t = taxa(r.n2 + r.n3, r.revisoes);
    return { id: r.id, nome: r.name, revisoes: r.revisoes, notas: { 1: r.n1, 2: r.n2, 3: r.n3 }, taxa_discordancia: t, acima_da_meta: !!c && t !== null && t > c.meta };
  });
  const tot = por.reduce((s: any, r: any) => ({ t: s.t + r.revisoes, d: s.d + r.n2 + r.n3, s3: s.s3 + r.n3 }), { t: 0, d: 0, s3: 0 });
  return {
    dias: q.dias, configuracao: c ? { amostra_percentual: c.sample_percent, meta_percentual: c.meta } : null,
    resumo: { revisoes: tot.t, discordancias: tot.d, significativas: tot.s3, taxa_discordancia: taxa(tot.d, tot.t), acima_da_meta: rads.filter((r) => r.acima_da_meta).length },
    radiologistas: rads,
    discordancias: disc.map((d: any) => ({ id: d.id, agendamento_id: d.appointment_id, protocolo: d.protocol, exame: d.exame, laudador: d.laudador, revisor: d.revisor,
      nota: d.score, nota_nome: NOTAS[d.score], comentario: d.comment, em: d.created_at })),
  };
}
