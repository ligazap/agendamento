/**
 * Repasse por eixo (ADR-637), inspirado no Conceive.
 *  - Relatório somente-leitura do repasse médico (honorários, ADR-080) de uma competência, quebrado por novos eixos
 *    além do convênio: por FORMA DE RECEBIMENTO (dinheiro/pix/cartão, ou convênio quando a conta é de plano) e por
 *    PROFISSIONAL (o médico que recebe o repasse). Não cria repasse nem paga ninguém por indicação — é só a visão
 *    analítica do que já foi apurado (Código de Ética Médica: médico não recebe por encaminhar; isso continua valendo).
 *  - A forma vem do recebimento no caixa do título (cash_movements; no pagamento misto, a de maior valor); conta de convênio entra como "convenio".
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';

const r2 = (v: number) => Math.round(v * 100) / 100;
export const eixosSchema = z.object({ competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM') });

const FORMAS: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'PIX', cartao: 'Cartão', convenio: 'Convênio', outro: 'Outro' };

function agrupar(rows: any[], chave: string, rotulo?: (r: any) => string) {
  const m = new Map<string, { chave: string; valor: number; atendimentos: number }>();
  for (const r of rows) {
    const k = r[chave];
    const g = m.get(k) ?? { chave: rotulo ? rotulo(r) : k, valor: 0, atendimentos: 0 };
    g.valor = r2(g.valor + r.valor); g.atendimentos += 1; m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.valor - a.valor);
}

export async function porEixo(db: Db, _ctx: Ctx, b: z.infer<typeof eixosSchema>) {
  const { rows } = await db.query(
    `SELECT x.fee_amount::float AS valor,
            coalesce(cm.method, CASE WHEN f.insurer_id IS NOT NULL THEN 'convenio' ELSE 'outro' END) AS forma,
            pf.name AS profissional,
            coalesce(i.name, 'Particular') AS convenio
       FROM fee_items x
       JOIN fee_statements s ON s.id = x.statement_id AND s.status = 'fechado' AND s.competence = $1
       JOIN professionals pf ON pf.id = s.professional_id
       JOIN financial_records f ON f.id = x.financial_record_id
       LEFT JOIN insurers i ON i.id = f.insurer_id
       LEFT JOIN LATERAL (SELECT method FROM cash_movements WHERE financial_record_id = f.id AND kind = 'recebimento' ORDER BY created_at DESC, amount DESC, method LIMIT 1) cm ON true
      WHERE x.active`, [b.competencia]);
  const total = r2(rows.reduce((s, r) => s + r.valor, 0));
  return {
    competencia: b.competencia, total, atendimentos: rows.length,
    por_forma: agrupar(rows, 'forma', (r) => FORMAS[r.forma] ?? r.forma),
    por_profissional: agrupar(rows, 'profissional'),
    por_convenio: agrupar(rows, 'convenio'),
  };
}
