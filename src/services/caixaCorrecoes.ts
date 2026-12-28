/**
 * Correções do caixa feitas só pelo admin, sempre com motivo.
 *  - Reabrir o turno (ADR-690): fechado ou conferido volta a "aberto" para o mesmo operador, com o mesmo troco e os mesmos
 *    movimentos; a contagem e a conferência são refeitas, e as anteriores ficam na auditoria (append-only) e no turno.
 *    Não reabre se o operador ou o caixa já tiverem outro turno aberto.
 *  - Baixa retroativa (ADR-691): pagamento particular recebido em outro dia, fora do caixa, entra com a data em que ocorreu.
 *    Não entra em turno nenhum; competência contábil fechada impede. A baixa lançada errada pode ser desfeita.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { cancelarDaVenda, cartaoVendaSchema } from './cartoes.js';
import { periodoFechado } from './contabilidade.js';
import { antesDoEstorno } from './nfse.js';
import { BAIXA_SQL, obterTurno, pagarRegistro } from './tesouraria.js';

export const BAIXA_MAX_DIAS = 365;
const motivo = z.string().trim().min(10, 'explique o motivo (mínimo de 10 letras)').max(500);
export const motivoSchema = z.object({ motivo }).strict();
export const baixaSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida'),
  forma: z.enum(['pix', 'cartao', 'dinheiro', 'boleto']), cartao: cartaoVendaSchema.optional(), motivo,
}).strict();

const diaDe = (d: Date, ctx: Ctx) => d.toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const n = (v: unknown) => (v == null ? null : Number(v));

export async function reabrir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  // mesma ordem de travas da abertura: primeiro o caixa, depois o turno
  await db.query(`SELECT 1 FROM cash_registers WHERE id = (SELECT register_id FROM cash_sessions WHERE id = $1) FOR UPDATE`, [id]);
  const { rows: [s] } = await db.query(`SELECT * FROM cash_sessions WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Turno de caixa');
  if (s.status === 'aberto') throw new AppError(409, 'TURNO_ABERTO', `O turno ${s.code} já está aberto`);
  const { rows: [ja] } = await db.query(
    `SELECT code, operator_id FROM cash_sessions WHERE status = 'aberto' AND (register_id = $1 OR operator_id = $2) LIMIT 1`, [s.register_id, s.operator_id]);
  if (ja) throw new AppError(409, ja.operator_id === s.operator_id ? 'OPERADOR_COM_TURNO_ABERTO' : 'CAIXA_EM_USO',
    ja.operator_id === s.operator_id ? `${s.opened_by} está com o turno ${ja.code} aberto: feche-o antes de reabrir este` : `O caixa está em uso no turno ${ja.code}: feche-o antes de reabrir este`);
  await db.query(
    `UPDATE cash_sessions SET status = 'aberto', closed_by = NULL, closed_at = NULL, counted_cash = NULL, counted_pix = NULL, counted_card = NULL,
            expected_cash = NULL, expected_pix = NULL, expected_card = NULL, difference_note = NULL, reviewed_by = NULL, reviewed_at = NULL, review_note = NULL
      WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'cash_session', entityId: id, action: 'reabertura', oldStatus: s.status, newStatus: 'aberto', reason: b.motivo, diff: {
    fechamento: { por: s.closed_by, em: s.closed_at, justificativa: s.difference_note,
      contado: { dinheiro: n(s.counted_cash), pix: n(s.counted_pix), cartao: n(s.counted_card) }, esperado: { dinheiro: n(s.expected_cash), pix: n(s.expected_pix), cartao: n(s.expected_card) } },
    conferencia: s.reviewed_at ? { por: s.reviewed_by, em: s.reviewed_at, observacao: s.review_note } : null } });
  return obterTurno(db, ctx, id);
}

async function exigirCompetenciaAberta(db: Db, dia: string) {
  const comp = dia.slice(0, 7);
  if (await periodoFechado(db, comp)) throw new AppError(422, 'PERIODO_FECHADO', `A competência ${comp.split('-').reverse().join('/')} está fechada na contabilidade: reabra antes`);
}

export async function baixar(db: Db, ctx: Ctx, registroId: string, b: z.infer<typeof baixaSchema>) {
  const hoje = diaDe(new Date(), ctx), dias = Math.round((Date.parse(hoje) - Date.parse(b.data)) / 864e5);
  if (dias <= 0) throw new AppError(422, 'DATA_INVALIDA', 'A baixa retroativa é para um dia anterior a hoje; o recebimento de hoje entra pelo caixa ou por "Registrar pagamento"');
  if (dias > BAIXA_MAX_DIAS) throw new AppError(422, 'DATA_INVALIDA', `A baixa retroativa vai até ${BAIXA_MAX_DIAS} dias atrás`);
  await exigirCompetenciaAberta(db, b.data);
  return { ...await pagarRegistro(db, ctx, registroId, b.forma, null, undefined, b.motivo, b.cartao, b.data), data: b.data };
}

export async function desfazerBaixa(db: Db, ctx: Ctx, registroId: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [f] } = await db.query(`SELECT * FROM financial_records WHERE id = $1 FOR UPDATE`, [registroId]);
  if (!f) throw new AppError(404, 'NAO_ENCONTRADO', 'Registro financeiro não encontrado');
  const { rows: [x] } = await db.query(`SELECT ${BAIXA_SQL} AS baixa FROM financial_records f WHERE f.id = $1`, [registroId]);
  if (f.status !== 'particular_pago' || !x.baixa) throw new AppError(409, 'SEM_BAIXA_RETROATIVA', 'Este atendimento não está pago por baixa retroativa');
  const { rows: [conc] } = await db.query(`SELECT 1 FROM bank_statement_lines WHERE financial_record_id = $1`, [registroId]);
  if (conc) throw new AppError(409, 'CONCILIADO_NO_BANCO', 'O recebimento já foi conciliado no extrato: desfaça a conciliação antes');
  const data = diaDe(new Date(f.billed_at), ctx);
  await exigirCompetenciaAberta(db, data);
  await antesDoEstorno(db, ctx, registroId);            // NFS-e emitida bloqueia; DPS pendente é descartada
  await cancelarDaVenda(db, registroId, b.motivo);      // recebíveis do cartão, se houver
  await db.query(`UPDATE financial_records SET status = 'particular_pendente', billed_at = NULL WHERE id = $1`, [registroId]);
  await audit(db, ctx, { entity: 'financial_record', entityId: registroId, action: 'estorno', oldStatus: 'particular_pago', newStatus: 'particular_pendente',
                         reason: b.motivo, diff: { baixa_retroativa: data, valor: Number(f.amount_expected) } });
  return { id: registroId, status: 'particular_pendente' };
}
