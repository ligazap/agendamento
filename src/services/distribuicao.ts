/**
 * Distribuição equilibrada entre profissionais (ADR-189).
 *  - Regra por especialidade (ou geral): quando o paciente não escolhe o profissional, a busca de horários põe primeiro
 *    os horários de quem tem menos agendamentos (agendados, confirmados, em atendimento ou realizados) nos próximos
 *    N dias. Dentro do mesmo profissional, a ordem continua a do horário.
 *  - Não mexe na busca com profissional escolhido nem quando o paciente prefere um profissional (ADR-152); os
 *    horários preferidos continuam primeiro.
 *  - Painel: carga de cada profissional da especialidade nos próximos N dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const criarSchema = z.object({
  especialidade_id: z.string().uuid().optional(),
  janela_dias: z.number().int().min(1).max(31).default(7),
}).strict();
export const cargaSchema = z.object({ especialidade_id: z.string().uuid(), janela_dias: z.coerce.number().int().min(1).max(31).optional() });

const view = (r: any) => ({ id: r.id as string, especialidade: r.specialty_id ? { id: r.specialty_id, nome: r.specialty_name } : null,
  janela_dias: r.window_days as number, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT d.*, s.name AS specialty_name FROM balanced_distribution_rules d LEFT JOIN specialties s ON s.id = d.specialty_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY d.active DESC, s.name NULLS FIRST, d.created_at DESC LIMIT 300`);
  return { regras: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  if (!r) throw notFound('Regra de distribuição');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.especialidade_id) {
    const { rows: [s] } = await db.query(`SELECT id FROM specialties WHERE id = $1`, [b.especialidade_id]);
    if (!s) throw notFound('Especialidade');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO balanced_distribution_rules (tenant_id, specialty_id, window_days, created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.especialidade_id ?? null, b.janela_dias, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há uma regra ativa para esta especialidade: desative a atual antes');
  await audit(db, ctx, { entity: 'balanced_distribution_rule', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM balanced_distribution_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de distribuição');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'A regra já está desativada');
  await db.query(`UPDATE balanced_distribution_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'balanced_distribution_rule', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** A regra que vale para a especialidade: a própria, senão a geral. */
export async function regra(db: Db, specialtyId: string | null) {
  const { rows: [r] } = await db.query(
    `SELECT id, specialty_id, window_days FROM balanced_distribution_rules
      WHERE active AND (specialty_id = $1 OR specialty_id IS NULL) ORDER BY specialty_id NULLS LAST LIMIT 1`, [specialtyId]);
  return r as { id: string; specialty_id: string | null; window_days: number } | undefined;
}

/** Agendamentos de cada profissional nos próximos N dias. */
export async function carga(db: Db, profissionais: string[], dias: number) {
  const ids = [...new Set(profissionais.filter(Boolean))];
  const m = new Map<string, number>(ids.map((id) => [id, 0]));
  if (!ids.length) return m;
  const { rows } = await db.query(
    `SELECT professional_id, count(*)::int AS n FROM appointments
      WHERE professional_id = ANY($1::uuid[]) AND status IN ('agendado','confirmado','em_atendimento','realizado')
        AND start_at >= now() AND start_at < now() + make_interval(days => $2)
      GROUP BY professional_id`, [ids, dias]);
  for (const r of rows) m.set(r.professional_id, r.n);
  return m;
}

/**
 * Na busca: reordena os horários pela carga (menor primeiro), mantendo os preferidos do paciente na frente.
 * Devolve os horários e o resumo da regra (ou null quando a regra não se aplica).
 */
export async function ordenar<T extends { professional_id: string | null; professional_name?: string | null; start_at: Date }>(db: Db, a: {
  specialtyId: string | null; escolhido?: string | null; preferido?: string | null; slots: T[]; atende?: (s: T) => boolean }) {
  if (a.escolhido || a.preferido || !a.slots.length) return { slots: a.slots, info: null };
  const r = await regra(db, a.specialtyId);
  if (!r) return { slots: a.slots, info: null };
  const c = await carga(db, a.slots.map((s) => s.professional_id ?? ''), r.window_days);
  if (c.size < 2) return { slots: a.slots, info: null };
  const pos = (s: T) => (a.atende?.(s) ? 0 : 1);
  const slots = [...a.slots].sort((x, y) => pos(x) - pos(y) || (c.get(x.professional_id ?? '') ?? 0) - (c.get(y.professional_id ?? '') ?? 0)
    || x.start_at.getTime() - y.start_at.getTime());
  const nomes = new Map(a.slots.map((s) => [s.professional_id ?? '', s.professional_name ?? null]));
  return { slots, info: { janela_dias: r.window_days,
    carga: [...c.entries()].map(([id, n]) => ({ profissional: { id, nome: nomes.get(id) ?? null }, agendados: n })).sort((x, y) => x.agendados - y.agendados) } };
}

/** Painel: carga dos profissionais ativos da especialidade. */
export async function painel(db: Db, q: z.infer<typeof cargaSchema>) {
  const r = await regra(db, q.especialidade_id);
  const dias = q.janela_dias ?? r?.window_days ?? 7;
  const { rows: profs } = await db.query(`SELECT id, name FROM professionals WHERE active AND specialty_id = $1 ORDER BY name`, [q.especialidade_id]);
  const c = await carga(db, profs.map((p: any) => p.id), dias);
  const lista = profs.map((p: any) => ({ profissional: { id: p.id, nome: p.name }, agendados: c.get(p.id) ?? 0 }));
  const total = lista.reduce((s: number, x: any) => s + x.agendados, 0);
  return { janela_dias: dias, regra_ativa: !!r, total,
    profissionais: lista.map((x: any) => ({ ...x, participacao: total ? Math.round((x.agendados / total) * 100) : 0 })).sort((x: any, y: any) => x.agendados - y.agendados) };
}
