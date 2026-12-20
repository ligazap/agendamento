/**
 * Sala de captação do PET-CT (ADR-255).
 *  - Depois da injeção do FDG, o paciente repousa numa poltrona da sala de captação antes da imagem. O admin define
 *    as poltronas (1 a 20) e o repouso (30 a 120 min); uma configuração ativa, só desativada. Sem ela, a regra não vale.
 *  - Cada PET-CT ocupa uma poltrona do início ao fim do repouso. A marcação recusa o horário sem poltrona livre
 *    (CAPTACAO_LOTADA, em todos os canais) e a busca não oferece (filtro único da busca).
 *  - Painel do dia: os PET-CT com o repouso e o pico de poltronas.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;
const MODALIDADE = 'pet_ct';

export const configSchema = z.object({ poltronas: z.number().int().min(1).max(20), repouso_min: z.number().int().min(30).max(120) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Maior número de repousos simultâneos entre `ini` e `fim` (sem o agendamento `ignorar`), com a configuração `g`. */
const PICO = (ini: string, fim: string, ignorar: string) => `(WITH o AS (
    SELECT a2.start_at AS s, a2.start_at + make_interval(mins => g.uptake_minutes) AS e FROM appointments a2
      JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = '${MODALIDADE}'
     WHERE a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar} AND a2.start_at < ${fim} AND a2.start_at + make_interval(mins => g.uptake_minutes) > ${ini})
  SELECT coalesce(max((SELECT count(*) FROM o WHERE o.s <= pt.p AND o.e > pt.p)), 0)
    FROM (SELECT ${ini} AS p UNION ALL SELECT s FROM o WHERE s > ${ini}) pt)`;

/** Condição da busca (filtroBusca): c.start_at, $7 procedimento. */
export const CONDICAO_BUSCA = `EXISTS (SELECT 1 FROM procedures px JOIN pet_uptake_settings g ON g.active
   WHERE px.id = $7 AND px.exam_modality = '${MODALIDADE}'
     AND ${PICO('c.start_at', '(c.start_at + make_interval(mins => g.uptake_minutes))', 'NULL::uuid')} + 1 > g.chairs)`;

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [r] } = await db.query(
    `SELECT g.chairs, ${PICO('$2::timestamptz', '($2::timestamptz + make_interval(mins => g.uptake_minutes))', '$3::uuid')}::int AS pico
       FROM procedures px JOIN pet_uptake_settings g ON g.active WHERE px.id = $1 AND px.exam_modality = '${MODALIDADE}'`,
    [a.procedureId, a.start, a.ignoreId ?? null]);
  if (r && r.pico + 1 > r.chairs)
    throw new AppError(409, 'CAPTACAO_LOTADA', `As ${r.chairs} poltronas da sala de captação estão ocupadas neste horário: escolha outro`, { poltronas: r.chairs, ocupadas: r.pico });
}

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, chairs, uptake_minutes FROM pet_uptake_settings WHERE active LIMIT 1`);
  return c as { id: string; chairs: number; uptake_minutes: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM pet_uptake_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, poltronas: c.chairs, repouso_min: c.uptake_minutes, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO pet_uptake_settings (tenant_id, chairs, uptake_minutes, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.poltronas, b.repouso_min, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_uptake_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM pet_uptake_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da sala de captação');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE pet_uptake_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_uptake_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await config(db);
  if (!cfg) return { data: dia, poltronas: null, repouso_min: null, resumo: { exames: 0, pico_poltronas: 0, lotado: false }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $3 JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ${ATIVOS} ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADE]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record },
    repouso: { de: r.start_at, ate: new Date(new Date(r.start_at).getTime() + cfg.uptake_minutes * 60_000) } }));
  let pico = 0;
  for (const i of itens) {
    const t = new Date(i.inicio).getTime();
    pico = Math.max(pico, itens.filter((o) => new Date(o.repouso.de).getTime() <= t && o.repouso.ate.getTime() > t).length);
  }
  return { data: dia, poltronas: cfg.chairs, repouso_min: cfg.uptake_minutes, resumo: { exames: itens.length, pico_poltronas: pico, lotado: pico > cfg.chairs }, itens };
}
