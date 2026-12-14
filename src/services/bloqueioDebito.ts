/**
 * Bloqueio por débito (ADR-200).
 *  - Regra do hospital: valor mínimo em aberto e dias de atraso (desde o atendimento particular realizado e não pago
 *    mais antigo, como na cobrança, ADR-085), com uma mensagem opcional. Uma regra ativa; a nova substitui a anterior.
 *  - Bot e portal: 422 DEBITO_EM_ABERTO (e o bloqueio já aparece na busca de horários), sem o valor: a orientação de
 *    procurar o financeiro. A equipe marca com o aviso (com o valor). A promessa de pagamento em dia suspende o bloqueio.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MENSAGEM_PADRAO = 'Há uma pendência financeira no seu cadastro. Para marcar, fale com o financeiro do hospital.';
export const regraSchema = z.object({
  valor_minimo: z.number().min(0).max(1_000_000),
  dias_minimos: z.number().int().min(0).max(365),
  mensagem: z.string().trim().min(5).max(300).optional(),
}).strict();

const viewRegra = (r: any) => r && ({ id: r.id as string, valor_minimo: Number(r.min_amount), dias_minimos: r.min_days as number, mensagem: r.message as string | null,
  ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM debt_block_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [atual] } = await db.query(`SELECT id FROM debt_block_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE debt_block_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO debt_block_rules (tenant_id, min_amount, min_days, message, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.valor_minimo, b.dias_minimos, b.mensagem ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'debt_block_rule', entityId: r.id, action: 'inclusao', diff: { ...b, substitui: atual?.id ?? null } });
  return config(db);
}
export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM debt_block_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'O bloqueio por débito já está desligado');
  await db.query(`UPDATE debt_block_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'debt_block_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}

/**
 * Numa ida ao banco: a regra ativa (se houver), o bloqueio que ela dá ao paciente e a pendência geral (atendimentos particulares
 * realizados e não pagos mais taxas pendentes, ADR-175), usada pela configuração antiga `block_on_financial_pendency` quando não há regra.
 */
export async function avaliar(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [r] } = await db.query(
    `SELECT g.min_amount::float AS minimo, g.min_days, g.message, g.id IS NOT NULL AS regra,
            d.n, d.total, d.desde::text AS desde, ((now() AT TIME ZONE $2)::date - d.desde) AS dias, t.n AS taxas_n, t.total AS taxas_total,
            coalesce(pm.outcome = 'promessa' AND pm.promised_on >= (now() AT TIME ZONE $2)::date, false) AS promessa_em_dia
       FROM (SELECT count(*)::int AS n, coalesce(sum(f.amount_expected), 0)::float AS total, min((a.start_at AT TIME ZONE $2)::date) AS desde
               FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
              WHERE f.patient_id = $1 AND f.status = 'particular_pendente' AND a.status = 'realizado') d
      CROSS JOIN (SELECT count(*)::int AS n, coalesce(sum(amount), 0)::float AS total FROM appointment_fees WHERE patient_id = $1 AND status = 'pendente') t
       LEFT JOIN debt_block_rules g ON g.active
       LEFT JOIN LATERAL (SELECT outcome, promised_on FROM collection_contacts x WHERE x.patient_id = $1 AND NOT x.automatic
                           ORDER BY x.created_at DESC LIMIT 1) pm ON g.id IS NOT NULL`, [patientId, ctx.timezone]);
  const pendencia = { quantidade: r.n + r.taxas_n, total: Math.round((r.total + r.taxas_total) * 100) / 100, ...(r.taxas_n ? { taxas: r.taxas_n as number } : {}) };
  const bloqueado = r.regra && r.n > 0 && r.total > 0 && r.total >= r.minimo && r.dias >= r.min_days && !r.promessa_em_dia;
  return { regra: r.regra as boolean, pendencia,
    bloqueio: bloqueado ? { total: Math.round(r.total * 100) / 100, desde: r.desde as string, dias: r.dias as number, mensagem: (r.message as string | null) ?? MENSAGEM_PADRAO } : null };
}
export type Avaliacao = Awaited<ReturnType<typeof avaliar>>;

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Busca de horários do canal automático (bot e portal): o bloqueio da regra (ou null). */
export const bloqueioDe = (a: Avaliacao) => (a.bloqueio ? { codigo: 'DEBITO_EM_ABERTO', mensagem: a.bloqueio.mensagem } : null);

/**
 * Agendamento. Com a regra: bot e portal barram (422 DEBITO_EM_ABERTO, sem o valor); a equipe marca com o aviso.
 * Sem a regra: vale a configuração antiga (qualquer pendência barra, em todos os canais).
 */
export function verificar(ctx: Ctx, a: Avaliacao): string[] {
  if (!a.regra) {
    if (ctx.settings.block_on_financial_pendency && a.pendencia.quantidade > 0)
      throw new AppError(422, 'PENDENCIA_FINANCEIRA',
        `Paciente possui ${a.pendencia.quantidade} pendência(s) financeira(s) (R$ ${a.pendencia.total.toFixed(2)}). Encaminhe ao setor financeiro.`, a.pendencia);
    return [];
  }
  const s = a.bloqueio;
  if (!s) return [];
  if (ctx.isBot) throw new AppError(422, 'DEBITO_EM_ABERTO', s.mensagem);
  return [`Débito em aberto: ${brl(s.total)} de atendimento particular desde ${s.desde.split('-').reverse().join('/')} (${s.dias} dias).`];
}
