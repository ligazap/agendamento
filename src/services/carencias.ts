/**
 * Carências do convênio (ADR-563).
 *  - Regra por convênio (e, se quiser, por plano) e tipo de atendimento (todos, consulta, exame, cirurgia, infusão): dias
 *    de carência contados da data de adesão ao plano, que fica no cadastro do paciente (patients_data.card_since).
 *  - Dentro da carência: aviso no agendamento da equipe (não bloqueia: o convênio pode liberar) e motivo "inelegível" na
 *    conferência de elegibilidade (ADR-545). Sem data de adesão no cadastro, nada é avaliado.
 *  - Regras não se apagam: desativar guarda quem e quando.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS = { todos: 'todos os atendimentos', consulta: 'consultas', exame: 'exames', cirurgia: 'cirurgias', medicacao: 'infusões' } as const;
const dataBR = (d: string) => d.slice(0, 10).split('-').reverse().join('/');

export const carenciaSchema = z.object({
  convenio_id: z.string().uuid(),
  plano_id: z.string().uuid().optional(),
  tipo: z.enum(['todos', 'consulta', 'exame', 'cirurgia', 'medicacao']),
  dias: z.number().int().min(1).max(730),
  observacao: z.string().trim().min(2).max(200).optional(),
}).strict();

const view = (r: any) => ({ id: r.id as string, convenio: { id: r.insurer_id as string, nome: r.convenio as string },
  plano: r.plan_id ? { id: r.plan_id as string, nome: r.plano as string } : null, tipo: r.category as keyof typeof CATEGORIAS,
  tipo_nome: CATEGORIAS[r.category as keyof typeof CATEGORIAS], dias: r.days as number, observacao: r.note as string | null, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string }, desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT w.*, i.name AS convenio, pl.name AS plano FROM insurer_waiting_periods w JOIN insurers i ON i.id = w.insurer_id
  LEFT JOIN insurance_plans pl ON pl.id = w.plan_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY w.active DESC, i.name, pl.name NULLS FIRST, w.category LIMIT 500`);
  return { carencias: rows.map(view) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof carenciaSchema>) {
  const { rows: [i] } = await db.query(`SELECT id, kind FROM insurers WHERE id = $1 AND active`, [b.convenio_id]);
  if (!i) throw notFound('Convênio');
  if (b.plano_id && !(await db.query(`SELECT 1 FROM insurance_plans WHERE id = $1 AND insurer_id = $2`, [b.plano_id, b.convenio_id])).rowCount)
    throw new AppError(422, 'PLANO_INVALIDO', 'O plano não pertence a esse convênio');
  await db.query('SAVEPOINT carencia');
  let id: string;
  try {
    ({ rows: [{ id }] } = await db.query(
      `INSERT INTO insurer_waiting_periods (tenant_id, insurer_id, plan_id, category, days, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [ctx.tenantId, b.convenio_id, b.plano_id ?? null, b.tipo, b.dias, b.observacao ?? null, ator(ctx)]));
    await db.query('RELEASE SAVEPOINT carencia');
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT carencia');
    if (e?.code === '23505') throw new AppError(409, 'CARENCIA_JA_EXISTE', 'Já há carência ativa para esse convênio, plano e tipo: desative a atual antes');
    throw e;
  }
  await audit(db, ctx, { entity: 'insurer_waiting_period', entityId: id, action: 'inclusao', diff: { tipo: b.tipo, dias: b.dias, plano: b.plano_id ?? null } });
  const { rows: [r] } = await db.query(`${SQL} WHERE w.id = $1`, [id]);
  return view(r);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(
    `UPDATE insurer_waiting_periods SET active = false, deactivated_by = $2, deactivated_at = now() WHERE id = $1 AND active RETURNING id`, [id, ator(ctx)]);
  if (!r) throw notFound('Carência ativa');
  await audit(db, ctx, { entity: 'insurer_waiting_period', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE w.id = $1`, [id]);
  return view(x);
}

export type EmCarencia = { tipo: keyof typeof CATEGORIAS; dias: number; adesao: string; libera_em: string; texto: string };
/** Carências que ainda valem na data (AAAA-MM-DD) para o paciente; `tipo` nulo = só as regras de "todos". */
export async function emCarencia(db: Db, a: { patientId: string; insurerId: string | null; planId: string | null; tipo: string | null; data: string }): Promise<EmCarencia[]> {
  if (!a.insurerId) return [];
  const { rows } = await db.query(
    `SELECT w.category, w.days, pd.card_since::text AS adesao, (pd.card_since + w.days)::text AS libera
       FROM patients_data pd JOIN insurer_waiting_periods w ON w.active AND w.insurer_id = $2 AND (w.plan_id IS NULL OR w.plan_id = $3)
      WHERE pd.id = $1 AND pd.card_since IS NOT NULL AND (w.category = 'todos' OR w.category = $4)
        AND pd.card_since + w.days > $5::date
      ORDER BY pd.card_since + w.days DESC`, [a.patientId, a.insurerId, a.planId, a.tipo, a.data]);
  return rows.map((r: any) => ({ tipo: r.category, dias: r.days, adesao: r.adesao, libera_em: r.libera,
    texto: `Em carência de ${r.days} dias para ${CATEGORIAS[r.category as keyof typeof CATEGORIAS]} (adesão em ${dataBR(r.adesao)}): libera em ${dataBR(r.libera)}` }));
}

/** Aviso no agendamento da equipe (não bloqueia). */
export async function avisos(db: Db, ctx: Ctx, a: { patientId: string; insurerId: string; planId: string | null; tipo: string; start: Date }) {
  const data = new Date(a.start).toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  return (await emCarencia(db, { ...a, data })).map((c) => `${c.texto}: confirme a liberação com o convênio.`);
}
