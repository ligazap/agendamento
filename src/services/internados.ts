/**
 * Quem está internado agora (ADR-734 a 736): leito ocupado, paciente vivo, com o começo da internação.
 * Troca de leito em menos de 4 horas é a mesma internação, como em ADR-733.
 */
import type { Db } from '../db.js';
import { AppError } from '../lib/errors.js';
import { REGRAS } from './reinternacao.js';

/** Uma linha por paciente: reservation_id, leito, unidade e `desde`. Quem usa junta `patients`. */
export const INTERNADOS = `SELECT DISTINCT ON (a.patient_id) a.patient_id, br.id AS reservation_id, a.id AS appointment_id, b.code AS leito, nullif(btrim(b.unit), '') AS unidade, b.kind::text AS tipo_leito, a.professional_id, a.procedure_id, d.desde
  FROM bed_reservations br JOIN appointments a ON a.id = br.appointment_id JOIN beds b ON b.id = br.bed_id
  CROSS JOIN LATERAL (SELECT min(g.entrada) AS desde FROM (
      SELECT e.entrada, count(*) FILTER (WHERE e.nova) OVER (ORDER BY e.entrada DESC, e.id DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS depois FROM (
        SELECT s.id, s.entrada, s.entrada > max(s.saida) OVER (ORDER BY s.entrada, s.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) + interval '${REGRAS.MESMA_H} hours' AS nova FROM (
          SELECT r.id, coalesce(min(l.created_at) FILTER (WHERE l.action = 'internacao'), lower(r.period)) AS entrada, max(l.created_at) FILTER (WHERE l.action = 'liberacao' AND l.old_status = 'ocupado') AS saida
            FROM bed_reservations r JOIN appointments x ON x.id = r.appointment_id LEFT JOIN audit_logs l ON l.entity = 'bed_reservation' AND l.entity_id = r.id::text AND l.action IN ('internacao', 'liberacao')
           WHERE x.patient_id = a.patient_id GROUP BY r.id HAVING r.status = 'ocupado' OR max(l.created_at) FILTER (WHERE l.action = 'liberacao' AND l.old_status = 'ocupado') IS NOT NULL) s) e) g
      WHERE coalesce(g.depois, 0) = 0) d
  WHERE br.status = 'ocupado' AND in_branch(b.branch_id) AND NOT EXISTS (SELECT 1 FROM patient_deaths m WHERE m.patient_id = a.patient_id AND m.revoked_at IS NULL)
  ORDER BY a.patient_id, lower(br.period) DESC`;

export type Internado = { patient_id: string; reservation_id: string; leito: string; unidade: string | null; desde: Date; professional_id: string | null };
export async function internado(db: Db, patientId: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM (${INTERNADOS}) i WHERE i.patient_id = $1`, [patientId]);
  if (!r) throw new AppError(422, 'PACIENTE_NAO_INTERNADO', 'O paciente não está internado');
  return r as Internado;
}
/** Médicos ativos, para quem decide ou encerra. */
export const medicos = async (db: Db) => (await db.query(`SELECT id, name AS nome FROM professionals WHERE kind = 'medico' AND active ORDER BY name`)).rows as { id: string; nome: string }[];
export async function exigirMedico(db: Db, id: string) {
  const { rows: [m] } = await db.query(`SELECT name FROM professionals WHERE id = $1 AND kind = 'medico' AND active`, [id]);
  if (!m) throw new AppError(422, 'MEDICO_INVALIDO', 'Escolha um médico ativo');
  return m.name as string;
}
/** Último valor liberado de um analito do paciente `p`, nos últimos `dias`. */
export const ULTIMO_EXAME = (p: string, cod: string, dias: number) => `(SELECT jsonb_build_object('valor', r.value, 'em', o.released_at) FROM lab_results r JOIN lab_analytes la ON la.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
    WHERE o.patient_id = ${p} AND o.status = 'liberado' AND la.code = '${cod}' AND r.value IS NOT NULL AND o.released_at > now() - interval '${dias} days' ORDER BY o.released_at DESC LIMIT 1)`;
