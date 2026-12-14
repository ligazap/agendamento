/**
 * Agenda do dia do profissional (ADR-204).
 *  - Por profissional: o WhatsApp, o horário do envio na véspera (06:00 a 22:00) e se manda o dia vazio. Uma configuração
 *    ativa por profissional; a nova substitui a anterior; só é desativada.
 *  - O pg_cron (enqueue_professional_agendas, a cada 15 min) manda professional.daily_agenda com a lista do dia seguinte
 *    (horário, paciente, 1ª consulta ou retorno, convênio, confirmado), uma vez por dia. A prévia usa a mesma função.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const configSchema = z.object({
  profissional_id: z.string().uuid(), telefone: z.string().trim().min(10).max(30),
  horario: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).refine((h) => h >= '06:00' && h <= '22:00', 'entre 06:00 e 22:00'),
  enviar_vazia: z.boolean().default(false),
}).strict();
export const previaSchema = z.object({ profissional_id: z.string().uuid(), dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function lista(db: Db) {
  const { rows } = await db.query(
    `SELECT pf.id, pf.name, pf.kind, c.id AS cid, c.phone, to_char(c.send_time, 'HH24:MI') AS hora, c.send_empty, c.created_at, c.created_by,
            (SELECT coalesce(json_agg(json_build_object('dia', s.day, 'total', s.total, 'enviado', s.sent) ORDER BY s.day DESC), '[]')
               FROM (SELECT * FROM professional_agenda_sends s WHERE s.setting_id = c.id ORDER BY s.day DESC LIMIT 5) s) AS envios
       FROM professionals pf LEFT JOIN professional_agenda_settings c ON c.professional_id = pf.id AND c.active
      WHERE pf.active ORDER BY (c.id IS NULL), pf.name LIMIT 300`);
  return { profissionais: rows.map((r: any) => ({ id: r.id, nome: r.name, categoria: r.kind,
    config: r.cid ? { id: r.cid, telefone: r.phone, horario: r.hora, enviar_vazia: r.send_empty, criada: { em: r.created_at, por: r.created_by }, envios: r.envios } : null })) };
}

export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id, name FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  const tel = normalizePhone(b.telefone);
  if (!/^\+\d{12,15}$/.test(tel)) throw new AppError(422, 'TELEFONE_INVALIDO', 'Telefone inválido: use DDD e número');
  const { rows: [atual] } = await db.query(`SELECT id FROM professional_agenda_settings WHERE professional_id = $1 AND active FOR UPDATE`, [pf.id]);
  if (atual) await db.query(`UPDATE professional_agenda_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [c] } = await db.query(
    `INSERT INTO professional_agenda_settings (tenant_id, professional_id, phone, send_time, send_empty, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, pf.id, tel, b.horario, b.enviar_vazia, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_agenda_setting', entityId: c.id, action: 'inclusao',
    diff: { profissional: pf.name, horario: b.horario, enviar_vazia: b.enviar_vazia, substitui: atual?.id ?? null } });
  return { id: c.id as string, profissional: { id: pf.id, nome: pf.name }, telefone: tel, horario: b.horario, enviar_vazia: b.enviar_vazia };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM professional_agenda_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração');
  if (!c.active) throw new AppError(409, 'JA_DESATIVADO', 'A agenda deste profissional já está desligada');
  await db.query(`UPDATE professional_agenda_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_agenda_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function previa(db: Db, ctx: Ctx, q: z.infer<typeof previaSchema>) {
  const amanha = new Date(Date.parse(`${new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone })}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const { rows: [r] } = await db.query(`SELECT professional_agenda_payload($1, $2::date) AS p`, [q.profissional_id, q.dia ?? amanha]);
  if (!r.p) throw notFound('Profissional');
  return r.p;
}
