/**
 * Lembrete escalonado configurável (ADR-654).
 *  - Regra do hospital: as horas de antecedência de cada lembrete de consulta/exame (appointment.reminder), p.ex.
 *    [72, 24] = três dias antes e um dia antes. O envio continua em SQL (enqueue_reminders, 007/266): uma vez por
 *    janela e por agendamento, só se o agendamento já existia antes de a janela abrir.
 *  - Uma regra ativa por hospital; só é desativada. Sem regra, valem tenants.settings.reminder_hours e, por fim, 24h/48h.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const PADRAO = [48, 24];
export const regraSchema = z.object({
  horas: z.array(z.number().int().min(1).max(720)).min(1).max(5),
}).strict().refine((b) => new Set(b.horas).size === b.horas.length, { message: 'Não repita as horas', path: ['horas'] });

const viewRegra = (r: any) => r && ({ id: r.id as string, horas: (r.hours as number[]).slice().sort((a, b) => a - b), ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM staggered_reminder_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  const ativa = rows.find((r: any) => r.active);
  return { regra: viewRegra(ativa) ?? null, padrao: PADRAO, horas_efetivas: ativa ? viewRegra(ativa).horas : PADRAO,
    historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}

/** Nova regra: a atual (se houver) é desativada na mesma transação. */
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const horas = [...new Set(b.horas)].sort((a, c) => a - c);
  const { rows: [atual] } = await db.query(`SELECT id FROM staggered_reminder_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE staggered_reminder_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO staggered_reminder_rules (tenant_id, hours, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, horas, ator(ctx)]);
  await audit(db, ctx, { entity: 'staggered_reminder_rule', entityId: r.id, action: 'inclusao', diff: { horas, substitui: atual?.id ?? null } });
  return config(db);
}

export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM staggered_reminder_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'O lembrete escalonado já usa o padrão');
  await db.query(`UPDATE staggered_reminder_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'staggered_reminder_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}
