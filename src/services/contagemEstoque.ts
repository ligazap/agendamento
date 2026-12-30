/**
 * Contagem de estoque / inventário cíclico (ADR-669).
 *  - abre uma contagem (opcionalmente por categoria): tira uma foto do saldo de cada lote com saldo (system_qty);
 *  - a equipe conta e lança a quantidade física de cada lote;
 *  - no fechamento, todos os lotes precisam estar contados; o saldo de cada lote divergente passa a ser o contado
 *    (acerto), com um movimento 'ajuste' por lote; a acurácia (% de lotes sem divergência) fica registrada;
 *  - o saldo do item é a soma dos lotes (gatilho de 058), então o acerto é feito nos lotes.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { exigirLoteLivre } from './recolhimentoLote.js';
import { UNIDADE_SQL, unidadeDaOperacao } from './unidades.js';

export const abrirSchema = z.object({
  categoria: z.string().trim().min(1).max(60).optional(),
  observacao: z.string().trim().min(1).max(300).optional(),
  unidade_id: z.string().uuid().optional(),   // cada unidade conta o seu estoque (ADR-729)
});
export const contarSchema = z.object({ quantidade: z.number().min(0).max(1_000_000_000) });
export const fecharSchema = z.object({ observacao: z.string().trim().min(1).max(300).optional() });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300) });
export const listaSchema = z.object({ status: z.enum(['aberta', 'fechada', 'cancelada', 'todas']).default('aberta') });

const situacaoLinha = (l: { system_qty: number; counted_qty: number | null }) =>
  l.counted_qty == null ? 'pendente'
    : l.counted_qty === l.system_qty ? 'ok'
    : l.counted_qty > l.system_qty ? 'sobra' : 'falta';

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  const escopo = b.categoria ?? '', un = await unidadeDaOperacao(db, b.unidade_id);
  const { rowCount: jaAberta } = await db.query(
    `SELECT 1 FROM inventory_counts WHERE status = 'aberta' AND coalesce(category, '') = $1 AND branch_id = $2`, [escopo, un.id]);
  if (jaAberta) throw new AppError(409, 'CONTAGEM_ABERTA',
    `Já existe uma contagem aberta para ${b.categoria ? `a categoria ${b.categoria}` : 'o estoque geral'}. Feche ou cancele antes de abrir outra.`);
  if (b.categoria && !(await db.query(`SELECT 1 FROM inventory_items WHERE active AND category::text = $1 LIMIT 1`, [b.categoria])).rowCount)
    throw new AppError(422, 'CATEGORIA_SEM_ITENS', `Nenhum item ativo na categoria ${b.categoria}`);

  const { rows: [c] } = await db.query(
    `INSERT INTO inventory_counts (tenant_id, category, note, opened_by, branch_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [ctx.tenantId, b.categoria ?? null, b.observacao ?? null, `${ctx.actorName} (${ctx.role})`, un.id]);
  const { rowCount: linhas } = await db.query(
    `INSERT INTO inventory_count_lines (tenant_id, count_id, inventory_item_id, lot_id, system_qty)
     SELECT $1, $2, l.inventory_item_id, l.id, l.quantity
       FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE i.active AND l.quantity > 0 AND l.branch_id = $4 AND ($3::text IS NULL OR i.category::text = $3)`,
    [ctx.tenantId, c.id, b.categoria ?? null, un.id]);
  if (!linhas) {
    await db.query(`DELETE FROM inventory_count_lines WHERE count_id = $1`, [c.id]);
    await db.query(`DELETE FROM inventory_counts WHERE id = $1`, [c.id]);
    throw new AppError(422, 'SEM_LOTES', 'Nenhum lote com saldo para contar nesse escopo');
  }
  await audit(db, ctx, { entity: 'inventory_count', entityId: c.id, action: 'abertura',
    diff: { categoria: b.categoria ?? null, lotes: linhas } });
  return ver(db, c.id);
}

export async function ver(db: Db, id: string) {
  const { rows: [c] } = await db.query(
    `SELECT id, category AS categoria, note AS observacao, status, accuracy AS acuracia,
            opened_by AS aberta_por, opened_at AS aberta_em, closed_by AS fechada_por, closed_at AS fechada_em, closed_note AS observacao_fechamento, ${UNIDADE_SQL('branch_id', 'tenant_id')} AS unidade
       FROM inventory_counts WHERE id = $1`, [id]);
  if (!c) throw notFound('Contagem');
  const { rows: linhas } = await db.query(
    `SELECT cl.id, i.code AS codigo, i.name AS item, i.category AS categoria, i.unit AS unidade,
            l.lot AS lote, l.expires_on AS validade, cl.system_qty, cl.counted_qty, cl.counted_by, cl.counted_at
       FROM inventory_count_lines cl JOIN inventory_items i ON i.id = cl.inventory_item_id JOIN inventory_lots l ON l.id = cl.lot_id
      WHERE cl.count_id = $1 ORDER BY i.category, i.name, l.expires_on NULLS LAST`, [id]);
  const itens = linhas.map((l: any) => {
    const system_qty = Number(l.system_qty), counted_qty = l.counted_qty == null ? null : Number(l.counted_qty);
    return {
      id: l.id, codigo: l.codigo, item: l.item, categoria: l.categoria, unidade: l.unidade,
      lote: l.lote, validade: l.validade, sistema: system_qty, contado: counted_qty,
      divergencia: counted_qty == null ? null : counted_qty - system_qty,
      situacao: situacaoLinha({ system_qty, counted_qty }),
      contado_por: l.counted_by, contado_em: l.counted_at,
    };
  });
  const contadas = itens.filter((i) => i.contado != null);
  const divergentes = contadas.filter((i) => i.divergencia !== 0);
  return {
    id: c.id, unidade: c.unidade as string | null, categoria: c.categoria, observacao: c.observacao, status: c.status,
    aberta_por: c.aberta_por, aberta_em: c.aberta_em, fechada_por: c.fechada_por, fechada_em: c.fechada_em,
    observacao_fechamento: c.observacao_fechamento, acuracia: c.acuracia == null ? null : Number(c.acuracia),
    resumo: { lotes: itens.length, contados: contadas.length, pendentes: itens.length - contadas.length, divergentes: divergentes.length },
    itens,
  };
}

export async function contar(db: Db, ctx: Ctx, id: string, lineId: string, b: z.infer<typeof contarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM inventory_counts WHERE id = $1`, [id]);
  if (!c) throw notFound('Contagem');
  if (c.status !== 'aberta') throw new AppError(409, 'CONTAGEM_FECHADA', 'Esta contagem não está aberta');
  const { rowCount } = await db.query(
    `UPDATE inventory_count_lines SET counted_qty = $3, counted_by = $4, counted_at = now()
      WHERE id = $1 AND count_id = $2`, [lineId, id, b.quantidade, `${ctx.actorName} (${ctx.role})`]);
  if (!rowCount) throw notFound('Linha da contagem');
  return ver(db, id);
}

export async function fechar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fecharSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, status FROM inventory_counts WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Contagem');
  if (c.status !== 'aberta') throw new AppError(409, 'CONTAGEM_FECHADA', 'Esta contagem não está aberta');
  const { rows: linhas } = await db.query(
    `SELECT cl.id, cl.inventory_item_id, cl.lot_id, cl.system_qty, cl.counted_qty, l.lot, (SELECT i.name FROM inventory_items i WHERE i.id = cl.inventory_item_id) AS nome
       FROM inventory_count_lines cl JOIN inventory_lots l ON l.id = cl.lot_id
      WHERE cl.count_id = $1 ORDER BY cl.lot_id FOR UPDATE OF l`, [id]);
  const pendentes = linhas.filter((l: any) => l.counted_qty == null).length;
  if (pendentes) throw new AppError(409, 'CONTAGEM_INCOMPLETA', `Ainda faltam ${pendentes} lote(s) para contar`);

  const ajustes: { item: string; lote: string | null; de: number; para: number }[] = [];
  let semDivergencia = 0;
  for (const l of linhas) {
    const sistema = Number(l.system_qty), contado = Number(l.counted_qty);
    if (contado === sistema) { semDivergencia++; continue; }
    // acerto: o saldo do lote passa a ser o contado (o gatilho recalcula o saldo do item)
    const { rows: [atual] } = await db.query(`SELECT quantity FROM inventory_lots WHERE id = $1`, [l.lot_id]);
    const cur = Number(atual.quantity);
    if (cur !== contado) {
      if (contado > cur) await exigirLoteLivre(db, l.lot, l.nome);   // recolhido: o que está separado não volta pela contagem (ADR-724)
      await db.query(`UPDATE inventory_lots SET quantity = $2 WHERE id = $1`, [l.lot_id, contado]);
      await db.query(
        `INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id)
         VALUES ($1, $2, 'ajuste', $3, $4, $5, $6)`,
        [ctx.tenantId, l.inventory_item_id, Math.abs(contado - cur), `${ctx.actorName} (${ctx.role})`,
         `Acerto de inventário${l.lot ? ` · lote ${l.lot}` : ''}: ${cur} → ${contado}`, l.lot_id]);
    }
    ajustes.push({ item: l.inventory_item_id, lote: l.lot, de: sistema, para: contado });
  }
  const acuracia = linhas.length ? Math.round((semDivergencia / linhas.length) * 10000) / 100 : 100;
  await db.query(
    `UPDATE inventory_counts SET status = 'fechada', closed_by = $2, closed_at = now(), closed_note = $3, accuracy = $4 WHERE id = $1`,
    [id, `${ctx.actorName} (${ctx.role})`, b.observacao ?? null, acuracia]);
  await audit(db, ctx, { entity: 'inventory_count', entityId: id, action: 'fechamento', newStatus: 'fechada',
    diff: { lotes: linhas.length, divergentes: ajustes.length, acuracia, ajustes } });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM inventory_counts WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Contagem');
  if (c.status !== 'aberta') throw new AppError(409, 'CONTAGEM_FECHADA', 'Só dá para cancelar uma contagem aberta');
  await db.query(
    `UPDATE inventory_counts SET status = 'cancelada', closed_by = $2, closed_at = now(), closed_note = $3 WHERE id = $1`,
    [id, `${ctx.actorName} (${ctx.role})`, b.motivo]);
  await audit(db, ctx, { entity: 'inventory_count', entityId: id, action: 'cancelamento', newStatus: 'cancelada', reason: b.motivo });
  return ver(db, id);
}

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT c.id, c.category AS categoria, c.status, c.accuracy AS acuracia, c.opened_by AS aberta_por, c.opened_at AS aberta_em,
            c.closed_at AS fechada_em, ${UNIDADE_SQL('c.branch_id', 'c.tenant_id')} AS unidade,
            (SELECT count(*) FROM inventory_count_lines cl WHERE cl.count_id = c.id)::int AS lotes,
            (SELECT count(*) FROM inventory_count_lines cl WHERE cl.count_id = c.id AND cl.counted_qty IS NOT NULL)::int AS contados
       FROM inventory_counts c
      WHERE ($1 = 'todas' OR c.status = $1) AND in_branch(c.branch_id) ORDER BY c.opened_at DESC LIMIT 200`, [q.status]);
  return { contagens: rows.map((r: any) => ({ ...r, acuracia: r.acuracia == null ? null : Number(r.acuracia) })) };
}
