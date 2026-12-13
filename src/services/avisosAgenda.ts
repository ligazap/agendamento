/**
 * Avisos da agenda (ADR-187).
 *  - Recado num período, para um profissional, uma sala ou geral (ex.: "Dra. Ana atende só retornos hoje").
 *  - Aparece na busca de horários (`avisos_agenda` de cada resultado), nos avisos do agendamento e na agenda do dia.
 *  - Interno: só a equipe vê. Público: também o bot e o portal (texto para o paciente).
 *  - Só é desativado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const criarSchema = z.object({
  profissional_id: z.string().uuid().optional(),
  sala_id: z.string().uuid().optional(),
  de: dia, ate: dia,
  mensagem: z.string().trim().min(3).max(300),
  publico: z.boolean().default(false),
}).strict().refine((b) => b.ate >= b.de, { message: 'O fim do período é antes do início' });
export const listaSchema = z.object({ data: dia.optional(), todos: z.enum(['0', '1']).optional() });

const brDia = (d: string) => d.split('-').reverse().join('/');
const view = (r: any) => ({ id: r.id as string, profissional: r.professional_id ? { id: r.professional_id, nome: r.professional_name } : null,
  sala: r.room_id ? { id: r.room_id, nome: r.room_name } : null, de: r.df as string, ate: r.du as string, mensagem: r.message as string,
  publico: r.public as boolean, ativo: r.active as boolean, criado: { em: r.created_at as Date, por: r.created_by as string } });
const SQL = `SELECT n.*, n.date_from::text AS df, n.date_until::text AS du, pf.name AS professional_name, rm.name AS room_name
  FROM schedule_notices n LEFT JOIN professionals pf ON pf.id = n.professional_id LEFT JOIN rooms rm ON rm.id = n.room_id`;

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const d = q.data ?? hoje;
  const { rows } = q.todos === '1'
    ? await db.query(`${SQL} ORDER BY n.active DESC, n.date_from DESC LIMIT 300`)
    : await db.query(`${SQL} WHERE n.active AND $1::date BETWEEN n.date_from AND n.date_until ORDER BY pf.name NULLS FIRST, rm.name NULLS FIRST`, [d]);
  return { data: d, avisos: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE n.id = $1`, [id]);
  if (!r) throw notFound('Aviso');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.profissional_id && !(await db.query(`SELECT 1 FROM professionals WHERE id = $1`, [b.profissional_id])).rowCount) throw notFound('Profissional');
  if (b.sala_id && !(await db.query(`SELECT 1 FROM rooms WHERE id = $1`, [b.sala_id])).rowCount) throw notFound('Sala');
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  if (b.ate < hoje) throw new AppError(422, 'PERIODO_PASSADO', 'O aviso precisa valer de hoje em diante');
  if (Date.parse(b.ate) - Date.parse(b.de) > 366 * 864e5) throw new AppError(422, 'PERIODO_LONGO', 'O aviso vale por até um ano');
  const { rows: [r] } = await db.query(
    `INSERT INTO schedule_notices (tenant_id, professional_id, room_id, date_from, date_until, message, public, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.profissional_id ?? null, b.sala_id ?? null, b.de, b.ate, b.mensagem, b.publico, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_notice', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM schedule_notices WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Aviso');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'O aviso já está desativado');
  await db.query(`UPDATE schedule_notices SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_notice', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Avisos que valem para os profissionais e salas da busca no período (o bot só recebe os públicos). */
export async function paraBusca(db: Db, ctx: Ctx, a: { profissionais: (string | null)[]; salas: (string | null)[]; de: string; ate: string }) {
  const pfs = [...new Set(a.profissionais.filter(Boolean))] as string[], sls = [...new Set(a.salas.filter(Boolean))] as string[];
  const { rows } = await db.query(
    `${SQL} WHERE n.active AND n.date_from <= $2::date AND n.date_until >= $1::date AND ($5 OR n.public)
        AND ((n.professional_id IS NULL AND n.room_id IS NULL) OR n.professional_id = ANY($3::uuid[]) OR n.room_id = ANY($4::uuid[]))
      ORDER BY n.date_from LIMIT 20`, [a.de, a.ate, pfs, sls, !ctx.isBot]);
  return rows.map((r) => ({ de: r.df as string, ate: r.du as string, mensagem: r.message as string, publico: r.public as boolean,
    profissional: r.professional_name as string | null, sala: r.room_name as string | null,
    texto: `${r.df === r.du ? brDia(r.df) : `${brDia(r.df)} a ${brDia(r.du)}`}${r.professional_name ? ` · ${r.professional_name}` : ''}${r.room_name ? ` · ${r.room_name}` : ''}: ${r.message}` }));
}
