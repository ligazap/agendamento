/**
 * Prótese mamária na mamografia (ADR-258).
 *  - Configuração (admin): minutos extras da mamografia com prótese (manobra de Eklund), 5 a 40; uma ativa, só desativada.
 *    Sem ela, a regra não vale.
 *  - A equipe marca a paciente com prótese (bilateral, direita ou esquerda); uma ativa por paciente; só desativada.
 *  - Na marcação da mamografia: o mamógrafo precisa ficar livre pelos minutos extras depois do exame da paciente com
 *    prótese; e ninguém começa nesses minutos depois do exame de outra paciente com prótese. 409 PROTESE_SEM_TEMPO;
 *    a busca não oferece esses horários (filtro único da busca).
 *  - Aviso na marcação e painel do dia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADE = 'mamografia';
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const LADOS: Record<string, string> = { bilateral: 'bilateral', direita: 'mama direita', esquerda: 'mama esquerda' };

export const configSchema = z.object({ minutos_extras: z.number().int().min(5).max(40) }).strict();
export const marcarSchema = z.object({ paciente_id: z.string().uuid(), lado: z.enum(['bilateral', 'direita', 'esquerda']) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Conflito para um exame no equipamento `eq` de `ini` a `fim`, da paciente `pac` (com prótese ou não), ignorando `ign`. */
const CONFLITO = (eq: string, ini: string, fim: string, pac: string, ign: string) => `(
  ((EXISTS (SELECT 1 FROM patient_breast_implants i WHERE i.patient_id = ${pac} AND i.active)
    AND EXISTS (SELECT 1 FROM appointments a2 WHERE a2.equipment_id = ${eq} AND a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ign}
                 AND a2.start_at >= ${fim} AND a2.start_at < ${fim} + make_interval(mins => g.extra_minutes)))
   OR EXISTS (SELECT 1 FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = '${MODALIDADE}'
                JOIN patient_breast_implants i ON i.patient_id = a2.patient_id AND i.active
               WHERE a2.equipment_id = ${eq} AND a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ign}
                 AND a2.end_at <= ${ini} AND a2.end_at + make_interval(mins => g.extra_minutes) > ${ini})))`;

/** Condição da busca (filtroBusca): c.start_at, c.equipment_id, $3 paciente, $7 procedimento. */
export const CONDICAO_BUSCA = `(c.equipment_id IS NOT NULL AND EXISTS (SELECT 1 FROM breast_implant_settings g JOIN procedures px ON px.id = $7 AND px.exam_modality = '${MODALIDADE}'
   WHERE g.active AND ${CONFLITO('c.equipment_id', 'c.start_at', '(c.start_at + make_interval(mins => px.duration_minutes + px.turnover_minutes))', '$3::uuid', 'NULL::uuid')}))`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, extra_minutes FROM breast_implant_settings WHERE active LIMIT 1`);
  return c as { id: string; extra_minutes: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM breast_implant_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, minutos_extras: c.extra_minutes, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO breast_implant_settings (tenant_id, extra_minutes, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.minutos_extras, ator(ctx)]);
  await audit(db, ctx, { entity: 'breast_implant_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM breast_implant_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da prótese mamária');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE breast_implant_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'breast_implant_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function pacientes(db: Db) {
  const { rows } = await db.query(
    `SELECT i.*, p.name, p.medical_record FROM patient_breast_implants i JOIN patients p ON p.id = i.patient_id WHERE i.active ORDER BY p.name LIMIT 300`);
  return { itens: rows.map((i: any) => ({ id: i.id, paciente: { id: i.patient_id, nome: i.name, prontuario: i.medical_record }, lado: i.side,
    criado: { em: i.created_at, por: i.created_by } })) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM patient_breast_implants WHERE patient_id = $1 AND active`, [b.paciente_id]);
  if (dup) throw new AppError(409, 'PROTESE_EXISTENTE', 'A paciente já está marcada com prótese mamária', { id: dup.id });
  const { rows: [i] } = await db.query(`INSERT INTO patient_breast_implants (tenant_id, patient_id, side, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.lado, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_breast_implant', entityId: i.id, action: 'criacao', diff: b });
  return { id: i.id as string, ...b, ativo: true };
}

export async function desmarcar(db: Db, ctx: Ctx, id: string) {
  const { rows: [i] } = await db.query(`SELECT id, active FROM patient_breast_implants WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw notFound('Prótese mamária');
  if (!i.active) return { id, ativo: false, ja_desmarcado: true };
  await db.query(`UPDATE patient_breast_implants SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_breast_implant', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { patientId: string; procedureId: string; equipmentId: string | null; start: Date; end: Date; ignoreId?: string | null }) {
  if (!a.equipmentId) return;
  const { rows: [r] } = await db.query(
    `SELECT g.extra_minutes FROM breast_implant_settings g JOIN procedures px ON px.id = $2 AND px.exam_modality = '${MODALIDADE}'
      WHERE g.active AND ${CONFLITO('$1::uuid', '$3::timestamptz', '$4::timestamptz', '$5::uuid', '$6::uuid')}`,
    [a.equipmentId, a.procedureId, a.start, a.end, a.patientId, a.ignoreId ?? null]);
  if (r) throw new AppError(409, 'PROTESE_SEM_TEMPO', `Mamografia com prótese mamária precisa de ${r.extra_minutes} min a mais livres no mamógrafo: escolha outro horário`,
    { minutos_extras: r.extra_minutes });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null }) {
  if (a.modalidade !== MODALIDADE) return null;
  const cfg = await config(db);
  if (!cfg) return null;
  const { rows: [i] } = await db.query(`SELECT side FROM patient_breast_implants WHERE patient_id = $1 AND active`, [a.patientId]);
  if (!i) return null;
  return `Prótese mamária (${LADOS[i.side]}): mamografia com a manobra de Eklund; ${cfg.extra_minutes} min a mais reservados no mamógrafo.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, i.side
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = '${MODALIDADE}'
       JOIN patient_breast_implants i ON i.patient_id = a.patient_id AND i.active JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, fim: r.end_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, lado: r.side }));
  return { data: dia, minutos_extras: cfg?.extra_minutes ?? null, resumo: { mamografias: itens.length }, itens };
}
