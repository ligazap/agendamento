/**
 * Transferência de dinheiro entre caixas (ADR-688).
 *  - Quem envia registra o valor e o turno de destino; até a confirmação, o dinheiro continua na conta da gaveta de origem.
 *  - Só o operador do destino confirma (gera a sangria na origem e o suprimento no destino, juntos) ou recusa com motivo.
 *  - Quem enviou, ou o admin, cancela enquanto está pendente. Turno com transferência pendente não fecha.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import { ehAdmin, type Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { UNIDADE_SQL } from './unidades.js';
import { esperado, positivo, turnoDoOperador } from './tesouraria.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const enviarSchema = z.object({ destino_turno_id: z.string().uuid(), valor: positivo, observacao: z.string().trim().min(5).max(200) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const SQL = `SELECT t.*, so.code AS de_codigo, so.operator_id AS de_operador, so.opened_by AS de_nome, ro.name AS de_caixa,
                    sd.code AS para_codigo, sd.operator_id AS para_operador, sd.opened_by AS para_nome, rd.name AS para_caixa
               FROM cash_transfers t JOIN cash_sessions so ON so.id = t.from_session_id JOIN cash_registers ro ON ro.id = so.register_id
               JOIN cash_sessions sd ON sd.id = t.to_session_id JOIN cash_registers rd ON rd.id = sd.register_id`;
const view = (t: any, ctx: Ctx) => ({
  id: t.id as string, valor: Number(t.amount), observacao: t.note as string, situacao: t.status as string,
  de: { turno: t.de_codigo as string, caixa: t.de_caixa as string, operador: t.de_nome as string },
  para: { turno: t.para_codigo as string, caixa: t.para_caixa as string, operador: t.para_nome as string },
  enviada: { em: t.created_at as Date, por: t.created_by as string },
  resolucao: t.resolved_at ? { em: t.resolved_at as Date, por: t.resolved_by as string, motivo: t.resolution_note as string | null } : null,
  posso_receber: t.status === 'pendente' && t.para_operador === ctx.actorId,
  posso_cancelar: t.status === 'pendente' && (t.de_operador === ctx.actorId || ehAdmin(ctx.role)),
});

/** Pendentes do meu turno (o admin vê todas) e os turnos abertos para onde posso enviar. */
export async function listar(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL} WHERE t.status = 'pendente' AND ($2 OR so.operator_id = $1 OR sd.operator_id = $1) ORDER BY t.created_at`, [ctx.actorId, ehAdmin(ctx.role)]);
  const { rows: ds } = await db.query(
    `SELECT s.id, s.code, s.opened_by, r.name || coalesce(' (' || ${UNIDADE_SQL('r.branch_id', 'r.tenant_id')} || ')', '') AS name FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id
      WHERE s.status = 'aberto' AND s.operator_id <> $1 ORDER BY r.name`, [ctx.actorId]);
  return { pendentes: rows.map((t: any) => view(t, ctx)), destinos: ds.map((d: any) => ({ turno_id: d.id as string, codigo: d.code as string, caixa: d.name as string, operador: d.opened_by as string })) };
}
async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!t) throw notFound('Transferência');
  return view(t, ctx);
}

export async function enviar(db: Db, ctx: Ctx, turnoId: string, b: z.infer<typeof enviarSchema>) {
  if (b.destino_turno_id === turnoId) throw new AppError(422, 'MESMO_CAIXA', 'Escolha outro caixa de destino');
  await travar(db, turnoId, b.destino_turno_id);
  const s = await turnoDoOperador(db, ctx, turnoId);
  const { rows: [d] } = await db.query(`SELECT code, status FROM cash_sessions WHERE id = $1`, [b.destino_turno_id]);
  if (!d) throw notFound('Turno de destino');
  if (d.status !== 'aberto') throw new AppError(409, 'DESTINO_FECHADO', `O turno ${d.code} já foi fechado`);
  const { rows: [p] } = await db.query(`SELECT coalesce(sum(amount), 0)::float AS v FROM cash_transfers WHERE from_session_id = $1 AND status = 'pendente'`, [turnoId]);
  if (b.valor + p.v > (await esperado(db, s)).dinheiro_na_gaveta + 0.004)
    throw new AppError(422, 'TRANSFERENCIA_MAIOR_QUE_SALDO', 'A transferência passa do dinheiro que deveria estar na gaveta');
  const { rows: [t] } = await db.query(
    `INSERT INTO cash_transfers (tenant_id, from_session_id, to_session_id, amount, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, turnoId, b.destino_turno_id, b.valor, b.observacao, ator(ctx)]);
  await audit(db, ctx, { entity: 'cash_transfer', entityId: t.id, action: 'envio', newStatus: 'pendente', diff: { de: s.code, para: d.code, valor: b.valor, observacao: b.observacao } });
  return ver(db, ctx, t.id);
}

/** Trava os dois turnos sempre na mesma ordem: envios cruzados não travam um ao outro, e nenhum fecha no meio. */
async function travar(db: Db, a: string, b: string) {
  await db.query(`SELECT 1 FROM cash_sessions WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[a, b]]);
}
async function pendente(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT from_session_id, to_session_id FROM cash_transfers WHERE id = $1`, [id]);
  if (!r) throw notFound('Transferência');
  await travar(db, r.from_session_id, r.to_session_id);
  const { rows: [t] } = await db.query(`SELECT * FROM cash_transfers WHERE id = $1 FOR UPDATE`, [id]);
  if (t.status !== 'pendente') throw new AppError(409, 'TRANSFERENCIA_ENCERRADA', `A transferência já foi ${t.status}`);
  const { rows: ss } = await db.query(`SELECT s.*, r.name AS caixa FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id WHERE s.id = ANY($1::uuid[])`, [[t.from_session_id, t.to_session_id]]);
  return { t, de: ss.find((s: any) => s.id === t.from_session_id), para: ss.find((s: any) => s.id === t.to_session_id) };
}
const encerrar = (db: Db, ctx: Ctx, id: string, status: string, motivo: string | null) =>
  db.query(`UPDATE cash_transfers SET status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4 WHERE id = $1`, [id, status, ator(ctx), motivo]);

export async function receber(db: Db, ctx: Ctx, id: string) {
  const { t, de, para } = await pendente(db, id);
  if (para.operator_id !== ctx.actorId) throw new AppError(403, 'TRANSFERENCIA_DE_OUTRO_CAIXA', `Só ${para.opened_by} confirma o recebimento`);
  if (Number(t.amount) > (await esperado(db, de)).dinheiro_na_gaveta + 0.004)
    throw new AppError(409, 'SEM_DINHEIRO_NA_ORIGEM', `O caixa ${de.caixa} já não tem esse valor na gaveta: peça para cancelar e enviar de novo`);
  await db.query(
    `INSERT INTO cash_movements (tenant_id, session_id, kind, method, amount, description, created_by, transfer_id)
     VALUES ($1,$2,'sangria','dinheiro',$4,$5,$7,$8), ($1,$3,'suprimento','dinheiro',$4,$6,$7,$8)`,
    [ctx.tenantId, de.id, para.id, t.amount, `Transferência para ${para.caixa} (${para.code}): ${t.note}`, `Transferência de ${de.caixa} (${de.code}): ${t.note}`, ator(ctx), id]);
  await encerrar(db, ctx, id, 'recebida', null);
  await audit(db, ctx, { entity: 'cash_transfer', entityId: id, action: 'recebimento', oldStatus: 'pendente', newStatus: 'recebida', diff: { de: de.code, para: para.code, valor: Number(t.amount) } });
  return ver(db, ctx, id);
}
export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { para } = await pendente(db, id);
  if (para.operator_id !== ctx.actorId) throw new AppError(403, 'TRANSFERENCIA_DE_OUTRO_CAIXA', `Só ${para.opened_by} recusa a transferência`);
  await encerrar(db, ctx, id, 'recusada', b.motivo);
  await audit(db, ctx, { entity: 'cash_transfer', entityId: id, action: 'recusa', oldStatus: 'pendente', newStatus: 'recusada', reason: b.motivo });
  return ver(db, ctx, id);
}
export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { de } = await pendente(db, id);
  if (de.operator_id !== ctx.actorId && !ehAdmin(ctx.role)) throw new AppError(403, 'TRANSFERENCIA_DE_OUTRO_CAIXA', `Só ${de.opened_by} ou o administrador cancela a transferência`);
  await encerrar(db, ctx, id, 'cancelada', b.motivo);
  await audit(db, ctx, { entity: 'cash_transfer', entityId: id, action: 'cancelamento', oldStatus: 'pendente', newStatus: 'cancelada', reason: b.motivo });
  return ver(db, ctx, id);
}
