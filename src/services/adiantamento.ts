/**
 * Adiantamento / crédito do paciente (ADR-635).
 *  - O paciente paga adiantado no caixa (dinheiro, PIX ou cartão): entra um movimento 'adiantamento' no turno aberto do
 *    operador (o dinheiro conta no fechamento cego) e uma entrada no ledger patient_credits (delta +). Vira saldo do paciente.
 *  - O saldo abate uma conta particular em aberto (particular_pendente): a conta vira particular_pago sem cobrar de novo
 *    e sai uma entrada 'uso' (delta −) no ledger. Não passa pelo caixa (o dinheiro já entrou no adiantamento).
 *  - Saldo = soma dos deltas; nunca fica negativo (conferido na aplicação, com as linhas travadas).
 *  - Estorno de um adiantamento lançado por engano: ver tesouraria.estornar (desfaz o movimento do caixa e o ledger),
 *    só enquanto o saldo ainda cobre o valor (adiantamento não usado).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const r2 = (v: number) => Math.round(v * 100) / 100;
const reais = z.number().finite().positive().max(10_000_000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'no máximo 2 casas decimais');
const FORMAS = ['dinheiro', 'pix', 'cartao'] as const;

export const adiantarSchema = z.object({ paciente_id: z.string().uuid(), forma: z.enum(FORMAS), valor: reais, observacao: z.string().trim().max(500).optional() });
export const aplicarSchema = z.object({ registro_id: z.string().uuid() });

/** Soma dos deltas do paciente. Com travar=true, bloqueia as linhas na transação (para adiantar/aplicar com segurança). */
export async function saldoDe(db: Db, patientId: string, travar = false) {
  const { rows } = await db.query(`SELECT delta FROM patient_credits WHERE patient_id = $1${travar ? ' FOR UPDATE' : ''}`, [patientId]);
  return r2(rows.reduce((s: number, r: any) => s + Number(r.delta), 0));
}

/** Adiantamento no caixa: exige o turno aberto do operador; entra no caixa e no ledger. */
export async function adiantar(db: Db, ctx: Ctx, sessionId: string, b: z.infer<typeof adiantarSchema>) {
  const { rows: [s] } = await db.query(`SELECT * FROM cash_sessions WHERE id = $1 FOR UPDATE`, [sessionId]);
  if (!s) throw notFound('Turno de caixa');
  if (s.status !== 'aberto') throw new AppError(409, 'TURNO_FECHADO', `O turno ${s.code} já foi fechado`);
  if (s.operator_id !== ctx.actorId) throw new AppError(403, 'TURNO_DE_OUTRO_OPERADOR', `Só ${s.opened_by} movimenta o turno ${s.code}`);
  const { rows: [p] } = await db.query(`SELECT id, name FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  await saldoDe(db, b.paciente_id, true);
  const { rows: [m] } = await db.query(
    `INSERT INTO cash_movements (tenant_id, session_id, kind, method, amount, patient_id, description, created_by)
     VALUES ($1,$2,'adiantamento',$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, sessionId, b.forma, b.valor, b.paciente_id, b.observacao ?? null, ator(ctx)]);
  const { rows: [c] } = await db.query(
    `INSERT INTO patient_credits (tenant_id, patient_id, kind, delta, method, cash_movement_id, note, created_by)
     VALUES ($1,$2,'adiantamento',$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.valor, b.forma, m.id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_credit', entityId: c.id, action: 'adiantamento',
    diff: { paciente: p.name, forma: b.forma, valor: b.valor, caixa: s.code } });
  return { id: c.id, paciente: { id: p.id, nome: p.name }, forma: b.forma, valor: b.valor, caixa: s.code, saldo: await saldoDe(db, b.paciente_id) };
}

/** Aplica o saldo numa conta particular em aberto: a conta vira paga, sem passar pelo caixa. */
export async function aplicar(db: Db, ctx: Ctx, b: z.infer<typeof aplicarSchema>) {
  const { rows: [f] } = await db.query(
    `SELECT f.*, a.protocol, p.name AS paciente FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
       JOIN patients p ON p.id = f.patient_id WHERE f.id = $1 FOR UPDATE OF f`, [b.registro_id]);
  if (!f) throw new AppError(404, 'NAO_ENCONTRADO', 'Registro financeiro não encontrado');
  if (f.status !== 'particular_pendente') throw new AppError(409, 'TRANSICAO_INVALIDA', `Status atual: ${f.status}`);
  const valor = Number(f.amount_expected);
  if (!(valor > 0)) throw new AppError(422, 'VALOR_ZERADO', 'Atendimento sem valor a receber: confira o preço particular do procedimento');
  const saldo = await saldoDe(db, f.patient_id, true);
  if (saldo < valor) throw new AppError(422, 'SALDO_INSUFICIENTE',
    `Saldo do paciente (${saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) não cobre o valor da conta`);
  const { rows: [c] } = await db.query(
    `INSERT INTO patient_credits (tenant_id, patient_id, kind, delta, financial_record_id, note, created_by)
     VALUES ($1,$2,'uso',$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, f.patient_id, -valor, b.registro_id, `Conta ${f.protocol}`, ator(ctx)]);
  await db.query(`UPDATE financial_records SET status = 'particular_pago', billed_at = now() WHERE id = $1`, [b.registro_id]);
  await audit(db, ctx, { entity: 'financial_record', entityId: b.registro_id, action: 'pagamento', oldStatus: f.status, newStatus: 'particular_pago',
    diff: { forma: 'adiantamento', valor, credito: c.id } });
  return { registro: b.registro_id, atendimento: f.protocol, valor, saldo: await saldoDe(db, f.patient_id) };
}

/** Saldo e extrato do crédito do paciente. */
export async function extrato(db: Db, _ctx: Ctx, patientId: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE id = $1`, [patientId]);
  if (!p) throw notFound('Paciente');
  const { rows } = await db.query(
    `SELECT pc.id, pc.kind, pc.delta::float AS delta, pc.method, pc.note, pc.created_by, pc.created_at, a.protocol
       FROM patient_credits pc
       LEFT JOIN financial_records f ON f.id = pc.financial_record_id
       LEFT JOIN appointments a ON a.id = f.appointment_id
      WHERE pc.patient_id = $1 ORDER BY pc.created_at DESC, pc.id`, [patientId]);
  const { rows: pend } = await db.query(
    `SELECT f.id, f.amount_expected::float AS valor, a.protocol, pr.name AS procedimento
       FROM financial_records f JOIN appointments a ON a.id = f.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE f.patient_id = $1 AND f.status = 'particular_pendente' AND a.status NOT IN ('cancelado','reagendado')
      ORDER BY a.start_at`, [patientId]);
  return {
    paciente: { id: p.id, nome: p.name, prontuario: p.medical_record },
    saldo: await saldoDe(db, patientId),
    lancamentos: rows.map((r: any) => ({ id: r.id, tipo: r.kind, valor: r.delta, forma: r.method, conta: r.protocol ?? null,
      observacao: r.note, por: r.created_by, em: r.created_at })),
    contas_pendentes: pend.map((r: any) => ({ id: r.id, valor: r.valor, protocolo: r.protocol, procedimento: r.procedimento })),
  };
}
