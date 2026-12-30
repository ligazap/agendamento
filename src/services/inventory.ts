import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { enqueue } from './outbox.js';
import { audit } from './audit.js';
import { exigirLoteLivre } from './recolhimentoLote.js';
import { UNIDADE_SQL, unidadeDaOperacao } from './unidades.js';

export interface Requirement {
  id: string; code: string; name: string; category: string; unit: string;
  quantity: number; critical: boolean;
  on_hand: number; reserved: number; available: number; min_stock: number; expires_at: string | null;
  /** lotes com saldo: validade (AAAA-MM-DD ou null) e quantidade */
  lots: { v: string | null; q: number }[];
  daily_quota: number | null;
  /** já reservado/consumido no dia do atendimento (só com cota diária e dia informado) */
  used_on_day: number;
}

/** Data local (AAAA-MM-DD) de um instante no fuso do hospital. */
export const diaLocal = (d: Date, tz: string) => d.toLocaleDateString('sv-SE', { timeZone: tz });

/** Saldo que ainda estará dentro da validade no dia, menos o já reservado. */
export const disponivelNoDia = (r: Requirement, dia: string) =>
  r.lots.filter((l) => l.v == null || l.v >= dia).reduce((s, l) => s + l.q, 0) - r.reserved;

/** Uso da cota diária por item e dia (reservas ativas ou consumidas de agendamentos daquele dia). */
export async function usoDaCota(db: Db, itemIds: string[], de: string, ate: string, tz: string, ignorarAgendamento?: string) {
  const out = new Map<string, Map<string, number>>();
  if (!itemIds.length) return out;
  const { rows } = await db.query(
    `SELECT r.inventory_item_id AS item, (a.start_at AT TIME ZONE $4)::date::text AS dia, sum(r.quantity)::float AS q
       FROM inventory_reservations r JOIN appointments a ON a.id = r.appointment_id
      WHERE r.inventory_item_id = ANY($1::uuid[]) AND r.status IN ('reservada', 'consumida')
        AND (a.start_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date AND a.id IS DISTINCT FROM $5::uuid
      GROUP BY 1, 2`, [itemIds, de, ate, tz, ignorarAgendamento ?? null]);
  for (const r of rows) (out.get(r.item) ?? out.set(r.item, new Map()).get(r.item)!).set(r.dia, r.q);
  return out;
}

export interface InventoryCheck {
  status: 'ok' | 'alerta' | 'insuficiente' | 'nao_aplicavel';
  itens: { codigo: string; nome: string; categoria: string; necessario: number; disponivel: number; critico: boolean; situacao: string }[];
  bloqueios: { codigo: string; mensagem: string }[];
  alertas: string[];
}

/**
 * Itens consumidos pelo procedimento + protocolo terapêutico, com o saldo da unidade (ADR-729; sem ela, o que a pessoa está vendo).
 * Com lock=true trava as linhas de inventory_items (ordem por id → sem deadlock).
 */
export async function requirements(db: Db, procedureId: string, protocolId: string | null, lock = false,
                                   dia?: { data: string; tz: string; agendamento?: string }, unidade: string | null = null): Promise<Requirement[]> {
  return (await requisitos(db, procedureId, protocolId, [unidade], lock, dia))[0].reqs;
}
/** O mesmo, unidade por unidade, para a busca de vagas: com uma unidade só (ou sem itens), uma lista sem unidade. */
export async function requisitosPorUnidade(db: Db, procedureId: string, protocolId: string | null, escolhida?: string | null) {
  const ids = await itensUsados(db, procedureId, protocolId);
  if (!ids.length) return [{ unidade: null, nome: null, reqs: [] as Requirement[] }];
  const { rows: us } = await db.query(
    `SELECT id, name FROM branches WHERE active AND in_branch(id) AND tem_unidades(tenant_id) AND ($1::text IS NULL OR id::text = $1 OR short_code = upper($1)) ORDER BY is_main DESC, name`, [escolhida || null]);
  const r = await requisitos(db, procedureId, protocolId, us.length ? us.map((u: any) => u.id as string) : [null], false, undefined, ids);
  return r.map((x) => ({ ...x, nome: (us.find((u: any) => u.id === x.unidade)?.name ?? null) as string | null }));
}
const itensUsados = async (db: Db, procedureId: string, protocolId: string | null) => (await db.query(
  `SELECT inventory_item_id, sum(quantity) AS quantity, bool_or(critical) AS critical FROM (
     SELECT inventory_item_id, quantity, critical FROM procedure_items WHERE procedure_id = $1
     UNION ALL
     SELECT inventory_item_id, quantity, critical FROM protocol_items WHERE protocol_id = $2
   ) x GROUP BY inventory_item_id`, [procedureId, protocolId])).rows;
async function requisitos(db: Db, procedureId: string, protocolId: string | null, unidades: (string | null)[], lock: boolean,
                          dia?: { data: string; tz: string; agendamento?: string }, usados?: any[]): Promise<{ unidade: string | null; reqs: Requirement[] }[]> {
  const need = usados ?? await itensUsados(db, procedureId, protocolId);
  if (!need.length) return unidades.map((unidade) => ({ unidade, reqs: [] }));
  const ids = need.map((r) => r.inventory_item_id);
  // a trava vem antes da leitura: o saldo da unidade soma lotes e reservas, e precisa ver o que o outro agendamento acabou de gravar
  if (lock) await db.query(`SELECT 1 FROM inventory_items WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [ids]);
  const items = await db.query(
    `SELECT un.id AS unidade, i.id, i.code, i.name, i.category, i.unit, s.saldo, s.reservado, s.minimo, s.validade, i.daily_quota,
            coalesce((SELECT jsonb_agg(jsonb_build_object('v', l.expires_on, 'q', l.quantity) ORDER BY l.expires_on NULLS LAST)
                        FROM inventory_lots l WHERE l.inventory_item_id = i.id AND l.quantity > 0 AND CASE WHEN un.id IS NULL THEN in_branch(l.branch_id) ELSE l.branch_id = un.id END), '[]') AS lots
       FROM inventory_items i CROSS JOIN unnest($2::uuid[]) un(id) CROSS JOIN LATERAL inventory_saldo(i.id, un.id) s WHERE i.id = ANY($1) ORDER BY i.id`, [ids, unidades]);
  const comCota = [...new Set(items.rows.filter((it) => it.daily_quota != null).map((it) => it.id as string))];
  const uso = dia && comCota.length ? await usoDaCota(db, comCota, dia.data, dia.data, dia.tz, dia.agendamento) : new Map();
  return unidades.map((unidade) => ({ unidade, reqs: items.rows.filter((it) => it.unidade === unidade).map((it) => {
    const n = need.find((r) => r.inventory_item_id === it.id)!, saldo = Number(it.saldo), reservado = Number(it.reservado);
    return {
      id: it.id, code: it.code, name: it.name, category: it.category, unit: it.unit,
      quantity: Number(n.quantity), critical: n.critical,
      on_hand: saldo, reserved: reservado, available: saldo - reservado, min_stock: Number(it.minimo), expires_at: it.validade,
      lots: it.lots.map((l: any) => ({ v: l.v, q: Number(l.q) })), daily_quota: it.daily_quota == null ? null : Number(it.daily_quota),
      used_on_day: uso.get(it.id)?.get(dia!.data) ?? 0,
    };
  }) }));
}

export function evaluate(reqs: Requirement[], policy: 'block' | 'alert', atDate?: Date | null, tz = 'America/Sao_Paulo'): InventoryCheck {
  if (!reqs.length) return { status: 'nao_aplicavel', itens: [], bloqueios: [], alertas: [] };
  const out: InventoryCheck = { status: 'ok', itens: [], bloqueios: [], alertas: [] };
  const dia = atDate ? diaLocal(atDate, tz) : null;
  for (const r of reqs) {
    let situacao = 'ok';
    // Só conta o que ainda estará na validade no dia do atendimento (lotes que vencem antes ficam de fora).
    const noDia = dia ? disponivelNoDia(r, dia) : r.available;
    const expired = noDia < r.quantity && r.available >= r.quantity;
    const cotaEsgotada = r.daily_quota != null && dia != null && r.used_on_day + r.quantity > r.daily_quota;
    if (noDia < r.quantity || cotaEsgotada) {
      situacao = cotaEsgotada ? 'cota_diaria_esgotada' : expired ? 'vencido_na_data' : 'insuficiente';
      const msg = `${r.name}: ${cotaEsgotada ? `cota diária de ${r.daily_quota} ${r.unit} já usada em ${dia} (${r.used_on_day} ${r.unit})`
        : expired ? `o saldo válido em ${dia} é ${Math.max(0, noDia)} ${r.unit} (há lote vencendo antes), necessário ${r.quantity}`
        : `necessário ${r.quantity} ${r.unit}, disponível ${r.available}`}`;
      if (r.critical && policy === 'block') out.bloqueios.push({ codigo: 'ESTOQUE_INSUFICIENTE', mensagem: msg });
      else out.alertas.push(`${msg} (${r.critical ? 'crítico — política de alerta' : 'não crítico'})`);
    } else if (r.available - r.quantity < r.min_stock) {
      situacao = 'abaixo_minimo';
      out.alertas.push(`${r.name}: ficará abaixo do estoque mínimo (${r.min_stock} ${r.unit}).`);
    }
    out.itens.push({ codigo: r.code, nome: r.name, categoria: r.category, necessario: r.quantity,
                     disponivel: dia ? Math.max(0, noDia) : r.available, critico: r.critical, situacao });
  }
  out.status = out.bloqueios.length ? 'insuficiente' : out.alertas.length ? 'alerta' : 'ok';
  return out;
}

/** Reserva os itens para o agendamento (deve ser chamado com requirements(lock=true) na mesma transação). */
export async function reserve(db: Db, ctx: Ctx, appointmentId: string, reqs: Requirement[], atDate: Date, unidade?: string | null): Promise<InventoryCheck> {
  const check = evaluate(reqs, ctx.settings.inventory_policy, atDate, ctx.timezone);
  if (check.bloqueios.length)
    throw new AppError(409, 'ESTOQUE_INSUFICIENTE', 'Item crítico sem saldo para este procedimento', check);
  // Reserva, saldo reservado e movimento de todos os itens numa ida ao banco (as linhas dos itens já estão travadas).
  if (reqs.length)
    await db.query(
      `WITH x AS (SELECT * FROM unnest($3::uuid[], $4::numeric[], $5::boolean[]) WITH ORDINALITY AS x(item, qtd, critico, ordem))
       , r AS (INSERT INTO inventory_reservations (tenant_id, appointment_id, inventory_item_id, quantity, critical)
               SELECT $1, $2, item, qtd, critico FROM x ORDER BY ordem)
       , u AS (UPDATE inventory_items i SET quantity_reserved = i.quantity_reserved + s.qtd
                 FROM (SELECT item, sum(qtd) AS qtd FROM x GROUP BY item) s WHERE i.id = s.item)
       INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, appointment_id, actor)
       SELECT $1, item, 'reserva', qtd, $2, $6 FROM x ORDER BY ordem`,
      [ctx.tenantId, appointmentId, reqs.map((r) => r.id), reqs.map((r) => r.quantity), reqs.map((r) => r.critical), ctx.actorName]);
  for (const r of reqs) {
    if (r.available - r.quantity < r.min_stock)
      await enqueue(db, ctx.tenantId, 'inventory.low_stock', {
        item: { codigo: r.code, nome: r.name, categoria: r.category },
        disponivel_apos_reserva: r.available - r.quantity, estoque_minimo: r.min_stock, unidade: unidade ?? undefined });
  }
  return check;
}

/**
 * Liquida as reservas do agendamento:
 *  - 'baixa'   → realizado: consome saldo físico da unidade do atendimento
 *  - 'estorno' → cancelado/falta/reagendado: devolve a reserva
 */
export async function settle(db: Db, ctx: Ctx, appointmentId: string | string[], mode: 'baixa' | 'estorno') {
  return (await settlePorAgendamento(db, ctx, appointmentId, mode)).total;
}

/** Como settle, mas devolve também quantas reservas foram liquidadas em cada agendamento. */
export async function settlePorAgendamento(db: Db, ctx: Ctx, appointmentId: string | string[], mode: 'baixa' | 'estorno') {
  const porAgendamento = new Map<string, number>();
  const ids = Array.isArray(appointmentId) ? appointmentId : [appointmentId];
  const { rows } = await db.query(
    `SELECT r.id, r.inventory_item_id, r.quantity, r.appointment_id FROM inventory_reservations r
      WHERE r.appointment_id = ANY($1::uuid[]) AND r.status = 'reservada'
      ORDER BY array_position($1::uuid[], r.appointment_id), r.inventory_item_id
      FOR UPDATE`, [ids]);
  for (const r of rows) porAgendamento.set(r.appointment_id, (porAgendamento.get(r.appointment_id) ?? 0) + 1);
  if (!rows.length) return { total: 0, porAgendamento };
  await db.query(`SELECT id FROM inventory_items WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
                 [rows.map((r) => r.inventory_item_id)]);
  const params = [rows.map((r) => r.id), rows.map((r) => r.inventory_item_id), rows.map((r) => r.quantity), rows.map((r) => r.appointment_id)];
  // Reservas e saldo reservado numa ida ao banco.
  await db.query(
    `WITH r AS (SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::numeric[], $4::uuid[]) AS r(id, item, qtd, ag))
     , u AS (UPDATE inventory_items i SET quantity_reserved = GREATEST(0, i.quantity_reserved - s.qtd)
               FROM (SELECT item, sum(qtd) AS qtd FROM r GROUP BY item) s WHERE i.id = s.item)
     UPDATE inventory_reservations x SET status = $5 FROM r WHERE x.id = r.id`,
    [...params, mode === 'baixa' ? 'consumida' : 'estornada']);
  // Movimentos: na baixa, o saldo físico sai dos lotes em FEFO (um movimento por lote); no estorno, só a reserva volta.
  await db.query(mode === 'baixa'
    ? `INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, appointment_id, actor, lot_id)
       SELECT $5, r.item, 'baixa', c.quantidade, r.ag, $6, c.lot_id
         FROM unnest($1::uuid[], $2::uuid[], $3::numeric[], $4::uuid[]) WITH ORDINALITY AS r(id, item, qtd, ag, ordem)
         CROSS JOIN LATERAL inventory_consumir(r.item, r.qtd, (now() AT TIME ZONE $7)::date, (SELECT a.branch_id FROM appointments a WHERE a.id = r.ag)) c
        ORDER BY r.ordem`
    : `INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, appointment_id, actor)
       SELECT $5, item, 'estorno', qtd, ag, $6 FROM unnest($1::uuid[], $2::uuid[], $3::numeric[], $4::uuid[]) WITH ORDINALITY AS r(id, item, qtd, ag, ordem)
        ORDER BY ordem`,
    mode === 'baixa' ? [...params, ctx.tenantId, ctx.actorName, ctx.timezone] : [...params, ctx.tenantId, ctx.actorName]);
  return { total: rows.length, porAgendamento };
}

/** Entrada no estoque: soma no lote (cria se não existir) e registra o movimento. */
export async function entrada(db: Db, ctx: Ctx, itemId: string, qtd: number, o: { lote?: string | null; validade?: string | null; nota?: string | null; actor?: string; unidade?: string | null } = {}) {
  const un = await unidadeDaOperacao(db, o.unidade);
  if (o.lote?.trim()) {   // lote recolhido não volta ao estoque (ADR-724)
    const { rows: [i] } = await db.query(`SELECT name FROM inventory_items WHERE id = $1`, [itemId]);
    if (i) await exigirLoteLivre(db, o.lote, i.name);
  }
  // controlado (Portaria 344): a entrada no livro precisa do lote, da validade e do documento (ADR-699)
  if (!(o.lote?.trim() && o.validade && o.nota?.trim())) {
    const { rows: [c] } = await db.query(`SELECT name FROM inventory_items WHERE id = $1 AND controlled_list IS NOT NULL`, [itemId]);
    if (c) throw new AppError(422, 'CONTROLADO_SEM_LOTE', `${c.name} é controlado: informe o lote, a validade e a nota fiscal`);
  }
  const { rows: [m] } = await db.query(
    `WITH l AS (SELECT inventory_entrada($2, $3, $4, $5::date, $8) AS id)
     INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id)
     SELECT $1, $2, 'entrada', $3, $6, $7, l.id FROM l RETURNING lot_id`,
    [ctx.tenantId, itemId, qtd, o.lote ?? null, o.validade ?? null, o.actor ?? ctx.actorName, o.nota ?? null, un.id]);
  return m.lot_id as string;
}

/** Saída avulsa (ex.: envio ao domicílio): FEFO, um movimento por lote, da unidade informada ou da que está na tela. */
export async function saida(db: Db, ctx: Ctx, itemId: string, qtd: number, nota: string, unidade?: string | null) {
  const un = unidade ?? (await unidadeDaOperacao(db)).id;
  await db.query(
    `INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id, branch_id)
     SELECT $1, $2, 'baixa', c.quantidade, $4, $5, c.lot_id, $7 FROM inventory_consumir($2, $3, (now() AT TIME ZONE $6)::date, $7) c`,
    [ctx.tenantId, itemId, qtd, ctx.actorName, nota, ctx.timezone, un]);
}
/** Saldo, reservado, livre e mínimo de um item na unidade (sem ela, no que a pessoa está vendo). */
export async function saldoDoItem(db: Db, itemId: string, unidade: string | null = null) {
  const { rows: [s] } = await db.query(`SELECT saldo::float, reservado::float, minimo::float FROM inventory_saldo($1, $2)`, [itemId, unidade]);
  return { saldo: s.saldo as number, reservado: s.reservado as number, livre: Math.round((s.saldo - s.reservado) * 1000) / 1000, minimo: s.minimo as number };
}

/** Itens ativos com o saldo do que a pessoa está vendo e, com mais de uma unidade à vista, quanto há em cada uma. */
export async function listarItens(db: Db) {
  const { rows } = await db.query(
    `SELECT i.id, i.code AS codigo, i.name AS nome, i.category AS categoria, i.unit AS unidade, s.saldo, s.reservado, s.saldo - s.reservado AS disponivel, s.minimo,
            s.lote, s.validade, i.daily_quota AS cota_diaria,
            CASE WHEN s.saldo - s.reservado <= 0 THEN 'sem_saldo' WHEN s.saldo - s.reservado < s.minimo THEN 'abaixo_minimo' ELSE 'ok' END AS situacao, pu.x AS por_unidade
       FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s
       LEFT JOIN LATERAL (SELECT json_agg(json_build_object('id', b.id, 'sigla', b.short_code, 'nome', b.name, 'saldo', coalesce(l.q, 0)) ORDER BY b.is_main DESC, b.name) AS x
                            FROM branches b LEFT JOIN LATERAL (SELECT sum(quantity)::float AS q FROM inventory_lots l WHERE l.inventory_item_id = i.id AND l.branch_id = b.id) l ON true
                           WHERE b.active AND in_branch(b.id) HAVING count(*) > 1) pu ON true
      WHERE i.active ORDER BY i.category, i.name`);
  return { itens: rows };
}

// ------------------------------------------------------------------ lotes
/** Lotes de um item, do que vence primeiro ao sem validade; descartados e zerados por último. */
export async function lotesDoItem(db: Db, itemId: string) {
  const { rows: [it] } = await db.query(
    `SELECT id, code AS codigo, name AS nome, unit AS unidade, s.saldo, s.minimo, daily_quota AS cota_diaria FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s WHERE id = $1`, [itemId]);
  if (!it) throw new AppError(404, 'NAO_ENCONTRADO', 'Item não encontrado');
  const { rows: lotes } = await db.query(
    `SELECT id, lot AS lote, expires_on AS validade, quantity AS quantidade, received_at AS recebido_em, discarded_at AS descartado_em,
            (expires_on IS NOT NULL AND expires_on < (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = current_tenant()))::date) AS vencido,
            ${UNIDADE_SQL('branch_id', 'tenant_id')} AS local, branch_id AS unidade_id
       FROM inventory_lots WHERE inventory_item_id = $1 AND in_branch(branch_id)
      ORDER BY (quantity = 0), expires_on NULLS LAST, received_at`, [itemId]);
  return { ...it, lotes };
}

/** Lotes com saldo que vencem nos próximos `dias` (inclui os já vencidos, que precisam de descarte). */
export async function lotesVencendo(db: Db, dias: number, tz: string) {
  const { rows } = await db.query(
    `SELECT l.id, i.id AS item_id, i.code AS codigo, i.name AS nome, i.unit AS unidade, l.lot AS lote, l.expires_on AS validade,
            l.quantity AS quantidade, (l.expires_on - (now() AT TIME ZONE $2)::date) AS dias_para_vencer, ${UNIDADE_SQL('l.branch_id', 'l.tenant_id')} AS local
       FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.quantity > 0 AND in_branch(l.branch_id) AND l.expires_on IS NOT NULL AND l.expires_on <= (now() AT TIME ZONE $2)::date + $1::int
      ORDER BY l.expires_on, i.name`, [dias, tz]);
  return rows.map((r: any) => ({ ...r, dias_para_vencer: Number(r.dias_para_vencer), vencido: Number(r.dias_para_vencer) < 0 }));
}

/** Descarta o saldo de um lote (vencido, avariado, contaminado). O saldo reservado do item continua valendo. */
export async function descartarLote(db: Db, ctx: Ctx, loteId: string, motivo: string) {
  const { rows: [l] } = await db.query(
    `SELECT l.id, l.inventory_item_id, l.lot, l.expires_on, l.quantity, i.code FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.id = $1 FOR UPDATE OF l`, [loteId]);
  if (!l) throw new AppError(404, 'NAO_ENCONTRADO', 'Lote não encontrado');
  if (Number(l.quantity) <= 0) throw new AppError(409, 'LOTE_SEM_SALDO', 'Este lote não tem saldo a descartar');
  await db.query(`UPDATE inventory_lots SET quantity = 0, discarded_at = now() WHERE id = $1`, [loteId]);
  await db.query(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id) VALUES ($1,$2,'descarte',$3,$4,$5,$6)`,
                 [ctx.tenantId, l.inventory_item_id, l.quantity, ctx.actorName, `Descarte${l.lot ? ` do lote ${l.lot}` : ''}: ${motivo}`, loteId]);
  await audit(db, ctx, { entity: 'inventory_item', entityId: l.inventory_item_id, action: 'descarte', reason: motivo,
                         diff: { lote: l.lot, validade: l.expires_on, quantidade: Number(l.quantity) } });
  return lotesDoItem(db, l.inventory_item_id);
}

/** Mínimo, prazo do fornecedor e dias a cobrir: os números que a previsão de compra usa (ADR-700). null volta ao automático. */
export async function definirReposicao(db: Db, ctx: Ctx, itemId: string, b: { minimo?: number | null; prazo_dias?: number | null; cobertura_dias?: number | null }, unidade?: string | null) {
  const { rows: [o] } = await db.query(`SELECT min_stock, lead_days, cover_days FROM inventory_items WHERE id = $1 FOR UPDATE`, [itemId]);
  if (!o) throw new AppError(404, 'NAO_ENCONTRADO', 'Item não encontrado');
  if (unidade) {   // o mínimo daquela unidade (ADR-729); nulo volta ao do item
    const un = await unidadeDaOperacao(db, unidade), { rows: [m] } = await db.query(`SELECT min_stock::float AS v FROM inventory_branch_mins WHERE inventory_item_id = $1 AND branch_id = $2`, [itemId, un.id]);
    await db.query(`INSERT INTO inventory_branch_mins (tenant_id, inventory_item_id, branch_id, min_stock, updated_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (tenant_id, inventory_item_id, branch_id) DO UPDATE SET min_stock = $4, updated_by = $5, updated_at = now()`, [ctx.tenantId, itemId, un.id, b.minimo ?? null, ctx.actorName]);
    await audit(db, ctx, { entity: 'inventory_item', entityId: itemId, action: 'minimo_da_unidade', diff: { unidade: un.nome, de: m?.v ?? null, para: b.minimo ?? null } });
    return { unidade: un.nome, minimo: b.minimo ?? Number(o.min_stock), proprio: b.minimo != null };
  }
  const antes = { minimo: Number(o.min_stock), prazo_dias: o.lead_days as number | null, cobertura_dias: o.cover_days as number | null };
  const depois = { ...antes, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as typeof antes;
  await db.query(`UPDATE inventory_items SET min_stock = $2, lead_days = $3, cover_days = $4 WHERE id = $1`, [itemId, depois.minimo, depois.prazo_dias, depois.cobertura_dias]);
  await audit(db, ctx, { entity: 'inventory_item', entityId: itemId, action: 'reposicao', diff: { antes, depois } });
  return depois;
}

/** Define (ou tira, com null) a cota diária de um item: quanto pode ser reservado por dia de atendimento. */
export async function definirCota(db: Db, ctx: Ctx, itemId: string, cota: number | null) {
  const { rows: [o] } = await db.query(`SELECT daily_quota FROM inventory_items WHERE id = $1 FOR UPDATE`, [itemId]);
  if (!o) throw new AppError(404, 'NAO_ENCONTRADO', 'Item não encontrado');
  await db.query(`UPDATE inventory_items SET daily_quota = $2 WHERE id = $1`, [itemId, cota]);
  await audit(db, ctx, { entity: 'inventory_item', entityId: itemId, action: 'cota_diaria',
                         diff: { antes: o.daily_quota == null ? null : Number(o.daily_quota), depois: cota } });
  return lotesDoItem(db, itemId);
}
