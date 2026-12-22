/**
 * Gases medicinais (ADR-319).
 *  - Inspeção diária da central (equipe): nível do tanque de oxigênio líquido (%), cilindros reserva, pressão das redes
 *    e alarmes. Abaixo de 30% exige o pedido de abastecimento; pressão ou alarme com problema exige a observação
 *    (o banco confere). Só inserção.
 *  - Painel: a inspeção de hoje (pendente se não houver), o nível atual, os alertas e o histórico de 30 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const NIVEL_MIN = 30;
export const RESERVA_MIN = 2;

export const inspecaoSchema = z.object({ tanque_pct: z.number().min(0).max(100), cilindros_reserva: z.number().int().min(0).max(500), pressao_ok: z.boolean(), alarmes_ok: z.boolean(),
  abastecimento_pedido: z.boolean().default(false), observacao: z.string().trim().min(3).max(300).optional() }).strict();

export async function inspecionar(db: Db, ctx: Ctx, b: z.infer<typeof inspecaoSchema>) {
  if (b.tanque_pct < NIVEL_MIN && !b.abastecimento_pedido)
    throw new AppError(422, 'ABASTECIMENTO_OBRIGATORIO', `Tanque em ${b.tanque_pct.toLocaleString('pt-BR')}% (abaixo de ${NIVEL_MIN}%): peça o abastecimento`);
  if ((!b.pressao_ok || !b.alarmes_ok) && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Pressão ou alarme com problema: descreva a ocorrência');
  const { rows: [r] } = await db.query(
    `INSERT INTO medical_gas_inspections (tenant_id, o2_tank_pct, reserve_cylinders, pressure_ok, alarms_ok, refill_requested, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.tanque_pct, b.cilindros_reserva, b.pressao_ok, b.alarmes_ok, b.abastecimento_pedido, b.observacao ?? null, ator(ctx)]);
  const alertas = [b.tanque_pct < NIVEL_MIN && `tanque abaixo de ${NIVEL_MIN}%`, b.cilindros_reserva < RESERVA_MIN && `menos de ${RESERVA_MIN} cilindros reserva`,
    !b.pressao_ok && 'pressão da rede', !b.alarmes_ok && 'alarmes'].filter(Boolean) as string[];
  await audit(db, ctx, { entity: 'medical_gas_inspection', entityId: r.id, action: alertas.length ? 'inspecao_com_alerta' : 'inspecao', reason: b.observacao, diff: b });
  return { id: r.id as string, ...b, alertas };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT *, (recorded_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date AS hoje FROM medical_gas_inspections
      WHERE recorded_at >= now() - interval '30 days' ORDER BY recorded_at DESC LIMIT 200`, [ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, tanque_pct: Number(r.o2_tank_pct), cilindros_reserva: r.reserve_cylinders, pressao_ok: r.pressure_ok, alarmes_ok: r.alarms_ok,
    abastecimento_pedido: r.refill_requested, observacao: r.notes, em: r.recorded_at, por: r.recorded_by, hoje: r.hoje }));
  const u = itens[0];
  const alertas = u ? [u.tanque_pct < NIVEL_MIN && `tanque em ${u.tanque_pct}%`, u.cilindros_reserva < RESERVA_MIN && 'cilindros reserva abaixo do mínimo',
    !u.pressao_ok && 'pressão da rede', !u.alarmes_ok && 'alarmes'].filter(Boolean) : [];
  return { nivel_min: NIVEL_MIN, reserva_min: RESERVA_MIN, situacao: itens.some((i) => i.hoje) ? 'inspecionada_hoje' : 'pendente', ultima: u ?? null, alertas, itens };
}
