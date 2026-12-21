/**
 * Lateralidade do exame (ADR-286).
 *  - O admin marca os procedimentos que exigem o lado (direito, esquerdo, bilateral); um ativo por procedimento.
 *  - A recepção informa o lado do exame marcado; a correção pede o motivo. Só inserção; vale o mais recente.
 *  - Antes do check-in, a equipe confere o lado com o paciente e o pedido (time-out): igual ao informado libera;
 *    diferente fica registrado com a observação e o check-in segue bloqueado até a correção e nova conferência.
 *  - Na marcação: aviso. No check-in: sem o lado → 422 LATERALIDADE_PENDENTE; sem a conferência do lado vigente
 *    → 422 LATERALIDADE_NAO_CONFERIDA; conferência divergente → 422 LADO_DIVERGENTE.
 *  - Painel do dia (pendências) e as divergências do período.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const LADOS: Record<string, string> = { direita: 'Direito', esquerda: 'Esquerdo', bilateral: 'Bilateral' };
const lado = z.enum(['direita', 'esquerda', 'bilateral']);

export const procSchema = z.object({ procedimento_id: z.string().uuid() }).strict();
export const ladoSchema = z.object({ lado, motivo: z.string().trim().min(5).max(300).optional() }).strict();
export const conferenciaSchema = z.object({ lado_conferido: lado, observacao: z.string().trim().min(5).max(300).optional() }).strict();
export const painelSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT l.*, pr.code, pr.name FROM laterality_procedures l JOIN procedures pr ON pr.id = l.procedure_id ORDER BY l.active DESC, pr.name LIMIT 200`);
  const { rows: ps } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type IN ('exame','cirurgia') ORDER BY name LIMIT 300`);
  return { itens: rows.map((r: any) => ({ id: r.id, ativo: r.active, procedimento: { id: r.procedure_id, codigo: r.code, nome: r.name }, criado: { em: r.created_at, por: r.created_by } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function marcarProcedimento(db: Db, ctx: Ctx, b: z.infer<typeof procSchema>) {
  const { rows: [p] } = await db.query(`SELECT name FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM laterality_procedures WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Este procedimento já exige o lado', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO laterality_procedures (tenant_id, procedure_id, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.procedimento_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'laterality_procedure', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, procedimento: p.name, ativo: true };
}

export async function desativarProcedimento(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM laterality_procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Procedimento com lateralidade');
  if (!r.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE laterality_procedures SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'laterality_procedure', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

const LADO = (a: string) => `(SELECT jsonb_build_object('id', x.id, 'lado', x.side, 'motivo', x.reason, 'em', x.recorded_at, 'por', x.recorded_by)
   FROM exam_lateralities x WHERE x.appointment_id = ${a} ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1)`;
const CONF = (a: string) => `(SELECT jsonb_build_object('id', k.id, 'lateralidade_id', k.laterality_id, 'lado_conferido', k.confirmed_side, 'confere', k.matches,
    'observacao', k.notes, 'em', k.recorded_at, 'por', k.recorded_by)
   FROM exam_laterality_checks k WHERE k.appointment_id = ${a} ORDER BY k.recorded_at DESC, k.id DESC LIMIT 1)`;

/** Situação do exame: null quando o procedimento não exige o lado. */
async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT ${LADO('a.id')} AS l, ${CONF('a.id')} AS c FROM appointments a
       JOIN laterality_procedures g ON g.active AND g.procedure_id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  if (!r) return null;
  const situacao = !r.l ? 'sem_lado' : !r.c || r.c.lateralidade_id !== r.l.id ? 'a_conferir' : r.c.confere ? 'conferido' : 'divergente';
  return { lado: r.l, conferencia: r.c, situacao };
}

export async function aoMarcar(db: Db, o: { procedureId: string }) {
  const { rows: [r] } = await db.query(`SELECT 1 FROM laterality_procedures WHERE active AND procedure_id = $1`, [o.procedureId]);
  return r ? 'Lateralidade: informe o lado do exame (direito, esquerdo ou bilateral); o lado é conferido com o paciente antes do check-in.' : null;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e) return;
  if (e.situacao === 'sem_lado') throw new AppError(422, 'LATERALIDADE_PENDENTE', 'Informe o lado do exame antes do check-in');
  if (e.situacao === 'a_conferir') throw new AppError(422, 'LATERALIDADE_NAO_CONFERIDA', `Confira o lado (${LADOS[e.lado.lado]}) com o paciente e o pedido antes do check-in`);
  if (e.situacao === 'divergente') throw new AppError(422, 'LADO_DIVERGENTE', `Lado conferido (${LADOS[e.conferencia.lado_conferido]}) diferente do informado (${LADOS[e.lado.lado]}): corrija e confira de novo`);
}

async function travar(db: Db, appointmentId: string) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const e = await estado(db, appointmentId);
  if (!e) throw new AppError(422, 'SEM_LATERALIDADE', 'O procedimento deste exame não exige o lado');
  return e;
}

export async function informar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof ladoSchema>) {
  const e = await travar(db, appointmentId);
  if (e.lado && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'O lado já foi informado: a correção pede o motivo');
  if (e.lado && e.lado.lado === b.lado) throw new AppError(409, 'MESMO_LADO', 'O lado informado já é este');
  const { rows: [l] } = await db.query(
    `INSERT INTO exam_lateralities (tenant_id, appointment_id, side, reason, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.lado, e.lado ? b.motivo : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_laterality', entityId: l.id, action: e.lado ? 'correcao' : 'registro', reason: e.lado ? b.motivo : undefined, diff: { agendamento: appointmentId, ...b } });
  return { id: l.id as string, agendamento_id: appointmentId, lado: b.lado, correcao: !!e.lado };
}

export async function conferir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferenciaSchema>) {
  const e = await travar(db, appointmentId);
  if (!e.lado) throw new AppError(422, 'LATERALIDADE_PENDENTE', 'Informe o lado antes de conferir');
  const confere = e.lado.lado === b.lado_conferido;
  if (!confere && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Lado diferente do informado: descreva a divergência');
  const { rows: [k] } = await db.query(
    `INSERT INTO exam_laterality_checks (tenant_id, appointment_id, laterality_id, confirmed_side, matches, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, e.lado.id, b.lado_conferido, confere, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_laterality_check', entityId: k.id, action: confere ? 'conferencia' : 'divergencia', reason: confere ? undefined : b.observacao,
    diff: { agendamento: appointmentId, informado: e.lado.lado, ...b } });
  return { id: k.id as string, agendamento_id: appointmentId, lado_informado: e.lado.lado, lado_conferido: b.lado_conferido, confere };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, ${LADO('a.id')} AS l, ${CONF('a.id')} AS c
       FROM appointments a JOIN laterality_procedures g ON g.active AND g.procedure_id = a.procedure_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date
      ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia]);
  const itens = rows.map((r: any) => ({ id: r.id, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    lado: r.l, conferencia: r.c,
    situacao: !r.l ? 'sem_lado' : !r.c || r.c.lateralidade_id !== r.l.id ? 'a_conferir' : r.c.confere ? 'conferido' : 'divergente' }));
  const { rows: dv } = await db.query(
    `SELECT k.id, k.appointment_id, k.confirmed_side, k.notes, k.recorded_at, k.recorded_by, x.side AS informado, pr.name AS exame, p.name, p.medical_record
       FROM exam_laterality_checks k JOIN exam_lateralities x ON x.id = k.laterality_id JOIN appointments a ON a.id = k.appointment_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE NOT k.matches AND k.recorded_at >= now() - make_interval(days => $1::int) ORDER BY k.recorded_at DESC LIMIT 200`, [q.dias]);
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { dia, dias: q.dias, resumo: { exames: itens.length, sem_lado: cont('sem_lado'), a_conferir: cont('a_conferir'), divergentes: cont('divergente'), divergencias_periodo: dv.length },
    itens, divergencias: dv.map((d: any) => ({ id: d.id, agendamento_id: d.appointment_id, exame: d.exame, paciente: { nome: d.name, prontuario: d.medical_record },
      informado: d.informado, conferido: d.confirmed_side, observacao: d.notes, em: d.recorded_at, por: d.recorded_by })) };
}
