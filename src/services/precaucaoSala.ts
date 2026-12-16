/**
 * Precaução de contato na agenda (ADR-215).
 *  - Usa a precaução ativa da CCIH (patient_precautions: contato, gotículas, aerossóis; a protetora não entra).
 *  - Fora de uma sala de isolamento, o paciente em precaução é o último atendimento ativo da sala no dia
 *    (PRECAUCAO_EXIGE_ULTIMO_HORARIO).
 *  - Depois dele, a sala só recebe outro paciente no mesmo dia com a limpeza terminal de isolamento concluída
 *    (higienização) depois do início daquele atendimento (SALA_RESERVADA_PRECAUCAO).
 *  - Vale nas salas de um paciente por vez (consultório e sala de exame). Salas coletivas (infusão com poltronas, RPA,
 *    coleta) e o centro cirúrgico têm o seu próprio fluxo; salas de isolamento (cadastro do admin; só desativado) ficam fora.
 *  - Painel do dia: os atendimentos em precaução, a sala, quem vem depois e a limpeza.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const TIPOS = `('contato','goticulas','aerossois')`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;
const INDIVIDUAIS = `('consultorio','sala_exame')`;
const TIPO_TXT: Record<string, string> = { contato: 'contato', goticulas: 'gotículas', aerossois: 'aerossóis' };

export const salaSchema = z.object({ sala_id: z.string().uuid() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function salas(db: Db) {
  const { rows } = await db.query(
    `SELECT i.*, r.name, r.floor, r.kind::text AS tipo FROM isolation_rooms i JOIN rooms r ON r.id = i.room_id
      ORDER BY i.active DESC, r.name, i.created_at DESC LIMIT 200`);
  const { rows: todas } = await db.query(`SELECT id, name, kind::text AS tipo FROM rooms WHERE active ORDER BY name LIMIT 300`);
  return { salas: todas.map((r: any) => ({ id: r.id, nome: r.name, tipo: r.tipo })),
    itens: rows.map((i: any) => ({ id: i.id, ativa: i.active, sala: { id: i.room_id, nome: i.name, andar: i.floor, tipo: i.tipo },
      criada: { em: i.created_at, por: i.created_by }, desativada: i.deactivated_at ? { em: i.deactivated_at, por: i.deactivated_by } : null })) };
}

export async function criarSala(db: Db, ctx: Ctx, b: z.infer<typeof salaSchema>) {
  const { rows: [r] } = await db.query(`SELECT id, name FROM rooms WHERE id = $1 AND active`, [b.sala_id]);
  if (!r) throw notFound('Sala');
  const { rows: [dup] } = await db.query(`SELECT id FROM isolation_rooms WHERE room_id = $1 AND active`, [r.id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', `${r.name} já é sala de isolamento`, { id: dup.id });
  const { rows: [i] } = await db.query(`INSERT INTO isolation_rooms (tenant_id, room_id, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'isolation_room', entityId: i.id, action: 'criacao', diff: { sala: r.name } });
  return { id: i.id as string, sala: r.name, ativa: true };
}

export async function desativarSala(db: Db, ctx: Ctx, id: string) {
  const { rows: [i] } = await db.query(`SELECT id, active FROM isolation_rooms WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw notFound('Sala de isolamento');
  if (!i.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE isolation_rooms SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'isolation_room', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (criarAgendamento): a ordem da sala no dia com paciente em precaução. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; roomId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [s] } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM isolation_rooms WHERE room_id = $1 AND active)
              OR (SELECT kind::text FROM rooms WHERE id = $1) NOT IN ${INDIVIDUAIS} AS isolamento,
            (SELECT string_agg(kind, ',' ORDER BY kind) FROM patient_precautions WHERE patient_id = $2 AND ended_at IS NULL AND kind IN ${TIPOS}) AS tipos`,
    [a.roomId, a.patientId]);
  if (s.isolamento) return;
  const dia = `(a.start_at AT TIME ZONE $3)::date = ($2::timestamptz AT TIME ZONE $3)::date`;
  if (s.tipos) {
    const { rows: [depois] } = await db.query(
      `SELECT a.start_at FROM appointments a WHERE a.room_id = $1 AND ${dia} AND a.start_at > $2 AND a.status IN ('agendado','confirmado','em_atendimento')
          AND a.id IS DISTINCT FROM $4 AND a.patient_id <> $5 ORDER BY a.start_at LIMIT 1`,
      [a.roomId, a.start, ctx.timezone, a.ignoreId ?? null, a.patientId]);
    if (depois) throw new AppError(422, 'PRECAUCAO_EXIGE_ULTIMO_HORARIO',
      `Paciente em precaução de ${s.tipos.split(',').map((t: string) => TIPO_TXT[t]).join(', ')}: fora da sala de isolamento, marque no último horário da sala no dia`,
      { proximo_na_sala: depois.start_at });
  }
  const { rows: [antes] } = await db.query(
    `SELECT a.start_at FROM appointments a
      WHERE a.room_id = $1 AND ${dia} AND a.start_at < $2 AND a.status IN ${ATIVOS} AND a.id IS DISTINCT FROM $4 AND a.patient_id <> $5
        AND EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = a.patient_id AND x.ended_at IS NULL AND x.kind IN ${TIPOS})
        AND NOT EXISTS (SELECT 1 FROM cleaning_tasks t WHERE t.room_id = a.room_id AND t.kind = 'terminal' AND t.isolation
                          AND t.status = 'concluida' AND t.finished_at >= a.start_at)
      ORDER BY a.start_at DESC LIMIT 1`,
    [a.roomId, a.start, ctx.timezone, a.ignoreId ?? null, a.patientId]);
  if (antes) throw new AppError(409, 'SALA_RESERVADA_PRECAUCAO',
    'Antes deste horário a sala recebe um paciente em precaução: só depois da limpeza terminal de isolamento concluída', { precaucao_as: antes.start_at });
}

/**
 * Busca de horários sem conflito de precaução (ADR-217): tira da lista os horários que `verificar` recusaria na marcação.
 *  - Com paciente: se ele está em precaução, some o horário com outro atendimento ativo depois na sala, no mesmo dia.
 *  - Com ou sem paciente: some o horário depois de um atendimento em precaução no mesmo dia e na mesma sala, sem a
 *    limpeza terminal de isolamento concluída.
 *  - Uma consulta só para a lista inteira; salas coletivas e de isolamento ficam como estão.
 */
export async function filtrar<T extends { room_id: string; start_at: Date }>(db: Db, ctx: Ctx, patientId: string | null, slots: T[]): Promise<T[]> {
  if (!slots.length) return slots;
  const { rows } = await db.query(
    `WITH c AS (SELECT * FROM unnest($1::uuid[], $2::timestamptz[]) WITH ORDINALITY AS c(room_id, start_at, i)),
          pac AS (SELECT $3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM patient_precautions WHERE patient_id = $3 AND ended_at IS NULL AND kind IN ${TIPOS}) AS em)
     SELECT c.i FROM c JOIN rooms r ON r.id = c.room_id CROSS JOIN pac
      WHERE r.kind::text IN ${INDIVIDUAIS} AND NOT EXISTS (SELECT 1 FROM isolation_rooms ir WHERE ir.room_id = c.room_id AND ir.active)
        AND ((pac.em AND EXISTS (SELECT 1 FROM appointments a WHERE a.room_id = c.room_id AND a.start_at > c.start_at
                 AND (a.start_at AT TIME ZONE $4)::date = (c.start_at AT TIME ZONE $4)::date
                 AND a.status IN ('agendado','confirmado','em_atendimento') AND a.patient_id IS DISTINCT FROM $3))
          OR EXISTS (SELECT 1 FROM appointments a WHERE a.room_id = c.room_id AND a.start_at < c.start_at
                 AND (a.start_at AT TIME ZONE $4)::date = (c.start_at AT TIME ZONE $4)::date
                 AND a.status IN ${ATIVOS} AND a.patient_id IS DISTINCT FROM $3
                 AND EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = a.patient_id AND x.ended_at IS NULL AND x.kind IN ${TIPOS})
                 AND NOT EXISTS (SELECT 1 FROM cleaning_tasks t WHERE t.room_id = a.room_id AND t.kind = 'terminal' AND t.isolation
                                   AND t.status = 'concluida' AND t.finished_at >= a.start_at)))`,
    [slots.map((s) => s.room_id), slots.map((s) => s.start_at), patientId, ctx.timezone]);
  if (!rows.length) return slots;
  const fora = new Set(rows.map((r: any) => Number(r.i) - 1));
  return slots.filter((_, i) => !fora.has(i));
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, a.status, a.room_id, r.name AS sala, p.name, p.medical_record, pr.name AS procedimento,
            (SELECT string_agg(kind, ',' ORDER BY kind) FROM patient_precautions x WHERE x.patient_id = a.patient_id AND x.ended_at IS NULL AND x.kind IN ${TIPOS}) AS tipos,
            EXISTS (SELECT 1 FROM isolation_rooms i WHERE i.room_id = a.room_id AND i.active) AS isolamento,
            (SELECT count(*)::int FROM appointments b WHERE b.room_id = a.room_id AND b.id <> a.id AND b.start_at > a.start_at
                AND (b.start_at AT TIME ZONE $2)::date = $1::date AND b.status IN ('agendado','confirmado','em_atendimento')) AS depois,
            (SELECT t.status || '|' || coalesce(t.finished_at::text, '') FROM cleaning_tasks t WHERE t.room_id = a.room_id AND t.kind = 'terminal' AND t.isolation
                AND (t.status IN ('pendente','em_andamento') OR (t.status = 'concluida' AND t.finished_at >= a.start_at))
              ORDER BY t.requested_at DESC LIMIT 1) AS limpeza
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ${ATIVOS} AND r.kind::text IN ${INDIVIDUAIS}
        AND EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = a.patient_id AND x.ended_at IS NULL AND x.kind IN ${TIPOS})
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => {
    const [lst, fim] = r.limpeza ? String(r.limpeza).split('|') : [null, null];
    return { id: r.id, protocolo: r.protocol, inicio: r.start_at, fim: r.end_at, status: r.status,
      paciente: { nome: r.name, prontuario: r.medical_record }, procedimento: r.procedimento,
      precaucoes: String(r.tipos).split(','), sala: { id: r.room_id, nome: r.sala, isolamento: r.isolamento },
      atendimentos_depois_na_sala: r.depois, limpeza: lst ? { situacao: lst, concluida_em: fim || null } : null,
      situacao: r.isolamento ? 'sala_isolamento' : lst === 'concluida' ? 'sala_liberada' : r.depois > 0 ? 'conflito' : 'aguardando_limpeza' };
  });
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, conflitos: conta('conflito'), aguardando_limpeza: conta('aguardando_limpeza'),
    salas_liberadas: conta('sala_liberada'), em_isolamento: conta('sala_isolamento') }, itens };
}
