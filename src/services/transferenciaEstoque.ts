/** Transferência de estoque entre unidades do hospital (ADR-729).
 *  - Pedido → envio → recebimento. O que está a caminho não conta no saldo de ninguém: saiu da origem e ainda não entrou no destino.
 *  - Envia quem tem acesso à origem; recebe quem tem acesso ao destino. Pede ou cancela quem tem acesso a uma das duas (depois do envio, só a origem cancela).
 *  - Sai só o que está livre (o reservado para os atendimentos fica), sem lote vencido nem recolhido.
 *  - Chegou menos: entra tudo no destino e o que faltou sai como descarte, com o motivo; os dois livros de controlados fecham.
 *  - Não é consumo nem compra: os movimentos são `envio` e `recebimento`. */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { saldoDoItem } from './inventory.js';
import { exigirLoteLivre } from './recolhimentoLote.js';

const uuid = z.string().uuid(), qtd = z.number().positive().max(1_000_000).refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, 'até três casas decimais');
const unicos = <T>(xs: T[], k: (x: T) => string) => new Set(xs.map(k)).size === xs.length;
export const pedirSchema = z.object({
  origem_id: uuid, destino_id: uuid, urgente: z.boolean().default(false), solicitante: z.string().trim().min(2).max(120).optional(), observacao: z.string().trim().min(3).max(300).optional(),
  itens: z.array(z.object({ item_id: uuid, quantidade: qtd }).strict()).min(1).max(60),
}).strict().refine((b) => b.origem_id !== b.destino_id, { message: 'a origem e o destino são a mesma unidade', path: ['destino_id'] })
  .refine((b) => unicos(b.itens, (i) => i.item_id), { message: 'item repetido', path: ['itens'] });
export const enviarSchema = z.object({
  transportador: z.string().trim().min(2).max(120).optional(),
  lotes: z.array(z.object({ lote_id: uuid, quantidade: qtd }).strict()).min(1).max(200).optional(),   // sem eles: o que vence primeiro
}).strict().refine((b) => !b.lotes || unicos(b.lotes, (l) => l.lote_id), { message: 'lote repetido', path: ['lotes'] });
export const receberSchema = z.object({
  diferencas: z.array(z.object({ id: uuid, recebido: z.number().min(0).max(1_000_000), motivo: z.string().trim().min(5).max(300) }).strict()).max(200).default([]),   // só o que chegou a menos
}).strict().refine((b) => unicos(b.diferencas, (d) => d.id), { message: 'linha repetida', path: ['diferencas'] });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertas', 'recebidas', 'canceladas', 'todas']).default('abertas') }).strict();
export const opcoesSchema = z.object({ origem_id: uuid, destino_id: uuid }).strict();

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const SQL = `SELECT t.*, o.name AS origem, d.name AS destino, branch_allowed(t.from_branch_id) AS pode_origem, branch_allowed(t.to_branch_id) AS pode_destino,
    (SELECT count(*)::int FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS n_itens, extract(epoch FROM now() - t.sent_at)::float / 3600 AS horas
  FROM stock_transfers t JOIN branches o ON o.id = t.from_branch_id JOIN branches d ON d.id = t.to_branch_id`;
const view = (t: any) => ({ id: t.id as string, codigo: t.code as string, situacao: t.status as 'solicitada' | 'enviada' | 'recebida' | 'cancelada', urgente: t.urgent as boolean,
  origem: { id: t.from_branch_id as string, nome: t.origem as string }, destino: { id: t.to_branch_id as string, nome: t.destino as string }, itens_n: t.n_itens as number,
  observacao: t.note as string | null, solicitante: t.requested_by as string | null, criada_por: t.created_by as string, criada_em: t.created_at as Date,
  enviada_por: t.sent_by as string | null, enviada_em: t.sent_at as Date | null, transportador: t.carrier as string | null, atrasada: t.status === 'enviada' && t.horas > 48,
  recebida_por: t.received_by as string | null, recebida_em: t.received_at as Date | null, cancelada_por: t.canceled_by as string | null, cancelada_em: t.canceled_at as Date | null, motivo_cancelamento: t.cancel_reason as string | null,
  pode_enviar: t.status === 'solicitada' && t.pode_origem, pode_receber: t.status === 'enviada' && t.pode_destino,
  pode_cancelar: (t.status === 'solicitada' && (t.pode_origem || t.pode_destino)) || (t.status === 'enviada' && t.pode_origem) });

async function carregar(db: Db, id: string, travar = false) {
  if (travar) await db.query(`SELECT 1 FROM stock_transfers WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [t] } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!t) throw notFound('Transferência');
  if (!t.pode_origem && !t.pode_destino) throw new AppError(403, 'UNIDADE_SEM_ACESSO', 'O seu acesso não inclui nenhuma das unidades desta transferência');
  return t;
}
const naSituacao = (t: any, s: string) => {
  if (t.status !== s) throw new AppError(409, 'TRANSFERENCIA_SITUACAO', `A transferência ${t.code} já está ${t.status}`);
};
const semAcesso = (acao: string, unidade: string) => new AppError(403, 'UNIDADE_SEM_ACESSO', `Só quem tem acesso à unidade ${unidade} ${acao}`);

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`${SQL} WHERE (in_branch(t.from_branch_id) OR in_branch(t.to_branch_id))
      AND CASE $1 WHEN 'abertas' THEN t.status IN ('solicitada', 'enviada') WHEN 'recebidas' THEN t.status = 'recebida' WHEN 'canceladas' THEN t.status = 'cancelada' ELSE true END
    ORDER BY t.status IN ('solicitada', 'enviada') DESC, t.urgent AND t.status IN ('solicitada', 'enviada') DESC, t.created_at DESC LIMIT 200`, [q.situacao]);
  const { rows: un } = await db.query(`SELECT id, name AS nome, branch_allowed(id) AS acesso, in_branch(id) AS vendo FROM branches WHERE active ORDER BY is_main DESC, name`);
  return { transferencias: rows.map(view), unidades: un as { id: string; nome: string; acesso: boolean; vendo: boolean }[] };
}

/** Para montar o pedido: o que a origem tem livre e a falta do destino, com a sugestão de quanto mandar. */
export async function opcoes(db: Db, q: z.infer<typeof opcoesSchema>) {
  const { rows: [u] } = await db.query(`SELECT count(*)::int AS n, bool_or(branch_allowed(id)) AS pode FROM branches WHERE active AND id IN ($1, $2)`, [q.origem_id, q.destino_id]);
  if (u.n !== 2) throw notFound('Unidade');
  if (!u.pode) throw new AppError(403, 'UNIDADE_SEM_ACESSO', 'O seu acesso não inclui nenhuma das duas unidades');
  const { rows } = await db.query(
    `SELECT i.id, i.name AS nome, i.unit AS unidade, i.category::text = 'radiofarmaco' AS do_dia, (o.saldo - o.reservado)::float AS livre, o.minimo::float AS minimo_origem, (d.saldo - d.reservado)::float AS no_destino, d.minimo::float AS minimo_destino,
            coalesce((SELECT sum(l.quantity) FROM stock_transfer_lots l JOIN stock_transfers t ON t.id = l.transfer_id WHERE l.inventory_item_id = i.id AND t.status = 'enviada' AND t.to_branch_id = $2), 0)::float AS a_caminho
       FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id, $1) o CROSS JOIN LATERAL inventory_saldo(i.id, $2) d
      WHERE i.active AND o.saldo > 0 ORDER BY i.name LIMIT 2000`, [q.origem_id, q.destino_id]);
  // sugere completar o mínimo do destino sem deixar a origem abaixo do dela (radiofármaco é dose do dia: só à mão)
  return { itens: rows.map(({ do_dia, ...i }: any) => ({ ...i, sugestao: do_dia ? 0 : Math.max(0, r3(Math.min(i.minimo_destino - i.no_destino - i.a_caminho, i.livre - i.minimo_origem))) })) };
}

export async function ver(db: Db, id: string) {
  const t = await carregar(db, id);
  const { rows: itens } = await db.query(`SELECT i.id, i.name AS nome, i.unit AS unidade, i.controlled_list AS lista, x.requested::float AS pedido FROM stock_transfer_items x JOIN inventory_items i ON i.id = x.inventory_item_id WHERE x.transfer_id = $1 ORDER BY i.name`, [id]);
  const { rows: lotes } = await db.query(`SELECT id, inventory_item_id AS item, lot AS lote, expires_on AS validade, quantity::float AS enviado, received::float AS recebido, difference AS motivo FROM stock_transfer_lots WHERE transfer_id = $1 ORDER BY expires_on NULLS LAST, lot`, [id]);
  // para quem vai separar: os lotes da origem, o que vence primeiro no topo, já com a quantidade sugerida
  const livres = t.status === 'solicitada' && t.pode_origem ? await lotesDaOrigem(db, t) : new Map<string, any>();
  return { ...view(t), itens: itens.map((i: any) => {
    const ls = lotes.filter((l: any) => l.item === i.id).map(({ item: _i, ...l }: any) => l), o = livres.get(i.id);
    return { ...i, enviado: r3(ls.reduce((s: number, l: any) => s + l.enviado, 0)), recebido: t.status === 'recebida' ? r3(ls.reduce((s: number, l: any) => s + l.recebido, 0)) : null, lotes: ls,
      ...(o ? { livre: o.livre, na_origem: o.lotes } : {}) };
  }) };
}

async function lotesDaOrigem(db: Db, t: any) {
  const { rows } = await db.query(
    `SELECT x.inventory_item_id AS item, x.requested::float AS pedido, (s.saldo - s.reservado)::float AS livre,
            coalesce((SELECT json_agg(json_build_object('id', l.id, 'lote', l.lot, 'validade', l.expires_on, 'saldo', l.quantity::float) ORDER BY l.expires_on NULLS LAST, l.received_at, l.id) FROM inventory_lots l
              WHERE l.inventory_item_id = x.inventory_item_id AND l.branch_id = $2 AND l.quantity > 0
                AND (l.expires_on IS NULL OR l.expires_on >= (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = x.tenant_id))::date)), '[]') AS lotes
       FROM stock_transfer_items x CROSS JOIN LATERAL inventory_saldo(x.inventory_item_id, $2) s WHERE x.transfer_id = $1`, [t.id, t.from_branch_id]);
  return new Map<string, any>(rows.map((r: any) => {
    let falta = Math.max(0, Math.min(r.pedido, r.livre));
    return [r.item, { livre: Math.max(0, r3(r.livre)), lotes: r.lotes.map((l: any) => { const s = r3(Math.min(falta, l.saldo)); falta = r3(falta - s); return { ...l, sugerido: s }; }) }];
  }));
}

export async function pedir(db: Db, ctx: Ctx, b: z.infer<typeof pedirSchema>) {
  const { rows: us } = await db.query(`SELECT id, name, branch_allowed(id) AS pode FROM branches WHERE active AND id IN ($1, $2)`, [b.origem_id, b.destino_id]);
  if (us.length !== 2) throw notFound('Unidade');
  if (!us.some((u: any) => u.pode)) throw new AppError(403, 'UNIDADE_SEM_ACESSO', 'O seu acesso não inclui nenhuma das duas unidades');
  const ids = b.itens.map((i) => i.item_id), { rowCount } = await db.query(`SELECT 1 FROM inventory_items WHERE id = ANY($1::uuid[]) AND active`, [ids]);
  if (rowCount !== ids.length) throw notFound('Item de estoque');
  const ano = (await db.query(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY') AS y`, [ctx.timezone])).rows[0].y;
  const { rows: [c] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `te_${ano}`]);
  const { rows: [t] } = await db.query(
    `INSERT INTO stock_transfers (tenant_id, code, from_branch_id, to_branch_id, urgent, note, requested_by, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, code`,
    [ctx.tenantId, `TE-${ano}-${String(c.value).padStart(6, '0')}`, b.origem_id, b.destino_id, b.urgente, b.observacao ?? null, b.solicitante ?? null, ator(ctx)]);
  await db.query(`INSERT INTO stock_transfer_items (tenant_id, transfer_id, inventory_item_id, requested) SELECT $1, $2, x.item_id, x.quantidade FROM jsonb_to_recordset($3::jsonb) AS x(item_id uuid, quantidade numeric)`, [ctx.tenantId, t.id, JSON.stringify(b.itens)]);
  await audit(db, ctx, { entity: 'stock_transfer', entityId: t.id, action: 'pedido', newStatus: 'solicitada', diff: { codigo: t.code, de: us.find((u: any) => u.id === b.origem_id).name, para: us.find((u: any) => u.id === b.destino_id).name, itens: b.itens } });
  return ver(db, t.id);
}

const movimento = (db: Db, ctx: Ctx, item: string, tipo: 'envio' | 'recebimento' | 'descarte', q: number, nota: string, lote: string) =>
  db.query(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id) VALUES ($1,$2,$3::movement_type,$4,$5,$6,$7)`, [ctx.tenantId, item, tipo, q, ctx.actorName, nota, lote]);

export async function enviar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof enviarSchema>) {
  const t = await carregar(db, id, true); naSituacao(t, 'solicitada');
  if (!t.pode_origem) throw semAcesso('envia o material', t.origem);
  // trava os itens antes de ler o saldo: a agenda reserva e consome pela mesma trava
  const { rows: itens } = await db.query(`SELECT i.id, i.name, i.unit FROM inventory_items i WHERE i.id IN (SELECT inventory_item_id FROM stock_transfer_items WHERE transfer_id = $1) ORDER BY i.id FOR UPDATE`, [id]);
  const origem = await lotesDaOrigem(db, t);
  const escolha = new Map((b.lotes ?? [...origem.values()].flatMap((o) => o.lotes.filter((l: any) => l.sugerido > 0).map((l: any) => ({ lote_id: l.id, quantidade: l.sugerido })))).map((l: any) => [l.lote_id as string, l.quantidade as number]));
  let linhas = 0; const diff: any[] = [];
  for (const i of itens) {
    const o = origem.get(i.id), sai = o.lotes.filter((l: any) => escolha.has(l.id)), total = r3(sai.reduce((s: number, l: any) => s + escolha.get(l.id)!, 0));
    if (total > o.livre) throw new AppError(409, 'ESTOQUE_INSUFICIENTE', `${i.name}: só há ${o.livre} ${i.unit} livre(s) em ${t.origem}`);
    for (const l of sai) {
      const q = escolha.get(l.id)!; if (q > l.saldo) throw new AppError(409, 'LOTE_SEM_SALDO', `${i.name}, lote ${l.lote ?? 'sem número'}: só há ${l.saldo} ${i.unit}`);
      await exigirLoteLivre(db, l.lote, i.name);
      await db.query(`UPDATE inventory_lots SET quantity = quantity - $2 WHERE id = $1`, [l.id, q]);
      await movimento(db, ctx, i.id, 'envio', q, `${t.code}: enviado para ${t.destino}`, l.id);
      await db.query(`INSERT INTO stock_transfer_lots (tenant_id, transfer_id, inventory_item_id, from_lot_id, lot, expires_on, quantity) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, id, i.id, l.id, l.lote, l.validade, q]);
      escolha.delete(l.id); linhas++; diff.push({ item: i.name, lote: l.lote, quantidade: q });
    }
  }
  if (escolha.size) throw new AppError(422, 'LOTE_FORA_DO_PEDIDO', `Há lote que não é de um item do pedido, está vencido, sem saldo ou não fica em ${t.origem}`);
  if (!linhas) throw new AppError(409, 'ESTOQUE_INSUFICIENTE', `${t.origem} não tem saldo livre de nenhum item do pedido`);
  await db.query(`UPDATE stock_transfers SET status = 'enviada', sent_by = $2, sent_at = now(), carrier = $3 WHERE id = $1`, [id, ator(ctx), b.transportador ?? null]);
  await audit(db, ctx, { entity: 'stock_transfer', entityId: id, action: 'envio', oldStatus: 'solicitada', newStatus: 'enviada', diff: { codigo: t.code, lotes: diff } });
  return ver(db, id);
}

const linhasDe = async (db: Db, id: string) => {
  await db.query(`SELECT i.id FROM inventory_items i WHERE i.id IN (SELECT inventory_item_id FROM stock_transfer_lots WHERE transfer_id = $1) ORDER BY i.id FOR UPDATE`, [id]);
  return (await db.query(`SELECT l.id, l.inventory_item_id AS item, l.from_lot_id, l.lot, l.expires_on, l.quantity::float AS q, i.name, i.unit FROM stock_transfer_lots l JOIN inventory_items i ON i.id = l.inventory_item_id WHERE l.transfer_id = $1 ORDER BY l.inventory_item_id, l.id`, [id])).rows;
};

export async function receber(db: Db, ctx: Ctx, id: string, b: z.infer<typeof receberSchema>) {
  const t = await carregar(db, id, true); naSituacao(t, 'enviada');
  if (!t.pode_destino) throw semAcesso('confirma o recebimento', t.destino);
  const dif = new Map(b.diferencas.map((d) => [d.id, d])), faltas: any[] = [];
  for (const l of await linhasDe(db, id)) {
    const d = dif.get(l.id), veio = d ? r3(d.recebido) : l.q; dif.delete(l.id);
    if (veio > l.q) throw new AppError(422, 'RECEBIDO_A_MAIS', `${l.name}, lote ${l.lot ?? 'sem número'}: foram enviados ${l.q} ${l.unit}`);
    if (veio > 0) await exigirLoteLivre(db, l.lot, l.name);   // recolhido no caminho: receba com quantidade zero
    const { rows: [n] } = await db.query(`SELECT inventory_entrada($1, $2, $3, $4::date, $5) AS id`, [l.item, l.q, l.lot, l.expires_on, t.to_branch_id]);
    await movimento(db, ctx, l.item, 'recebimento', l.q, `${t.code}: recebido de ${t.origem}`, n.id);
    const falta = r3(l.q - veio);
    if (falta > 0) {
      await db.query(`UPDATE inventory_lots SET quantity = quantity - $2 WHERE id = $1`, [n.id, falta]);
      await movimento(db, ctx, l.item, 'descarte', falta, `${t.code}: não chegou ou não serviu (${d!.motivo})`, n.id);
      faltas.push({ item: l.name, lote: l.lot, enviado: l.q, recebido: veio, motivo: d!.motivo });
    }
    await db.query(`UPDATE stock_transfer_lots SET to_lot_id = $2, received = $3, difference = $4 WHERE id = $1`, [l.id, n.id, veio, falta > 0 ? d!.motivo : null]);
  }
  if (dif.size) throw notFound('Linha da transferência');
  await db.query(`UPDATE stock_transfers SET status = 'recebida', received_by = $2, received_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'stock_transfer', entityId: id, action: 'recebimento', oldStatus: 'enviada', newStatus: 'recebida', diff: { codigo: t.code, faltas } });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const t = await carregar(db, id, true);
  if (!['solicitada', 'enviada'].includes(t.status)) naSituacao(t, 'solicitada');
  if (t.status === 'enviada') {   // o material volta para o lote de onde saiu
    if (!t.pode_origem) throw semAcesso('cancela depois do envio', t.origem);
    for (const l of await linhasDe(db, id)) {
      await exigirLoteLivre(db, l.lot, l.name);
      await db.query(`UPDATE inventory_lots SET quantity = quantity + $2, discarded_at = NULL WHERE id = $1`, [l.from_lot_id, l.q]);
      await movimento(db, ctx, l.item, 'recebimento', l.q, `${t.code}: voltou a ${t.origem} (cancelada)`, l.from_lot_id);
    }
  }
  await db.query(`UPDATE stock_transfers SET status = 'cancelada', canceled_by = $2, canceled_at = now(), cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'stock_transfer', entityId: id, action: 'cancelamento', oldStatus: t.status, newStatus: 'cancelada', reason: b.motivo });
  return ver(db, id);
}

/** Meu dia: pedidos a separar na origem e cargas a conferir no destino; o destaque é o urgente e o que está a caminho há mais de dois dias. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE t.urgent OR t.sent_at < now() - interval '48 hours')::int AS extra FROM stock_transfers t
  WHERE (t.status = 'solicitada' AND in_branch(t.from_branch_id)) OR (t.status = 'enviada' AND in_branch(t.to_branch_id))`;
