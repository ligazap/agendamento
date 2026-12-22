/**
 * Contenção mecânica (ADR-316).
 *  - A enfermagem registra a contenção prescrita: paciente, motivo, membros contidos e o médico que prescreveu. Vale
 *    24 horas (o banco confere); depois, só com nova prescrição (encerra como "renovação" e registra de novo). Uma ativa
 *    por paciente.
 *  - Reavaliação a cada 2 horas: pele, perfusão e se ainda é necessária; pele ou perfusão alterada exige a observação.
 *    Só inserção; contenção encerrada não recebe reavaliação.
 *  - Encerramento uma vez (retirada, renovação, óbito ou transferência).
 *  - Painel: contenções ativas com a última reavaliação, as atrasadas (mais de 2 horas) e as vencidas (24 horas).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REAVALIACAO_MIN = 120;
export const MOTIVOS: Record<string, string> = { agitacao_risco_queda: 'Agitação com risco de queda', retirada_dispositivos: 'Retirada de dispositivos',
  agressividade: 'Agressividade', outro: 'Outro' };

export const contencaoSchema = z.object({ paciente_id: z.string().uuid(), motivo: z.enum(['agitacao_risco_queda', 'retirada_dispositivos', 'agressividade', 'outro']),
  membros: z.string().trim().min(3).max(120), prescrito_por: z.string().trim().min(3).max(120) }).strict();
export const reavaliacaoSchema = z.object({ pele_ok: z.boolean(), perfusao_ok: z.boolean(), ainda_necessaria: z.boolean(), observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(['retirada', 'renovacao', 'obito_ou_transferencia']) }).strict();

export async function iniciar(db: Db, ctx: Ctx, b: z.infer<typeof contencaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [at] } = await db.query(`SELECT id FROM restraints WHERE patient_id = $1 AND ended_at IS NULL`, [b.paciente_id]);
  if (at) throw new AppError(409, 'CONTENCAO_ATIVA', 'O paciente já tem uma contenção ativa: encerre (renovação) antes da nova prescrição', { id: at.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO restraints (tenant_id, patient_id, reason, limbs, prescriber, expires_at, created_by) VALUES ($1,$2,$3,$4,$5, now() + interval '24 hours', $6) RETURNING id, expires_at`,
    [ctx.tenantId, b.paciente_id, b.motivo, b.membros, b.prescrito_por, ator(ctx)]);
  await audit(db, ctx, { entity: 'restraint', entityId: c.id, action: 'inicio', diff: b });
  return { id: c.id as string, ...b, vence_em: c.expires_at, ativa: true };
}

export async function reavaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reavaliacaoSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, ended_at, expires_at < now() AS vencida FROM restraints WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Contenção');
  if (c.ended_at) throw new AppError(422, 'CONTENCAO_ENCERRADA', 'Contenção encerrada');
  if ((!b.pele_ok || !b.perfusao_ok) && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Pele ou perfusão alterada: descreva a conduta');
  const { rows: [r] } = await db.query(
    `INSERT INTO restraint_checks (tenant_id, restraint_id, skin_ok, perfusion_ok, still_needed, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.pele_ok, b.perfusao_ok, b.ainda_necessaria, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'restraint_check', entityId: r.id, action: 'reavaliacao', diff: { contencao: id, ...b } });
  const alertas = [!b.ainda_necessaria && 'não é mais necessária: retire a contenção', c.vencida && 'prescrição vencida (24 horas): renove ou retire'].filter(Boolean);
  return { id: r.id as string, contencao_id: id, ...b, alertas };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, ended_at FROM restraints WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Contenção');
  if (c.ended_at) throw new AppError(409, 'CONTENCAO_ENCERRADA', 'A contenção já foi encerrada');
  await db.query(`UPDATE restraints SET ended_at = now(), ended_by = $2, end_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'restraint', entityId: id, action: 'encerramento', diff: b });
  return { id, ativa: false, motivo: b.motivo };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT r.*, p.name AS paciente, k.recorded_at AS ultima, k.skin_ok, k.perfusion_ok, k.still_needed,
            extract(epoch FROM now() - coalesce(k.recorded_at, r.started_at)) / 60 AS minutos, r.expires_at < now() AS vencida
       FROM restraints r JOIN patients p ON p.id = r.patient_id
       LEFT JOIN LATERAL (SELECT * FROM restraint_checks x WHERE x.restraint_id = r.id ORDER BY x.recorded_at DESC LIMIT 1) k ON true
      WHERE r.ended_at IS NULL ORDER BY r.started_at LIMIT 200`);
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, motivo: r.reason, motivo_nome: MOTIVOS[r.reason], membros: r.limbs,
    prescrito_por: r.prescriber, inicio: r.started_at, vence_em: r.expires_at, vencida: r.vencida,
    ultima_reavaliacao: r.ultima ? { em: r.ultima, pele_ok: r.skin_ok, perfusao_ok: r.perfusion_ok, ainda_necessaria: r.still_needed } : null,
    minutos_desde: Math.round(Number(r.minutos)), atrasada: Number(r.minutos) > REAVALIACAO_MIN }));
  return { reavaliacao_min: REAVALIACAO_MIN, resumo: { ativas: itens.length, atrasadas: itens.filter((i) => i.atrasada).length, vencidas: itens.filter((i) => i.vencida).length }, itens };
}
