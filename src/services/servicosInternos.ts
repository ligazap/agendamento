/**
 * Serviços internos (ADR-410 a ADR-419).
 *  - Reserva de salas e equipamentos de apoio: catálogo (admin) e reservas sem sobreposição (o banco garante);
 *    cancela quem reservou ou o admin.
 *  - Chamados internos entre setores: prazo pela prioridade (alta 4 h, média 24 h, baixa 72 h), alguém assume,
 *    conclui com nota; quem pediu avalia de 1 a 5; quem pediu ou o admin cancela.
 *  - Malote: remessa de documentos físicos entre setores com código, recebimento com o nome de quem recebeu;
 *    pendente há mais de 24 h = atrasado.
 * Texto livre: a tela pede para não colocar dado clínico.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const quem = (ctx: Ctx) => `${ctx.actorType}:${ctx.actorId}`;
const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const PRAZO_H = { alta: 4, media: 24, baixa: 72 } as const;
const MALOTE_H = 24;

// ------------------------------------------------------------------ recursos e reservas (ADR-410 a ADR-412)
export const recursoSchema = z.object({
  nome: texto(2, 80), tipo: z.enum(['sala', 'equipamento']), capacidade: z.number().int().min(1).max(1000).optional(), obs: texto(0, 200).optional(),
}).strict();
export const recursoPatchSchema = z.object({ nome: texto(2, 80).optional(), obs: texto(0, 200).optional(), ativo: z.boolean().optional() })
  .strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function criarRecurso(db: Db, ctx: Ctx, b: z.infer<typeof recursoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO shared_resources (tenant_id, name, kind, capacity, note, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, b.tipo, b.capacidade ?? null, b.obs || null, nome(ctx)]);
  await audit(db, ctx, { entity: 'shared_resource', entityId: r.id, action: 'criar_recurso', diff: { nome: b.nome, tipo: b.tipo } });
  return { id: r.id as string };
}
export async function editarRecurso(db: Db, ctx: Ctx, id: string, b: z.infer<typeof recursoPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE shared_resources SET name = COALESCE($2, name), note = CASE WHEN $3::boolean THEN NULLIF($4, '') ELSE note END, active = COALESCE($5, active),
            updated_by = $6, updated_at = now() WHERE id = $1 RETURNING id`, [id, b.nome ?? null, b.obs !== undefined, b.obs ?? null, b.ativo ?? null, nome(ctx)]);
  if (!r) throw new AppError(404, 'RECURSO_NAO_ENCONTRADO', 'Sala ou equipamento não encontrado');
  await audit(db, ctx, { entity: 'shared_resource', entityId: id, action: 'editar_recurso', diff: b });
  return { ok: true };
}
export async function recursos(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT id, name AS nome, kind AS tipo, capacity AS capacidade, note AS obs, active AS ativo FROM shared_resources
      WHERE active OR $1 ORDER BY kind DESC, name`, [ctx.role === 'admin']);
  return { recursos: rows };
}

export const reservaSchema = z.object({
  recurso_id: z.string().uuid(), titulo: texto(3, 120), inicio: z.string().datetime({ offset: true }), fim: z.string().datetime({ offset: true }),
}).strict();
export async function reservar(db: Db, ctx: Ctx, b: z.infer<typeof reservaSchema>) {
  const ini = new Date(b.inicio), fim = new Date(b.fim);
  if (fim <= ini) throw new AppError(400, 'PERIODO_INVALIDO', 'O fim precisa ser depois do início');
  if (fim.getTime() - ini.getTime() > 12 * 3600_000) throw new AppError(400, 'PERIODO_LONGO', 'Uma reserva vai até 12 horas');
  if (ini.getTime() < Date.now() - 5 * 60_000) throw new AppError(400, 'INICIO_NO_PASSADO', 'Não dá para reservar no passado');
  if (ini.getTime() > Date.now() + 90 * 86400_000) throw new AppError(400, 'MUITO_DISTANTE', 'Reservas até 90 dias à frente');
  const { rows: [rec] } = await db.query(`SELECT active FROM shared_resources WHERE id = $1 FOR UPDATE`, [b.recurso_id]);
  if (!rec || !rec.active) throw new AppError(404, 'RECURSO_NAO_ENCONTRADO', 'Sala ou equipamento não encontrado');
  const { rows: [conf] } = await db.query(
    `SELECT title, booked_by, start_at, end_at FROM resource_bookings
      WHERE resource_id = $1 AND status = 'ativa' AND tstzrange(start_at, end_at) && tstzrange($2::timestamptz, $3::timestamptz) LIMIT 1`, [b.recurso_id, ini, fim]);
  if (conf) throw new AppError(409, 'RECURSO_OCUPADO', `Já reservado nesse horário: "${conf.title}" (${conf.booked_by})`);
  const { rows: [r] } = await db.query(
    `INSERT INTO resource_bookings (tenant_id, resource_id, title, start_at, end_at, booked_by_id, booked_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.recurso_id, b.titulo, ini, fim, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'resource_booking', entityId: r.id, action: 'reservar_recurso', diff: { recurso: b.recurso_id, inicio: b.inicio, fim: b.fim } });
  return { id: r.id as string };
}
export const listaReservasSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export async function reservas(db: Db, ctx: Ctx, q: z.infer<typeof listaReservasSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT b.id, b.resource_id AS recurso_id, s.name AS recurso, b.title AS titulo, b.start_at AS inicio, b.end_at AS fim, b.booked_by AS por,
            b.booked_by_id = $3 AS minha
       FROM resource_bookings b JOIN shared_resources s ON s.id = b.resource_id
      WHERE b.status = 'ativa' AND (b.start_at AT TIME ZONE $1)::date <= $2::date AND (b.end_at AT TIME ZONE $1)::date >= $2::date
      ORDER BY s.name, b.start_at`, [ctx.timezone, dia, quem(ctx)]);
  return { data: dia, reservas: rows };
}
export async function cancelarReserva(db: Db, ctx: Ctx, id: string) {
  const { rows: [b] } = await db.query(`SELECT status, booked_by_id, end_at FROM resource_bookings WHERE id = $1 FOR UPDATE`, [id]);
  if (!b) throw new AppError(404, 'RESERVA_NAO_ENCONTRADA', 'Reserva não encontrada');
  if (b.booked_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_SUA_RESERVA', 'Só quem reservou (ou o admin) cancela');
  if (b.status !== 'ativa') throw new AppError(409, 'RESERVA_CANCELADA', 'A reserva já foi cancelada');
  if (new Date(b.end_at) < new Date()) throw new AppError(409, 'RESERVA_ENCERRADA', 'A reserva já terminou');
  await db.query(`UPDATE resource_bookings SET status = 'cancelada', canceled_by = $2, canceled_at = now() WHERE id = $1`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'resource_booking', entityId: id, action: 'cancelar_reserva', oldStatus: 'ativa', newStatus: 'cancelada' });
  return { ok: true };
}

// ------------------------------------------------------------------ chamados internos (ADR-413 a ADR-416)
export const chamadoSchema = z.object({
  categoria: z.enum(['ti', 'copa', 'servicos_gerais', 'transporte_documentos', 'outro']), prioridade: z.enum(['baixa', 'media', 'alta']),
  setor: texto(2, 80), descricao: texto(10, 2000),
}).strict();
export async function abrirChamado(db: Db, ctx: Ctx, b: z.infer<typeof chamadoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO internal_requests (tenant_id, category, priority, sector, description, requested_by_id, requested_by, due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(hours => $8)) RETURNING id, due_at`,
    [ctx.tenantId, b.categoria, b.prioridade, b.setor, b.descricao, quem(ctx), nome(ctx), PRAZO_H[b.prioridade]]);
  await audit(db, ctx, { entity: 'internal_request', entityId: r.id, action: 'abrir_chamado', diff: { categoria: b.categoria, prioridade: b.prioridade } });
  return { id: r.id as string, prazo: r.due_at as Date };
}
export const listaChamadosSchema = z.object({ situacao: z.enum(['abertos', 'meus', 'concluidos']).default('abertos') });
export async function chamados(db: Db, ctx: Ctx, q: z.infer<typeof listaChamadosSchema>) {
  const { rows } = await db.query(
    `SELECT id, category AS categoria, priority AS prioridade, sector AS setor, description AS descricao, requested_by AS por, requested_at AS em,
            due_at AS prazo, status AS situacao, assigned_to AS atendente, assigned_at AS assumido_em, closed_by AS encerrado_por, closed_at AS encerrado_em,
            closing_note AS nota, rating AS avaliacao, rating_note AS comentario,
            requested_by_id = $2 AS meu, assigned_to_id = $2 AS atendendo,
            (status IN ('aberto','em_atendimento') AND now() > due_at) AS atrasado
       FROM internal_requests
      WHERE CASE $1 WHEN 'abertos' THEN status IN ('aberto','em_atendimento')
                    WHEN 'meus' THEN (requested_by_id = $2 OR assigned_to_id = $2) AND requested_at > now() - interval '60 days'
                    ELSE status IN ('concluido','cancelado') AND closed_at > now() - interval '30 days' END
      ORDER BY status IN ('aberto','em_atendimento') DESC, due_at LIMIT 200`, [q.situacao, quem(ctx)]);
  return { chamados: rows };
}
async function chamado(db: Db, id: string) {
  const { rows: [c] } = await db.query(`SELECT * FROM internal_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw new AppError(404, 'CHAMADO_NAO_ENCONTRADO', 'Chamado não encontrado');
  return c;
}
export async function assumirChamado(db: Db, ctx: Ctx, id: string) {
  const c = await chamado(db, id);
  if (c.status !== 'aberto') throw new AppError(409, 'CHAMADO_JA_ASSUMIDO', c.status === 'em_atendimento' ? `Já em atendimento por ${c.assigned_to}` : `O chamado está ${c.status}`);
  await db.query(`UPDATE internal_requests SET status = 'em_atendimento', assigned_to_id = $2, assigned_to = $3, assigned_at = now() WHERE id = $1`, [id, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'internal_request', entityId: id, action: 'assumir_chamado', oldStatus: 'aberto', newStatus: 'em_atendimento' });
  return { ok: true };
}
export const concluirChamadoSchema = z.object({ nota: texto(3, 1000) }).strict();
export async function concluirChamado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof concluirChamadoSchema>) {
  const c = await chamado(db, id);
  if (c.status !== 'em_atendimento') throw new AppError(409, 'CHAMADO_NAO_EM_ATENDIMENTO', c.status === 'aberto' ? 'Assuma o chamado antes de concluir' : `O chamado está ${c.status}`);
  if (c.assigned_to_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_O_ATENDENTE', `Quem conclui é o atendente (${c.assigned_to}) ou o admin`);
  await db.query(`UPDATE internal_requests SET status = 'concluido', closed_by = $2, closed_at = now(), closing_note = $3 WHERE id = $1`, [id, nome(ctx), b.nota]);
  await audit(db, ctx, { entity: 'internal_request', entityId: id, action: 'concluir_chamado', oldStatus: 'em_atendimento', newStatus: 'concluido' });
  return { ok: true, no_prazo: new Date() <= new Date(c.due_at) };
}
export const cancelarChamadoSchema = z.object({ motivo: texto(3, 1000) }).strict();
export async function cancelarChamado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarChamadoSchema>) {
  const c = await chamado(db, id);
  if (c.requested_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_SEU_CHAMADO', 'Só quem abriu (ou o admin) cancela');
  if (!['aberto', 'em_atendimento'].includes(c.status)) throw new AppError(409, 'CHAMADO_ENCERRADO', `O chamado está ${c.status}`);
  await db.query(`UPDATE internal_requests SET status = 'cancelado', closed_by = $2, closed_at = now(), closing_note = $3 WHERE id = $1`, [id, nome(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'internal_request', entityId: id, action: 'cancelar_chamado', oldStatus: c.status, newStatus: 'cancelado', reason: b.motivo });
  return { ok: true };
}
export const avaliacaoSchema = z.object({ nota: z.number().int().min(1).max(5), comentario: texto(0, 500).optional() }).strict();
export async function avaliarChamado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliacaoSchema>) {
  const c = await chamado(db, id);
  if (c.requested_by_id !== quem(ctx)) throw new AppError(403, 'NAO_E_SEU_CHAMADO', 'Só quem abriu o chamado avalia');
  if (c.status !== 'concluido') throw new AppError(409, 'CHAMADO_NAO_CONCLUIDO', 'Avalie depois da conclusão');
  if (c.rating != null) throw new AppError(409, 'CHAMADO_AVALIADO', 'O chamado já foi avaliado');
  await db.query(`UPDATE internal_requests SET rating = $2, rating_note = $3 WHERE id = $1`, [id, b.nota, b.comentario || null]);
  await audit(db, ctx, { entity: 'internal_request', entityId: id, action: 'avaliar_chamado', diff: { nota: b.nota } });
  return { ok: true };
}

// ------------------------------------------------------------------ malote (ADR-417, ADR-418)
export const maloteSchema = z.object({ origem: texto(2, 80), destino: texto(2, 80), descricao: texto(3, 300), quantidade: z.number().int().min(1).max(999).default(1) })
  .strict().refine((b) => b.origem.toLowerCase() !== b.destino.toLowerCase(), { message: 'origem e destino iguais', path: ['destino'] });
export async function enviarMalote(db: Db, ctx: Ctx, b: z.infer<typeof maloteSchema>) {
  const dia = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone }).replaceAll('-', '');
  const codigo = `MAL-${dia}-${randomBytes(2).toString('hex').toUpperCase()}`;
  const { rows: [r] } = await db.query(
    `INSERT INTO document_dispatches (tenant_id, code, origin, destination, description, quantity, sent_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, code`,
    [ctx.tenantId, codigo, b.origem, b.destino, b.descricao, b.quantidade, nome(ctx)]);
  await audit(db, ctx, { entity: 'document_dispatch', entityId: r.id, action: 'enviar_malote', diff: { codigo, origem: b.origem, destino: b.destino } });
  return { id: r.id as string, codigo: r.code as string };
}
export const listaMalotesSchema = z.object({ situacao: z.enum(['pendentes', 'todos']).default('pendentes'), busca: texto(0, 40).optional() });
export async function malotes(db: Db, q: z.infer<typeof listaMalotesSchema>) {
  const termo = q.busca ? `%${q.busca.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const { rows } = await db.query(
    `SELECT id, code AS codigo, origin AS origem, destination AS destino, description AS descricao, quantity AS quantidade, sent_by AS enviado_por, sent_at AS enviado_em,
            received_by AS recebido_por, received_at AS recebido_em, (received_at IS NULL AND sent_at < now() - make_interval(hours => $3)) AS atrasado
       FROM document_dispatches
      WHERE (received_at IS NULL OR ($1 AND sent_at > now() - interval '60 days'))
        AND ($2::text IS NULL OR code ILIKE $2 OR origin ILIKE $2 OR destination ILIKE $2 OR description ILIKE $2)
      ORDER BY received_at IS NULL DESC, sent_at DESC LIMIT 200`, [q.situacao === 'todos', termo, MALOTE_H]);
  return { horas_limite: MALOTE_H, malotes: rows };
}
export const recebimentoSchema = z.object({ recebido_por: texto(3, 120) }).strict();
export async function receberMalote(db: Db, ctx: Ctx, id: string, b: z.infer<typeof recebimentoSchema>) {
  const { rows: [m] } = await db.query(`SELECT received_at FROM document_dispatches WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw new AppError(404, 'MALOTE_NAO_ENCONTRADO', 'Remessa não encontrada');
  if (m.received_at) throw new AppError(409, 'MALOTE_RECEBIDO', 'A remessa já foi recebida');
  await db.query(`UPDATE document_dispatches SET received_by = $2, received_reg_by = $3, received_at = now() WHERE id = $1`, [id, b.recebido_por, nome(ctx)]);
  await audit(db, ctx, { entity: 'document_dispatch', entityId: id, action: 'receber_malote', diff: { recebido_por: b.recebido_por } });
  return { ok: true };
}

// ------------------------------------------------------------------ resumo (ADR-419)
export async function resumo(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM resource_bookings WHERE status = 'ativa' AND (start_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date) AS reservas_hoje,
            (SELECT count(*)::int FROM resource_bookings WHERE status = 'ativa' AND booked_by_id = $2 AND end_at > now()) AS minhas_reservas,
            (SELECT count(*)::int FROM internal_requests WHERE status IN ('aberto','em_atendimento')) AS chamados_abertos,
            (SELECT count(*)::int FROM internal_requests WHERE status IN ('aberto','em_atendimento') AND now() > due_at) AS chamados_atrasados,
            (SELECT count(*)::int FROM internal_requests WHERE status = 'concluido' AND requested_by_id = $2 AND rating IS NULL) AS para_avaliar,
            (SELECT count(*)::int FROM document_dispatches WHERE received_at IS NULL) AS malotes_pendentes,
            (SELECT count(*)::int FROM document_dispatches WHERE received_at IS NULL AND sent_at < now() - make_interval(hours => $3)) AS malotes_atrasados`,
    [ctx.timezone, quem(ctx), MALOTE_H]);
  return { ...r, atencao: (r.chamados_atrasados as number) + (r.malotes_atrasados as number) };
}
