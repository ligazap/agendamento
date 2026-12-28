/**
 * Legendas da agenda (ADR-683): marcas do hospital postas no agendamento (ex.: "Reposição", "Trazer exames").
 *  - O admin cria (nome e cor de uma paleta fechada, legível nos dois temas) e desativa; a desativada some da escolha, mas
 *    continua no agendamento que já a tinha.
 *  - A recepção põe, troca e tira: uma legenda ativa por agendamento. É só visual: não muda a situação nem avisa o paciente.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CORES = ['azul', 'verde', 'amarelo', 'laranja', 'vermelho', 'roxo', 'rosa', 'ciano', 'cinza'] as const;
export const legendaSchema = z.object({ nome: z.string().trim().min(2).max(30), cor: z.enum(CORES) }).strict();
export const marcarSchema = z.object({ legenda_id: z.string().uuid().nullable() }).strict();

export async function listar(db: Db) {
  const { rows } = await db.query(
    `SELECT l.id, l.name AS nome, l.color AS cor, l.active AS ativa,
            (SELECT count(*)::int FROM appointment_label_marks m WHERE m.label_id = l.id AND m.removed_at IS NULL) AS em_uso
       FROM appointment_labels l ORDER BY l.active DESC, lower(l.name)`);
  return { legendas: rows };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof legendaSchema>) {
  const { rows: [l] } = await db.query(
    `INSERT INTO appointment_labels (tenant_id, name, color, created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id, lower(name)) WHERE active DO NOTHING RETURNING id, name AS nome, color AS cor, active AS ativa`,
    [ctx.tenantId, b.nome, b.cor, ator(ctx)]);
  if (!l) throw new AppError(409, 'LEGENDA_JA_EXISTE', `Já existe a legenda "${b.nome}"`);
  await audit(db, ctx, { entity: 'appointment_label', entityId: l.id, action: 'criacao', diff: b });
  return l;
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`UPDATE appointment_labels SET active = false WHERE id = $1 AND active RETURNING id`, [id]);
  if (!l) throw notFound('Legenda ativa');
  await audit(db, ctx, { entity: 'appointment_label', entityId: id, action: 'desativacao' });
  return listar(db);
}

/** Põe, troca ou tira (null) a legenda do agendamento. */
export async function marcar(db: Db, ctx: Ctx, agendamentoId: string, b: z.infer<typeof marcarSchema>) {
  const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [agendamentoId]);
  if (!a) throw notFound('Agendamento');
  const { rows: [atual] } = await db.query(
    `SELECT m.id, m.label_id, l.name FROM appointment_label_marks m JOIN appointment_labels l ON l.id = m.label_id
      WHERE m.appointment_id = $1 AND m.removed_at IS NULL`, [agendamentoId]);
  const nova = b.legenda_id
    ? (await db.query(`SELECT id, name AS nome, color AS cor FROM appointment_labels WHERE id = $1 AND (active OR id = $2)`, [b.legenda_id, atual?.label_id ?? null])).rows[0] : null;
  if (b.legenda_id && !nova) throw notFound('Legenda ativa');
  if ((atual?.label_id ?? null) !== b.legenda_id) {
    if (atual) await db.query(`UPDATE appointment_label_marks SET removed_at = now(), removed_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
    if (nova) await db.query(`INSERT INTO appointment_label_marks (tenant_id, appointment_id, label_id, set_by) VALUES ($1,$2,$3,$4)`,
      [ctx.tenantId, agendamentoId, nova.id, ator(ctx)]);
    await audit(db, ctx, { entity: 'appointment', entityId: agendamentoId, action: 'legenda', diff: { de: atual?.name ?? null, para: nova?.nome ?? null } });
  }
  return { agendamento_id: agendamentoId, legenda: nova };
}
