/**
 * Consulta de resultado (ADR-167).
 *  - Regra: o exame (ou todos os exames) leva a uma consulta para o resultado, em até N dias da liberação do laudo.
 *  - Ao liberar o laudo, abre a pendência do paciente (uma por exame), com o prazo e a marca de achado crítico.
 *  - A situação vem da agenda: uma consulta do procedimento da regra marcada depois da liberação cumpre a pendência
 *    (agendada; realizada quando a consulta é realizada). Cancelada, remarcada sem nova ou com falta, volta a pendente;
 *    passado o prazo sem consulta, atrasada. A recepção agenda pela fila ou dispensa com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { decodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { createAppointment } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  exame_id: z.string().uuid().nullable().default(null),   // null = todos os exames
  consulta_id: z.string().uuid(),
  dias: z.number().int().min(1).max(90),
}).strict();
export const listaSchema = z.object({
  situacao: z.enum(['abertas', 'pendentes', 'atrasadas', 'agendadas', 'realizadas', 'dispensadas', 'todas']).default('abertas'),
  busca: z.string().trim().max(80).optional(),
});
export const agendarSchema = z.object({ slot_token: z.string().min(10), aceita_particular: z.boolean().default(false) }).strict();
export const dispensarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

// ---------------------------------------------------------------- regras
const viewRegra = (r: any) => ({ id: r.id as string, exame: r.exam_procedure_id ? { id: r.exam_procedure_id as string, nome: r.exame as string } : null,
  consulta: { id: r.consult_procedure_id as string, nome: r.consulta as string }, dias: r.days as number, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string } });
const SQLR = `SELECT r.*, e.name AS exame, c.name AS consulta FROM result_consult_rules r LEFT JOIN procedures e ON e.id = r.exam_procedure_id
  JOIN procedures c ON c.id = r.consult_procedure_id`;

export async function regras(db: Db) {
  const { rows } = await db.query(`${SQLR} WHERE r.active OR r.deactivated_at > now() - interval '90 days' ORDER BY r.active DESC, e.name NULLS FIRST`);
  return { regras: rows.map(viewRegra) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const tipo = async (id: string) => (await db.query(`SELECT appointment_type::text AS t FROM procedures WHERE id = $1 AND active`, [id])).rows[0]?.t;
  if (b.exame_id) {
    const t = await tipo(b.exame_id);
    if (!t) throw notFound('Exame');
    if (t !== 'exame') throw new AppError(422, 'TIPO_INCOMPATIVEL', 'O procedimento de origem precisa ser um exame');
  }
  const t = await tipo(b.consulta_id);
  if (!t) throw notFound('Consulta');
  if (t !== 'consulta') throw new AppError(422, 'TIPO_INCOMPATIVEL', 'O procedimento do resultado precisa ser uma consulta');
  const { rows: [r] } = await db.query(
    `INSERT INTO result_consult_rules (tenant_id, exam_procedure_id, consult_procedure_id, days, created_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.exame_id, b.consulta_id, b.dias, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há uma regra ativa para este exame: desative-a antes');
  await audit(db, ctx, { entity: 'result_consult_rule', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQLR} WHERE r.id = $1`, [r.id]);
  return viewRegra(x);
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM result_consult_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de consulta de resultado');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'A regra já foi desativada');
  await db.query(`UPDATE result_consult_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'result_consult_rule', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQLR} WHERE r.id = $1`, [id]);
  return viewRegra(x);
}

// ---------------------------------------------------------------- pendências
/** Na liberação do laudo: abre a pendência pela regra do exame (ou a geral). Sem regra, nada. */
export async function abrir(db: Db, ctx: Ctx, examAppointmentId: string, critico: boolean) {
  const { rows: [a] } = await db.query(`SELECT patient_id, procedure_id FROM appointments WHERE id = $1`, [examAppointmentId]);
  if (!a) return null;
  const { rows: [r] } = await db.query(
    `SELECT id, consult_procedure_id, days FROM result_consult_rules WHERE active AND (exam_procedure_id = $1 OR exam_procedure_id IS NULL)
      ORDER BY exam_procedure_id NULLS LAST LIMIT 1`, [a.procedure_id]);
  if (!r) return null;
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [x] } = await db.query(
    `INSERT INTO result_consults (tenant_id, patient_id, exam_appointment_id, rule_id, consult_procedure_id, released_at, due_date, critical)
     VALUES ($1,$2,$3,$4,$5, now(), $6::date + $7::int, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, a.patient_id, examAppointmentId, r.id, r.consult_procedure_id, hoje, r.days, critico]);
  if (x) await audit(db, ctx, { entity: 'result_consult', entityId: x.id, action: 'abertura', diff: { exame: examAppointmentId, prazo_dias: r.days, achado_critico: critico } });
  return x?.id ?? null;
}

const SQL = `
  SELECT rc.*, p.name AS paciente, p.medical_record, ex.protocol AS exame_protocolo, ex.start_at AS exame_inicio, pe.name AS exame,
         pc.name AS consulta, c.id AS c_id, c.protocol AS c_protocolo, c.start_at AS c_inicio, c.status::text AS c_status, pf.name AS c_profissional,
         CASE WHEN rc.status = 'dispensada' THEN 'dispensada' WHEN c.status = 'realizado' THEN 'realizada' WHEN c.id IS NOT NULL THEN 'agendada'
              WHEN rc.due_date < (now() AT TIME ZONE $1)::date THEN 'atrasada' ELSE 'pendente' END AS situacao
    FROM result_consults rc
    JOIN patients p ON p.id = rc.patient_id
    JOIN appointments ex ON ex.id = rc.exam_appointment_id JOIN procedures pe ON pe.id = ex.procedure_id
    JOIN procedures pc ON pc.id = rc.consult_procedure_id
    LEFT JOIN LATERAL (SELECT a.id, a.protocol, a.start_at, a.status, a.professional_id FROM appointments a
                        WHERE a.patient_id = rc.patient_id AND a.procedure_id = rc.consult_procedure_id AND a.created_at >= rc.released_at
                          AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
                        ORDER BY a.start_at LIMIT 1) c ON true
    LEFT JOIN professionals pf ON pf.id = c.professional_id`;

const view = (r: any) => ({ id: r.id as string, situacao: r.situacao as string,
  paciente: { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string },
  exame: { protocolo: r.exame_protocolo as string, nome: r.exame as string, inicio: r.exame_inicio as Date },
  consulta_procedimento: { id: r.consult_procedure_id as string, nome: r.consulta as string },
  liberado_em: r.released_at as Date, prazo: r.due_date as string, achado_critico: r.critical as boolean,
  consulta: r.c_id ? { id: r.c_id as string, protocolo: r.c_protocolo as string, inicio: r.c_inicio as Date, status: r.c_status as string, profissional: r.c_profissional as string | null } : null,
  dispensa: r.dismissed_at ? { em: r.dismissed_at as Date, por: r.dismissed_by as string, motivo: r.dismiss_reason as string } : null });

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const filtro = { abertas: `x.situacao IN ('pendente','atrasada')`, pendentes: `x.situacao = 'pendente'`, atrasadas: `x.situacao = 'atrasada'`,
    agendadas: `x.situacao = 'agendada'`, realizadas: `x.situacao = 'realizada'`, dispensadas: `x.situacao = 'dispensada'`, todas: 'true' }[q.situacao];
  const busca = q.busca ? `%${q.busca}%` : null;
  const { rows } = await db.query(
    `SELECT * FROM (${SQL}) x WHERE ${filtro} AND ($2::text IS NULL OR x.paciente ILIKE $2 OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = x.patient_id AND cp.cpf = nullif(regexp_replace($2, '\\D', '', 'g'), '')))
      ORDER BY (x.situacao = 'atrasada') DESC, x.critical DESC, x.due_date, x.released_at LIMIT 300`, [ctx.timezone, busca]);
  const { rows: [k] } = await db.query(
    `SELECT count(*) FILTER (WHERE situacao = 'pendente')::int AS pendentes, count(*) FILTER (WHERE situacao = 'atrasada')::int AS atrasadas,
            count(*) FILTER (WHERE situacao = 'agendada')::int AS agendadas,
            count(*) FILTER (WHERE situacao IN ('pendente','atrasada') AND critical)::int AS criticas_abertas,
            count(*) FILTER (WHERE situacao = 'realizada' AND released_at > now() - interval '30 days')::int AS realizadas_30,
            count(*) FILTER (WHERE c_id IS NOT NULL AND released_at > now() - interval '30 days')::int AS marcadas_30,
            count(*) FILTER (WHERE c_id IS NOT NULL AND released_at > now() - interval '30 days' AND (c_inicio AT TIME ZONE $1)::date <= due_date)::int AS no_prazo_30
       FROM (${SQL}) x`, [ctx.timezone]);
  return { pendencias: rows.map(view), contagem: { pendentes: k.pendentes, atrasadas: k.atrasadas, agendadas: k.agendadas, criticas_abertas: k.criticas_abertas,
    realizadas_30_dias: k.realizadas_30, consulta_no_prazo_pct: k.marcadas_30 ? Math.round((k.no_prazo_30 / k.marcadas_30) * 1000) / 10 : null } };
}

async function uma(db: Db, ctx: Ctx, id: string, lock = false) {
  if (lock) await db.query(`SELECT 1 FROM result_consults WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [r] } = await db.query(`SELECT * FROM (${SQL}) x WHERE x.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Consulta de resultado');
  return r;
}

export async function ver(db: Db, ctx: Ctx, id: string) { return view(await uma(db, ctx, id)); }

export async function agendar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof agendarSchema>) {
  const r = await uma(db, ctx, id, true);
  if (!['pendente', 'atrasada'].includes(r.situacao)) throw new AppError(409, 'PENDENCIA_FECHADA', `A consulta de resultado está ${r.situacao}`);
  const slot = decodeSlot(b.slot_token, ctx.tenantId);
  if (slot.pc !== r.consult_procedure_id) throw new AppError(422, 'PROCEDIMENTO_DIFERENTE', `Escolha um horário de ${r.consulta}`);
  const ap = await createAppointment(db, ctx, { slot_token: b.slot_token, paciente: { id: r.patient_id }, aceita_particular: b.aceita_particular,
    observacoes: `Consulta de resultado: ${r.exame} (${r.exame_protocolo})` });
  await audit(db, ctx, { entity: 'result_consult', entityId: id, action: 'agendamento', diff: { consulta: ap.protocolo } });
  return view(await uma(db, ctx, id));
}

export async function dispensar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof dispensarSchema>) {
  const r = await uma(db, ctx, id, true);
  if (!['pendente', 'atrasada'].includes(r.situacao)) throw new AppError(409, 'PENDENCIA_FECHADA', `A consulta de resultado está ${r.situacao}`);
  await db.query(`UPDATE result_consults SET status = 'dispensada', dismissed_at = now(), dismissed_by = $2, dismiss_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'result_consult', entityId: id, action: 'dispensa', reason: b.motivo });
  return view(await uma(db, ctx, id));
}
