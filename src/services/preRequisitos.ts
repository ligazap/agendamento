/**
 * Pré-requisitos de agendamento (ADR-161).
 *  - O procedimento exige outro antes: realizado, ou marcado antes do horário, nos N dias anteriores (ex.: quimioterapia
 *    exige hemograma em até 3 dias).
 *  - Modo avisar: a marcação segue com o aviso no agendamento. Modo bloquear: o bot e o portal não marcam; a equipe só
 *    marca com a dispensa justificada (fica na auditoria e no aviso). Nas séries (ciclos, radioterapia, recorrente), o
 *    bloqueio vira aviso, porque os exames de cada etapa ainda serão marcados.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  procedimento_id: z.string().uuid(),
  exige_procedimento_id: z.string().uuid(),
  dias: z.number().int().min(1).max(365),
  modo: z.enum(['avisar', 'bloquear']),
  observacoes: z.string().trim().max(300).optional(),
}).strict();
export const checarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  procedimento_id: z.string().uuid(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const view = (r: any) => ({ id: r.id as string,
  procedimento: { id: r.procedure_id as string, codigo: r.p_code as string, nome: r.p_name as string },
  exige: { id: r.required_procedure_id as string, codigo: r.r_code as string, nome: r.r_name as string },
  dias: r.within_days as number, modo: r.mode as 'avisar' | 'bloquear', observacoes: r.notes as string | null, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT r.*, p.code AS p_code, p.name AS p_name, q.code AS r_code, q.name AS r_name FROM scheduling_prerequisites r
  JOIN procedures p ON p.id = r.procedure_id JOIN procedures q ON q.id = r.required_procedure_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE r.active OR r.deactivated_at > now() - interval '90 days' ORDER BY r.active DESC, p.name, q.name`);
  const { rows: [k] } = await db.query(
    `SELECT count(*)::int AS n FROM audit_logs WHERE entity = 'appointment' AND action IN ('criacao','reagendamento')
        AND diff ? 'pre_requisito_dispensado' AND created_at > now() - interval '30 days'`);
  return { regras: rows.map(view), contagem: { ativas: rows.filter((r: any) => r.active).length, dispensas_30_dias: k?.n ?? 0 } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  if (b.procedimento_id === b.exige_procedimento_id) throw new AppError(422, 'MESMO_PROCEDIMENTO', 'O procedimento não pode exigir a si mesmo');
  for (const id of [b.procedimento_id, b.exige_procedimento_id])
    if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND active`, [id])).rowCount) throw notFound('Procedimento');
  const { rows: [r] } = await db.query(
    `INSERT INTO scheduling_prerequisites (tenant_id, procedure_id, required_procedure_id, within_days, mode, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.exige_procedimento_id, b.dias, b.modo, b.observacoes || null, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há um pré-requisito ativo para estes procedimentos: desative-o antes');
  await audit(db, ctx, { entity: 'scheduling_prerequisite', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [r.id]);
  return view(x);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM scheduling_prerequisites WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Pré-requisito');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'O pré-requisito já foi desativado');
  await db.query(`UPDATE scheduling_prerequisites SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'scheduling_prerequisite', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  return view(x);
}

export type Avaliacao = { regra: { id: string; dias: number; modo: 'avisar' | 'bloquear' }; exige: { id: string; codigo: string; nome: string };
  atendido: boolean; por: { protocolo: string; inicio: Date; status: string } | null };

/** Os pré-requisitos do procedimento para o paciente num horário: atendido por um realizado ou marcado antes, nos N dias. */
export async function avaliar(db: Db, a: { patientId: string; procedureId: string; start: Date; ignoreId?: string | null }): Promise<Avaliacao[]> {
  const { rows } = await db.query(
    `SELECT r.id, r.within_days, r.mode, r.required_procedure_id, q.code, q.name,
            (SELECT json_build_object('protocolo', x.protocol, 'inicio', x.start_at, 'status', x.status) FROM appointments x
              WHERE x.patient_id = $2 AND x.procedure_id = r.required_procedure_id
                AND x.status IN ('realizado','agendado','confirmado','em_atendimento') AND x.start_at < $3
                AND x.start_at >= $3::timestamptz - make_interval(days => r.within_days) AND x.id IS DISTINCT FROM $4
              ORDER BY (x.status = 'realizado') DESC, x.start_at DESC LIMIT 1) AS por
       FROM scheduling_prerequisites r JOIN procedures q ON q.id = r.required_procedure_id
      WHERE r.active AND r.procedure_id = $1 ORDER BY q.name`, [a.procedureId, a.patientId, a.start, a.ignoreId ?? null]);
  return rows.map((r: any) => ({ regra: { id: r.id, dias: r.within_days, modo: r.mode }, exige: { id: r.required_procedure_id, codigo: r.code, nome: r.name },
    atendido: !!r.por, por: r.por && { protocolo: r.por.protocolo, inicio: new Date(r.por.inicio), status: r.por.status } }));
}

export const texto = (x: Avaliacao) => `${x.exige.nome} nos ${x.regra.dias} dia(s) anteriores`;

/**
 * Na marcação: bloquear sem dispensa barra (bot e portal sempre); com dispensa da equipe, ou em série, vira aviso.
 * Devolve os avisos e a dispensa usada (para a auditoria).
 */
export async function aplicar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date; ignoreId?: string | null;
  dispensa?: string; serie: boolean }) {
  const pend = (await avaliar(db, a)).filter((x) => !x.atendido);
  const avisos: string[] = [];
  let dispensados: string[] = [];
  const bloq = pend.filter((x) => x.regra.modo === 'bloquear');
  if (bloq.length && !a.serie) {
    if (ctx.isBot || !a.dispensa)
      throw new AppError(422, 'PRE_REQUISITO_PENDENTE', `Falta o pré-requisito: ${bloq.map(texto).join('; ')}.${ctx.isBot ? ' Fale com a central de agendamento.' : ' Marque-o antes ou informe a dispensa justificada.'}`,
        { pre_requisitos: bloq.map((x) => ({ exige: x.exige, dias: x.regra.dias })) });
    dispensados = bloq.map((x) => x.exige.codigo);
    avisos.push(`Pré-requisito dispensado (${bloq.map(texto).join('; ')}): ${a.dispensa}`);
  } else if (bloq.length) avisos.push(`Pré-requisito pendente nesta etapa da série: ${bloq.map(texto).join('; ')}.`);
  for (const x of pend.filter((y) => y.regra.modo === 'avisar')) avisos.push(`Pré-requisito pendente: ${texto(x)}.`);
  return { avisos, dispensados };
}

export async function checar(db: Db, ctx: Ctx, q: z.infer<typeof checarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = $1`, [q.prontuario]);
  if (!p) throw notFound('Paciente');
  const { rows: [pr] } = await db.query(`SELECT id, code, name FROM procedures WHERE id = $1`, [q.procedimento_id]);
  if (!pr) throw notFound('Procedimento');
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const r = await avaliar(db, { patientId: p.id, procedureId: pr.id, start: new Date(`${dia}T23:59:00Z`) });
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, procedimento: { codigo: pr.code as string, nome: pr.name as string },
    data: dia, pre_requisitos: r, pendentes: r.filter((x) => !x.atendido).length };
}
