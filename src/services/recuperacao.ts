/**
 * Recuperação pós-sedação (ADR-241).
 *  - O admin define os leitos de recuperação e o tempo padrão (15 a 240 min); uma configuração ativa, só desativada.
 *    O procedimento com tempo de RPA próprio (procedures.rpa_minutes) usa o dele.
 *  - Cada exame sedado ativo (ADR-238) ocupa um leito do fim do exame até o fim da recuperação. A marcação de um exame
 *    sedado que passaria dos leitos em algum momento da recuperação → 409 RECUPERACAO_LOTADA, em todos os canais, e a
 *    busca não oferece o horário (filtro único da busca). Sem configuração ativa, a regra não vale.
 *  - Painel do dia: os exames sedados, a janela de recuperação de cada um e o pico de leitos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;

export const configSchema = z.object({ leitos: z.number().int().min(1).max(50), minutos_padrao: z.number().int().min(15).max(240) }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

const MIN = (pr: string, cfg: string) => `make_interval(mins => CASE WHEN ${pr}.rpa_minutes > 0 THEN ${pr}.rpa_minutes ELSE ${cfg}.default_minutes END)`;

/**
 * Pico de leitos ocupados por outros exames sedados na janela [ini, fim) da nova recuperação: o máximo, nos instantes
 * em que a ocupação pode subir (o início da janela e o início das outras recuperações dentro dela).
 */
const PICO = (ini: string, fim: string, ignorar: string) => `(WITH o AS (
    SELECT a2.end_at AS s, a2.end_at + ${MIN('p2', 'g')} AS e FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.requires_sedation
     WHERE a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar} AND a2.end_at < ${fim} AND a2.end_at + ${MIN('p2', 'g')} > ${ini})
  SELECT coalesce(max((SELECT count(*) FROM o WHERE o.s <= pt.p AND o.e > pt.p)), 0)
    FROM (SELECT ${ini} AS p UNION ALL SELECT s FROM o WHERE s > ${ini}) pt)`;

/** Condição da busca (filtroBusca): c.start_at o início, $7 o procedimento. */
export const CONDICAO_BUSCA = `EXISTS (SELECT 1 FROM procedures px JOIN sedation_recovery_settings g ON g.active
   WHERE px.id = $7 AND px.requires_sedation
     AND ${PICO(`(c.start_at + make_interval(mins => px.duration_minutes + px.turnover_minutes))`,
                `(c.start_at + make_interval(mins => px.duration_minutes + px.turnover_minutes) + ${MIN('px', 'g')})`, 'NULL::uuid')} + 1 > g.beds)`;

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { procedureId: string; end: Date; ignoreId?: string | null }) {
  const { rows: [r] } = await db.query(
    `SELECT g.beds, ${MIN('px', 'g')} AS dur, ${PICO('$2::timestamptz', `($2::timestamptz + ${MIN('px', 'g')})`, '$3::uuid')}::int AS pico
       FROM procedures px JOIN sedation_recovery_settings g ON g.active WHERE px.id = $1 AND px.requires_sedation`,
    [a.procedureId, a.end, a.ignoreId ?? null]);
  if (r && r.pico + 1 > r.beds)
    throw new AppError(409, 'RECUPERACAO_LOTADA', `Os ${r.beds} leitos de recuperação pós-sedação estão ocupados depois deste exame: escolha outro horário`,
      { leitos: r.beds, ocupados: r.pico });
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM sedation_recovery_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, leitos: c.beds, minutos_padrao: c.default_minutes,
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM sedation_recovery_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO sedation_recovery_settings (tenant_id, beds, default_minutes, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.leitos, b.minutos_padrao, ator(ctx)]);
  await audit(db, ctx, { entity: 'sedation_recovery_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM sedation_recovery_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da recuperação');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE sedation_recovery_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'sedation_recovery_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [cfg] } = await db.query(`SELECT beds, default_minutes FROM sedation_recovery_settings WHERE active LIMIT 1`);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.end_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            CASE WHEN pr.rpa_minutes > 0 THEN pr.rpa_minutes ELSE $3::int END AS minutos
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.requires_sedation JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ${ATIVOS}
      ORDER BY a.end_at LIMIT 300`, [dia, ctx.timezone, cfg?.default_minutes ?? 60]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, recuperacao: { de: r.end_at, ate: new Date(new Date(r.end_at).getTime() + r.minutos * 60_000), minutos: r.minutos } }));
  // pico: nos inícios de cada recuperação
  let pico = 0;
  for (const i of itens) pico = Math.max(pico, itens.filter((x) => x.recuperacao.de <= i.recuperacao.de && x.recuperacao.ate > i.recuperacao.de).length);
  return { data: dia, leitos: cfg?.beds ?? null, minutos_padrao: cfg?.default_minutes ?? null, resumo: { exames: itens.length, pico_leitos: pico,
    lotado: !!cfg && pico >= cfg.beds }, itens };
}
