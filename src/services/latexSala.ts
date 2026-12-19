/**
 * Alergia a látex na agenda (ADR-227).
 *  - Usa a alergia ativa do prontuário (patient_allergies, categoria latex).
 *  - Nas salas de um paciente por vez (consultório, sala de exame) e na sala cirúrgica, o paciente alérgico é o primeiro
 *    atendimento ativo da sala no dia (LATEX_EXIGE_PRIMEIRO_HORARIO): a sala ainda não teve látex no ar nem nas superfícies.
 *  - Antes dele, a sala não recebe outro paciente no mesmo dia (SALA_RESERVADA_LATEX).
 *  - Alergia a látex e precaução de contato (ADR-215) ao mesmo tempo: em consultório e sala de exame, só numa sala de
 *    isolamento, onde a precaução não pede o último horário (LATEX_PRECAUCAO_EXIGE_ISOLAMENTO). Sem sala de isolamento,
 *    a recepção marca com a equipe.
 *  - A busca de horários aplica as mesmas regras (CONDICAO_BUSCA, no filtroBusca); o painel do dia mostra os pacientes e a ordem da sala.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';

const SALAS = `('consultorio','sala_exame','sala_cirurgica')`;
const INDIVIDUAIS = `('consultorio','sala_exame')`;
const PRECAUCAO = `('contato','goticulas','aerossois')`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;
const LATEX = (col: string) => `EXISTS (SELECT 1 FROM patient_allergies l WHERE l.patient_id = ${col} AND l.category = 'latex' AND l.status = 'ativa')`;

export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Na marcação (criarAgendamento, antes da precaução). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; roomId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [s] } = await db.query(
    `SELECT r.kind::text IN ${SALAS} AS vale, r.kind::text IN ${INDIVIDUAIS} AS individual,
            EXISTS (SELECT 1 FROM isolation_rooms i WHERE i.room_id = r.id AND i.active) AS isolamento,
            ${LATEX('$2::uuid')} AS latex,
            EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = $2 AND x.ended_at IS NULL AND x.kind IN ${PRECAUCAO}) AS precaucao
       FROM rooms r WHERE r.id = $1`, [a.roomId, a.patientId]);
  if (!s?.vale) return;
  const dia = `(a.start_at AT TIME ZONE $3)::date = ($2::timestamptz AT TIME ZONE $3)::date`;
  if (s.latex) {
    if (s.precaucao && s.individual && !s.isolamento)
      throw new AppError(422, 'LATEX_PRECAUCAO_EXIGE_ISOLAMENTO',
        'Alergia a látex e precaução de contato: marque numa sala de isolamento, no primeiro horário do dia (sem sala de isolamento, combine com a equipe)');
    const { rows: [antes] } = await db.query(
      `SELECT a.start_at FROM appointments a WHERE a.room_id = $1 AND ${dia} AND a.start_at < $2 AND a.status IN ${ATIVOS}
          AND a.id IS DISTINCT FROM $4 AND a.patient_id <> $5 ORDER BY a.start_at LIMIT 1`,
      [a.roomId, a.start, ctx.timezone, a.ignoreId ?? null, a.patientId]);
    if (antes) throw new AppError(422, 'LATEX_EXIGE_PRIMEIRO_HORARIO',
      'Paciente com alergia a látex: marque no primeiro horário da sala no dia', { primeiro_na_sala: antes.start_at });
  }
  const { rows: [depois] } = await db.query(
    `SELECT a.start_at FROM appointments a WHERE a.room_id = $1 AND ${dia} AND a.start_at > $2 AND a.status IN ('agendado','confirmado','em_atendimento')
        AND a.id IS DISTINCT FROM $4 AND a.patient_id <> $5 AND ${LATEX('a.patient_id')} ORDER BY a.start_at LIMIT 1`,
    [a.roomId, a.start, ctx.timezone, a.ignoreId ?? null, a.patientId]);
  if (depois) throw new AppError(409, 'SALA_RESERVADA_LATEX',
    'A sala abre o dia com um paciente alérgico a látex: escolha um horário depois dele ou outra sala', { latex_as: depois.start_at });
}

/** Condição da busca de horários, para o filtro único (filtroBusca). Usa c(room_id, start_at), r, $3 (paciente ou nulo) e $4 (fuso). */
const PAC_LATEX = `($3::uuid IS NOT NULL AND ${LATEX('$3::uuid')})`;
export const CONDICAO_BUSCA = `(r.kind::text IN ${SALAS}
   AND ((${PAC_LATEX} AND r.kind::text IN ${INDIVIDUAIS}
           AND EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = $3 AND x.ended_at IS NULL AND x.kind IN ${PRECAUCAO})
           AND NOT EXISTS (SELECT 1 FROM isolation_rooms ir WHERE ir.room_id = c.room_id AND ir.active))
     OR (${PAC_LATEX} AND EXISTS (SELECT 1 FROM appointments a WHERE a.room_id = c.room_id AND a.start_at < c.start_at
           AND (a.start_at AT TIME ZONE $4)::date = (c.start_at AT TIME ZONE $4)::date
           AND a.status IN ${ATIVOS} AND a.patient_id IS DISTINCT FROM $3))
     OR EXISTS (SELECT 1 FROM appointments a WHERE a.room_id = c.room_id AND a.start_at > c.start_at
           AND (a.start_at AT TIME ZONE $4)::date = (c.start_at AT TIME ZONE $4)::date
           AND a.status IN ('agendado','confirmado','em_atendimento') AND a.patient_id IS DISTINCT FROM $3 AND ${LATEX('a.patient_id')})))`;

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, a.status::text AS status, a.room_id, r.name AS sala, r.kind::text AS tipo_sala,
            p.name, p.medical_record, pr.name AS procedimento,
            (SELECT string_agg(l.substance || ' (' || l.severity || ')', ', ') FROM patient_allergies l
              WHERE l.patient_id = a.patient_id AND l.category = 'latex' AND l.status = 'ativa') AS alergia,
            EXISTS (SELECT 1 FROM patient_precautions x WHERE x.patient_id = a.patient_id AND x.ended_at IS NULL AND x.kind IN ${PRECAUCAO}) AS precaucao,
            EXISTS (SELECT 1 FROM isolation_rooms i WHERE i.room_id = a.room_id AND i.active) AS isolamento,
            (SELECT count(*)::int FROM appointments b WHERE b.room_id = a.room_id AND b.id <> a.id AND b.start_at < a.start_at
                AND (b.start_at AT TIME ZONE $2)::date = $1::date AND b.status IN ${ATIVOS}) AS antes
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ${ATIVOS} AND r.kind::text IN ${SALAS} AND ${LATEX('a.patient_id')}
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, fim: r.end_at, status: r.status,
    paciente: { nome: r.name, prontuario: r.medical_record }, procedimento: r.procedimento, alergia: r.alergia,
    precaucao: r.precaucao, sala: { id: r.room_id, nome: r.sala, tipo: r.tipo_sala, isolamento: r.isolamento }, atendimentos_antes_na_sala: r.antes,
    situacao: r.antes > 0 ? 'conflito' : r.precaucao && !r.isolamento && r.tipo_sala !== 'sala_cirurgica' ? 'precaucao_fora_do_isolamento' : 'primeiro_horario' }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, primeiro_horario: conta('primeiro_horario'), conflitos: conta('conflito'),
    precaucao_fora_do_isolamento: conta('precaucao_fora_do_isolamento') }, itens };
}
