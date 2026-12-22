/**
 * Protocolo de AVC e infarto com supra de ST: tempo porta-agulha (ADR-331).
 *  - Abertura (equipe): tipo (AVC ou IAM com supra), paciente, chegada (porta, não futura) e o início dos sintomas
 *    (se conhecido).
 *  - Exame uma vez: tomografia no AVC, ECG no infarto.
 *  - Tratamento uma vez: trombólise, angioplastia (só no infarto) ou nenhum (com o motivo). A trombólise no AVC exige a
 *    tomografia antes e o início conhecido até 4,5 h; no infarto, até 12 h do início. O banco só deixa completar.
 *  - Metas: AVC porta-TC 25 min e porta-agulha 60; infarto porta-ECG 10, porta-agulha 30 e porta-balão 90.
 *  - Painel de 30 dias: os casos com os tempos, quem atingiu a meta e o percentual por indicador; os abertos primeiro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const METAS = { avc: { exame: 25, trombolise: 60 }, iam_supra: { exame: 10, trombolise: 30, angioplastia: 90 } } as Record<string, Record<string, number>>;
export const JANELA_H = { avc: 4.5, iam_supra: 12 } as Record<string, number>;
const hora = z.string().datetime({ offset: true });

export const casoSchema = z.object({ paciente_id: z.string().uuid(), tipo: z.enum(['avc', 'iam_supra']), chegada: hora.optional(), inicio_sintomas: hora.optional() }).strict();
export const exameSchema = z.object({ em: hora.optional() }).strict();
export const tratamentoSchema = z.object({ tratamento: z.enum(['trombolise', 'angioplastia', 'nenhum']), em: hora.optional(), motivo: z.string().trim().min(3).max(300).optional() }).strict();

const naoFuturo = (s?: string) => { const d = s ? new Date(s) : new Date(); if (d.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário não pode ser futuro'); return d; };
const min = (a: string | Date | null, b: string | Date | null) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : null);

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof casoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const porta = naoFuturo(b.chegada);
  const ini = b.inicio_sintomas ? new Date(b.inicio_sintomas) : null;
  if (ini && ini > porta) throw new AppError(400, 'VALIDACAO', 'O início dos sintomas é antes da chegada');
  const { rows: [r] } = await db.query(`INSERT INTO time_critical_cases (tenant_id, patient_id, kind, door_at, onset_at, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.tipo, porta.toISOString(), ini?.toISOString() ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'time_critical_case', entityId: r.id, action: 'abertura', diff: b });
  return { id: r.id as string, ...b, chegada: porta.toISOString(), metas: METAS[b.tipo] };
}

async function caso(db: Db, id: string) {
  const { rows: [c] } = await db.query(`SELECT * FROM time_critical_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso');
  return c;
}

export async function exame(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exameSchema>) {
  const c = await caso(db, id);
  if (c.exam_at) throw new AppError(409, 'EXAME_REGISTRADO', 'O exame já foi registrado');
  const em = naoFuturo(b.em);
  if (em < new Date(c.door_at)) throw new AppError(400, 'VALIDACAO', 'O exame é depois da chegada');
  await db.query(`UPDATE time_critical_cases SET exam_at = $2, exam_by = $3 WHERE id = $1`, [id, em.toISOString(), ator(ctx)]);
  const t = min(c.door_at, em)!;
  await audit(db, ctx, { entity: 'time_critical_case', entityId: id, action: 'exame', diff: { minutos: t } });
  return { id, exame: c.kind === 'avc' ? 'tomografia' : 'ecg', minutos: t, meta: METAS[c.kind].exame, na_meta: t <= METAS[c.kind].exame };
}

export async function tratar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof tratamentoSchema>) {
  const c = await caso(db, id);
  if (c.treatment) throw new AppError(409, 'TRATAMENTO_REGISTRADO', 'O tratamento já foi registrado');
  if (b.tratamento === 'nenhum') {
    if (!b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe por que não houve reperfusão');
    await db.query(`UPDATE time_critical_cases SET treatment = 'nenhum', no_treatment_reason = $2, treated_by = $3 WHERE id = $1`, [id, b.motivo, ator(ctx)]);
    await audit(db, ctx, { entity: 'time_critical_case', entityId: id, action: 'sem_reperfusao', reason: b.motivo });
    return { id, tratamento: 'nenhum' };
  }
  if (c.kind === 'avc' && b.tratamento === 'angioplastia') throw new AppError(400, 'VALIDACAO', 'No AVC, registre a trombólise ou nenhum');
  const em = naoFuturo(b.em);
  if (em < new Date(c.door_at)) throw new AppError(400, 'VALIDACAO', 'O tratamento é depois da chegada');
  if (c.kind === 'avc' && !c.exam_at) throw new AppError(422, 'TOMOGRAFIA_PENDENTE', 'Trombólise no AVC só depois da tomografia');
  if (b.tratamento === 'trombolise') {
    if (!c.onset_at) throw new AppError(422, 'INICIO_DESCONHECIDO', 'Sem o horário do início dos sintomas não há janela para trombólise');
    const h = (em.getTime() - new Date(c.onset_at).getTime()) / 3600000;
    if (h > JANELA_H[c.kind]) throw new AppError(422, 'FORA_DA_JANELA', `Trombólise fora da janela (${h.toFixed(1)} h do início; máximo ${JANELA_H[c.kind]} h)`);
  }
  await db.query(`UPDATE time_critical_cases SET treatment = $2, treatment_at = $3, treated_by = $4 WHERE id = $1`, [id, b.tratamento, em.toISOString(), ator(ctx)]);
  const t = min(c.door_at, em)!;
  const meta = METAS[c.kind][b.tratamento];
  await audit(db, ctx, { entity: 'time_critical_case', entityId: id, action: b.tratamento, diff: { minutos: t } });
  return { id, tratamento: b.tratamento, minutos: t, meta, na_meta: t <= meta };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT c.*, p.name AS paciente FROM time_critical_cases c JOIN patients p ON p.id = c.patient_id
      WHERE c.door_at >= now() - interval '30 days' OR c.treatment IS NULL ORDER BY c.treatment IS NOT NULL, c.door_at DESC LIMIT 300`);
  const itens = rows.map((r: any) => {
    const ex = min(r.door_at, r.exam_at); const tr = min(r.door_at, r.treatment_at);
    const m = METAS[r.kind];
    return { id: r.id, tipo: r.kind, paciente_id: r.patient_id, paciente: r.paciente, chegada: r.door_at, inicio_sintomas: r.onset_at,
      porta_exame: ex, exame_na_meta: ex == null ? null : ex <= m.exame, tratamento: r.treatment, porta_tratamento: tr,
      tratamento_na_meta: tr == null ? null : tr <= m[r.treatment], motivo: r.no_treatment_reason, aberto: !r.treatment };
  });
  const pct = (xs: (boolean | null)[]) => { const v = xs.filter((x) => x != null); return v.length ? Math.round((v.filter(Boolean).length / v.length) * 1000) / 10 : null; };
  const ind = (k: string) => ({ casos: itens.filter((i) => i.tipo === k).length, exame_na_meta_pct: pct(itens.filter((i) => i.tipo === k).map((i) => i.exame_na_meta)),
    tratamento_na_meta_pct: pct(itens.filter((i) => i.tipo === k).map((i) => i.tratamento_na_meta)) });
  return { metas: METAS, indicadores: { avc: ind('avc'), iam_supra: ind('iam_supra') }, abertos: itens.filter((i) => i.aberto).length, itens };
}
