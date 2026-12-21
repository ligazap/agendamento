/**
 * Tatuagem recente na RM (ADR-267).
 *  - Configuração (admin): dias mínimos entre a tatuagem (ou maquiagem definitiva) e a ressonância, 7 a 90; uma ativa,
 *    só desativada. Sem ela, a regra não vale.
 *  - A equipe registra as tatuagens do paciente (tipo, região, data); várias por paciente; só desativadas.
 *  - Ressonância antes de completar os dias mínimos da tatuagem mais recente → 409 TATUAGEM_RECENTE, com a data
 *    liberada; a busca não oferece esses dias (filtro único da busca).
 *  - Tatuagem antiga: aviso na marcação (avisar o técnico; compressa fria se aquecer). Painel do dia: as RMs de
 *    pacientes com tatuagem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADE = 'ressonancia';
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS: Record<string, string> = { tatuagem: 'Tatuagem', maquiagem_definitiva: 'Maquiagem definitiva' };

export const configSchema = z.object({ dias_minimos: z.number().int().min(7).max(90) }).strict();
export const tatuagemSchema = z.object({
  paciente_id: z.string().uuid(), tipo: z.enum(['tatuagem', 'maquiagem_definitiva']), regiao: z.string().trim().min(2).max(80), data: z.string().regex(DATA),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(DATA).optional() });

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM tattoo_settings g JOIN procedures px ON px.id = $7 AND px.exam_modality = '${MODALIDADE}'
   JOIN patient_tattoos t ON t.patient_id = $3::uuid AND t.active
   WHERE g.active AND (c.start_at AT TIME ZONE $4)::date < t.done_on + g.min_days))`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, min_days FROM tattoo_settings WHERE active LIMIT 1`);
  return c as { id: string; min_days: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM tattoo_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, dias_minimos: c.min_days, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO tattoo_settings (tenant_id, min_days, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.dias_minimos, ator(ctx)]);
  await audit(db, ctx, { entity: 'tattoo_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM tattoo_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da tatuagem');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE tattoo_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'tattoo_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function pacientes(db: Db) {
  const cfg = await config(db);
  const { rows } = await db.query(
    `SELECT t.*, p.name, p.medical_record FROM patient_tattoos t JOIN patients p ON p.id = t.patient_id WHERE t.active ORDER BY t.done_on DESC LIMIT 300`);
  return { dias_minimos: cfg?.min_days ?? null, itens: rows.map((t: any) => ({ id: t.id, paciente: { id: t.patient_id, nome: t.name, prontuario: t.medical_record },
    tipo: t.kind, regiao: t.region, data: t.done_on, rm_liberada_em: cfg ? somaDias(t.done_on, cfg.min_days) : null, registrado: { em: t.created_at, por: t.created_by } })) };
}

const somaDias = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof tatuagemSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (b.data > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data da tatuagem não pode ser futura');
  const { rows: [t] } = await db.query(`INSERT INTO patient_tattoos (tenant_id, patient_id, kind, region, done_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.tipo, b.regiao, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_tattoo', entityId: t.id, action: 'criacao', diff: b });
  return { id: t.id as string, ...b, ativo: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`SELECT id, active FROM patient_tattoos WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Tatuagem');
  if (!t.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE patient_tattoos SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_tattoo', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT g.min_days, max(t.done_on)::text AS ultima, (max(t.done_on) + g.min_days)::text AS libera
       FROM tattoo_settings g JOIN procedures px ON px.id = $1 AND px.exam_modality = '${MODALIDADE}'
       JOIN patient_tattoos t ON t.patient_id = $2 AND t.active
      WHERE g.active AND ($3::timestamptz AT TIME ZONE $4)::date < t.done_on + g.min_days GROUP BY g.min_days`,
    [a.procedureId, a.patientId, a.start, ctx.timezone]);
  if (r) throw new AppError(409, 'TATUAGEM_RECENTE', `Tatuagem recente (${r.ultima}): ressonância só a partir de ${r.libera} (${r.min_days} dias)`,
    { tatuagem_em: r.ultima, liberada_em: r.libera, dias_minimos: r.min_days });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null }) {
  if (a.modalidade !== MODALIDADE) return null;
  const { rows } = await db.query(`SELECT kind, region FROM patient_tattoos WHERE patient_id = $1 AND active ORDER BY done_on DESC LIMIT 5`, [a.patientId]);
  if (!rows.length) return null;
  return `${rows.map((t: any) => `${TIPOS[t.kind]} (${t.region})`).join(', ')}: avisar o técnico; se aquecer ou arder, pare e use compressa fria.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record,
            (SELECT jsonb_agg(jsonb_build_object('tipo', t.kind, 'regiao', t.region, 'data', t.done_on) ORDER BY t.done_on DESC)
               FROM patient_tattoos t WHERE t.patient_id = a.patient_id AND t.active) AS tatuagens
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = '${MODALIDADE}' JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
        AND EXISTS (SELECT 1 FROM patient_tattoos t WHERE t.patient_id = a.patient_id AND t.active)
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, tatuagens: r.tatuagens }));
  return { data: dia, resumo: { ressonancias: itens.length }, itens };
}
