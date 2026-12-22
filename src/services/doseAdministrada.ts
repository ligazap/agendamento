/**
 * Dose administrada (ADR-309).
 *  - No exame iniciado ou realizado, a radiofarmácia registra o radiofármaco, a atividade prescrita, a medida da
 *    seringa no ativímetro antes da injeção e o resíduo depois (MBq). A atividade líquida é a seringa menos o resíduo.
 *    Desvio de mais de 10% da prescrita exige a justificativa (o banco confere). Uma por agendamento; só inserção.
 *  - Com o ativímetro informado, exige o teste de constância do dia (ADR-299).
 *  - Painel do dia: as doses com o desvio e os fora da faixa.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import * as atv from './ativimetro.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TOLERANCIA_PCT = 10;

export const doseSchema = z.object({ radiofarmaco: z.string().trim().min(2).max(80), prescrita_mbq: z.number().positive().max(1e5), seringa_mbq: z.number().positive().max(1e5),
  residuo_mbq: z.number().min(0).max(1e5).default(0), ativimetro_id: z.string().uuid().optional(), justificativa: z.string().trim().min(3).max(300).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function registrar(db: Db, ctx: Ctx, apptId: string, b: z.infer<typeof doseSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, status FROM appointments WHERE id = $1 FOR UPDATE`, [apptId]);
  if (!a) throw notFound('Agendamento');
  if (!['em_atendimento', 'realizado'].includes(a.status)) throw new AppError(422, 'ATENDIMENTO_NAO_INICIADO', 'Registre a dose no exame iniciado ou realizado');
  if (b.residuo_mbq >= b.seringa_mbq) throw new AppError(400, 'VALIDACAO', 'O resíduo deve ser menor que a medida da seringa');
  if (b.ativimetro_id) await atv.exigirConstancia(db, ctx, b.ativimetro_id);
  const { rows: [dup] } = await db.query(`SELECT id FROM administered_doses WHERE appointment_id = $1`, [apptId]);
  if (dup) throw new AppError(409, 'DOSE_REGISTRADA', 'A dose deste exame já foi registrada', { id: dup.id });
  const liquida = r2(b.seringa_mbq - b.residuo_mbq);
  const desvio = Math.round(((liquida - b.prescrita_mbq) / b.prescrita_mbq) * 1000) / 10;
  const fora = Math.abs(desvio) > TOLERANCIA_PCT;
  if (fora && !b.justificativa) throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA', `Atividade líquida ${liquida.toLocaleString('pt-BR')} MBq com desvio de ${desvio.toLocaleString('pt-BR')}% da prescrita: justifique`);
  const { rows: [d] } = await db.query(
    `INSERT INTO administered_doses (tenant_id, appointment_id, radiopharmaceutical, dose_calibrator_id, prescribed_mbq, syringe_mbq, residual_mbq, net_mbq, deviation_pct, justification, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, apptId, b.radiofarmaco, b.ativimetro_id ?? null, b.prescrita_mbq, b.seringa_mbq, b.residuo_mbq, liquida, desvio, fora ? b.justificativa : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'administered_dose', entityId: d.id, action: fora ? 'registro_fora_da_faixa' : 'registro', reason: fora ? b.justificativa : undefined,
    diff: { agendamento: apptId, ...b, liquida_mbq: liquida, desvio_pct: desvio } });
  return { id: d.id as string, agendamento_id: apptId, ...b, liquida_mbq: liquida, desvio_pct: desvio, fora_da_faixa: fora };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT d.*, a.protocol, a.start_at, p.name AS paciente, pr.name AS exame, c.name AS ativimetro
       FROM administered_doses d JOIN appointments a ON a.id = d.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN dose_calibrators c ON c.id = d.dose_calibrator_id
      WHERE (d.injected_at AT TIME ZONE $2)::date = $1::date ORDER BY d.injected_at DESC LIMIT 500`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, agendamento_id: r.appointment_id, protocolo: r.protocol, paciente: r.paciente, exame: r.exame, radiofarmaco: r.radiopharmaceutical,
    ativimetro: r.ativimetro, prescrita_mbq: Number(r.prescribed_mbq), seringa_mbq: Number(r.syringe_mbq), residuo_mbq: Number(r.residual_mbq), liquida_mbq: Number(r.net_mbq),
    desvio_pct: Number(r.deviation_pct), fora_da_faixa: Math.abs(Number(r.deviation_pct)) > TOLERANCIA_PCT, justificativa: r.justification, em: r.injected_at, por: r.recorded_by }));
  return { data: dia, tolerancia_pct: TOLERANCIA_PCT, resumo: { doses: itens.length, fora_da_faixa: itens.filter((i) => i.fora_da_faixa).length }, itens };
}
