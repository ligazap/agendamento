/**
 * Limite de marcações futuras por paciente (ADR-191).
 *  - Regra geral (todos os agendamentos), por tipo (consulta, exame, cirurgia, infusão) ou por especialidade: máximo de
 *    agendamentos futuros (agendados ou confirmados) do paciente. Vale toda regra ativa que alcança o novo agendamento.
 *  - Bot e portal: 422 LIMITE_MARCACOES_FUTURAS (e o bloqueio já aparece na busca de horários). Equipe: marca com o
 *    aviso. A remarcação (o próprio agendamento), as séries e as jornadas não contam.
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
  maximo: z.number().int().min(1).max(30),
}).strict().refine((b) => !(b.tipo && b.especialidade_id), { message: 'informe o tipo ou a especialidade, não os dois', path: ['tipo'] });

const escopo = (r: any) => (r.specialty_id ? `de ${r.specialty_name ?? 'especialidade'}` : r.appointment_type ? `de ${TIPOS[r.appointment_type as keyof typeof TIPOS]}` : 'no total');
const view = (r: any) => ({ id: r.id as string, tipo: r.appointment_type as string | null,
  especialidade: r.specialty_id ? { id: r.specialty_id, nome: r.specialty_name } : null, maximo: r.max_future as number,
  descricao: `Até ${r.max_future} agendamento(s) futuro(s) ${escopo(r)}`, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT l.*, s.name AS specialty_name FROM future_booking_limits l LEFT JOIN specialties s ON s.id = l.specialty_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY l.active DESC, l.appointment_type NULLS FIRST, s.name NULLS FIRST, l.created_at DESC LIMIT 300`);
  return { regras: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE l.id = $1`, [id]);
  if (!r) throw notFound('Limite de marcações');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.especialidade_id) {
    const { rows: [s] } = await db.query(`SELECT id FROM specialties WHERE id = $1`, [b.especialidade_id]);
    if (!s) throw notFound('Especialidade');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO future_booking_limits (tenant_id, appointment_type, specialty_id, max_future, created_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.tipo ?? null, b.especialidade_id ?? null, b.maximo, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há um limite ativo com este escopo: desative o atual antes');
  await audit(db, ctx, { entity: 'future_booking_limit', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM future_booking_limits WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Limite de marcações');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'O limite já está desativado');
  await db.query(`UPDATE future_booking_limits SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'future_booking_limit', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Regras que alcançam o agendamento e já estão cheias para o paciente (com a contagem). */
export async function excedidos(db: Db, a: { patientId: string; tipo: string; specialtyId: string | null; ignoreId?: string | null }) {
  const { rows } = await db.query(
    `SELECT l.*, s.name AS specialty_name,
            (SELECT count(*)::int FROM appointments ap
              WHERE ap.patient_id = $1 AND ap.status IN ('agendado','confirmado') AND ap.start_at > now()
                AND ($4::uuid IS NULL OR ap.id <> $4)
                AND (l.appointment_type IS NULL OR ap.type::text = l.appointment_type)
                AND (l.specialty_id IS NULL OR ap.specialty_id = l.specialty_id)) AS futuros
       FROM future_booking_limits l LEFT JOIN specialties s ON s.id = l.specialty_id
      WHERE l.active AND (l.appointment_type IS NULL OR l.appointment_type = $2) AND (l.specialty_id IS NULL OR l.specialty_id = $3)`,
    [a.patientId, a.tipo, a.specialtyId, a.ignoreId ?? null]);
  return rows.filter((r: any) => r.futuros >= r.max_future).map((r: any) => ({ ...view(r), futuros: r.futuros as number }));
}

const texto = (x: { maximo: number; futuros: number; descricao: string }) =>
  `O paciente já tem ${x.futuros} agendamento(s) futuro(s); o limite é ${x.descricao.replace(/^Até /, '').replace(/ agendamento\(s\) futuro\(s\)/, '')}`;

/** Na busca do canal automático: o bloqueio (ou null). */
export async function bloqueio(db: Db, a: { patientId: string; tipo: string; specialtyId: string | null }) {
  const e = await excedidos(db, a);
  return e.length ? { codigo: 'LIMITE_MARCACOES_FUTURAS', mensagem: `${texto(e[0])}. Para marcar outro, fale com a central de agendamento ou cancele um dos atuais.` } : null;
}

/** No agendamento: bot e portal barram; a equipe marca com o aviso. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; tipo: string; specialtyId: string | null; ignoreId?: string | null }) {
  const e = await excedidos(db, a);
  if (!e.length) return [];
  if (ctx.isBot) throw new AppError(422, 'LIMITE_MARCACOES_FUTURAS',
    `${texto(e[0])}. Para marcar outro, fale com a central de agendamento ou cancele um dos atuais.`, { limites: e.map((x) => ({ descricao: x.descricao, futuros: x.futuros })) });
  return e.map((x) => `Limite de marcações: ${texto(x)}.`);
}
