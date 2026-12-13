/**
 * Vagas protegidas (ADR-173).
 *  - A coordenação reserva, por profissional, dias da semana e faixa de horário, vagas que o bot e o portal não oferecem:
 *    urgências, pacientes novos de oncologia, retornos do próprio médico.
 *  - A vaga volta para o canal automático `liberar_horas` antes do horário (0 = só a equipe marca).
 *  - A equipe vê a vaga marcada como protegida e agenda normalmente; o encaixe não é afetado.
 *  - A regra não se edita: desative e crie outra.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
export const criarSchema = z.object({
  profissional_id: z.string().uuid(),
  dias_semana: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  inicio: hora,
  fim: hora,
  liberar_horas: z.number().int().min(0).max(336),
  motivo: z.string().trim().min(3).max(120),
}).strict().refine((b) => b.fim > b.inicio, { message: 'O fim deve ser depois do início', path: ['fim'] });
export const listaSchema = z.object({ situacao: z.enum(['ativas', 'todas']).default('ativas'), profissional_id: z.string().uuid().optional() });

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
type Regra = { id: string; professional_id: string; weekdays: number[]; start_time: string; end_time: string; release_hours: number; reason: string };
const view = (r: any) => ({ id: r.id as string, profissional: { id: r.professional_id, nome: r.professional_name },
  dias_semana: r.weekdays as number[], dias_nome: (r.weekdays as number[]).map((d) => DIAS[d]).join(', '),
  inicio: String(r.start_time).slice(0, 5), fim: String(r.end_time).slice(0, 5), liberar_horas: r.release_hours as number,
  motivo: r.reason as string, ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT r.*, pf.name AS professional_name FROM protected_slot_rules r JOIN professionals pf ON pf.id = r.professional_id`;

export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`${SQL} WHERE ($1 = 'todas' OR r.active) AND ($2::uuid IS NULL OR r.professional_id = $2)
    ORDER BY r.active DESC, pf.name, r.start_time`, [q.situacao, q.profissional_id ?? null]);
  return { regras: rows.map(view) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  const dias = [...new Set(b.dias_semana)].sort();
  const { rows: [sob] } = await db.query(
    `SELECT id FROM protected_slot_rules WHERE active AND professional_id = $1 AND weekdays && $2::int[] AND start_time < $4::time AND end_time > $3::time LIMIT 1`,
    [b.profissional_id, dias, b.inicio, b.fim]);
  if (sob) throw new AppError(409, 'REGRA_SOBREPOSTA', 'Já há uma regra ativa deste profissional nesse dia e horário');
  const { rows: [r] } = await db.query(
    `INSERT INTO protected_slot_rules (tenant_id, professional_id, weekdays, start_time, end_time, release_hours, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ctx.tenantId, b.profissional_id, dias, b.inicio, b.fim, b.liberar_horas, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'protected_slot_rule', entityId: r.id, action: 'inclusao', diff: { ...b, dias_semana: dias } });
  return ver(db, r.id);
}

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  if (!r) throw notFound('Regra de vaga protegida');
  return view(r);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM protected_slot_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de vaga protegida');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADA', 'A regra já está desativada');
  await db.query(`UPDATE protected_slot_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'protected_slot_rule', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Regras ativas dos profissionais informados. */
export async function regras(db: Db, profIds: (string | null | undefined)[]): Promise<Regra[]> {
  const ids = [...new Set(profIds.filter(Boolean))] as string[];
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT id, professional_id, weekdays, start_time::text, end_time::text, release_hours, reason FROM protected_slot_rules WHERE active AND professional_id = ANY($1::uuid[])`, [ids]);
  return rows;
}

const fmt = new Map<string, Intl.DateTimeFormat>();
function local(d: Date, tz: string) {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const parts = Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday), hhmm: `${parts.hour}:${parts.minute}` };
}

/** A regra que protege o horário (ainda não liberado) ou null. */
export function protegida(rs: Regra[], profId: string | null | undefined, start: Date, tz: string, agora = Date.now()) {
  if (!profId || !rs.length) return null;
  const l = local(start, tz);
  const r = rs.find((x) => x.professional_id === profId && x.weekdays.includes(l.dow) && l.hhmm >= x.start_time.slice(0, 5) && l.hhmm < x.end_time.slice(0, 5));
  if (!r) return null;
  const libera = new Date(start.getTime() - r.release_hours * 3_600_000);
  return libera.getTime() <= agora ? null : { regra_id: r.id, motivo: r.reason, liberada_em: r.release_hours ? libera : null };
}

/** Canal automático (bot e portal): a vaga protegida não liberada não é marcada. O encaixe é da equipe. */
export async function verificar(db: Db, ctx: Ctx, a: { professionalId: string | null; start: Date }) {
  if (!ctx.isBot || !a.professionalId) return;
  const v = protegida(await regras(db, [a.professionalId]), a.professionalId, a.start, ctx.timezone);
  if (v) throw new AppError(422, 'VAGA_PROTEGIDA', 'Este horário é reservado pela equipe. Escolha outro horário ou fale com a central de agendamento.');
}
