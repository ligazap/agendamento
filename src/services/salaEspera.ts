/**
 * Lotação da sala de espera (ADR-235).
 *  - O admin cadastra as salas de espera (nome, lugares, lugares por paciente: ele e o acompanhante, faixa de 15, 30 ou
 *    60 minutos) e liga a elas as salas de atendimento (rooms.waiting_area_id).
 *  - Cada agendamento ativo (agendado, confirmado, em atendimento) numa sala ligada ocupa os lugares por paciente na faixa
 *    do início. A busca não oferece horário que passaria da lotação (filtro único da busca) e a marcação recusa
 *    (409 SALA_ESPERA_LOTADA), em todos os canais. O encaixe também conta.
 *  - Painel do dia: ocupação prevista de cada sala de espera por faixa.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const FAIXA = (w: string, t: string) => `date_bin(make_interval(mins => ${w}.block_minutes), ${t}, '2000-01-01 00:00+00'::timestamptz)`;

export const areaSchema = z.object({
  nome: z.string().trim().min(3).max(80),
  capacidade: z.number().int().min(1).max(500),
  lugares_por_paciente: z.number().int().min(1).max(3).default(2),
  faixa_minutos: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
}).strict();
export const salasSchema = z.object({ sala_ids: z.array(z.string().uuid()).max(100) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Ocupantes (agendamentos ativos) da sala de espera `w` na faixa do instante `t`. */
const OCUPANTES = (w: string, t: string, ignorar = 'NULL::uuid') => `(SELECT count(*) FROM appointments a2 JOIN rooms r2 ON r2.id = a2.room_id
   WHERE r2.waiting_area_id = ${w}.id AND a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar}
     AND a2.start_at >= ${FAIXA(w, t)} AND a2.start_at < ${FAIXA(w, t)} + make_interval(mins => ${w}.block_minutes))`;

/** Condição da busca (filtroBusca): r é a sala do horário, c.start_at o início. */
export const CONDICAO_BUSCA = `EXISTS (SELECT 1 FROM waiting_areas w WHERE w.id = r.waiting_area_id AND w.active
   AND (${OCUPANTES('w', 'c.start_at')} + 1) * w.seats_per_patient > w.capacity)`;

/** Na marcação. */
export async function verificar(db: Db, a: { roomId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [w] } = await db.query(
    `SELECT w.name, w.capacity, w.seats_per_patient, w.block_minutes, ${OCUPANTES('w', '$2::timestamptz', '$3::uuid')}::int AS n
       FROM rooms r JOIN waiting_areas w ON w.id = r.waiting_area_id AND w.active WHERE r.id = $1`, [a.roomId, a.start, a.ignoreId ?? null]);
  if (w && (w.n + 1) * w.seats_per_patient > w.capacity)
    throw new AppError(409, 'SALA_ESPERA_LOTADA', `A sala de espera ${w.name} está lotada nesta faixa de ${w.block_minutes} minutos: escolha outro horário`,
      { sala_de_espera: w.name, lugares: w.capacity, ocupados: w.n * w.seats_per_patient });
}

export async function areas(db: Db) {
  const { rows } = await db.query(
    `SELECT w.*, coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'nome', r.name) ORDER BY r.name) FROM rooms r WHERE r.waiting_area_id = w.id), '[]') AS salas
       FROM waiting_areas w ORDER BY w.active DESC, w.name LIMIT 100`);
  const { rows: salas } = await db.query(`SELECT id, name, waiting_area_id FROM rooms WHERE active ORDER BY name LIMIT 300`);
  return { itens: rows.map((w: any) => ({ id: w.id, nome: w.name, capacidade: w.capacity, lugares_por_paciente: w.seats_per_patient,
      faixa_minutos: w.block_minutes, ativa: w.active, pacientes_por_faixa: Math.floor(w.capacity / w.seats_per_patient), salas: w.salas })),
    salas: salas.map((r: any) => ({ id: r.id, nome: r.name, sala_de_espera_id: r.waiting_area_id })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof areaSchema>) {
  if (b.lugares_por_paciente > b.capacidade) throw new AppError(422, 'CAPACIDADE_INVALIDA', 'A capacidade precisa caber ao menos um paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM waiting_areas WHERE active AND lower(name) = lower($1)`, [b.nome]);
  if (dup) throw new AppError(409, 'SALA_ESPERA_EXISTENTE', 'Já existe uma sala de espera ativa com este nome', { id: dup.id });
  const { rows: [w] } = await db.query(
    `INSERT INTO waiting_areas (tenant_id, name, capacity, seats_per_patient, block_minutes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, b.capacidade, b.lugares_por_paciente, b.faixa_minutos, ator(ctx)]);
  await audit(db, ctx, { entity: 'waiting_area', entityId: w.id, action: 'criacao', diff: b });
  return { id: w.id as string, ...b, ativa: true };
}

export async function atualizar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof areaSchema>) {
  const { rows: [w] } = await db.query(`SELECT * FROM waiting_areas WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Sala de espera');
  if (!w.active) throw new AppError(409, 'SALA_ESPERA_INATIVA', 'A sala de espera está desativada');
  if (b.lugares_por_paciente > b.capacidade) throw new AppError(422, 'CAPACIDADE_INVALIDA', 'A capacidade precisa caber ao menos um paciente');
  await db.query(`UPDATE waiting_areas SET name = $2, capacity = $3, seats_per_patient = $4, block_minutes = $5, updated_at = now() WHERE id = $1`,
    [id, b.nome, b.capacidade, b.lugares_por_paciente, b.faixa_minutos]);
  await audit(db, ctx, { entity: 'waiting_area', entityId: id, action: 'alteracao',
    diff: { de: { nome: w.name, capacidade: w.capacity, lugares_por_paciente: w.seats_per_patient, faixa_minutos: w.block_minutes }, para: b } });
  return { id, ...b, ativa: true };
}

export async function definirSalas(db: Db, ctx: Ctx, id: string, b: z.infer<typeof salasSchema>) {
  const { rows: [w] } = await db.query(`SELECT id, active FROM waiting_areas WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Sala de espera');
  if (!w.active) throw new AppError(409, 'SALA_ESPERA_INATIVA', 'A sala de espera está desativada');
  const { rows: ok } = await db.query(`SELECT id FROM rooms WHERE id = ANY($1::uuid[])`, [b.sala_ids]);
  if (ok.length !== new Set(b.sala_ids).size) throw notFound('Sala');
  await db.query(`UPDATE rooms SET waiting_area_id = NULL WHERE waiting_area_id = $1 AND NOT (id = ANY($2::uuid[]))`, [id, b.sala_ids]);
  await db.query(`UPDATE rooms SET waiting_area_id = $1 WHERE id = ANY($2::uuid[])`, [id, b.sala_ids]);
  await audit(db, ctx, { entity: 'waiting_area', entityId: id, action: 'salas', diff: { sala_ids: b.sala_ids } });
  return (await areas(db)).itens.find((x) => x.id === id);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [w] } = await db.query(`SELECT id, active FROM waiting_areas WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Sala de espera');
  if (!w.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE rooms SET waiting_area_id = NULL WHERE waiting_area_id = $1`, [id]);
  await db.query(`UPDATE waiting_areas SET active = false, updated_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'waiting_area', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT w.id, w.name, w.capacity, w.seats_per_patient, w.block_minutes, ${FAIXA('w', 'a.start_at')} AS faixa, count(*)::int AS n
       FROM waiting_areas w JOIN rooms r ON r.waiting_area_id = w.id JOIN appointments a ON a.room_id = r.id AND a.status IN ${ATIVOS}
      WHERE w.active AND (a.start_at AT TIME ZONE $2)::date = $1::date
      GROUP BY w.id, faixa ORDER BY w.name, faixa LIMIT 1000`, [dia, ctx.timezone]);
  const mapa = new Map<string, any>();
  for (const r of rows) {
    const a = mapa.get(r.id) ?? { id: r.id, nome: r.name, capacidade: r.capacity, lugares_por_paciente: r.seats_per_patient, faixa_minutos: r.block_minutes, faixas: [] as any[] };
    const ocupados = r.n * r.seats_per_patient;
    a.faixas.push({ inicio: r.faixa, pacientes: r.n, lugares_ocupados: ocupados, ocupacao: Math.round((ocupados / r.capacity) * 100),
      situacao: (r.n + 1) * r.seats_per_patient > r.capacity ? 'lotada' : ocupados * 100 >= r.capacity * 75 ? 'cheia' : 'livre' });
    mapa.set(r.id, a);
  }
  const lista = [...mapa.values()].map((a) => ({ ...a, pico: Math.max(...a.faixas.map((f: any) => f.ocupacao)), faixas_lotadas: a.faixas.filter((f: any) => f.situacao === 'lotada').length }));
  return { data: dia, resumo: { salas: lista.length, faixas_lotadas: lista.reduce((s, a) => s + a.faixas_lotadas, 0) }, itens: lista };
}
