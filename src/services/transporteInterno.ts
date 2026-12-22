/**
 * Transporte interno de pacientes (ADR-344).
 *  - Pedido (equipe): paciente, origem e destino (diferentes), motivo, prioridade (rotina ou urgente), risco e o meio
 *    (deambulando, cadeira, maca ou leito). Risco médio exige acompanhante; alto, enfermeiro ou médico (o banco confere).
 *    Um transporte aberto por paciente.
 *  - Etapas, cada uma uma vez (trava `so_completa`): saída (com o maqueiro), chegada (depois da saída) ou cancelamento
 *    (com o motivo, antes da chegada).
 *  - Meta de espera até a saída: urgente 15 min, rotina 30 min. Painel: os abertos com a espera (atrasados primeiro) e,
 *    no dia, a espera média, o tempo de deslocamento e o percentual na meta.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const META_MIN: Record<string, number> = { urgente: 15, rotina: 30 };

export const pedidoSchema = z.object({ paciente_id: z.string().uuid(), origem: z.string().trim().min(2).max(80), destino: z.string().trim().min(2).max(80),
  motivo: z.enum(['exame', 'cirurgia', 'transferencia_leito', 'uti', 'alta', 'outro']), prioridade: z.enum(['rotina', 'urgente']), risco: z.enum(['baixo', 'medio', 'alto']),
  meio: z.enum(['deambulando', 'cadeira', 'maca', 'leito']), acompanhante: z.enum(['tecnico', 'enfermeiro', 'medico']).optional() }).strict();
export const saidaSchema = z.object({ maqueiro: z.string().trim().min(3).max(120) }).strict();
export const cancelaSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();

const min = (a: any, b: any) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : null);

export async function pedir(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (b.origem.trim().toLowerCase() === b.destino.trim().toLowerCase()) throw new AppError(400, 'VALIDACAO', 'Origem e destino iguais');
  if (b.risco === 'alto' && !['enfermeiro', 'medico'].includes(b.acompanhante ?? '')) throw new AppError(422, 'ACOMPANHANTE_OBRIGATORIO', 'Risco alto: acompanhamento de enfermeiro ou médico (e monitor)');
  if (b.risco === 'medio' && !b.acompanhante) throw new AppError(422, 'ACOMPANHANTE_OBRIGATORIO', 'Risco médio: informe o acompanhante');
  const { rows: [ab] } = await db.query(`SELECT id FROM internal_transports WHERE patient_id = $1 AND arrived_at IS NULL AND cancelled_at IS NULL`, [b.paciente_id]);
  if (ab) throw new AppError(409, 'TRANSPORTE_ABERTO', 'O paciente já tem um transporte em andamento', { id: ab.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO internal_transports (tenant_id, patient_id, origin, destination, reason, priority, risk, mode, escort, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, requested_at`,
    [ctx.tenantId, b.paciente_id, b.origem, b.destino, b.motivo, b.prioridade, b.risco, b.meio, b.acompanhante ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'internal_transport', entityId: r.id, action: 'pedido', diff: b });
  return { id: r.id as string, ...b, pedido_em: r.requested_at, meta_min: META_MIN[b.prioridade] };
}

async function transporte(db: Db, id: string) {
  const { rows: [t] } = await db.query(`SELECT * FROM internal_transports WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Transporte');
  if (t.cancelled_at) throw new AppError(409, 'TRANSPORTE_CANCELADO', 'Transporte cancelado');
  if (t.arrived_at) throw new AppError(409, 'TRANSPORTE_CONCLUIDO', 'Transporte concluído');
  return t;
}

export async function sair(db: Db, ctx: Ctx, id: string, b: z.infer<typeof saidaSchema>) {
  const t = await transporte(db, id);
  if (t.started_at) throw new AppError(409, 'SAIDA_REGISTRADA', 'A saída já foi registrada');
  const { rows: [r] } = await db.query(`UPDATE internal_transports SET porter = $2, started_at = now() WHERE id = $1 RETURNING started_at`, [id, b.maqueiro]);
  const espera = min(t.requested_at, r.started_at)!;
  await audit(db, ctx, { entity: 'internal_transport', entityId: id, action: 'saida', diff: { ...b, espera_min: espera } });
  return { id, espera_min: espera, na_meta: espera <= META_MIN[t.priority] };
}

export async function chegar(db: Db, ctx: Ctx, id: string) {
  const t = await transporte(db, id);
  if (!t.started_at) throw new AppError(422, 'SAIDA_PENDENTE', 'Registre a saída antes da chegada');
  const { rows: [r] } = await db.query(`UPDATE internal_transports SET arrived_at = now() WHERE id = $1 RETURNING arrived_at`, [id]);
  await audit(db, ctx, { entity: 'internal_transport', entityId: id, action: 'chegada' });
  return { id, deslocamento_min: min(t.started_at, r.arrived_at), total_min: min(t.requested_at, r.arrived_at) };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelaSchema>) {
  await transporte(db, id);
  await db.query(`UPDATE internal_transports SET cancelled_at = now(), cancel_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'internal_transport', entityId: id, action: 'cancelamento', reason: b.motivo });
  return { id, cancelado: true };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT t.*, p.name AS paciente FROM internal_transports t JOIN patients p ON p.id = t.patient_id
      WHERE (t.arrived_at IS NULL AND t.cancelled_at IS NULL) OR (t.requested_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date
      ORDER BY t.requested_at LIMIT 1000`, [ctx.timezone]);
  const agora = new Date();
  const itens = rows.map((r: any) => {
    const espera = min(r.requested_at, r.started_at ?? (r.cancelled_at ? null : agora));
    const situacao = r.cancelled_at ? 'cancelado' : r.arrived_at ? 'concluido' : r.started_at ? 'em_transito' : 'aguardando';
    return { id: r.id, paciente_id: r.patient_id, paciente: r.paciente, origem: r.origin, destino: r.destination, motivo: r.reason, prioridade: r.priority, risco: r.risk, meio: r.mode,
      acompanhante: r.escort, maqueiro: r.porter, pedido_em: r.requested_at, saida_em: r.started_at, chegada_em: r.arrived_at, situacao, espera_min: espera,
      deslocamento_min: min(r.started_at, r.arrived_at), atrasado: espera != null && espera > META_MIN[r.priority] && situacao === 'aguardando',
      na_meta: r.started_at ? espera! <= META_MIN[r.priority] : null, motivo_cancelamento: r.cancel_reason };
  });
  const saidos = itens.filter((i) => i.saida_em);
  const med = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : null);
  const abertos = itens.filter((i) => i.situacao === 'aguardando' || i.situacao === 'em_transito')
    .sort((a, b) => Number(b.atrasado) - Number(a.atrasado) || Number(b.prioridade === 'urgente') - Number(a.prioridade === 'urgente'));
  return { metas: META_MIN, resumo: { aguardando: itens.filter((i) => i.situacao === 'aguardando').length, em_transito: itens.filter((i) => i.situacao === 'em_transito').length,
    atrasados: itens.filter((i) => i.atrasado).length, espera_media_min: med(saidos.map((i) => i.espera_min!)),
    deslocamento_medio_min: med(itens.filter((i) => i.deslocamento_min != null).map((i) => i.deslocamento_min!)),
    na_meta_pct: saidos.length ? Math.round((saidos.filter((i) => i.na_meta).length / saidos.length) * 1000) / 10 : null }, abertos,
    hoje: itens.filter((i) => i.situacao === 'concluido' || i.situacao === 'cancelado') };
}
