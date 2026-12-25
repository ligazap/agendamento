/**
 * Fila virtual do dia (ADR-195).
 *  - Com a regra ativa, o paciente com senha aguardando vê no portal a posição na fila da sala (a mesma ordem do
 *    "chamar o próximo": prioridade, horário marcado, chegada) e, se ligada, a previsão de espera.
 *  - Previsão: posição × intervalo médio entre as últimas chamadas da sala no dia (até 10, com pelo menos 2); sem
 *    histórico, os minutos padrão da regra. Arredondada para 5 minutos; é estimativa, não compromisso.
 *  - A recepção vê a fila como o paciente vê (por sala). Uma regra ativa; a nova substitui a anterior; só é desativada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  mostrar_previsao: z.boolean().default(true),
  minutos_padrao: z.number().int().min(3).max(120).default(15),
}).strict();
export const previaSchema = z.object({ sala_id: z.string().uuid().optional() });

const viewRegra = (r: any) => r && ({ id: r.id as string, mostrar_previsao: r.show_estimate as boolean, minutos_padrao: r.default_minutes as number,
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM virtual_queue_settings ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [atual] } = await db.query(`SELECT id FROM virtual_queue_settings WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE virtual_queue_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO virtual_queue_settings (tenant_id, show_estimate, default_minutes, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.mostrar_previsao, b.minutos_padrao, ator(ctx)]);
  await audit(db, ctx, { entity: 'virtual_queue_setting', entityId: r.id, action: 'inclusao', diff: { ...b, substitui: atual?.id ?? null } });
  return config(db);
}
export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM virtual_queue_settings WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'A fila virtual já está desligada');
  await db.query(`UPDATE virtual_queue_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'virtual_queue_setting', entityId: r.id, action: 'desativacao' });
  return config(db);
}

/** Posição e previsão das senhas aguardando de hoje (todas, ou só as do filtro). Sem regra ativa: mapa vazio. */
async function calcular(db: Db, ctx: Ctx, f: { ticketIds?: string[]; salaId?: string }) {
  const { regra } = await config(db);
  if (!regra) return { regra: null, itens: [] as any[] };
  const dia = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `WITH fila AS (
       SELECT q.id, q.code, q.room_id, q.patient_id, r.name AS sala, p.name AS paciente,
              row_number() OVER (PARTITION BY q.room_id ORDER BY q.priority DESC, a.start_at, q.arrived_at) AS posicao
         FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id JOIN rooms r ON r.id = q.room_id JOIN patients p ON p.id = q.patient_id
        WHERE q.day = $1 AND q.status = 'aguardando' AND (q.desk_stage IS NULL OR q.desk_stage = 'liberado')),   -- no guichê ainda não está na fila da sala (ADR-575)
     ritmo AS (
       SELECT room_id, count(*)::int AS chamadas,
              extract(epoch FROM max(first_called_at) - min(first_called_at)) / 60 / nullif(count(*) - 1, 0) AS media
         FROM (SELECT room_id, first_called_at, row_number() OVER (PARTITION BY room_id ORDER BY first_called_at DESC) AS n
                 FROM queue_tickets WHERE day = $1 AND first_called_at IS NOT NULL) u
        WHERE n <= 10 GROUP BY room_id)
     SELECT f.*, rt.chamadas, rt.media FROM fila f LEFT JOIN ritmo rt ON rt.room_id = f.room_id
      WHERE ($2::uuid[] IS NULL OR f.id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR f.room_id = $3)
      ORDER BY f.sala, f.posicao`, [dia, f.ticketIds ?? null, f.salaId ?? null]);
  const itens = rows.map((r: any) => {
    const media = r.chamadas >= 2 && r.media > 0 ? Math.min(120, Math.max(1, Number(r.media))) : regra.minutos_padrao;
    return { senha_id: r.id as string, senha: r.code as string, sala: { id: r.room_id as string, nome: r.sala as string },
      paciente: r.paciente as string, posicao: Number(r.posicao), a_frente: Number(r.posicao) - 1,
      ritmo_min: Math.round(media), base: r.chamadas >= 2 ? 'chamadas_do_dia' as const : 'padrao' as const,
      previsao_min: regra.mostrar_previsao ? Math.max(5, Math.round((Number(r.posicao) * media) / 5) * 5) : null };
  });
  return { regra, itens };
}

/** Portal: posição das senhas do paciente (id da senha → posição). */
export async function doPaciente(db: Db, ctx: Ctx, ticketIds: string[]) {
  if (!ticketIds.length) return new Map<string, { posicao: number; a_frente: number; previsao_min: number | null }>();
  const { itens } = await calcular(db, ctx, { ticketIds });
  return new Map(itens.map((i) => [i.senha_id, { posicao: i.posicao, a_frente: i.a_frente, previsao_min: i.previsao_min }]));
}

/** Recepção: a fila como o paciente vê, por sala (sem o nome no portal; aqui com o nome). */
export async function previa(db: Db, ctx: Ctx, q: z.infer<typeof previaSchema>) {
  const { regra, itens } = await calcular(db, ctx, { salaId: q.sala_id });
  return { regra, itens };
}
