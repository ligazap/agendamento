/**
 * Filtro único da busca de horários: numa consulta só, tira os horários que a marcação recusaria por
 *  - precaução de contato na sala (ADR-215/217),
 *  - alergia a látex na sala (ADR-227),
 *  - hora-limite do jejum do preparo (ADR-225).
 * Cada módulo mantém a sua condição (CONDICAO_BUSCA) ao lado da verificação da marcação.
 */
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import * as precaucaoSala from './precaucaoSala.js';
import * as latexSala from './latexSala.js';
import * as jejumHorario from './jejumHorario.js';

export async function filtrar<T extends { room_id: string; start_at: Date }>(db: Db, ctx: Ctx, a: { patientId: string | null; preparoId: string | null }, slots: T[]): Promise<T[]> {
  if (!slots.length) return slots;
  const { rows } = await db.query(
    `WITH c AS (SELECT * FROM unnest($1::uuid[], $2::timestamptz[]) WITH ORDINALITY AS c(room_id, start_at, i))
     SELECT c.i FROM c JOIN rooms r ON r.id = c.room_id
      WHERE ${precaucaoSala.CONDICAO_BUSCA} OR ${latexSala.CONDICAO_BUSCA} OR ${jejumHorario.CONDICAO_BUSCA}`,
    [slots.map((s) => s.room_id), slots.map((s) => s.start_at), a.patientId, ctx.timezone, a.preparoId]);
  if (!rows.length) return slots;
  const fora = new Set(rows.map((r: any) => Number(r.i) - 1));
  return slots.filter((_, i) => !fora.has(i));
}
