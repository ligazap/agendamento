/**
 * Livro de medicamentos controlados (ADR-699), Portaria SVS/MS 344/1998.
 *  - A linha do livro nasce do movimento de estoque, por gatilho no banco: nenhuma baixa escapa e nada se altera depois.
 *  - Toda linha espera a conferência de outra pessoa, com o login dela. Quem lançou não confere a própria.
 *  - Com mais de uma unidade, cada uma tem o seu livro: numeração e saldo próprios (ADR-729).
 *  - Perda e saída avulsa saem de um lote escolhido, com causa e documento; roubo, furto e extravio pedem o boletim de ocorrência.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { saldoDoItem } from './inventory.js';
import { UNIDADE_SQL } from './unidades.js';

export const LISTAS = { A1: 'Entorpecentes', A2: 'Entorpecentes (concentração especial)', A3: 'Psicotrópicos', B1: 'Psicotrópicos', B2: 'Psicotrópicos anorexígenos',
  C1: 'Outras sujeitas a controle especial', C2: 'Retinoicas', C3: 'Imunossupressoras', C5: 'Anabolizantes' } as const;
const LISTA = z.enum(Object.keys(LISTAS) as [keyof typeof LISTAS]);
const CAUSAS = { vencimento: 'Vencimento', quebra: 'Quebra ou derramamento', contaminacao: 'Contaminação ou desvio de qualidade', sobra: 'Sobra de dose descartada', extravio: 'Extravio', roubo: 'Roubo ou furto' } as const;
const DESTINOS = { dispensacao: 'Dispensação ao paciente', setor: 'Uso no setor', devolucao: 'Devolução ao fornecedor', transferencia: 'Transferência' } as const;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const qtd = z.number().positive().max(1_000_000);
const txt = (min: number, max: number) => z.string().trim().min(min).max(max);

export const definirSchema = z.object({ lista: LISTA.nullable(), motivo: txt(5, 300).optional() }).refine((b) => b.lista || b.motivo, 'Informe por que o livro está sendo encerrado');
export const perdaSchema = z.object({ quantidade: qtd, causa: z.enum(Object.keys(CAUSAS) as [keyof typeof CAUSAS]), descricao: txt(5, 300), boletim: txt(3, 40).optional() })
  .refine((b) => !['extravio', 'roubo'].includes(b.causa) || b.boletim, 'Extravio, roubo ou furto: informe o número do boletim de ocorrência');
export const saidaSchema = z.object({ quantidade: qtd, destino: z.enum(Object.keys(DESTINOS) as [keyof typeof DESTINOS]), documento: txt(2, 60), descricao: txt(3, 200).optional(),
  prontuario: txt(1, 40).optional(), prescritor: txt(5, 120).optional() })
  .refine((b) => b.destino !== 'dispensacao' || (b.prontuario && b.prescritor), 'Dispensação: informe o prontuário do paciente e o prescritor com o CRM');
export const conferirSchema = z.object({ linhas: z.array(z.number().int().positive()).min(1).max(200), ressalva: txt(3, 300).optional() })
  .refine((b) => !b.ressalva || b.linhas.length === 1, 'A ressalva vale para uma linha por vez');
export const periodoSchema = z.object({ de: dia, ate: dia }).refine((q) => q.de <= q.ate, 'O início do período é depois do fim')
  .refine((q) => Date.parse(q.ate) - Date.parse(q.de) <= 366 * 86_400_000, 'O período vai até um ano');
export const livroSchema = z.object({ de: dia, ate: dia, item_id: z.string().uuid().optional(), responsavel: txt(3, 120).optional() }).refine((q) => q.de <= q.ate, 'O início do período é depois do fim')
  .refine((q) => Date.parse(q.ate) - Date.parse(q.de) <= 366 * 86_400_000, 'O período vai até um ano');

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const semPapel = (s: string) => s.replace(/\s*\([a-z_]+\)$/, '').trim().toLowerCase();
const n = (v: unknown) => (v == null ? null : Number(v));
const linhaView = (l: any) => ({
  id: Number(l.id), numero: l.seq as number, unidade_id: l.branch_id as string, local: (l.local ?? null) as string | null, tipo: l.kind as string, quantidade: Number(l.quantity), lote: l.lot as string | null, validade: l.expires_on as string | null,
  saldo_lote: n(l.balance_lot), saldo: Number(l.balance_item), historico: l.history as string, por: l.actor as string, em: l.created_at as Date,
  conferida: l.checked_at ? { por: l.checked_by as string, em: l.checked_at as Date, ressalva: l.check_note as string | null } : null,
  ...(l.item_nome ? { item: { id: l.inventory_item_id as string, nome: l.item_nome as string, unidade: l.item_unidade as string } } : {}),
});

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT i.id, i.code, i.name, i.unit, i.controlled_list, s.saldo AS quantity_on_hand, s.reservado AS quantity_reserved, i.active,
            (SELECT sum(z.balance_item) FROM (SELECT DISTINCT ON (x.branch_id) x.balance_item FROM controlled_ledger x WHERE x.inventory_item_id = i.id AND in_branch(x.branch_id) ORDER BY x.branch_id, x.seq DESC) z) AS livro,
            (SELECT count(*)::int FROM controlled_ledger x WHERE x.inventory_item_id = i.id AND in_branch(x.branch_id) AND x.checked_at IS NULL) AS pendentes,
            (SELECT count(*)::int FROM controlled_ledger x WHERE x.inventory_item_id = i.id AND in_branch(x.branch_id) AND x.check_note IS NOT NULL) AS ressalvas,
            (SELECT count(*)::int FROM controlled_ledger x WHERE x.inventory_item_id = i.id AND in_branch(x.branch_id) AND x.kind = 'saida' AND x.lot_id IS NULL) AS sem_saldo
       FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s WHERE i.controlled_list IS NOT NULL ORDER BY i.name`);
  const { rows: pend } = await db.query(
    `SELECT l.*, i.name AS item_nome, i.unit AS item_unidade, ${UNIDADE_SQL('l.branch_id', 'l.tenant_id')} AS local FROM controlled_ledger l JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE in_branch(l.branch_id) AND l.checked_at IS NULL ORDER BY l.created_at, l.id LIMIT 200`);
  const { rows: outros } = await db.query(`SELECT id, code AS codigo, name AS nome FROM inventory_items WHERE active AND controlled_list IS NULL AND category IN ('medicamento','quimioterapico','insumo','kit') ORDER BY (category <> 'medicamento'), name`);
  const eu = semPapel(ctx.actorName);
  return {
    listas: LISTAS, causas: CAUSAS, destinos: DESTINOS, pode_conferir: ctx.actorType === 'user',
    itens: rows.map((i: any) => ({ id: i.id as string, codigo: i.code as string, nome: i.name as string, unidade: i.unit as string, lista: i.controlled_list as string, saldo: Number(i.quantity_on_hand),
      reservado: Number(i.quantity_reserved), saldo_livro: Number(i.livro ?? 0), confere: Number(i.livro ?? 0) === Number(i.quantity_on_hand), pendentes: i.pendentes as number, ressalvas: i.ressalvas as number, saidas_sem_saldo: i.sem_saldo as number })),
    pendentes: pend.map((l: any) => ({ ...linhaView(l), minha: semPapel(l.actor) === eu })), outros,
  };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof definirSchema>) {
  const { rows: [i] } = await db.query(`SELECT code, controlled_list FROM inventory_items WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw notFound('Item');
  if (!b.lista && ctx.role !== 'admin') throw new AppError(403, 'SEM_PERMISSAO', 'Só o administrador encerra o livro de um item');
  if (!b.lista && !i.controlled_list) throw new AppError(409, 'SEM_LIVRO', 'Este item não tem livro aberto');
  if (b.lista !== i.controlled_list) {
    await db.query(`SELECT controlled_definir($1, $2, $3, $4)`, [id, b.lista, ator(ctx), b.motivo ?? null]);
    await audit(db, ctx, { entity: 'controlled_item', entityId: id, action: !b.lista ? 'livro_encerrado' : i.controlled_list ? 'lista_alterada' : 'livro_aberto', reason: b.motivo,
      diff: { item: i.code, lista: { de: i.controlled_list, para: b.lista } } });
  }
  return { id, lista: b.lista };
}

async function loteTravado(db: Db, loteId: string) {
  const { rows: [r] } = await db.query(`SELECT inventory_item_id FROM inventory_lots WHERE id = $1`, [loteId]);
  if (!r) throw notFound('Lote');
  // o item primeiro, como nas demais baixas
  const { rows: [i] } = await db.query(`SELECT id, code, name, unit, controlled_list FROM inventory_items WHERE id = $1 FOR UPDATE`, [r.inventory_item_id]);
  if (!i.controlled_list) throw new AppError(409, 'SEM_LIVRO', 'Este item não tem livro aberto');
  const { rows: [l] } = await db.query(`SELECT id, lot, expires_on, quantity, branch_id FROM inventory_lots WHERE id = $1 FOR UPDATE`, [loteId]);
  return { i, l };
}
async function retirar(db: Db, ctx: Ctx, i: any, l: any, q: number, tipo: 'baixa' | 'descarte', nota: string) {
  if (q > Number(l.quantity)) throw new AppError(422, 'LOTE_SEM_SALDO', `O lote ${l.lot ?? 'sem número'} tem ${Number(l.quantity)} ${i.unit}`);
  await db.query(`UPDATE inventory_lots SET quantity = quantity - $2, discarded_at = CASE WHEN $3 = 'descarte' AND quantity = $2 THEN now() ELSE discarded_at END WHERE id = $1`, [l.id, q, tipo]);
  await db.query(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, i.id, tipo, q, ator(ctx), nota, l.id]);
}
const ultima = async (db: Db, itemId: string, unidade: string) => linhaView((await db.query(`SELECT * FROM controlled_ledger WHERE inventory_item_id = $1 AND branch_id = $2 ORDER BY seq DESC LIMIT 1`, [itemId, unidade])).rows[0]);

export async function perda(db: Db, ctx: Ctx, loteId: string, b: z.infer<typeof perdaSchema>) {
  const { i, l } = await loteTravado(db, loteId);
  await retirar(db, ctx, i, l, b.quantidade, 'descarte', `${CAUSAS[b.causa]}: ${b.descricao}${b.boletim ? ` · B.O. ${b.boletim}` : ''}`);
  await audit(db, ctx, { entity: 'controlled_item', entityId: i.id, action: 'perda', reason: b.descricao, diff: { item: i.code, lote: l.lot, quantidade: b.quantidade, causa: b.causa, boletim: b.boletim } });
  return ultima(db, i.id, l.branch_id);
}
export async function saida(db: Db, ctx: Ctx, loteId: string, b: z.infer<typeof saidaSchema>) {
  const { i, l } = await loteTravado(db, loteId);
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (l.expires_on && l.expires_on < hoje && ['dispensacao', 'setor'].includes(b.destino)) throw new AppError(422, 'LOTE_VENCIDO', 'O lote está vencido: registre como perda por vencimento');
  const { livre } = await saldoDoItem(db, i.id, l.branch_id);
  if (b.quantidade > livre) throw new AppError(422, 'RESERVADO', `Só ${Math.max(0, livre)} ${i.unit} estão livres: o resto está reservado para agendamentos`);
  if (b.prontuario && !(await db.query(`SELECT 1 FROM patients WHERE medical_record = upper($1)`, [b.prontuario])).rowCount) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  await retirar(db, ctx, i, l, b.quantidade, 'baixa', [DESTINOS[b.destino], b.prontuario && `prontuário ${b.prontuario.toUpperCase()}`, b.prescritor && `prescritor ${b.prescritor}`, `documento ${b.documento}`, b.descricao].filter(Boolean).join(' · '));
  await audit(db, ctx, { entity: 'controlled_item', entityId: i.id, action: 'saida', diff: { item: i.code, lote: l.lot, quantidade: b.quantidade, destino: b.destino, documento: b.documento } });
  return ultima(db, i.id, l.branch_id);
}

export async function conferir(db: Db, ctx: Ctx, b: z.infer<typeof conferirSchema>) {
  if (ctx.actorType !== 'user') throw new AppError(403, 'SOMENTE_USUARIOS', 'A conferência é pessoal: entre com o seu e-mail e senha');
  const { rows } = await db.query(`SELECT id, actor, checked_at FROM controlled_ledger WHERE id = ANY($1::bigint[]) AND in_branch(branch_id) ORDER BY id FOR UPDATE`, [b.linhas]);
  const eu = semPapel(ctx.actorName), minhas = rows.filter((l: any) => !l.checked_at && semPapel(l.actor) === eu);
  const ids = rows.filter((l: any) => !l.checked_at && semPapel(l.actor) !== eu).map((l: any) => l.id);
  if (!ids.length) throw minhas.length ? new AppError(422, 'PROPRIO_LANCAMENTO', 'Quem lançou não confere: peça a outra pessoa') : new AppError(409, 'JA_CONFERIDA', 'Nada a conferir: outra pessoa já conferiu');
  await db.query(`UPDATE controlled_ledger SET checked_at = now(), checked_by = $2, checked_user = $3, check_note = $4 WHERE id = ANY($1::bigint[])`, [ids, ator(ctx), ctx.actorId, b.ressalva ?? null]);
  await audit(db, ctx, { entity: 'controlled_item', entityId: ctx.tenantId, action: b.ressalva ? 'conferencia_com_ressalva' : 'conferencia', reason: b.ressalva, diff: { linhas: ids.map(Number) } });
  return { conferidas: ids.length, proprias: minhas.length };
}

const PERIODO = `l.created_at >= ($1::date)::timestamp AT TIME ZONE $3 AND l.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3`;
async function linhasDoPeriodo(db: Db, ctx: Ctx, q: { de: string; ate: string }, itemId: string | null) {
  // o item com livro no período entra mesmo que o livro já tenha sido encerrado; com mais de uma unidade, uma folha para cada
  const { rows: itens } = await db.query(
    `SELECT i.id, i.code, i.name, i.unit, un.id AS branch_id, ${UNIDADE_SQL('un.id', 'un.tenant_id')} AS local, coalesce(i.controlled_list, u.controlled_list) AS lista, i.controlled_list IS NOT NULL AS aberto, coalesce(a.balance_item, 0) AS anterior
       FROM inventory_items i CROSS JOIN branches un
       JOIN LATERAL (SELECT controlled_list FROM controlled_ledger l WHERE l.inventory_item_id = i.id AND l.branch_id = un.id ORDER BY seq DESC LIMIT 1) u ON true
       LEFT JOIN LATERAL (SELECT balance_item FROM controlled_ledger l WHERE l.inventory_item_id = i.id AND l.branch_id = un.id AND l.created_at < ($1::date)::timestamp AT TIME ZONE $3 ORDER BY seq DESC LIMIT 1) a ON true
      WHERE in_branch(un.id) AND ($4::uuid IS NULL OR i.id = $4) AND EXISTS (SELECT 1 FROM controlled_ledger l WHERE l.inventory_item_id = i.id AND l.branch_id = un.id AND l.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3)
      ORDER BY un.is_main DESC, un.name, i.name`, [q.de, q.ate, ctx.timezone, itemId]);
  const { rows: linhas } = await db.query(`SELECT l.* FROM controlled_ledger l WHERE ${PERIODO} AND in_branch(l.branch_id) AND ($4::uuid IS NULL OR l.inventory_item_id = $4) ORDER BY l.inventory_item_id, l.branch_id, l.seq LIMIT 20000`, [q.de, q.ate, ctx.timezone, itemId]);
  const por = new Map<string, any[]>();
  const ch = (item: string, un: string) => `${item}:${un}`;
  for (const l of linhas) { const k = ch(l.inventory_item_id, l.branch_id); (por.get(k) ?? por.set(k, []).get(k)!).push(l); }
  return itens.map((i: any) => {
    const ls = (por.get(ch(i.id, i.branch_id)) ?? []).map(linhaView);
    const soma = (...t: string[]) => Math.round(ls.filter((l) => t.includes(l.tipo)).reduce((s, l) => s + l.quantidade, 0) * 1000) / 1000;
    return { id: i.id as string, unidade_id: i.branch_id as string, local: i.local as string | null, codigo: i.code as string, nome: i.name as string, unidade: i.unit as string, lista: i.lista as string, aberto: i.aberto as boolean, linhas: ls,
      balanco: { anterior: Number(i.anterior), abertura: soma('abertura'), entradas: soma('entrada'), saidas: -soma('saida') || 0, perdas: -soma('perda') || 0, ajustes: soma('ajuste'),
                 final: ls.length ? ls.at(-1)!.saldo : Number(i.anterior), sem_conferencia: ls.filter((l) => !l.conferida).length } };
  });
}

export async function livroDoItem(db: Db, ctx: Ctx, id: string, q: z.infer<typeof periodoSchema>) {
  const livros = await linhasDoPeriodo(db, ctx, q, id);
  const { rows: [it] } = await db.query(`SELECT name FROM inventory_items WHERE id = $1`, [id]);
  if (!it) throw notFound('Item');
  const { rows: lotes } = await db.query(`SELECT id, lot AS lote, expires_on AS validade, quantity AS saldo, ${UNIDADE_SQL('branch_id', 'tenant_id')} AS local FROM inventory_lots WHERE inventory_item_id = $1 AND quantity > 0 AND in_branch(branch_id) ORDER BY expires_on NULLS LAST, received_at`, [id]);
  // item: o primeiro livro (com uma unidade, o único); livros: um por unidade
  return { ...q, item: livros[0] ?? { id, nome: it.name as string, linhas: [], balanco: null }, livros, lotes: lotes.map((l: any) => ({ ...l, saldo: Number(l.saldo) })) };
}

// ------------------------------------------------------------------ impressão
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const br = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const num = (v: number | null) => (v == null ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
const TIPO: Record<string, string> = { abertura: 'Abertura', entrada: 'Entrada', saida: 'Saída', perda: 'Perda', ajuste: 'Acerto', encerramento: 'Encerramento' };

export async function livroImpresso(db: Db, ctx: Ctx, q: z.infer<typeof livroSchema>) {
  const itens = await linhasDoPeriodo(db, ctx, q, q.item_id ?? null);
  if (!itens.length) throw new AppError(404, 'SEM_LINHAS', 'Nenhum medicamento com livro aberto até o fim deste período');
  const quando = (d: Date) => new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, dateStyle: 'short', timeStyle: 'short' });
  const total = itens.reduce((s, i) => s + i.linhas.length, 0), sem = itens.reduce((s, i) => s + i.balanco.sem_conferencia, 0);
  await audit(db, ctx, { entity: 'controlled_item', entityId: q.item_id ?? ctx.tenantId, action: 'livro_impresso', diff: { de: q.de, ate: q.ate, itens: itens.length, linhas: total } });
  const corpo = itens.map((i) => `<section class="folha"><h2>${esc(i.nome)}${i.local ? ` · ${esc(i.local)}` : ''}</h2><p class="m">Código ${esc(i.codigo)} · lista ${esc(i.lista)} (${esc(LISTAS[i.lista as keyof typeof LISTAS] ?? '')}) · unidade: ${esc(i.unidade)}${i.aberto ? '' : ' · livro encerrado'}</p>
<table><thead><tr><th>Nº</th><th>Data e hora</th><th>Movimento</th><th>Histórico</th><th>Lote e validade</th><th class="n">Entrada</th><th class="n">Saída</th><th class="n">Perda</th><th class="n">Saldo</th><th>Lançou</th><th>Conferiu</th></tr></thead><tbody>
<tr><td></td><td>${br(q.de)}</td><td colspan="6">Saldo anterior</td><td class="n"><b>${num(i.balanco.anterior)}</b></td><td></td><td></td></tr>${i.linhas.map((l) =>
    `<tr><td>${l.numero}</td><td>${esc(quando(l.em))}</td><td>${TIPO[l.tipo]}</td><td>${esc(l.historico)}</td><td>${esc(l.lote ?? '')}${l.validade ? `<br>val. ${br(l.validade)}` : ''}</td><td class="n">${l.tipo !== 'perda' && l.tipo !== 'saida' && l.quantidade > 0 ? num(l.quantidade) : ''}</td><td class="n">${
      l.quantidade < 0 && l.tipo !== 'perda' ? num(-l.quantidade) : ''}</td><td class="n">${l.tipo === 'perda' ? num(-l.quantidade) : ''}</td><td class="n"><b>${num(l.saldo)}</b></td><td>${esc(l.por)}</td><td>${
      l.conferida ? `${esc(l.conferida.por)}<br><span class="m">${esc(quando(l.conferida.em))}</span>${l.conferida.ressalva ? `<br><b>Ressalva: ${esc(l.conferida.ressalva)}</b>` : ''}` : '<b>pendente</b>'}</td></tr>`).join('')}</tbody></table>
<p>Saldo anterior ${num(i.balanco.anterior)}${i.balanco.abertura ? ` + abertura ${num(i.balanco.abertura)}` : ''} + entradas ${num(i.balanco.entradas)} − saídas ${num(i.balanco.saidas)} − perdas ${num(i.balanco.perdas)}${
      i.balanco.ajustes ? ` ${i.balanco.ajustes > 0 ? '+' : '−'} acertos ${num(Math.abs(i.balanco.ajustes))}` : ''} = <b>saldo final ${num(i.balanco.final)} ${esc(i.unidade)}</b></p></section>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Livro de controlados ${br(q.de)} a ${br(q.ate)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;color:#111;background:#fff;margin:0;padding:16px;line-height:1.35}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:0 0 2px}.m{color:#555;font-size:11px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #888;padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eee;white-space:nowrap}.n{text-align:right;white-space:nowrap}tr{break-inside:avoid}thead{display:table-header-group}.folha{margin:0 0 24px}
.ass{display:flex;gap:40px;margin-top:40px}.ass div{flex:1;border-top:1px solid #333;padding-top:4px}@page{size:A4 landscape;margin:10mm}@media print{body{padding:0}.folha{break-after:page}.folha:last-child{break-after:auto}.naoimprime{display:none}}</style></head><body>
<section class="folha"><h1>Livro de registro de medicamentos controlados</h1><p>${esc(ctx.tenantName)}<br>Período: ${br(q.de)} a ${br(q.ate)} · impresso em ${esc(quando(new Date()))} por ${esc(ator(ctx))}</p>
<p>${new Set(itens.map((i) => i.id)).size} medicamento(s) · ${total} linha(s)${sem ? ` · <b>${sem} sem conferência</b>` : ' · todas conferidas'}</p><p class="naoimprime m">Para imprimir: Ctrl+P.</p>
<table><thead><tr><th>Medicamento</th><th>Lista</th><th class="n">Anterior</th><th class="n">Entradas</th><th class="n">Saídas</th><th class="n">Perdas</th><th class="n">Acertos e abertura</th><th class="n">Final</th></tr></thead><tbody>${itens.map((i) =>
    `<tr><td>${esc(i.nome)} (${esc(i.unidade)})${i.local ? `<br>${esc(i.local)}` : ''}</td><td>${esc(i.lista)}</td><td class="n">${num(i.balanco.anterior)}</td><td class="n">${num(i.balanco.entradas)}</td><td class="n">${num(i.balanco.saidas)}</td><td class="n">${num(i.balanco.perdas)}</td><td class="n">${num(i.balanco.ajustes + i.balanco.abertura)}</td><td class="n"><b>${num(i.balanco.final)}</b></td></tr>`).join('')}</tbody></table>
<div class="ass"><div>${esc(q.responsavel ?? '')}<br>Farmacêutico responsável técnico (nome, CRF e assinatura)</div><div><br>Data</div></div></section>
${corpo}</body></html>`;
}
