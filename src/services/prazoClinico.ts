/**
 * Prazo clínico na lista de espera (ADR-207).
 *  - A equipe marca na entrada da lista de espera até quando o paciente precisa ser atendido (data-limite clínica), o
 *    motivo e a janela de alerta (1 a 60 dias antes; padrão 7). Mudar ou tirar o prazo é auditado e rearma o aviso.
 *  - Dentro da janela (ou com o prazo vencido), a entrada passa à frente na oferta da vaga liberada (oferta em cascata e
 *    aviso da lista), antes da prioridade; entre elas, o prazo mais curto primeiro.
 *  - pg_cron diário (enqueue_waitlist_deadline_alerts): ao entrar na janela, um aviso único para a equipe (waitlist.deadline_near).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const definirSchema = z.object({
  prazo_clinico: isoDia.nullable(),
  motivo: z.string().trim().min(3).max(300).optional(),
  dias_alerta: z.number().int().min(1).max(60).default(7),
}).strict().refine((b) => b.prazo_clinico === null || b.motivo, { message: 'Informe o motivo do prazo', path: ['motivo'] });
export const painelSchema = z.object({ situacao: z.enum(['todos', 'vencido', 'alerta', 'no_prazo']).default('todos') });

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof definirSchema>) {
  const { rows: [w] } = await db.query(`SELECT * FROM waitlist WHERE id = $1 FOR UPDATE`, [id]);
  if (!w) throw notFound('Entrada da lista de espera');
  if (!['aguardando', 'notificado'].includes(w.status)) throw new AppError(409, 'ENTRADA_ENCERRADA', `A entrada está ${w.status}`);
  if (b.prazo_clinico !== null && b.prazo_clinico < hojeDe(ctx)) throw new AppError(422, 'PRAZO_PASSADO', 'O prazo clínico não pode ser no passado');
  if (b.prazo_clinico === null && !w.clinical_deadline) throw new AppError(422, 'SEM_PRAZO', 'A entrada não tem prazo clínico');
  if (b.prazo_clinico === null) {
    await db.query(`UPDATE waitlist SET clinical_deadline = NULL, deadline_reason = NULL, deadline_alert_days = 7, deadline_set_by = NULL,
                           deadline_set_at = NULL, deadline_alerted_at = NULL WHERE id = $1`, [id]);
  } else {
    await db.query(`UPDATE waitlist SET clinical_deadline = $2, deadline_reason = $3, deadline_alert_days = $4, deadline_set_by = $5,
                           deadline_set_at = now(), deadline_alerted_at = NULL WHERE id = $1`, [id, b.prazo_clinico, b.motivo, b.dias_alerta, ator(ctx)]);
  }
  await audit(db, ctx, { entity: 'waitlist', entityId: id, action: b.prazo_clinico === null ? 'prazo_removido' : 'prazo_clinico', reason: b.motivo,
    diff: { anterior: w.clinical_deadline ?? null, novo: b.prazo_clinico, dias_alerta: b.prazo_clinico === null ? null : b.dias_alerta } });
  return { waitlist_id: id, prazo_clinico: b.prazo_clinico, motivo: b.prazo_clinico === null ? null : b.motivo, dias_alerta: b.prazo_clinico === null ? null : b.dias_alerta };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(
    `SELECT w.id, w.status, w.priority, w.type, w.created_at, w.clinical_deadline, w.deadline_reason, w.deadline_alert_days,
            w.deadline_set_by, w.deadline_set_at, w.deadline_alerted_at, p.name, p.medical_record, coalesce(pr.name, s.name) AS servico,
            pf.name AS profissional, w.clinical_deadline - $1::date AS dias
       FROM waitlist w JOIN patients p ON p.id = w.patient_id LEFT JOIN procedures pr ON pr.id = w.procedure_id
       LEFT JOIN specialties s ON s.id = w.specialty_id LEFT JOIN professionals pf ON pf.id = w.professional_id
      WHERE w.status IN ('aguardando','notificado') AND w.clinical_deadline IS NOT NULL
      ORDER BY w.clinical_deadline, w.created_at LIMIT 500`, [hoje]);
  const { rows: [sem] } = await db.query(
    `SELECT count(*)::int AS n FROM waitlist WHERE status IN ('aguardando','notificado') AND clinical_deadline IS NULL`);
  const itens = rows.map((r: any) => ({
    id: r.id as string, situacao: r.dias < 0 ? 'vencido' : r.dias <= r.deadline_alert_days ? 'alerta' : 'no_prazo',
    prazo_clinico: r.clinical_deadline, dias_restantes: r.dias as number, dias_alerta: r.deadline_alert_days, motivo: r.deadline_reason,
    aviso_enviado: r.deadline_alerted_at, fila: { status: r.status, prioridade: r.priority, tipo: r.type, desde: r.created_at },
    paciente: { nome: r.name, prontuario: r.medical_record }, servico: r.servico, profissional: r.profissional,
    definido: { por: r.deadline_set_by, em: r.deadline_set_at },
  }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { hoje, resumo: { com_prazo: itens.length, vencidos: conta('vencido'), em_alerta: conta('alerta'), no_prazo: conta('no_prazo'), sem_prazo: sem.n },
    itens: q.situacao === 'todos' ? itens : itens.filter((i) => i.situacao === q.situacao) };
}
