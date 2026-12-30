/**
 * Lote do contraste no exame (ADR-287).
 *  - A baixa do contraste no exame realizado já grava o lote (FEFO, ADR de estoque por lote); este módulo usa esse
 *    registro: o uso de cada lote de contraste no período e os pacientes que receberam um lote.
 *  - Recolhimento (farmácia ou admin): motivo; um por lote; só inserção. O saldo que resta é descartado e a lista de
 *    pacientes expostos é aberta para o contato.
 *  - Contato do paciente exposto (um por paciente e recolhimento; só inserção): sem reação, reação leve, reação grave
 *    (com a observação) ou não localizado. Paciente que não recebeu o lote → 422 NAO_EXPOSTO.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { descartarLote } from './inventory.js';
import { UNIDADE_SQL, todasAsUnidades } from './unidades.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const DESFECHOS: Record<string, string> = { sem_reacao: 'Sem reação', reacao_leve: 'Reação leve', reacao_grave: 'Reação grave', nao_localizado: 'Não localizado' };

export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(730).default(90) }).strict();
export const recolhimentoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const contatoSchema = z.object({
  agendamento_id: z.string().uuid(), desfecho: z.enum(['sem_reacao', 'reacao_leve', 'reacao_grave', 'nao_localizado']), observacao: z.string().trim().min(3).max(300).optional(),
}).strict().refine((b) => b.desfecho !== 'reacao_grave' || !!b.observacao, { message: 'reação grave: descreva na observação', path: ['observacao'] });

async function loteContraste(db: Db, lotId: string, travar = false) {
  const { rows: [l] } = await db.query(
    `SELECT l.id, l.lot, l.expires_on, (SELECT sum(y.quantity) FROM inventory_lots y WHERE y.id IN (SELECT inventory_lotes_iguais(l.id)))::float AS saldo, i.name AS item, i.unit, i.category::text AS categoria
       FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id WHERE l.id = $1 ${travar ? 'FOR UPDATE OF l' : ''}`, [lotId]);
  if (!l) throw notFound('Lote');
  if (l.categoria !== 'contraste') throw new AppError(422, 'NAO_E_CONTRASTE', 'O lote não é de contraste');
  return l;
}

/** Exames (pacientes) que receberam o lote, em qualquer unidade: a baixa do exame realizado. */
async function expostos(db: Db, lotId: string, recallId?: string) {
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, pr.name AS exame, p.name, p.medical_record, sum(m.quantity)::float AS quantidade,
            ${recallId ? `(SELECT jsonb_build_object('id', c.id, 'desfecho', c.outcome, 'observacao', c.notes, 'em', c.recorded_at, 'por', c.recorded_by)
               FROM contrast_lot_recall_contacts c WHERE c.recall_id = $2 AND c.appointment_id = a.id)` : 'NULL'} AS contato
       FROM inventory_movements m JOIN appointments a ON a.id = m.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE m.lot_id IN (SELECT inventory_lotes_iguais($1)) AND m.type = 'baixa' AND m.appointment_id IS NOT NULL
      GROUP BY a.id, a.start_at, pr.name, p.name, p.medical_record ORDER BY a.start_at LIMIT 2000`, recallId ? [lotId, recallId] : [lotId]);
  return rows.map((r: any) => ({ agendamento_id: r.id, inicio: r.start_at, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    quantidade: r.quantidade, contato: r.contato ? { ...r.contato, desfecho_nome: DESFECHOS[r.contato.desfecho] } : null }));
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT l.id, l.lot, l.expires_on, l.quantity::float AS saldo, i.name AS item, i.unit, count(DISTINCT m.appointment_id)::int AS exames,
            coalesce(sum(m.quantity), 0)::float AS usado, max(m.created_at) AS ultimo_uso, rc.id AS recall_id, ${UNIDADE_SQL('l.branch_id', 'l.tenant_id')} AS local
       FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id
       LEFT JOIN inventory_movements m ON m.lot_id = l.id AND m.type = 'baixa' AND m.appointment_id IS NOT NULL AND m.created_at >= now() - make_interval(days => $1::int)
       LEFT JOIN contrast_lot_recalls rc ON rc.lot_id IN (SELECT inventory_lotes_iguais(l.id))
      WHERE i.category = 'contraste' AND (l.quantity > 0 OR m.id IS NOT NULL OR rc.id IS NOT NULL)
      GROUP BY l.id, i.name, i.unit, rc.id ORDER BY i.name, l.expires_on NULLS LAST LIMIT 500`, [q.dias]);
  const { rows: rcs } = await db.query(
    `SELECT r.id, r.lot_id, r.reason, r.recorded_at, r.recorded_by, l.lot, i.name AS item,
            (SELECT count(DISTINCT m.appointment_id)::int FROM inventory_movements m WHERE m.lot_id IN (SELECT inventory_lotes_iguais(r.lot_id)) AND m.type = 'baixa' AND m.appointment_id IS NOT NULL) AS expostos,
            (SELECT count(*)::int FROM contrast_lot_recall_contacts c WHERE c.recall_id = r.id) AS contatados,
            (SELECT count(*)::int FROM contrast_lot_recall_contacts c WHERE c.recall_id = r.id AND c.outcome = 'reacao_grave') AS graves
       FROM contrast_lot_recalls r JOIN inventory_lots l ON l.id = r.lot_id JOIN inventory_items i ON i.id = l.inventory_item_id
      ORDER BY r.recorded_at DESC LIMIT 100`);
  return { dias: q.dias,
    lotes: rows.map((r: any) => ({ id: r.id, lote: r.lot, validade: r.expires_on, item: r.item, unidade: r.unit, local: r.local as string | null, saldo: r.saldo, exames: r.exames, usado: r.usado, ultimo_uso: r.ultimo_uso, recolhido: !!r.recall_id })),
    recolhimentos: rcs.map((r: any) => ({ id: r.id, lote_id: r.lot_id, lote: r.lot, item: r.item, motivo: r.reason, em: r.recorded_at, por: r.recorded_by,
      expostos: r.expostos, contatados: r.contatados, pendentes: Math.max(r.expostos - r.contatados, 0), reacoes_graves: r.graves })) };
}

export async function exames(db: Db, lotId: string) {
  const l = await loteContraste(db, lotId);
  const { rows: [rc] } = await db.query(`SELECT id, reason, recorded_at FROM contrast_lot_recalls WHERE lot_id IN (SELECT inventory_lotes_iguais($1))`, [lotId]);
  const itens = await expostos(db, lotId, rc?.id);
  return { lote: { id: l.id, lote: l.lot, validade: l.expires_on, item: l.item, saldo: l.saldo }, recolhimento: rc ? { id: rc.id, motivo: rc.reason, em: rc.recorded_at } : null,
    resumo: { exames: itens.length, contatados: itens.filter((i) => i.contato).length }, itens };
}

export async function recolher(db: Db, ctx: Ctx, lotId: string, b: z.infer<typeof recolhimentoSchema>) {
  await todasAsUnidades(db);   // o mesmo lote sai de todas as unidades (ADR-729)
  const l = await loteContraste(db, lotId, true);
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_lot_recalls WHERE lot_id IN (SELECT inventory_lotes_iguais($1))`, [lotId]);
  if (dup) throw new AppError(409, 'RECOLHIMENTO_EXISTENTE', 'Este lote já foi recolhido', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO contrast_lot_recalls (tenant_id, lot_id, reason, recorded_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, lotId, b.motivo, ator(ctx)]);
  const descartado = l.saldo > 0 ? l.saldo : 0;
  for (const x of (await db.query(`SELECT id FROM inventory_lots WHERE quantity > 0 AND id IN (SELECT inventory_lotes_iguais($1)) ORDER BY id`, [lotId])).rows) await descartarLote(db, ctx, x.id, `recolhimento: ${b.motivo}`);
  const itens = await expostos(db, lotId, r.id);
  await audit(db, ctx, { entity: 'contrast_lot_recall', entityId: r.id, action: 'recolhimento', reason: b.motivo, diff: { lote: l.lot, item: l.item, descartado, expostos: itens.length } });
  return { id: r.id as string, lote_id: lotId, lote: l.lot, motivo: b.motivo, descartado, expostos: itens };
}

export async function contato(db: Db, ctx: Ctx, recallId: string, b: z.infer<typeof contatoSchema>) {
  const { rows: [r] } = await db.query(`SELECT id, lot_id FROM contrast_lot_recalls WHERE id = $1`, [recallId]);
  if (!r) throw notFound('Recolhimento');
  const { rows: [e] } = await db.query(`SELECT 1 FROM inventory_movements WHERE lot_id IN (SELECT inventory_lotes_iguais($1)) AND type = 'baixa' AND appointment_id = $2 LIMIT 1`, [r.lot_id, b.agendamento_id]);
  if (!e) throw new AppError(422, 'NAO_EXPOSTO', 'Este exame não recebeu o lote recolhido');
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_lot_recall_contacts WHERE recall_id = $1 AND appointment_id = $2`, [recallId, b.agendamento_id]);
  if (dup) throw new AppError(409, 'CONTATO_EXISTENTE', 'O contato deste paciente já foi registrado', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO contrast_lot_recall_contacts (tenant_id, recall_id, appointment_id, outcome, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, recallId, b.agendamento_id, b.desfecho, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_lot_recall_contact', entityId: c.id, action: 'registro', diff: { recolhimento: recallId, ...b } });
  return { id: c.id as string, recolhimento_id: recallId, ...b };
}
