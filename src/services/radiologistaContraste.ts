/**
 * Radiologista no contraste (ADR-269).
 *  - Configuração (admin): as modalidades (tomografia, ressonância) em que o exame com contraste (preparo com
 *    contraste) exige o radiologista na unidade; uma ativa, só desativada. Sem ela, a regra não vale.
 *  - Plantões (admin): radiologista, início e fim (até 14 h); sem sobreposição; só cancelados, e só sem exames.
 *  - Na marcação: o exame com contraste precisa caber inteiro num plantão ativo → 422 SEM_RADIOLOGISTA; a busca não
 *    oferece outros horários (filtro único da busca).
 *  - Painel do dia: os plantões com os exames e os exames com contraste sem cobertura (marcados antes da regra ou de
 *    um cancelamento).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const NOMES: Record<string, string> = { tomografia: 'tomografia', ressonancia: 'ressonância' };

export const configSchema = z.object({ modalidades: z.array(z.enum(['tomografia', 'ressonancia'])).min(1).max(2) }).strict();
export const plantaoSchema = z.object({
  data: z.string().regex(DATA), inicio: z.string().regex(HORA, 'use HH:MM'), fim: z.string().regex(HORA, 'use HH:MM'), radiologista: z.string().trim().min(3).max(120),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(DATA).optional() });

/** O procedimento `px` exige radiologista pela configuração `g`. */
const EXIGE = (px: string) => `(${px}.exam_modality = ANY(g.modalities) AND EXISTS (SELECT 1 FROM preparos pp WHERE pp.id = ${px}.preparo_id AND pp.requires_contrast))`;
const COBERTO = (ini: string, fim: string) => `EXISTS (SELECT 1 FROM radiologist_shifts s WHERE s.active AND s.starts_at <= ${ini} AND s.ends_at >= ${fim})`;

/** Condição da busca (filtroBusca): c.start_at, $7 procedimento. */
export const CONDICAO_BUSCA = `EXISTS (SELECT 1 FROM contrast_supervision_settings g JOIN procedures px ON px.id = $7 WHERE g.active AND ${EXIGE('px')}
   AND NOT ${COBERTO('c.start_at', 'c.start_at + make_interval(mins => px.duration_minutes)')})`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, modalities FROM contrast_supervision_settings WHERE active LIMIT 1`);
  return c as { id: string; modalities: string[] } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM contrast_supervision_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, modalidades: c.modalities, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const mods = [...new Set(b.modalidades)];
  const { rows: [c] } = await db.query(`INSERT INTO contrast_supervision_settings (tenant_id, modalities, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, mods, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_supervision_setting', entityId: c.id, action: 'criacao', diff: { modalidades: mods } });
  return { id: c.id as string, modalidades: mods, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM contrast_supervision_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do radiologista no contraste');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE contrast_supervision_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_supervision_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function criarPlantao(db: Db, ctx: Ctx, b: z.infer<typeof plantaoSchema>) {
  if (b.fim <= b.inicio) throw new AppError(422, 'PERIODO_INVALIDO', 'O fim do plantão precisa ser depois do início');
  const { rows: [t] } = await db.query(`SELECT ($1::text || ' ' || $2)::timestamp AT TIME ZONE $4 AS ini, ($1::text || ' ' || $3)::timestamp AT TIME ZONE $4 AS fim`,
    [b.data, b.inicio, b.fim, ctx.timezone]);
  const { rows: [sob] } = await db.query(`SELECT id FROM radiologist_shifts WHERE active AND starts_at < $2 AND ends_at > $1 LIMIT 1`, [t.ini, t.fim]);
  if (sob) throw new AppError(409, 'PLANTAO_SOBREPOSTO', 'Já existe um plantão nesse horário', { id: sob.id });
  const { rows: [s] } = await db.query(`INSERT INTO radiologist_shifts (tenant_id, radiologist, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.radiologista, t.ini, t.fim, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiologist_shift', entityId: s.id, action: 'criacao', diff: b });
  return { id: s.id as string, ...b, ativa: true };
}

const EXAMES_NO = (s: string) => `(SELECT count(*)::int FROM appointments a2 JOIN procedures px ON px.id = a2.procedure_id
   CROSS JOIN LATERAL (SELECT modalities FROM contrast_supervision_settings WHERE active LIMIT 1) g
  WHERE a2.status IN ${ATIVOS} AND ${EXIGE('px')} AND a2.start_at >= ${s}.starts_at AND a2.start_at < ${s}.ends_at)`;

export async function cancelarPlantao(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT s.id, s.active, ${EXAMES_NO('s')} AS exames FROM radiologist_shifts s WHERE s.id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Plantão do radiologista');
  if (!s.active) return { id, ativa: false, ja_cancelado: true };
  if (s.exames) throw new AppError(409, 'PLANTAO_COM_EXAMES', `O plantão tem ${s.exames} exame(s) com contraste: remarque-os antes`, { exames: s.exames });
  await db.query(`UPDATE radiologist_shifts SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'radiologist_shift', entityId: id, action: 'cancelamento' });
  return { id, ativa: false };
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT g.modalities FROM contrast_supervision_settings g JOIN procedures px ON px.id = $1 WHERE g.active AND ${EXIGE('px')}
        AND NOT ${COBERTO('$2::timestamptz', "$2::timestamptz + make_interval(mins => px.duration_minutes)")}`, [a.procedureId, a.start]);
  if (r) throw new AppError(422, 'SEM_RADIOLOGISTA', `Exame com contraste (${r.modalities.map((m: string) => NOMES[m]).join(', ')}) só em plantão de radiologista: escolha um horário coberto`);
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  const { rows: ss } = await db.query(
    `SELECT s.*, to_char(s.starts_at AT TIME ZONE $2, 'HH24:MI') AS ini, to_char(s.ends_at AT TIME ZONE $2, 'HH24:MI') AS fim, ${EXAMES_NO('s')} AS exames
       FROM radiologist_shifts s WHERE (s.starts_at AT TIME ZONE $2)::date = $1::date ORDER BY s.starts_at, s.created_at`, [dia, ctx.timezone]);
  const { rows: sem } = cfg ? await db.query(
    `SELECT a.id, a.protocol, a.start_at, pr.name AS exame, p.name, p.medical_record
       FROM appointments a JOIN procedures px ON px.id = a.procedure_id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      CROSS JOIN (SELECT $3::text[] AS modalities) g
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ${ATIVOS} AND ${EXIGE('px')} AND NOT ${COBERTO('a.start_at', 'a.start_at + make_interval(mins => px.duration_minutes)')}
      ORDER BY a.start_at LIMIT 100`, [dia, ctx.timezone, cfg.modalities]) : { rows: [] as any[] };
  return {
    data: dia, config: cfg ? { modalidades: cfg.modalities } : null,
    resumo: { plantoes: ss.filter((s: any) => s.active).length, exames: ss.reduce((n: number, s: any) => n + (s.active ? s.exames : 0), 0), sem_cobertura: sem.length },
    itens: ss.map((s: any) => ({ id: s.id, radiologista: s.radiologist, inicio: s.ini, fim: s.fim, ativa: s.active, exames: s.exames })),
    sem_cobertura: sem.map((a: any) => ({ id: a.id, protocolo: a.protocol, inicio: a.start_at, exame: a.exame, paciente: { nome: a.name, prontuario: a.medical_record } })),
  };
}
