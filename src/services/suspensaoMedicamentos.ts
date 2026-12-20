/**
 * Suspensão de medicamentos no preparo (ADR-236).
 *  - O admin cadastra, por preparo, os remédios a suspender: antes do exame (ex.: semaglutida 7 dias antes da sedação,
 *    ferro oral 7 dias antes da colonoscopia) ou depois (ex.: metformina 48 h depois do contraste iodado). Só desativadas.
 *  - Na marcação: aviso com as orientações. Com regra "antes" ativa, abre a checagem do agendamento.
 *  - Antes do check-in, a recepção registra, uma vez, para cada regra "antes": se o paciente usa e se suspendeu.
 *    Usa e não suspendeu: o check-in para (MEDICAMENTO_NAO_SUSPENSO) até a liberação médica (admin: médico e motivo).
 *    Sem o registro: MEDICAMENTO_SUSPENSAO_PENDENTE.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const prazo = (h: number) => (h % 24 === 0 ? `${h / 24} dia(s)` : `${h} h`);

export const regraSchema = z.object({
  preparo_id: z.string().uuid(),
  medicamento: z.string().trim().min(3).max(120),
  quando: z.enum(['antes', 'depois']),
  horas: z.number().int().min(1).max(720),
  orientacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const registroSchema = z.object({
  itens: z.array(z.object({ regra_id: z.string().uuid(), usa: z.boolean(), suspendeu: z.boolean().optional() }).strict()).min(1).max(30),
}).strict();
export const liberarSchema = z.object({ medico: z.string().trim().min(3).max(120), motivo: z.string().trim().min(5).max(500) }).strict();
export const painelSchema = z.object({ situacao: z.enum(['abertas', 'todas']).optional() });

const regraView = (r: any) => ({ id: r.id, preparo_id: r.preparo_id, preparo: r.preparo, medicamento: r.drug, quando: r.timing, horas: r.hours,
  prazo: prazo(r.hours), orientacao: r.guidance, ativa: r.active, criada: { em: r.created_at, por: r.created_by } });

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT m.*, pp.title AS preparo FROM medication_hold_rules m JOIN preparos pp ON pp.id = m.preparo_id
      ORDER BY m.active DESC, pp.title, m.timing, m.drug LIMIT 300`);
  const { rows: preps } = await db.query(`SELECT id, title, code FROM preparos ORDER BY title LIMIT 200`);
  return { itens: rows.map(regraView), preparos: preps.map((p: any) => ({ id: p.id, nome: p.title, codigo: p.code })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [pp] } = await db.query(`SELECT id FROM preparos WHERE id = $1`, [b.preparo_id]);
  if (!pp) throw notFound('Preparo');
  const { rows: [dup] } = await db.query(
    `SELECT id FROM medication_hold_rules WHERE active AND preparo_id = $1 AND lower(drug) = lower($2) AND timing = $3`, [b.preparo_id, b.medicamento, b.quando]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe esta regra ativa para o preparo', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO medication_hold_rules (tenant_id, preparo_id, drug, timing, hours, guidance, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.preparo_id, b.medicamento, b.quando, b.horas, b.orientacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'medication_hold_rule', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM medication_hold_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de suspensão');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE medication_hold_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'medication_hold_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function regrasDoPreparo(db: Db, preparoId: string) {
  const { rows } = await db.query(`SELECT * FROM medication_hold_rules WHERE preparo_id = $1 AND active ORDER BY timing, drug`, [preparoId]);
  return rows;
}

/** Na marcação (depois do INSERT): aviso com as orientações; com regra "antes", abre a checagem. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; preparoId: string | null }) {
  if (!a.preparoId) return null;
  const rs = await regrasDoPreparo(db, a.preparoId);
  if (!rs.length) return null;
  if (rs.some((r: any) => r.timing === 'antes'))
    await db.query(`INSERT INTO medication_hold_checks (tenant_id, appointment_id, patient_id) VALUES ($1,$2,$3)`, [ctx.tenantId, a.appointmentId, a.patientId]);
  return 'Medicamentos: ' + rs.map((r: any) => `${r.timing === 'antes' ? 'suspender' : 'não tomar'} ${r.drug} ${prazo(r.hours)} ${r.timing === 'antes' ? 'antes' : 'depois'} do exame${r.guidance ? ` (${r.guidance})` : ''}`).join('; ') + '.';
}

async function checagem(db: Db, appointmentId: string, lock = false) {
  const { rows: [k] } = await db.query(
    `SELECT k.*, a.status::text AS ag_status, pr.preparo_id FROM medication_hold_checks k JOIN appointments a ON a.id = k.appointment_id
       JOIN procedures pr ON pr.id = a.procedure_id WHERE k.appointment_id = $1 ${lock ? 'FOR UPDATE OF k' : ''}`, [appointmentId]);
  return k;
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  const k = await checagem(db, appointmentId, true);
  if (!k) throw new AppError(422, 'SUSPENSAO_NAO_EXIGIDA', 'O preparo deste exame não tem remédio a suspender antes');
  if (!['agendado', 'confirmado'].includes(k.ag_status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${k.ag_status}`);
  if (k.status !== 'pendente') throw new AppError(409, 'SUSPENSAO_JA_REGISTRADA', 'A checagem dos medicamentos deste exame já foi registrada', { id: k.id });
  const antes = (await regrasDoPreparo(db, k.preparo_id)).filter((r: any) => r.timing === 'antes');
  const porId = new Map(b.itens.map((i) => [i.regra_id, i]));
  const faltam = antes.filter((r: any) => !porId.has(r.id));
  if (faltam.length || porId.size !== b.itens.length || b.itens.some((i) => !antes.some((r: any) => r.id === i.regra_id)))
    throw new AppError(422, 'SUSPENSAO_INCOMPLETA', 'Responda uma vez cada remédio a suspender deste preparo', { faltam: faltam.map((r: any) => ({ regra_id: r.id, medicamento: r.drug })) });
  if (b.itens.some((i) => i.usa && i.suspendeu === undefined)) throw new AppError(422, 'SUSPENSAO_INCOMPLETA', 'Para o remédio em uso, informe se foi suspenso');
  const itens = antes.map((r: any) => { const i = porId.get(r.id)!; return { regra_id: r.id, medicamento: r.drug, prazo: prazo(r.hours), usa: i.usa, suspendeu: i.usa ? !!i.suspendeu : null }; });
  const status = itens.some((i) => i.usa && !i.suspendeu) ? 'nao_suspenso' : 'ok';
  await db.query(`UPDATE medication_hold_checks SET status = $2, items = $3, recorded_by = $4, recorded_at = now() WHERE id = $1`,
    [k.id, status, JSON.stringify(itens), ator(ctx)]);
  await audit(db, ctx, { entity: 'medication_hold_check', entityId: k.id, action: 'registro', newStatus: status, diff: { itens } });
  return { id: k.id as string, situacao: status, itens };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [k] } = await db.query(`SELECT id, status FROM medication_hold_checks WHERE id = $1 FOR UPDATE`, [id]);
  if (!k) throw notFound('Checagem dos medicamentos');
  if (!['pendente', 'nao_suspenso'].includes(k.status)) throw new AppError(422, 'LIBERACAO_INVALIDA', `A checagem está ${k.status}`);
  await db.query(`UPDATE medication_hold_checks SET status = 'liberado', released_physician = $2, released_reason = $3, released_by = $4, released_at = now() WHERE id = $1`,
    [id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'medication_hold_check', entityId: id, action: 'liberacao', oldStatus: k.status, newStatus: 'liberado', reason: b.motivo, diff: { medico: b.medico } });
  return { id, situacao: 'liberado' };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [k] } = await db.query(`SELECT id, status, items FROM medication_hold_checks WHERE appointment_id = $1`, [appointmentId]);
  if (k?.status === 'pendente')
    throw new AppError(422, 'MEDICAMENTO_SUSPENSAO_PENDENTE', 'Registre se o paciente suspendeu os remédios do preparo antes do check-in', { checagem_id: k.id });
  if (k?.status === 'nao_suspenso')
    throw new AppError(422, 'MEDICAMENTO_NAO_SUSPENSO', `Remédio do preparo não suspenso (${(k.items as any[]).filter((i) => i.usa && !i.suspendeu).map((i) => i.medicamento).join(', ')}): o exame só segue com a liberação médica`,
      { checagem_id: k.id });
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'abertas';
  const { rows } = await db.query(
    `SELECT k.*, a.start_at, a.protocol, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame, pp.title AS preparo,
            (SELECT jsonb_agg(jsonb_build_object('id', m.id, 'medicamento', m.drug, 'prazo', m.hours) ORDER BY m.drug)
               FROM medication_hold_rules m WHERE m.preparo_id = pr.preparo_id AND m.active AND m.timing = 'antes') AS regras
       FROM medication_hold_checks k JOIN appointments a ON a.id = k.appointment_id JOIN patients p ON p.id = k.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id
      WHERE ($1 = 'todas' OR (k.status IN ('pendente','nao_suspenso') AND a.status IN ('agendado','confirmado')))
      ORDER BY a.start_at LIMIT 300`, [sit]);
  const itens = rows.map((k: any) => ({ id: k.id, situacao: k.status, preparo: k.preparo,
    agendamento: { id: k.appointment_id, protocolo: k.protocol, inicio: k.start_at, status: k.ag_status, exame: k.exame },
    paciente: { nome: k.name, prontuario: k.medical_record },
    regras: (k.regras ?? []).map((r: any) => ({ id: r.id, medicamento: r.medicamento, prazo: prazo(r.prazo) })),
    itens: k.items, registro: k.recorded_at ? { por: k.recorded_by, em: k.recorded_at } : null,
    liberacao: k.released_at ? { medico: k.released_physician, motivo: k.released_reason, em: k.released_at } : null }));
  return { situacao: sit, resumo: { pendentes: itens.filter((i) => i.situacao === 'pendente').length, nao_suspensos: itens.filter((i) => i.situacao === 'nao_suspenso').length }, itens };
}
