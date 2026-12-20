/**
 * Sedação no exame (ADR-238).
 *  - O admin marca os exames que pedem sedação (procedures.requires_sedation) e cadastra os períodos com anestesista
 *    escalado (dia, início, fim, anestesista, quantos exames sedados cabem). O período só é cancelado, e só sem exames.
 *  - A marcação de exame com sedação exige o início dentro de um período ativo com vaga (422 SEDACAO_SEM_ANESTESISTA;
 *    409 SEDACAO_LOTADA), em todos os canais, e a busca não oferece outro horário (filtro único da busca).
 *  - Painel do dia: os períodos com a ocupação e os exames sedados.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const exigeSchema = z.object({ exige_sedacao: z.boolean() }).strict();
export const sessaoSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  inicio: z.string().regex(HORA, 'use HH:MM'),
  fim: z.string().regex(HORA, 'use HH:MM'),
  anestesista_id: z.string().uuid(),
  capacidade: z.number().int().min(1).max(50),
  observacao: z.string().trim().max(300).optional(),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Exames sedados ativos que começam no período `s` (menos `ignorar`). */
const OCUPADOS = (s: string, ignorar = 'NULL::uuid') => `(SELECT count(*) FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.requires_sedation
   WHERE a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ignorar} AND a2.start_at >= ${s}.starts_at AND a2.start_at < ${s}.ends_at)`;

/** Condição da busca (filtroBusca): c.start_at o início, $7 o procedimento. */
export const CONDICAO_BUSCA = `(EXISTS (SELECT 1 FROM procedures px WHERE px.id = $7 AND px.requires_sedation)
   AND NOT EXISTS (SELECT 1 FROM sedation_sessions s WHERE s.active AND c.start_at >= s.starts_at AND c.start_at < s.ends_at
                     AND ${OCUPADOS('s')} < s.capacity))`;

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [p] } = await db.query(`SELECT requires_sedation FROM procedures WHERE id = $1`, [a.procedureId]);
  if (!p?.requires_sedation) return;
  const { rows } = await db.query(
    `SELECT s.id, s.capacity, pf.name AS anestesista, ${OCUPADOS('s', '$2::uuid')}::int AS n
       FROM sedation_sessions s JOIN professionals pf ON pf.id = s.professional_id
      WHERE s.active AND $1::timestamptz >= s.starts_at AND $1::timestamptz < s.ends_at ORDER BY s.starts_at FOR UPDATE OF s`,
    [a.start, a.ignoreId ?? null]);
  if (!rows.length) throw new AppError(422, 'SEDACAO_SEM_ANESTESISTA', 'Este exame é feito com sedação: escolha um horário num período com anestesista escalado');
  if (!rows.some((s: any) => s.n < s.capacity))
    throw new AppError(409, 'SEDACAO_LOTADA', 'O período de sedação deste horário está lotado: escolha outro horário',
      { periodos: rows.map((s: any) => ({ id: s.id, anestesista: s.anestesista, vagas: s.capacity, ocupadas: s.n })) });
}

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT id, code, name, exam_modality, requires_sedation FROM procedures WHERE active AND appointment_type = 'exame'
      ORDER BY requires_sedation DESC, name LIMIT 300`);
  const { rows: anest } = await db.query(`SELECT id, name FROM professionals WHERE active AND kind = 'anestesista' ORDER BY name LIMIT 100`);
  return { itens: rows.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality, exige_sedacao: p.requires_sedation })),
    anestesistas: anest.map((p: any) => ({ id: p.id, nome: p.name })) };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exigeSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, appointment_type::text AS tipo, requires_sedation FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A sedação vale só para exames');
  if (p.requires_sedation !== b.exige_sedacao) {
    await db.query(`UPDATE procedures SET requires_sedation = $2 WHERE id = $1`, [id, b.exige_sedacao]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'exige_sedacao', diff: { de: p.requires_sedation, para: b.exige_sedacao } });
  }
  return { id, nome: p.name, exige_sedacao: b.exige_sedacao };
}

export async function criarSessao(db: Db, ctx: Ctx, b: z.infer<typeof sessaoSchema>) {
  if (b.fim <= b.inicio) throw new AppError(422, 'PERIODO_INVALIDO', 'O fim precisa ser depois do início');
  const { rows: [pf] } = await db.query(`SELECT id, name, kind, active FROM professionals WHERE id = $1`, [b.anestesista_id]);
  if (!pf) throw notFound('Anestesista');
  if (pf.kind !== 'anestesista' || !pf.active) throw new AppError(422, 'ANESTESISTA_INVALIDO', 'Escolha um anestesista ativo');
  const { rows: [t] } = await db.query(
    `SELECT ($1::date + $2::time) AT TIME ZONE $4 AS ini, ($1::date + $3::time) AT TIME ZONE $4 AS fim`, [b.data, b.inicio, b.fim, ctx.timezone]);
  const { rows: [dup] } = await db.query(
    `SELECT id FROM sedation_sessions WHERE active AND professional_id = $1 AND starts_at < $3 AND ends_at > $2`, [b.anestesista_id, t.ini, t.fim]);
  if (dup) throw new AppError(409, 'SESSAO_SOBREPOSTA', 'O anestesista já tem um período de sedação neste horário', { id: dup.id });
  const { rows: [s] } = await db.query(
    `INSERT INTO sedation_sessions (tenant_id, professional_id, starts_at, ends_at, capacity, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.anestesista_id, t.ini, t.fim, b.capacidade, b.observacao || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'sedation_session', entityId: s.id, action: 'criacao', diff: b });
  return { id: s.id as string, ...b, anestesista: pf.name, inicio_em: t.ini, fim_em: t.fim, ativa: true };
}

export async function cancelarSessao(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT s.*, ${OCUPADOS('s')}::int AS n FROM sedation_sessions s WHERE s.id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Período de sedação');
  if (!s.active) return { id, ativa: false, ja_cancelada: true };
  if (s.n > 0) throw new AppError(409, 'SESSAO_COM_AGENDAMENTOS', `O período tem ${s.n} exame(s) sedado(s) marcado(s): remarque-os antes`, { exames: s.n });
  await db.query(`UPDATE sedation_sessions SET active = false, cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'sedation_session', entityId: id, action: 'cancelamento' });
  return { id, ativa: false };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT s.*, pf.name AS anestesista, (s.starts_at AT TIME ZONE $2)::time::text AS hi, (s.ends_at AT TIME ZONE $2)::time::text AS hf,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'status', a.status,
                        'exame', pr.name, 'paciente', p.name) ORDER BY a.start_at)
               FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.requires_sedation JOIN patients p ON p.id = a.patient_id
              WHERE a.status IN ${ATIVOS} AND a.start_at >= s.starts_at AND a.start_at < s.ends_at), '[]') AS exames
       FROM sedation_sessions s JOIN professionals pf ON pf.id = s.professional_id
      WHERE (s.starts_at AT TIME ZONE $2)::date = $1::date ORDER BY s.active DESC, s.starts_at LIMIT 100`, [dia, ctx.timezone]);
  const itens = rows.map((s: any) => ({ id: s.id, ativa: s.active, anestesista: s.anestesista, inicio: s.hi.slice(0, 5), fim: s.hf.slice(0, 5),
    inicio_em: s.starts_at, capacidade: s.capacity, ocupadas: s.exames.length, vagas: s.active ? Math.max(0, s.capacity - s.exames.length) : 0,
    observacao: s.notes, exames: s.exames, cancelada: s.cancelled_at ? { em: s.cancelled_at, por: s.cancelled_by } : null }));
  return { data: dia, resumo: { periodos: itens.filter((i) => i.ativa).length, exames: itens.reduce((n, i) => n + i.ocupadas, 0),
    vagas: itens.reduce((n, i) => n + i.vagas, 0) }, itens };
}
