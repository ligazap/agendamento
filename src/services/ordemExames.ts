/**
 * Ordem dos exames no mesmo dia (ADR-242).
 *  - O admin cadastra pares "primeiro → depois" (ex.: ultrassom de abdome antes da tomografia com contraste; cintilografia
 *    antes do exame com iodo), com o motivo e o modo: avisar ou bloquear. Um par ativo só, em qualquer sentido; só desativado.
 *  - Na marcação, olha os exames ativos do paciente no mesmo dia (fuso do hospital): na ordem errada, o modo bloquear
 *    recusa (422 ORDEM_EXAMES, em todos os canais) e o modo avisar devolve o aviso. A busca com o paciente não oferece
 *    os horários que o bloqueio recusaria (filtro único da busca).
 *  - Painel do dia: os pares de exames do mesmo paciente na ordem errada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;

export const regraSchema = z.object({
  primeiro_id: z.string().uuid(),
  depois_id: z.string().uuid(),
  modo: z.enum(['avisar', 'bloquear']),
  motivo: z.string().trim().min(5).max(300),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Mesmo dia local; `o` é o outro agendamento, `t` o instante do novo, `tz` o fuso. */
const MESMO_DIA = (o: string, t: string, tz: string) => `(${o}.start_at AT TIME ZONE ${tz})::date = (${t} AT TIME ZONE ${tz})::date`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM exam_order_rules eo JOIN appointments ao ON ao.patient_id = $3
     AND ao.status IN ${ATIVOS} AND ${MESMO_DIA('ao', 'c.start_at', '$4')}
   WHERE eo.active AND eo.mode = 'bloquear'
     AND ((eo.first_procedure_id = $7 AND ao.procedure_id = eo.then_procedure_id AND ao.start_at < c.start_at)
       OR (eo.then_procedure_id = $7 AND ao.procedure_id = eo.first_procedure_id AND ao.start_at > c.start_at))))`;

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT eo.*, p1.name AS primeiro, p2.name AS depois FROM exam_order_rules eo
       JOIN procedures p1 ON p1.id = eo.first_procedure_id JOIN procedures p2 ON p2.id = eo.then_procedure_id
      ORDER BY eo.active DESC, p1.name LIMIT 300`);
  const { rows: procs } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY name LIMIT 300`);
  return { itens: rows.map((r: any) => ({ id: r.id, primeiro: { id: r.first_procedure_id, nome: r.primeiro }, depois: { id: r.then_procedure_id, nome: r.depois },
      modo: r.mode, motivo: r.reason, ativa: r.active, criada: { em: r.created_at, por: r.created_by } })),
    procedimentos: procs.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  if (b.primeiro_id === b.depois_id) throw new AppError(422, 'REGRA_INVALIDA', 'Escolha dois exames diferentes');
  const { rows } = await db.query(`SELECT id FROM procedures WHERE id = ANY($1::uuid[])`, [[b.primeiro_id, b.depois_id]]);
  if (rows.length !== 2) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(
    `SELECT id FROM exam_order_rules WHERE active AND ((first_procedure_id = $1 AND then_procedure_id = $2) OR (first_procedure_id = $2 AND then_procedure_id = $1))`,
    [b.primeiro_id, b.depois_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma regra ativa para estes dois exames', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO exam_order_rules (tenant_id, first_procedure_id, then_procedure_id, mode, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.primeiro_id, b.depois_id, b.modo, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_order_rule', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM exam_order_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de ordem dos exames');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE exam_order_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_order_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT, na mesma transação). */
export async function verificar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows } = await db.query(
    `SELECT eo.mode, eo.reason, p1.name AS primeiro, p2.name AS depois, ao.start_at AS outro_inicio
       FROM exam_order_rules eo JOIN procedures p1 ON p1.id = eo.first_procedure_id JOIN procedures p2 ON p2.id = eo.then_procedure_id
       JOIN appointments ao ON ao.patient_id = $2 AND ao.status IN ${ATIVOS} AND ao.id <> $5 AND ao.id IS DISTINCT FROM $6
        AND ${MESMO_DIA('ao', '$3::timestamptz', '$4')}
      WHERE eo.active AND ((eo.first_procedure_id = $1 AND ao.procedure_id = eo.then_procedure_id AND ao.start_at < $3)
                        OR (eo.then_procedure_id = $1 AND ao.procedure_id = eo.first_procedure_id AND ao.start_at > $3))
      ORDER BY (eo.mode = 'bloquear') DESC`, [a.procedureId, a.patientId, a.start, ctx.timezone, a.appointmentId, a.ignoreId ?? null]);
  if (!rows.length) return null;
  const r = rows[0];
  const texto = `${r.primeiro} deve vir antes de ${r.depois} no mesmo dia (${r.reason})`;
  if (r.mode === 'bloquear') throw new AppError(422, 'ORDEM_EXAMES', `Ordem dos exames: ${texto}. Escolha outro horário.`, { primeiro: r.primeiro, depois: r.depois });
  return `Ordem dos exames: ${texto}.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT eo.id AS regra_id, eo.mode, eo.reason, p1.name AS primeiro, p2.name AS depois, p.name, p.medical_record,
            a1.id AS a1, a1.start_at AS i1, a1.protocol AS pr1, a2.id AS a2, a2.start_at AS i2, a2.protocol AS pr2
       FROM exam_order_rules eo
       JOIN appointments a1 ON a1.procedure_id = eo.first_procedure_id AND a1.status IN ${ATIVOS} AND (a1.start_at AT TIME ZONE $2)::date = $1::date
       JOIN appointments a2 ON a2.procedure_id = eo.then_procedure_id AND a2.patient_id = a1.patient_id AND a2.status IN ${ATIVOS}
        AND (a2.start_at AT TIME ZONE $2)::date = $1::date AND a2.start_at < a1.start_at
       JOIN procedures p1 ON p1.id = eo.first_procedure_id JOIN procedures p2 ON p2.id = eo.then_procedure_id
       JOIN patients p ON p.id = a1.patient_id
      WHERE eo.active ORDER BY a2.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ regra_id: r.regra_id, modo: r.mode, motivo: r.reason, paciente: { nome: r.name, prontuario: r.medical_record },
    deveria_ser_primeiro: { exame: r.primeiro, agendamento_id: r.a1, protocolo: r.pr1, inicio: r.i1 },
    marcado_antes: { exame: r.depois, agendamento_id: r.a2, protocolo: r.pr2, inicio: r.i2 } }));
  return { data: dia, resumo: { fora_de_ordem: itens.length }, itens };
}
