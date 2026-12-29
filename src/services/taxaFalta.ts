/**
 * Taxa de falta e de cancelamento tardio (ADR-175).
 *  - Só para atendimento particular. A política vale para um procedimento ou para todos (a do procedimento vence).
 *  - Cancelamento a menos de `horas_cancelamento` do horário gera a taxa de cancelamento tardio, exceto quando o motivo
 *    padronizado é do hospital, clínico ou do convênio; a falta gera a taxa de falta. Remarcação não gera taxa.
 *  - A taxa pendente entra na pendência financeira do paciente (que pode bloquear novos agendamentos, conforme a configuração).
 *  - A recepção ou o faturamento recebe (forma de pagamento) ou isenta (com motivo); a taxa fechada não muda.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const valor = z.number().min(0).max(100000);
export const politicaSchema = z.object({
  procedimento_id: z.string().uuid().optional(),
  horas_cancelamento: z.number().int().min(1).max(168),
  valor_cancelamento: valor,
  valor_falta: valor,
}).strict().refine((b) => b.valor_cancelamento > 0 || b.valor_falta > 0, { message: 'Informe ao menos um valor', path: ['valor_falta'] });
export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'todas']).default('pendentes'), busca: z.string().trim().max(60).optional() });
export const pagarSchema = z.object({ forma: z.enum(['dinheiro', 'pix', 'cartao', 'boleto']) }).strict();
export const isentarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
const ISENTAS = ['hospital', 'clinico', 'convenio'];
const brl = (v: number) => `R$ ${Number(v).toFixed(2).replace('.', ',')}`;

const viewPol = (r: any) => ({ id: r.id as string, procedimento: r.procedure_id ? { id: r.procedure_id, codigo: r.proc_code, nome: r.proc_name } : null,
  horas_cancelamento: r.late_cancel_hours as number, valor_cancelamento: Number(r.late_cancel_amount), valor_falta: Number(r.no_show_amount),
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL_POL = `SELECT f.*, pr.code AS proc_code, pr.name AS proc_name FROM no_show_fee_policies f LEFT JOIN procedures pr ON pr.id = f.procedure_id`;
const viewTaxa = (r: any) => ({ id: r.id as string, tipo: r.kind as string, valor: Number(r.amount), situacao: r.status as string,
  paciente: { id: r.patient_id, nome: r.patient_name, prontuario: r.medical_record },
  agendamento: { id: r.appointment_id, protocolo: r.protocol, inicio: r.start_at as Date, procedimento: r.proc_name },
  pagamento: r.paid_at ? { em: r.paid_at as Date, forma: r.payment_method as string, por: r.closed_by as string } : null,
  isencao: r.waive_reason ? { motivo: r.waive_reason as string, por: r.closed_by as string } : null,
  criada: { em: r.created_at as Date, por: r.created_by as string } });
const SQL_TAXA = `SELECT t.*, p.name AS patient_name, p.medical_record, a.protocol, a.start_at, pr.name AS proc_name
  FROM appointment_fees t JOIN patients p ON p.id = t.patient_id JOIN appointments a ON a.id = t.appointment_id JOIN procedures pr ON pr.id = a.procedure_id`;

// ---------------------------------------------------------------- políticas
export async function politicas(db: Db) {
  const { rows } = await db.query(`${SQL_POL} ORDER BY f.active DESC, pr.name NULLS FIRST, f.created_at DESC LIMIT 200`);
  return { politicas: rows.map(viewPol) };
}
export async function criarPolitica(db: Db, ctx: Ctx, b: z.infer<typeof politicaSchema>) {
  if (b.procedimento_id) {
    const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
    if (!p) throw notFound('Procedimento');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO no_show_fee_policies (tenant_id, procedure_id, late_cancel_hours, late_cancel_amount, no_show_amount, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.procedimento_id ?? null, b.horas_cancelamento, b.valor_cancelamento, b.valor_falta, ator(ctx)]);
  if (!r) throw new AppError(409, 'POLITICA_EXISTENTE', b.procedimento_id ? 'Já há uma política ativa para este procedimento' : 'Já há uma política geral ativa');
  await audit(db, ctx, { entity: 'no_show_fee_policy', entityId: r.id, action: 'inclusao', diff: b });
  const { rows: [x] } = await db.query(`${SQL_POL} WHERE f.id = $1`, [r.id]);
  return viewPol(x);
}
export async function desativarPolitica(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM no_show_fee_policies WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Política de taxa');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADA', 'A política já está desativada');
  await db.query(`UPDATE no_show_fee_policies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'no_show_fee_policy', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL_POL} WHERE f.id = $1`, [id]);
  return viewPol(x);
}

/** Política ativa do procedimento (ou a geral). */
export async function politicaDe(db: Db, procedureId: string) {
  const { rows: [r] } = await db.query(
    `SELECT * FROM no_show_fee_policies WHERE active AND (procedure_id = $1 OR procedure_id IS NULL) ORDER BY procedure_id NULLS LAST LIMIT 1`, [procedureId]);
  return r ?? null;
}

/** Aviso no agendamento particular. */
export async function aviso(db: Db, procedureId: string) {
  const p = await politicaDe(db, procedureId);
  if (!p) return null;
  const partes = [Number(p.late_cancel_amount) > 0 ? `cancelamento a menos de ${p.late_cancel_hours}h: ${brl(p.late_cancel_amount)}` : null,
    Number(p.no_show_amount) > 0 ? `falta: ${brl(p.no_show_amount)}` : null].filter(Boolean);
  return `Atendimento particular com taxa (${partes.join('; ')}).`;
}

/**
 * Lança a taxa depois do cancelamento ou da falta. `financeiro` é a situação financeira ANTES da liberação.
 * Devolve a taxa lançada ou null.
 */
export async function aplicar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string; start: Date;
  financeiro: string | null | undefined; tipo: 'falta' | 'cancelamento_tardio'; categoriaMotivo?: string | null }) {
  if (!a.financeiro?.startsWith('particular')) return null;
  const p = await politicaDe(db, a.procedureId);
  if (!p) return null;
  let valorTaxa = 0;
  if (a.tipo === 'falta') valorTaxa = Number(p.no_show_amount);
  else {
    if (a.categoriaMotivo && ISENTAS.includes(a.categoriaMotivo)) return null;
    if (a.start.getTime() - Date.now() >= p.late_cancel_hours * 3_600_000) return null;
    valorTaxa = Number(p.late_cancel_amount);
  }
  if (valorTaxa <= 0) return null;
  const { rows: [t] } = await db.query(
    `INSERT INTO appointment_fees (tenant_id, appointment_id, patient_id, policy_id, kind, amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, a.appointmentId, a.patientId, p.id, a.tipo, valorTaxa, ator(ctx)]);
  if (!t) return null;
  await audit(db, ctx, { entity: 'appointment_fee', entityId: t.id, action: 'inclusao', diff: { agendamento: a.appointmentId, tipo: a.tipo, valor: valorTaxa } });
  return { id: t.id as string, tipo: a.tipo, valor: valorTaxa,
    mensagem: `${a.tipo === 'falta' ? 'Taxa de falta' : `Taxa de cancelamento a menos de ${p.late_cancel_hours}h`}: ${brl(valorTaxa)}, a pagar na recepção.` };
}

// ---------------------------------------------------------------- taxas
export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${SQL_TAXA} WHERE ($1 = 'todas' OR t.status = 'pendente') AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%' OR p.medical_record = $2 OR a.protocol = $2 OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = p.id AND cp.cpf = nullif(regexp_replace($2, '\\D', '', 'g'), '')))
      ORDER BY t.created_at DESC LIMIT 200`, [q.situacao, q.busca ?? null]);
  const taxas = rows.map(viewTaxa);
  const pend = taxas.filter((t) => t.situacao === 'pendente');
  return { taxas, pendentes: { quantidade: pend.length, total: pend.reduce((s, t) => s + t.valor, 0) } };
}
async function taxa(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT status FROM appointment_fees WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Taxa');
  if (r.status !== 'pendente') throw new AppError(409, 'TAXA_FECHADA', `A taxa já está ${r.status}`);
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL_TAXA} WHERE t.id = $1`, [id]);
  return viewTaxa(r);
}
export async function pagar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof pagarSchema>) {
  await taxa(db, id);
  await db.query(`UPDATE appointment_fees SET status = 'paga', paid_at = now(), payment_method = $2, closed_by = $3 WHERE id = $1`, [id, b.forma, ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_fee', entityId: id, action: 'pagamento', oldStatus: 'pendente', newStatus: 'paga', diff: b });
  return ver(db, id);
}
export async function isentar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof isentarSchema>) {
  await taxa(db, id);
  await db.query(`UPDATE appointment_fees SET status = 'isenta', waive_reason = $2, closed_by = $3 WHERE id = $1`, [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_fee', entityId: id, action: 'isencao', oldStatus: 'pendente', newStatus: 'isenta', reason: b.motivo });
  return ver(db, id);
}
