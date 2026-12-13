/**
 * Janela de agendamento (ADR-163).
 *  - Antecedência mínima (horas) e máxima (dias) por procedimento ou por tipo de atendimento, para todos os canais ou
 *    só para os automáticos (bot e portal).
 *  - Em cada grupo de canais, a regra do procedimento vale antes da regra do tipo; no canal automático valem as duas
 *    (a de todos e a dos automáticos) e fica a mais restritiva.
 *  - A busca de horários só oferece o que está na janela; a marcação fora dela dá 422 FORA_DA_JANELA. O encaixe e as
 *    séries (ciclos, radioterapia, recorrente, jornada) não seguem a janela.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TIPOS = ['consulta', 'exame', 'cirurgia', 'medicacao'] as const;
export const regraSchema = z.object({
  tipo: z.enum(TIPOS),
  procedimento_id: z.string().uuid().nullable().default(null),
  antecedencia_min_horas: z.number().int().min(0).max(720).default(0),
  antecedencia_max_dias: z.number().int().min(1).max(365).nullable().default(null),
  canais: z.enum(['todos', 'automaticos']),
}).strict().refine((b) => b.antecedencia_min_horas > 0 || b.antecedencia_max_dias !== null, 'Informe a antecedência mínima ou a máxima');

const view = (r: any) => ({ id: r.id as string, tipo: r.appointment_type as string,
  procedimento: r.procedure_id ? { id: r.procedure_id as string, codigo: r.p_code as string, nome: r.p_name as string } : null,
  antecedencia_min_horas: r.min_lead_hours as number, antecedencia_max_dias: r.max_advance_days as number | null, canais: r.channels as string,
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT w.*, p.code AS p_code, p.name AS p_name FROM booking_windows w LEFT JOIN procedures p ON p.id = w.procedure_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(
    `${SQL} WHERE w.active OR w.deactivated_at > now() - interval '90 days' ORDER BY w.active DESC, w.appointment_type, p.name NULLS FIRST, w.channels`);
  return { regras: rows.map(view), contagem: { ativas: rows.filter((r: any) => r.active).length } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  if (b.procedimento_id) {
    const { rows: [p] } = await db.query(`SELECT appointment_type::text AS t FROM procedures WHERE id = $1`, [b.procedimento_id]);
    if (!p) throw notFound('Procedimento');
    if (p.t !== b.tipo) throw new AppError(422, 'TIPO_INCOMPATIVEL', `O procedimento é do tipo ${p.t}, não ${b.tipo}`);
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO booking_windows (tenant_id, appointment_type, procedure_id, min_lead_hours, max_advance_days, channels, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.tipo, b.procedimento_id, b.antecedencia_min_horas, b.antecedencia_max_dias, b.canais, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há uma janela ativa para este tipo, procedimento e canais: desative-a antes');
  await audit(db, ctx, { entity: 'booking_window', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQL} WHERE w.id = $1`, [r.id]);
  return view(x);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM booking_windows WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Janela de agendamento');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'A janela já foi desativada');
  await db.query(`UPDATE booking_windows SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'booking_window', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE w.id = $1`, [id]);
  return view(x);
}

export type Janela = { min_horas: number; max_dias: number | null; ate: string | null; desde: Date };

/** A janela que vale para o procedimento no canal desta requisição; sem regra, null. */
export async function resolver(db: Db, ctx: Ctx, p: { id: string; appointment_type: string }): Promise<Janela | null> {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (channels) channels, min_lead_hours, max_advance_days FROM booking_windows
      WHERE active AND appointment_type = $1 AND (procedure_id = $2 OR procedure_id IS NULL) AND (channels = 'todos' OR $3)
      ORDER BY channels, procedure_id NULLS LAST`, [p.appointment_type, p.id, ctx.isBot]);
  if (!rows.length) return null;
  const min = Math.max(...rows.map((r: any) => r.min_lead_hours as number));
  const maxs = rows.map((r: any) => r.max_advance_days as number | null).filter((x): x is number => x !== null);
  const max = maxs.length ? Math.min(...maxs) : null;
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  return { min_horas: min, max_dias: max, desde: new Date(Date.now() + min * 3_600_000),
    ate: max === null ? null : new Date(Date.parse(`${hoje}T12:00:00Z`) + max * 86_400_000).toISOString().slice(0, 10) };
}

export const descrever = (j: Janela) => ({ antecedencia_min_horas: j.min_horas, antecedencia_max_dias: j.max_dias, ate: j.ate });

/** Na marcação: fora da janela dá 422. */
export async function verificar(db: Db, ctx: Ctx, p: { id: string; appointment_type: string; name: string }, start: Date) {
  const j = await resolver(db, ctx, p);
  if (!j) return;
  if (j.min_horas && start.getTime() < j.desde.getTime())
    throw new AppError(422, 'FORA_DA_JANELA', `${p.name} é marcado com pelo menos ${j.min_horas} h de antecedência.`, descrever(j));
  if (j.ate && start.toLocaleDateString('sv-SE', { timeZone: ctx.timezone }) > j.ate)
    throw new AppError(422, 'FORA_DA_JANELA', `${p.name} é marcado até ${j.max_dias} dia(s) à frente (até ${j.ate.split('-').reverse().join('/')}).`, descrever(j));
}
