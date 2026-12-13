/**
 * Intervalo mínimo entre exames (ADR-169).
 *  - Regra entre dois procedimentos (ou o mesmo, para a repetição): o paciente não faz um a menos de N horas do outro.
 *    Ex.: TC com contraste iodado e RM com gadolínio, 48 h. Vale nos dois sentidos.
 *  - Conta o que está agendado, confirmado, em atendimento ou realizado; na remarcação, o agendamento antigo não conta.
 *  - Modo avisar: a marcação segue com o aviso. Modo bloquear: o bot e o portal não marcam (e a busca deles não oferece
 *    os horários dentro do intervalo); a equipe só marca com a dispensa justificada. Nas séries, o bloqueio vira aviso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  procedimento_id: z.string().uuid(),
  outro_procedimento_id: z.string().uuid(),
  horas: z.number().int().min(1).max(8760),
  modo: z.enum(['avisar', 'bloquear']),
  motivo: z.string().trim().min(3).max(200),
}).strict();

const view = (r: any) => ({ id: r.id as string,
  procedimento: { id: r.procedure_id as string, codigo: r.p_code as string, nome: r.p_name as string },
  outro: { id: r.other_procedure_id as string, codigo: r.o_code as string, nome: r.o_name as string },
  repeticao: r.procedure_id === r.other_procedure_id, horas: r.min_hours as number, modo: r.mode as 'avisar' | 'bloquear',
  motivo: r.reason as string, ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT r.*, p.code AS p_code, p.name AS p_name, o.code AS o_code, o.name AS o_name FROM procedure_intervals r
  JOIN procedures p ON p.id = r.procedure_id JOIN procedures o ON o.id = r.other_procedure_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE r.active OR r.deactivated_at > now() - interval '90 days' ORDER BY r.active DESC, p.name, o.name`);
  const { rows: [k] } = await db.query(
    `SELECT count(*)::int AS n FROM audit_logs WHERE entity = 'appointment' AND action IN ('criacao','reagendamento')
        AND diff ? 'intervalo_dispensado' AND created_at > now() - interval '30 days'`);
  return { regras: rows.map(view), contagem: { ativas: rows.filter((r: any) => r.active).length, dispensas_30_dias: k?.n ?? 0 } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  for (const id of new Set([b.procedimento_id, b.outro_procedimento_id]))
    if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND active`, [id])).rowCount) throw notFound('Procedimento');
  const { rows: [r] } = await db.query(
    `INSERT INTO procedure_intervals (tenant_id, procedure_id, other_procedure_id, min_hours, mode, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.outro_procedimento_id, b.horas, b.modo, b.motivo, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há um intervalo ativo entre estes procedimentos: desative-o antes');
  await audit(db, ctx, { entity: 'procedure_interval', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [r.id]);
  return view(x);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM procedure_intervals WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Intervalo');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'O intervalo já foi desativado');
  await db.query(`UPDATE procedure_intervals SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'procedure_interval', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  return view(x);
}

export type Janela = { regra: { id: string; horas: number; modo: 'avisar' | 'bloquear'; motivo: string };
  outro: { protocolo: string; procedimento: string; inicio: Date; status: string }; de: Date; ate: Date };

/** Os períodos em que o procedimento não deve ser feito pelo paciente, pelos exames que ele já tem. */
export async function janelas(db: Db, a: { patientId: string; procedureId: string; ignoreId?: string | null }): Promise<Janela[]> {
  const { rows } = await db.query(
    `SELECT r.id, r.min_hours, r.mode, r.reason, x.protocol, x.start_at, x.status, q.name AS outro_nome
       FROM procedure_intervals r
       JOIN appointments x ON x.patient_id = $2 AND x.status IN ('agendado','confirmado','em_atendimento','realizado')
                          AND x.procedure_id = CASE WHEN r.procedure_id = $1 THEN r.other_procedure_id ELSE r.procedure_id END
                          AND x.id IS DISTINCT FROM $3
                          AND x.start_at > now() - make_interval(hours => r.min_hours)
       JOIN procedures q ON q.id = x.procedure_id
      WHERE r.active AND $1 IN (r.procedure_id, r.other_procedure_id)
      ORDER BY x.start_at`, [a.procedureId, a.patientId, a.ignoreId ?? null]);
  return rows.map((r: any) => {
    const t = new Date(r.start_at).getTime(), h = r.min_hours * 3_600_000;
    return { regra: { id: r.id, horas: r.min_hours, modo: r.mode, motivo: r.reason },
      outro: { protocolo: r.protocol, procedimento: r.outro_nome, inicio: new Date(r.start_at), status: r.status },
      de: new Date(t - h), ate: new Date(t + h) };
  });
}

/** Dentro do intervalo: estritamente a menos de N horas do outro exame. */
export const dentro = (j: Janela, inicio: Date) => inicio > j.de && inicio < j.ate;
export const texto = (j: Janela) => `${j.outro.procedimento} (${j.outro.protocolo}) a menos de ${j.regra.horas} h: ${j.regra.motivo}`;

/** Na marcação: bloquear sem dispensa barra (bot e portal sempre); com dispensa da equipe, ou em série, vira aviso. */
export async function aplicar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date; ignoreId?: string | null;
  dispensa?: string; serie: boolean }) {
  const conflitos = (await janelas(db, a)).filter((j) => dentro(j, a.start));
  const avisos: string[] = [];
  let dispensados: string[] = [];
  const bloq = conflitos.filter((j) => j.regra.modo === 'bloquear');
  if (bloq.length && !a.serie) {
    if (ctx.isBot || !a.dispensa)
      throw new AppError(422, 'INTERVALO_MINIMO', `Intervalo mínimo não respeitado: ${bloq.map(texto).join('; ')}.${ctx.isBot ? ' Escolha outro horário ou fale com a central de agendamento.' : ' Escolha outro horário ou informe a dispensa justificada.'}`,
        { intervalos: bloq.map((j) => ({ outro: j.outro, horas: j.regra.horas, livre_a_partir_de: j.ate, livre_ate: j.de })) });
    dispensados = bloq.map((j) => j.outro.protocolo);
    avisos.push(`Intervalo mínimo dispensado (${bloq.map(texto).join('; ')}): ${a.dispensa}`);
  } else if (bloq.length) avisos.push(`Intervalo mínimo nesta etapa da série: ${bloq.map(texto).join('; ')}.`);
  for (const j of conflitos.filter((y) => y.regra.modo === 'avisar')) avisos.push(`Intervalo mínimo: ${texto(j)}.`);
  return { avisos, dispensados };
}
