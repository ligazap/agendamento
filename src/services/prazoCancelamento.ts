/**
 * Prazo de cancelamento por especialidade ou tipo (ADR-193).
 *  - Antecedência mínima, em horas (0 a 168), para o paciente cancelar ou remarcar pelo bot e pelo portal.
 *  - Escopo: especialidade, tipo de atendimento ou geral. Vale a mais específica (especialidade > tipo > geral); sem
 *    regra, a configuração do hospital (bot_cancel_min_hours). A equipe cancela a qualquer momento.
 *  - Uma regra ativa por escopo; só é desativada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TIPOS = { consulta: 'consultas', exame: 'exames', cirurgia: 'cirurgias', medicacao: 'infusões' } as const;
export const criarSchema = z.object({
  tipo: z.enum(['consulta', 'exame', 'cirurgia', 'medicacao']).optional(),
  especialidade_id: z.string().uuid().optional(),
  horas: z.number().int().min(0).max(168),
}).strict().refine((b) => !(b.tipo && b.especialidade_id), { message: 'informe o tipo ou a especialidade, não os dois', path: ['tipo'] });

const escopo = (r: any) => (r.specialty_id ? `${r.specialty_name ?? 'especialidade'}` : r.appointment_type ? TIPOS[r.appointment_type as keyof typeof TIPOS] : 'geral');
const view = (r: any) => ({ id: r.id as string, tipo: r.appointment_type as string | null,
  especialidade: r.specialty_id ? { id: r.specialty_id, nome: r.specialty_name } : null, horas: r.min_hours as number,
  descricao: `${escopo(r)}: até ${r.min_hours} h antes`, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT c.*, s.name AS specialty_name FROM cancellation_deadline_rules c LEFT JOIN specialties s ON s.id = c.specialty_id`;

export async function lista(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL} ORDER BY c.active DESC, c.appointment_type NULLS FIRST, s.name NULLS FIRST, c.created_at DESC LIMIT 300`);
  return { padrao_horas: ctx.settings.bot_cancel_min_hours ?? 0, regras: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE c.id = $1`, [id]);
  if (!r) throw notFound('Prazo de cancelamento');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.especialidade_id) {
    const { rows: [s] } = await db.query(`SELECT id FROM specialties WHERE id = $1`, [b.especialidade_id]);
    if (!s) throw notFound('Especialidade');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO cancellation_deadline_rules (tenant_id, appointment_type, specialty_id, min_hours, created_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.tipo ?? null, b.especialidade_id ?? null, b.horas, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há um prazo ativo com este escopo: desative o atual antes');
  await audit(db, ctx, { entity: 'cancellation_deadline_rule', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM cancellation_deadline_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Prazo de cancelamento');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'O prazo já está desativado');
  await db.query(`UPDATE cancellation_deadline_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancellation_deadline_rule', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Subconsulta (agendamento "a"): as horas da regra mais específica, ou NULL (vale o padrão do hospital). */
export const SQL_HORAS = `SELECT c.min_hours FROM cancellation_deadline_rules c
                    WHERE c.active AND (c.specialty_id = a.specialty_id
                                        OR (c.specialty_id IS NULL AND c.appointment_type = a.type::text)
                                        OR (c.specialty_id IS NULL AND c.appointment_type IS NULL))
                    ORDER BY (c.specialty_id IS NOT NULL) DESC, (c.appointment_type IS NOT NULL) DESC LIMIT 1`;

/** Horas de antecedência que valem para vários agendamentos (id → horas), numa ida ao banco. */
export async function horasDe(db: Db, ctx: Ctx, ids: string[]): Promise<Map<string, number>> {
  const padrao = ctx.settings.bot_cancel_min_hours ?? 0;
  if (!ids.length) return new Map();
  const { rows } = await db.query(
    `SELECT a.id, (${SQL_HORAS}) AS horas
       FROM appointments a WHERE a.id = ANY($1::uuid[])`, [ids]);
  return new Map(rows.map((r: any) => [r.id as string, (r.horas ?? padrao) as number]));
}

/** Bot e portal: barra o cancelamento ou a remarcação fora do prazo. */
export async function verificar(db: Db, ctx: Ctx, a: { id: string; inicio: string | Date }, acao: 'cancelamento' | 'reagendamento') {
  if (!ctx.isBot) return;
  const horas = (await horasDe(db, ctx, [a.id])).get(a.id) ?? ctx.settings.bot_cancel_min_hours ?? 0;
  if (new Date(a.inicio).getTime() - Date.now() < horas * 3_600_000) {
    const [codigo, nome] = acao === 'cancelamento' ? ['CANCELAMENTO_FORA_DO_PRAZO', 'Cancelamento'] : ['REAGENDAMENTO_FORA_DO_PRAZO', 'Reagendamento'];
    throw new AppError(422, codigo, `${nome} pelo WhatsApp ou pelo portal só até ${horas}h antes. Encaminhe para a recepção.`, { prazo_horas: horas });
  }
}
