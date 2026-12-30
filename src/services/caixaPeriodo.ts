/**
 * Caixa por período (ADR-684): leitura dos turnos e movimentos da tesouraria (ADR-042) entre duas datas, sem tabela nova.
 *  - Totais, por forma, por operador e por profissional contam o movimento pela data dele; o líquido é
 *    recebimento + adiantamento − estorno − devolução. Sangria e suprimento só mudam a gaveta e ficam à parte.
 *  - Os turnos entram pela data de abertura. Só faturamento e admin: a recepção conta a gaveta sem ver o esperado.
 *  - O turno ainda aberto não mostra diferença; pagamento fora do caixa continua no painel do dia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { UNIDADE_SQL } from './unidades.js';

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida');
export const MAX_DIAS = 93, LIMITE = 500;
export const periodoSchema = z.object({
  de: dia, ate: dia, caixa_id: z.string().uuid().optional(), profissional_id: z.string().uuid().optional(),
  forma: z.enum(['dinheiro', 'pix', 'cartao']).optional(),
}).strict();

const r2 = (v: number) => Math.round(v * 100) / 100;
const ENTRA = ['recebimento', 'adiantamento'], SAI = ['estorno', 'devolucao'];
type Linha = { dinheiro: number; pix: number; cartao: number; total: number };
const zero = (): Linha => ({ dinheiro: 0, pix: 0, cartao: 0, total: 0 });

export async function periodo(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const dias = (Date.parse(q.ate) - Date.parse(q.de)) / 86_400_000;
  if (dias < 0) throw new AppError(422, 'PERIODO_INVALIDO', 'A data final é anterior à inicial');
  if (dias >= MAX_DIAS) throw new AppError(422, 'PERIODO_LONGO', `Consulte até ${MAX_DIAS} dias por vez`);
  const tz = ctx.timezone;
  const { rows: mv } = await db.query(
    `SELECT m.id, m.kind, m.method, m.amount::float AS valor, m.description, m.created_at, m.transfer_id, s.code AS turno, r.name AS caixa, s.opened_by AS operador, ${UNIDADE_SQL('r.branch_id', 'r.tenant_id')} AS unidade,
            a.protocol, p.name AS paciente, pf.id AS prof_id, pf.name AS profissional, pr.name AS procedimento
       FROM cash_movements m JOIN cash_sessions s ON s.id = m.session_id JOIN cash_registers r ON r.id = s.register_id
       LEFT JOIN financial_records f ON f.id = m.financial_record_id LEFT JOIN appointments a ON a.id = f.appointment_id
       LEFT JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN patients p ON p.id = coalesce(f.patient_id, m.patient_id)
      WHERE m.created_at >= ($1::date)::timestamp AT TIME ZONE $3 AND m.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3
        AND ($4::uuid IS NULL OR s.register_id = $4) AND ($5::uuid IS NULL OR a.professional_id = $5) AND ($6::text IS NULL OR m.method = $6) AND in_branch(r.branch_id)
      ORDER BY m.created_at DESC, m.id`, [q.de, q.ate, tz, q.caixa_id ?? null, q.profissional_id ?? null, q.forma ?? null]);

  const tot = zero(), gaveta = { sangrias: 0, suprimentos: 0, transferencias_enviadas: 0, transferencias_recebidas: 0 };
  const porProf = new Map<string, any>(), porOper = new Map<string, any>(), porUn = new Map<string, any>();
  const soma = (l: Linha, m: any, v: number) => { l[m.method as 'pix'] = r2(l[m.method as 'pix'] + v); l.total = r2(l.total + v); };
  const grupo = (mapa: Map<string, any>, k: string, nome: string) => { if (!mapa.has(k)) mapa.set(k, { nome, recebimentos: 0, ...zero() }); return mapa.get(k); };
  for (const m of mv) {
    // entre caixas (ADR-688): o dinheiro continua no hospital, não é sangria nem suprimento
    if (m.transfer_id) { const k = m.kind === 'sangria' ? 'transferencias_enviadas' : 'transferencias_recebidas'; gaveta[k] = r2(gaveta[k] + m.valor); continue; }
    if (m.kind === 'sangria') { gaveta.sangrias = r2(gaveta.sangrias + m.valor); continue; }
    if (m.kind === 'suprimento') { gaveta.suprimentos = r2(gaveta.suprimentos + m.valor); continue; }
    const v = ENTRA.includes(m.kind) ? m.valor : SAI.includes(m.kind) ? -m.valor : 0;
    soma(tot, m, v);
    const gp = grupo(porProf, m.prof_id ?? '-', m.profissional ?? (m.protocol ? 'Sem profissional' : 'Adiantamentos e devoluções'));
    const go = grupo(porOper, m.operador, m.operador);
    for (const g of [gp, go, ...(m.unidade ? [grupo(porUn, m.unidade, m.unidade)] : [])]) { soma(g, m, v); if (m.kind === 'recebimento') g.recebimentos++; }
  }

  const { rows: ts } = await db.query(
    `SELECT s.id, s.code, r.name AS caixa, ${UNIDADE_SQL('r.branch_id', 'r.tenant_id')} AS unidade, s.opened_by, s.status, s.opened_at, s.closed_at, s.reviewed_by, s.difference_note,
            (coalesce(s.counted_cash,0) + coalesce(s.counted_pix,0) + coalesce(s.counted_card,0)
             - coalesce(s.expected_cash,0) - coalesce(s.expected_pix,0) - coalesce(s.expected_card,0))::float AS diferenca,
            (SELECT coalesce(sum(CASE WHEN m.kind IN ('recebimento','adiantamento') THEN m.amount WHEN m.kind IN ('estorno','devolucao') THEN -m.amount ELSE 0 END), 0)::float
               FROM cash_movements m WHERE m.session_id = s.id) AS recebido
       FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id
      WHERE s.opened_at >= ($1::date)::timestamp AT TIME ZONE $3 AND s.opened_at < ($2::date + 1)::timestamp AT TIME ZONE $3
        AND ($4::uuid IS NULL OR s.register_id = $4) AND in_branch(r.branch_id) ORDER BY s.opened_at DESC LIMIT ${LIMITE}`, [q.de, q.ate, tz, q.caixa_id ?? null]);
  const ordem = (mapa: Map<string, any>) => [...mapa.values()].sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome));
  return {
    de: q.de, ate: q.ate, totais: { ...tot, ...gaveta }, por_profissional: ordem(porProf), por_operador: ordem(porOper), por_unidade: porUn.size ? ordem(porUn) : undefined,   // só com mais de uma unidade (ADR-729)
    turnos: ts.map((s: any) => ({ id: s.id, codigo: s.code, caixa: s.caixa, unidade: s.unidade as string | null, operador: s.opened_by, situacao: s.status, abertura: s.opened_at, fechamento: s.closed_at,
      recebido: s.recebido, diferenca: s.status === 'aberto' ? null : r2(s.diferenca), justificativa: s.difference_note, conferido_por: s.reviewed_by })),
    movimentos: mv.slice(0, LIMITE).map((m: any) => ({ id: m.id, tipo: m.kind, forma: m.method, valor: m.valor, em: m.created_at, turno: m.turno, caixa: m.caixa, operador: m.operador,
      atendimento: m.protocol ?? null, paciente: m.paciente ?? null, profissional: m.profissional ?? null, procedimento: m.procedimento ?? null, descricao: m.description, transferencia: !!m.transfer_id })),
    movimentos_total: mv.length,
  };
}
