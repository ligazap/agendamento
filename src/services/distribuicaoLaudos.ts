/**
 * Distribuição de laudos (ADR-273).
 *  - O admin cadastra as modalidades que cada radiologista (médico) lauda; só desativadas.
 *  - Distribuir: cada exame realizado com laudo pendente e sem atribuição vai para o radiologista da modalidade com a
 *    menor carga aberta (atribuídos ainda não liberados); os urgentes primeiro. Atribuição manual ou reatribuição com
 *    o motivo; só radiologista da modalidade (422 SEM_COMPETENCIA). Histórico só inserção; vale a mais recente.
 *  - No início do laudo, sem médico informado, vale o atribuído; outro médico → 409 LAUDO_ATRIBUIDO_A_OUTRO.
 *  - Painel: carga por radiologista e os exames sem atribuição por modalidade.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADES = ['pet_ct', 'tomografia', 'ressonancia', 'ultrassom', 'mamografia', 'outros'] as const;

export const competenciaSchema = z.object({ profissional_id: z.string().uuid(), modalidade: z.enum(MODALIDADES) }).strict();
export const atribuirSchema = z.object({ profissional_id: z.string().uuid(), motivo: z.string().trim().min(5).max(300).optional() }).strict();

const MOD = (pr: string) => `(CASE WHEN ${pr}.exam_modality = ANY('{pet_ct,tomografia,ressonancia,ultrassom,mamografia}') THEN ${pr}.exam_modality ELSE 'outros' END)`;
/** Atribuição vigente do agendamento `a`. */
export const ATUAL = (a: string) => `(SELECT x.professional_id FROM report_assignments x WHERE x.appointment_id = ${a} ORDER BY x.assigned_at DESC, x.id DESC LIMIT 1)`;
/** Exames realizados com laudo aberto (sem laudo ou em laudo), dos últimos 180 dias. */
const ABERTOS = `a.type = 'exame' AND a.status = 'realizado' AND coalesce(pr.exam_modality, '') <> 'radioterapia' AND a.start_at > now() - interval '180 days'
   AND NOT EXISTS (SELECT 1 FROM exam_reports r WHERE r.appointment_id = a.id AND r.status <> 'em_laudo')`;

export async function competencias(db: Db) {
  const { rows } = await db.query(
    `SELECT c.*, p.name FROM radiologist_competencies c JOIN professionals p ON p.id = c.professional_id WHERE c.active ORDER BY p.name, c.modality`);
  const { rows: meds } = await db.query(`SELECT id, name FROM professionals WHERE kind = 'medico' AND active ORDER BY name LIMIT 300`);
  return { itens: rows.map((c: any) => ({ id: c.id, profissional: { id: c.professional_id, nome: c.name }, modalidade: c.modality, criada: { em: c.created_at, por: c.created_by } })),
    medicos: meds.map((m: any) => ({ id: m.id, nome: m.name })) };
}

export async function criarCompetencia(db: Db, ctx: Ctx, b: z.infer<typeof competenciaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND kind = 'medico'`, [b.profissional_id]);
  if (!p) throw notFound('Médico');
  const { rows: [dup] } = await db.query(`SELECT id FROM radiologist_competencies WHERE professional_id = $1 AND modality = $2 AND active`, [b.profissional_id, b.modalidade]);
  if (dup) throw new AppError(409, 'COMPETENCIA_EXISTENTE', 'O médico já lauda essa modalidade', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO radiologist_competencies (tenant_id, professional_id, modality, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.profissional_id, b.modalidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiologist_competency', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarCompetencia(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM radiologist_competencies WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Competência');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE radiologist_competencies SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiologist_competency', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Carga aberta por radiologista: exames atribuídos (vigente) com laudo ainda aberto. */
async function cargas(db: Db) {
  const { rows } = await db.query(
    `SELECT ${ATUAL('a.id')} AS prof, count(*)::int AS n FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ${ABERTOS} AND ${ATUAL('a.id')} IS NOT NULL GROUP BY 1`);
  return new Map<string, number>(rows.map((r: any) => [r.prof, r.n]));
}

export async function distribuir(db: Db, ctx: Ctx) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('distribuicao_laudos:' || $1))`, [ctx.tenantId]);
  const { rows: fila } = await db.query(
    `SELECT a.id, ${MOD('pr')} AS modalidade FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ${ABERTOS} AND ${ATUAL('a.id')} IS NULL
      ORDER BY EXISTS (SELECT 1 FROM report_urgencies u WHERE u.appointment_id = a.id AND u.active) DESC, a.start_at LIMIT 500`);
  const { rows: comp } = await db.query(
    `SELECT c.modality, c.professional_id, p.name FROM radiologist_competencies c JOIN professionals p ON p.id = c.professional_id AND p.active WHERE c.active ORDER BY p.name`);
  const carga = await cargas(db);
  const atribuidos: { agendamento_id: string; profissional_id: string }[] = [];
  let sem = 0;
  for (const x of fila) {
    const cands = comp.filter((c: any) => c.modality === x.modalidade);
    if (!cands.length) { sem++; continue; }
    const esc = cands.reduce((m: any, c: any) => ((carga.get(c.professional_id) ?? 0) < (carga.get(m.professional_id) ?? 0) ? c : m), cands[0]);
    await db.query(`INSERT INTO report_assignments (tenant_id, appointment_id, professional_id, automatic, assigned_by) VALUES ($1,$2,$3,true,$4)`,
      [ctx.tenantId, x.id, esc.professional_id, ator(ctx)]);
    carga.set(esc.professional_id, (carga.get(esc.professional_id) ?? 0) + 1);
    atribuidos.push({ agendamento_id: x.id, profissional_id: esc.professional_id });
  }
  if (atribuidos.length) await audit(db, ctx, { entity: 'report_assignment', entityId: ctx.tenantId, action: 'distribuicao', diff: { atribuidos: atribuidos.length, sem_radiologista: sem } });
  return { atribuidos, sem_radiologista: sem };
}

export async function atribuir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof atribuirSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, ${MOD('pr')} AS modalidade, (${ABERTOS}) AS aberto, ${ATUAL('a.id')} AS atual
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Exame');
  if (!a.aberto) throw new AppError(422, 'LAUDO_NAO_ABERTO', 'Só o exame realizado com o laudo aberto é atribuído');
  const { rows: [c] } = await db.query(`SELECT 1 FROM radiologist_competencies WHERE professional_id = $1 AND modality = $2 AND active`, [b.profissional_id, a.modalidade]);
  if (!c) throw new AppError(422, 'SEM_COMPETENCIA', `O médico não lauda ${a.modalidade}: cadastre a competência antes`);
  if (a.atual === b.profissional_id) return { agendamento_id: appointmentId, profissional_id: b.profissional_id, ja_atribuido: true };
  if (a.atual && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Reatribuição: informe o motivo');
  const { rows: [r] } = await db.query(
    `INSERT INTO report_assignments (tenant_id, appointment_id, professional_id, reason, assigned_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.profissional_id, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_assignment', entityId: r.id, action: a.atual ? 'reatribuicao' : 'atribuicao', reason: b.motivo,
    diff: { agendamento: appointmentId, de: a.atual, para: b.profissional_id } });
  return { agendamento_id: appointmentId, profissional_id: b.profissional_id, anterior: a.atual };
}

/** Radiologista atribuído do agendamento `a` (para a fila de laudos). */
export const ATRIBUIDO = (a: string) => `(SELECT jsonb_build_object('id', p.id, 'nome', p.name) FROM professionals p WHERE p.id = ${ATUAL(a)})`;

/** No início do laudo (laudos.ts): o médico atribuído, ou erro se outro. */
export async function laudadorNoInicio(db: Db, appointmentId: string, informado?: string) {
  const { rows: [r] } = await db.query(`SELECT ${ATUAL('$1::uuid')} AS atual, (SELECT name FROM professionals WHERE id = ${ATUAL('$1::uuid')}) AS nome`, [appointmentId]);
  if (!r?.atual) return informado;
  if (informado && informado !== r.atual) throw new AppError(409, 'LAUDO_ATRIBUIDO_A_OUTRO', `O laudo está atribuído a ${r.nome}: reatribua antes`);
  return r.atual as string;
}

export async function painel(db: Db) {
  const { rows: por } = await db.query(
    `SELECT p.id, p.name,
            (SELECT array_agg(c.modality ORDER BY c.modality) FROM radiologist_competencies c WHERE c.professional_id = p.id AND c.active) AS modalidades,
            (SELECT count(*)::int FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE ${ABERTOS} AND ${ATUAL('a.id')} = p.id
                AND NOT EXISTS (SELECT 1 FROM exam_reports r WHERE r.appointment_id = a.id)) AS pendentes,
            (SELECT count(*)::int FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE ${ABERTOS} AND ${ATUAL('a.id')} = p.id
                AND EXISTS (SELECT 1 FROM exam_reports r WHERE r.appointment_id = a.id)) AS em_laudo,
            (SELECT count(*)::int FROM exam_reports r WHERE r.reporting_professional_id = p.id AND r.released_at > now() - interval '7 days') AS liberados_7d
       FROM professionals p WHERE EXISTS (SELECT 1 FROM radiologist_competencies c WHERE c.professional_id = p.id AND c.active) ORDER BY p.name`);
  const { rows: sem } = await db.query(
    `SELECT ${MOD('pr')} AS modalidade, count(*)::int AS n FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id
      WHERE ${ABERTOS} AND ${ATUAL('a.id')} IS NULL GROUP BY 1 ORDER BY 1`);
  const { rows: fila } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, pr.name AS exame, ${MOD('pr')} AS modalidade, p.name AS paciente, ${ATUAL('a.id')} AS prof,
            (SELECT name FROM professionals WHERE id = ${ATUAL('a.id')}) AS laudador,
            EXISTS (SELECT 1 FROM report_urgencies u WHERE u.appointment_id = a.id AND u.active) AS urgente
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE ${ABERTOS} ORDER BY urgente DESC, a.start_at LIMIT 300`);
  return {
    resumo: { radiologistas: por.length, sem_atribuicao: sem.reduce((n: number, s: any) => n + s.n, 0) },
    radiologistas: por.map((r: any) => ({ id: r.id, nome: r.name, modalidades: r.modalidades ?? [], pendentes: r.pendentes, em_laudo: r.em_laudo, liberados_7d: r.liberados_7d })),
    sem_atribuicao: sem.map((s: any) => ({ modalidade: s.modalidade, exames: s.n })),
    fila: fila.map((f: any) => ({ id: f.id, protocolo: f.protocol, inicio: f.start_at, exame: f.exame, modalidade: f.modalidade, paciente: f.paciente,
      laudador: f.prof ? { id: f.prof, nome: f.laudador } : null, urgente: f.urgente })),
  };
}
