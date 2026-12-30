/**
 * Previsão de compra (ADR-700): o que comprar, quanto e até quando.
 *  - Consumo médio: baixas dos últimos 90 dias (ou desde o primeiro movimento do item, no mínimo 30 dias). Descarte e acerto não são consumo.
 *  - Agenda: o que os agendamentos já reservaram, no dia de cada um (ciclos de quimioterapia incluídos). A cada dia vale o maior entre o
 *    consumo médio e o reservado, acumulados: somar os dois contaria a mesma aplicação duas vezes.
 *  - O estoque é gasto dia a dia pelo lote que vence primeiro; lote que vence antes de ser usado não conta.
 *  - Quantidade: o que falta para cobrir o prazo do fornecedor e os dias pedidos, terminando no mínimo. Item abaixo do mínimo repõe pelo menos até o dobro dele.
 *  - Até quando pedir: o dia em que o saldo passaria do mínimo, menos o prazo do fornecedor.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';

export const JANELA = 90, MINIMO_JANELA = 30, PRAZO_PADRAO = 7, EM_BREVE = 14, HORIZONTE = 180;
export const previsaoSchema = z.object({ cobertura: z.coerce.number().int().min(7).max(120).default(30), todos: z.enum(['1']).optional() });

const addD = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const entre = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const cima = (n: number) => Math.max(0, Math.ceil(r3(n) - 1e-6));

export type Entrada = {
  hoje: string; media: number; minimo: number; dias: number;
  lotes: { v: string | null; q: number }[]; reservas: { d: string; q: number }[]; chegadas: { d: string; q: number }[];
};
/** Gasta o estoque dia a dia. `falta`: o que não pôde ser atendido em `dias`; `sobra`: o que resta no fim deles. */
export function projetar(e: Entrada) {
  const lotes = e.lotes.filter((l) => l.q > 0).map((l) => ({ ...l })).sort((a, b) => (a.v ?? '9').localeCompare(b.v ?? '9'));
  const saldo = () => lotes.reduce((s, l) => s + l.q, 0);
  const porDia = (xs: { d: string; q: number }[]) => { const m = new Map<number, number>(); for (const x of xs) { const i = Math.max(0, entre(e.hoje, x.d)); m.set(i, (m.get(i) ?? 0) + x.q); } return m; };
  const res = porDia(e.reservas), che = porDia(e.chegadas);
  let gasto = 0, agenda = 0, falta = 0, sobra = 0, vence = 0, acaba: string | null = null, noMinimo: string | null = null;
  for (let i = 0; i < HORIZONTE; i++) {
    const dia = addD(e.hoje, i);
    for (const l of lotes) if (l.v && l.v < dia && l.q > 0) { if (i < e.dias) vence += l.q; l.q = 0; }
    if (che.has(i)) lotes.push({ v: null, q: che.get(i)! });
    agenda += res.get(i) ?? 0;
    const ate = Math.max(e.media * (i + 1), agenda);
    let precisa = Math.max(0, ate - gasto); gasto = Math.max(gasto, ate);
    for (const l of lotes) { const t = Math.min(l.q, precisa); l.q -= t; precisa -= t; if (precisa <= 1e-9) break; }
    if (precisa > 1e-6) { acaba ??= dia; if (i < e.dias) falta += precisa; }
    if (noMinimo == null && saldo() < e.minimo - 1e-6) noMinimo = dia;
    if (i === e.dias - 1) sobra = saldo();
  }
  return { falta: r3(falta), sobra: r3(sobra), vence: r3(vence), acaba, no_minimo: noMinimo ?? acaba, precisa: r3(Math.max(e.media * e.dias, e.reservas.filter((x) => entre(e.hoje, x.d) < e.dias).reduce((s, x) => s + x.q, 0))) };
}

export async function sugestaoCompra(db: Db, ctx: Ctx, q: z.infer<typeof previsaoSchema>) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `WITH baixas AS (SELECT inventory_item_id AS item, sum(quantity)::float AS q FROM inventory_movements
                      WHERE type = 'baixa' AND in_branch(branch_id) AND created_at > now() - make_interval(days => ${JANELA}) GROUP BY 1)
        , primeiro AS (SELECT inventory_item_id AS item, min(created_at) AS em FROM inventory_movements WHERE in_branch(branch_id) GROUP BY 1)
        , res AS (SELECT item, jsonb_agg(jsonb_build_object('d', d, 'q', q)) AS dias FROM (
                    SELECT r.inventory_item_id AS item, (a.start_at AT TIME ZONE $1)::date::text AS d, sum(r.quantity)::float AS q
                      FROM inventory_reservations r JOIN appointments a ON a.id = r.appointment_id WHERE r.status = 'reservada' AND in_branch(a.branch_id) GROUP BY 1, 2) x GROUP BY 1)
        , vem AS (SELECT pi.inventory_item_id AS item, sum(pi.quantity - pi.received_quantity)::float AS q,
                         jsonb_agg(jsonb_build_object('d', o.expected_on, 'q', (pi.quantity - pi.received_quantity)::float)) AS dias, bool_or(o.status IN ('enviado','recebido_parcial') AND o.expected_on < $2::date) AS atrasado
                    FROM purchase_order_items pi JOIN purchase_orders o ON o.id = pi.order_id
                   WHERE o.status IN ('solicitado','aprovado','enviado','recebido_parcial') AND in_branch(o.branch_id) AND pi.quantity > pi.received_quantity GROUP BY 1)
        , trans AS (SELECT t.inventory_item_id AS item, sum(t.quantity)::float AS q FROM stock_transfer_lots t JOIN stock_transfers x ON x.id = t.transfer_id WHERE x.status = 'enviada' AND in_branch(x.to_branch_id) GROUP BY 1)
        , prazo AS (SELECT item, ceil(avg(dias))::int AS dias, count(*)::int AS n FROM (
                    SELECT pi.inventory_item_id AS item, extract(epoch FROM o.closed_at - o.sent_at) / 86400 AS dias, row_number() OVER (PARTITION BY pi.inventory_item_id ORDER BY o.closed_at DESC) AS k
                      FROM purchase_order_items pi JOIN purchase_orders o ON o.id = pi.order_id WHERE o.status = 'recebido' AND o.sent_at IS NOT NULL) x WHERE k <= 5 GROUP BY 1)
     SELECT i.id, i.code, i.name, i.category, i.unit, s.minimo AS min_stock, i.lead_days, i.cover_days, s.saldo - s.reservado AS disponivel, coalesce(tr.q, 0) AS a_caminho,
            coalesce(b.q, 0) AS consumido, extract(epoch FROM now() - p.em) / 86400 AS idade, coalesce(r.dias, '[]') AS reservas, coalesce(v.q, 0) AS a_receber, coalesce(v.dias, '[]') AS chegadas,
            coalesce(v.atrasado, false) AS atrasado, z.dias AS prazo_medio, z.n AS entregas,
            coalesce((SELECT jsonb_agg(jsonb_build_object('v', l.expires_on, 'q', l.quantity::float)) FROM inventory_lots l WHERE l.inventory_item_id = i.id AND l.quantity > 0 AND in_branch(l.branch_id)), '[]') AS lotes
       FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s LEFT JOIN trans tr ON tr.item = i.id LEFT JOIN baixas b ON b.item = i.id LEFT JOIN primeiro p ON p.item = i.id LEFT JOIN res r ON r.item = i.id LEFT JOIN vem v ON v.item = i.id LEFT JOIN prazo z ON z.item = i.id
      WHERE i.active ORDER BY i.name`, [ctx.timezone, hoje]);
  const itens = rows.map((i: any) => {
    const janela = Math.min(JANELA, Math.max(MINIMO_JANELA, Math.ceil(Number(i.idade ?? 0))));
    const media = Number(i.consumido) / janela, minimo = Number(i.min_stock), disponivel = Number(i.disponivel), aReceber = Math.round((Number(i.a_receber) + Number(i.a_caminho)) * 1000) / 1000;   // compra em aberto e transferência a caminho (ADR-729)
    const prazo = (i.lead_days ?? i.prazo_medio ?? PRAZO_PADRAO) as number, cobertura = (i.cover_days ?? q.cobertura) as number;
    // sem previsão (ou com ela vencida), o pedido em aberto conta como se levasse o prazo inteiro
    const chegadas = (i.chegadas as { d: string | null; q: number }[]).map((c) => ({ q: c.q, d: c.d && c.d >= hoje ? c.d : addD(hoje, prazo) }));
    if (Number(i.a_caminho)) chegadas.push({ q: Number(i.a_caminho), d: addD(hoje, 1) });
    const p = projetar({ hoje, media, minimo, dias: prazo + cobertura, lotes: i.lotes, reservas: i.reservas, chegadas });
    const abaixo = minimo > 0 && disponivel < minimo;
    const temDemanda = media > 0 || i.reservas.length > 0;
    const sugerido = Math.max(temDemanda ? cima(p.falta + minimo - p.sobra) : 0, abaixo ? cima(2 * minimo - disponivel - aReceber) : 0);
    const limite = abaixo ? hoje : p.no_minimo ? addD(p.no_minimo, -prazo) : null;
    const pedirAte = sugerido ? (limite && limite > hoje ? limite : hoje) : null;
    const situacao = sugerido && pedirAte! <= hoje ? 'comprar_agora' as const : sugerido && pedirAte! <= addD(hoje, EM_BREVE) ? 'em_breve' as const : abaixo ? 'ja_pedido' as const : 'ok' as const;
    return {
      item_id: i.id as string, codigo: i.code as string, nome: i.name as string, categoria: i.category as string, unidade: i.unit as string, disponivel, minimo, a_receber: aReceber, pedido_atrasado: i.atrasado as boolean,
      consumo_mes: Math.round(media * 30 * 10) / 10, dias_de_historico: janela, agenda: r3((i.reservas as { q: number }[]).reduce((s, x) => s + x.q, 0)),
      precisa: p.precisa, vence_sem_uso: p.vence, acaba_em: p.acaba, pedir_ate: pedirAte, sugerido, situacao,
      prazo: { dias: prazo, origem: i.lead_days != null ? 'definido' as const : i.prazo_medio != null ? 'entregas' as const : 'padrao' as const, entregas: (i.entregas ?? 0) as number },
      cobertura: { dias: cobertura, propria: i.cover_days != null }, minimo_sugerido: cima(media * prazo),
    };
  });
  const ordem = { comprar_agora: 0, em_breve: 1, ja_pedido: 2, ok: 3 };
  itens.sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || (a.pedir_ate ?? '9').localeCompare(b.pedir_ate ?? '9') || (a.acaba_em ?? '9').localeCompare(b.acaba_em ?? '9') || a.nome.localeCompare(b.nome));
  return {
    criterio: `consumo médio dos últimos ${JANELA} dias ou o já reservado na agenda (o maior), o prazo do fornecedor e ${q.cobertura} dias de cobertura, terminando no mínimo; desconta o que já está pedido e o que vence antes de usar`,
    cobertura: q.cobertura, resumo: { comprar_agora: itens.filter((i) => i.situacao === 'comprar_agora').length, em_breve: itens.filter((i) => i.situacao === 'em_breve').length, itens: itens.length },
    itens: q.todos ? itens : itens.filter((i) => i.situacao !== 'ok'),
  };
}
