/**
 * Limite diário por profissional (ADR-177).
 *  - Teto de atendimentos do profissional no dia, na manhã (antes das 12h) ou na tarde, nos dias da semana da regra,
 *    além da grade. Uma regra ativa por profissional e turno; dia e turno valem juntos.
 *  - Contam agendado, confirmado, em atendimento e realizado; o encaixe não conta nem é barrado.
 *  - Bot e portal: o turno cheio some da busca, e a marcação → 422 LIMITE_DIARIO_PROFISSIONAL.
 *  - Equipe: vê o horário marcado e só marca com a justificativa (`limite_dispensa`), que fica nos avisos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TURNOS = { dia: 'Dia inteiro', manha: 'Manhã', tarde: 'Tarde' } as const;
type Turno = keyof typeof TURNOS;
export const criarSchema = z.object({
  profissional_id: z.string().uuid(),
  dias_semana: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  turno: z.enum(['dia', 'manha', 'tarde']),
  maximo: z.number().int().min(1).max(200),
  motivo: z.string().trim().min(3).max(120).optional(),
}).strict();

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
type Regra = { id: string; professional_id: string; weekdays: number[]; shift: Turno; max_appointments: number };
const view = (r: any) => ({ id: r.id as string, profissional: { id: r.professional_id, nome: r.professional_name },
  dias_semana: r.weekdays as number[], dias_nome: (r.weekdays as number[]).map((d) => DIAS[d]).join(', '),
  turno: r.shift as Turno, turno_nome: TURNOS[r.shift as Turno], maximo: r.max_appointments as number, motivo: r.reason as string | null,
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT l.*, pf.name AS professional_name FROM professional_daily_limits l JOIN professionals pf ON pf.id = l.professional_id`;

export async function lista(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL} ORDER BY l.active DESC, pf.name, l.shift LIMIT 300`);
  // uso de hoje, para o painel
  const { rows: [{ hoje }] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  const usoHoje = new Map<string, Record<Turno, number>>();
  for (const pf of new Set(rows.filter((r) => r.active).map((r) => r.professional_id as string))) usoHoje.set(pf, await uso(db, ctx, pf, hoje));
  return { hoje, limites: rows.map((r) => ({ ...view(r), hoje: r.active && r.weekdays.includes(new Date(`${hoje}T12:00:00Z`).getUTCDay())
    ? { usados: usoHoje.get(r.professional_id)?.[r.shift as Turno] ?? 0 } : null })) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE l.id = $1`, [id]);
  if (!r) throw notFound('Limite diário');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  const dias = [...new Set(b.dias_semana)].sort();
  const { rows: [r] } = await db.query(
    `INSERT INTO professional_daily_limits (tenant_id, professional_id, weekdays, shift, max_appointments, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.profissional_id, dias, b.turno, b.maximo, b.motivo ?? null, ator(ctx)]);
  if (!r) throw new AppError(409, 'LIMITE_EXISTENTE', 'Já há um limite ativo deste profissional neste turno: desative o atual antes');
  await audit(db, ctx, { entity: 'professional_daily_limit', entityId: r.id, action: 'inclusao', diff: { ...b, dias_semana: dias } });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM professional_daily_limits WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Limite diário');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'O limite já está desativado');
  await db.query(`UPDATE professional_daily_limits SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_daily_limit', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

export async function regras(db: Db, profIds: (string | null | undefined)[]): Promise<Regra[]> {
  const ids = [...new Set(profIds.filter(Boolean))] as string[];
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT id, professional_id, weekdays, shift, max_appointments FROM professional_daily_limits WHERE active AND professional_id = ANY($1::uuid[])`, [ids]);
  return rows;
}

/** Atendimentos que contam no dia local do profissional: dia, manhã e tarde. */
export async function uso(db: Db, ctx: Ctx, profId: string, dia: string, ignoreId?: string | null): Promise<Record<Turno, number>> {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS dia, count(*) FILTER (WHERE (start_at AT TIME ZONE $3)::time < '12:00')::int AS manha,
            count(*) FILTER (WHERE (start_at AT TIME ZONE $3)::time >= '12:00')::int AS tarde
       FROM appointments WHERE professional_id = $1 AND status IN ('agendado','confirmado','em_atendimento','realizado')
        AND subtype IS DISTINCT FROM 'encaixe' AND (start_at AT TIME ZONE $3)::date = $2::date AND ($4::uuid IS NULL OR id <> $4)`,
    [profId, dia, ctx.timezone, ignoreId ?? null]);
  return r;
}

const fmt = new Map<string, Intl.DateTimeFormat>();
export function local(d: Date, tz: string) {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const dia = `${p.year}-${p.month}-${p.day}`;
  return { dia, dow: new Date(`${dia}T12:00:00Z`).getUTCDay(), turno: (`${p.hour}:${p.minute}` < '12:00' ? 'manha' : 'tarde') as Turno };
}

/** A regra estourada pelo horário (com o uso atual), ou null. */
export function cheio(rs: Regra[], profId: string | null | undefined, start: Date, tz: string, u: Record<Turno, number>) {
  if (!profId) return null;
  const l = local(start, tz);
  const r = rs.find((x) => x.professional_id === profId && x.weekdays.includes(l.dow) && (x.shift === 'dia' || x.shift === l.turno)
    && u[x.shift] >= x.max_appointments);
  return r ? { regra_id: r.id, turno: r.shift, turno_nome: TURNOS[r.shift], maximo: r.max_appointments, usados: u[r.shift] } : null;
}

/** No agendamento: bot barra; equipe só com a justificativa. Devolve os avisos. */
export async function verificar(db: Db, ctx: Ctx, a: { professionalId: string | null; start: Date; ignoreId?: string | null; dispensa?: string }) {
  if (!a.professionalId) return [];
  const rs = await regras(db, [a.professionalId]);
  if (!rs.length) return [];
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('limite:' || $1::text || ':' || $2::text))`, [a.professionalId, local(a.start, ctx.timezone).dia]);
  const c = cheio(rs, a.professionalId, a.start, ctx.timezone, await uso(db, ctx, a.professionalId, local(a.start, ctx.timezone).dia, a.ignoreId));
  if (!c) return [];
  const txt = `Limite de ${c.maximo} atendimento(s) do profissional (${c.turno_nome.toLowerCase()}) atingido: ${c.usados} marcados`;
  if (ctx.isBot) throw new AppError(422, 'LIMITE_DIARIO_PROFISSIONAL', 'A agenda deste profissional está completa neste turno. Escolha outro dia ou horário.');
  if (!a.dispensa) throw new AppError(422, 'LIMITE_DIARIO_PROFISSIONAL', `${txt}. Para marcar mesmo assim, informe a justificativa (limite_dispensa).`, c);
  return [`${txt}; marcado com justificativa: ${a.dispensa}`];
}
