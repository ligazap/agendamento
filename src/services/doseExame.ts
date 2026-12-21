/**
 * Dose do exame e nível de referência (ADR-280).
 *  - O admin define, por procedimento, o nível de referência de dose (DRL) de uma métrica: CTDIvol (mGy), DLP
 *    (mGy·cm), DAP (Gy·cm²), dose glandular média (mGy) ou atividade administrada (MBq). Um ativo por procedimento e
 *    métrica; só desativado.
 *  - A equipe registra a dose de cada métrica do exame em atendimento ou realizado; acima do nível exige a
 *    justificativa (422 JUSTIFICATIVA_OBRIGATORIA). Uma por métrica e exame; só inserção.
 *  - Painel do período: por procedimento e métrica, os exames, a mediana, o percentil 75 e o percentual acima do
 *    nível, e os exames acima com a justificativa.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const METRICAS: Record<string, string> = { ctdi_vol: 'CTDIvol (mGy)', dlp: 'DLP (mGy·cm)', dap: 'DAP (Gy·cm²)', agd: 'Dose glandular média (mGy)', atividade: 'Atividade (MBq)' };
const metrica = z.enum(['ctdi_vol', 'dlp', 'dap', 'agd', 'atividade']);

export const nivelSchema = z.object({ procedimento_id: z.string().uuid(), metrica, valor: z.number().positive().max(99999999) }).strict();
export const doseSchema = z.object({ metrica, valor: z.number().positive().max(99999999), justificativa: z.string().trim().min(5).max(500).optional() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90) }).strict();

export async function niveis(db: Db) {
  const { rows } = await db.query(
    `SELECT n.*, n.reference_value::float AS ref, pr.code, pr.name FROM dose_reference_levels n JOIN procedures pr ON pr.id = n.procedure_id
      ORDER BY n.active DESC, pr.name, n.metric LIMIT 300`);
  const { rows: ps } = await db.query(
    `SELECT id, code, name, exam_modality FROM procedures WHERE active AND appointment_type = 'exame'
        AND exam_modality IN ('tomografia','pet_ct','mamografia','outros') ORDER BY name LIMIT 300`);
  return {
    itens: rows.map((n: any) => ({ id: n.id, ativo: n.active, procedimento: { id: n.procedure_id, codigo: n.code, nome: n.name }, metrica: n.metric,
      metrica_nome: METRICAS[n.metric], valor: n.ref, criado: { em: n.created_at, por: n.created_by } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality })),
  };
}

export async function criarNivel(db: Db, ctx: Ctx, b: z.infer<typeof nivelSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM dose_reference_levels WHERE procedure_id = $1 AND metric = $2 AND active`, [b.procedimento_id, b.metrica]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'O procedimento já tem o nível dessa métrica: desative-o antes', { id: dup.id });
  const { rows: [n] } = await db.query(
    `INSERT INTO dose_reference_levels (tenant_id, procedure_id, metric, reference_value, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.metrica, b.valor, ator(ctx)]);
  await audit(db, ctx, { entity: 'dose_reference_level', entityId: n.id, action: 'criacao', diff: b });
  return { id: n.id as string, ...b, ativo: true };
}

export async function desativarNivel(db: Db, ctx: Ctx, id: string) {
  const { rows: [n] } = await db.query(`SELECT id, active FROM dose_reference_levels WHERE id = $1 FOR UPDATE`, [id]);
  if (!n) throw notFound('Nível de referência');
  if (!n.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE dose_reference_levels SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'dose_reference_level', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof doseSchema>) {
  const { rows: [a] } = await db.query(`SELECT type::text AS tipo, status::text AS status, procedure_id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.tipo !== 'exame' || !['em_atendimento', 'realizado'].includes(a.status))
    throw new AppError(422, 'EXAME_NAO_ATENDIDO', 'A dose é registrada no exame em atendimento ou realizado');
  const { rows: [dup] } = await db.query(`SELECT id FROM exam_doses WHERE appointment_id = $1 AND metric = $2`, [appointmentId, b.metrica]);
  if (dup) throw new AppError(409, 'DOSE_JA_REGISTRADA', 'A dose dessa métrica já foi registrada no exame', { id: dup.id });
  const { rows: [n] } = await db.query(`SELECT reference_value::float AS ref FROM dose_reference_levels WHERE procedure_id = $1 AND metric = $2 AND active`, [a.procedure_id, b.metrica]);
  const acima = !!n && b.valor > n.ref;
  if (acima && !b.justificativa) throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA',
    `Dose acima do nível de referência (${b.valor} > ${n.ref} ${METRICAS[b.metrica]}): justifique (paciente obeso, protocolo estendido, repetição…)`, { referencia: n.ref });
  const { rows: [d] } = await db.query(
    `INSERT INTO exam_doses (tenant_id, appointment_id, metric, value, reference_value, above_reference, justification, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, appointmentId, b.metrica, b.valor, n?.ref ?? null, acima, acima ? b.justificativa : (b.justificativa ?? null), ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_dose', entityId: d.id, action: 'registro', reason: acima ? b.justificativa : undefined,
    diff: { agendamento: appointmentId, ...b, referencia: n?.ref ?? null, acima } });
  return { id: d.id as string, agendamento_id: appointmentId, ...b, referencia: n?.ref ?? null, acima_da_referencia: acima };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: grupos } = await db.query(
    `SELECT pr.id, pr.code, pr.name, d.metric, count(*)::int AS exames,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY d.value)::float AS mediana, percentile_cont(0.75) WITHIN GROUP (ORDER BY d.value)::float AS p75,
            count(*) FILTER (WHERE d.above_reference)::int AS acima,
            (SELECT n.reference_value::float FROM dose_reference_levels n WHERE n.procedure_id = pr.id AND n.metric = d.metric AND n.active) AS referencia
       FROM exam_doses d JOIN appointments a ON a.id = d.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE d.recorded_at > now() - make_interval(days => $1) GROUP BY pr.id, pr.code, pr.name, d.metric ORDER BY pr.name, d.metric`, [q.dias]);
  const { rows: acima } = await db.query(
    `SELECT d.*, d.value::float AS v, d.reference_value::float AS ref, a.protocol, a.start_at, pr.name AS exame, p.name AS paciente, p.medical_record
       FROM exam_doses d JOIN appointments a ON a.id = d.appointment_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE d.above_reference AND d.recorded_at > now() - make_interval(days => $1) ORDER BY d.recorded_at DESC LIMIT 200`, [q.dias]);
  const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
  return {
    dias: q.dias,
    resumo: { registros: grupos.reduce((s: number, g: any) => s + g.exames, 0), acima: acima.length,
      medianas_acima_da_referencia: grupos.filter((g: any) => g.referencia != null && g.mediana > g.referencia).length },
    grupos: grupos.map((g: any) => ({ procedimento: { id: g.id, codigo: g.code, nome: g.name }, metrica: g.metric, metrica_nome: METRICAS[g.metric],
      exames: g.exames, mediana: r1(g.mediana), p75: r1(g.p75), referencia: g.referencia, acima: g.acima,
      percentual_acima: Math.round((g.acima / g.exames) * 1000) / 10, mediana_acima: g.referencia != null && g.mediana > g.referencia })),
    acima: acima.map((d: any) => ({ id: d.id, agendamento_id: d.appointment_id, protocolo: d.protocol, inicio: d.start_at, exame: d.exame,
      paciente: { nome: d.paciente, prontuario: d.medical_record }, metrica: d.metric, metrica_nome: METRICAS[d.metric], valor: d.v, referencia: d.ref,
      justificativa: d.justification, em: d.recorded_at, por: d.recorded_by })),
  };
}
