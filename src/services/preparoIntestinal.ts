/**
 * Preparo intestinal (ADR-291).
 *  - O admin marca os procedimentos que exigem o preparo intestinal; um ativo por procedimento.
 *  - A equipe registra a prescrição do exame marcado: esquema (PEG, picossulfato, manitol, bisacodil, só dieta), as
 *    orientações e quem prescreveu. Só inserção; vale a mais recente.
 *  - Na chegada, a equipe confere o preparo: adequado, parcial ou inadequado (com a observação). Vale a mais recente.
 *  - Na marcação: aviso. No check-in: sem prescrição → 422 PREPARO_INTESTINAL_PENDENTE; sem conferência → 422
 *    PREPARO_NAO_CONFERIDO; inadequado → 422 PREPARO_INADEQUADO (remarcar ou repetir o preparo). Parcial libera.
 *  - Painel do dia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ESQUEMAS: Record<string, string> = { peg: 'Polietilenoglicol (PEG)', picossulfato: 'Picossulfato de sódio', manitol: 'Manitol', bisacodil: 'Bisacodil', dieta: 'Só dieta' };

export const procSchema = z.object({ procedimento_id: z.string().uuid() }).strict();
export const prescricaoSchema = z.object({
  esquema: z.enum(['peg', 'picossulfato', 'manitol', 'bisacodil', 'dieta']), orientacoes: z.string().trim().min(5).max(500), prescritor: z.string().trim().min(3).max(120),
}).strict();
export const conferenciaSchema = z.object({ resultado: z.enum(['adequado', 'parcial', 'inadequado']), observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.resultado === 'adequado' || !!b.observacao, { message: 'parcial ou inadequado: descreva na observação', path: ['observacao'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export async function procedimentos(db: Db) {
  const { rows } = await db.query(`SELECT b.*, pr.code, pr.name FROM bowel_prep_procedures b JOIN procedures pr ON pr.id = b.procedure_id ORDER BY b.active DESC, pr.name LIMIT 200`);
  const { rows: ps } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY name LIMIT 300`);
  return { itens: rows.map((r: any) => ({ id: r.id, ativo: r.active, procedimento: { id: r.procedure_id, codigo: r.code, nome: r.name } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function marcarProcedimento(db: Db, ctx: Ctx, b: z.infer<typeof procSchema>) {
  const { rows: [p] } = await db.query(`SELECT name FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM bowel_prep_procedures WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Este procedimento já exige o preparo intestinal', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO bowel_prep_procedures (tenant_id, procedure_id, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.procedimento_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'bowel_prep_procedure', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, procedimento: p.name, ativo: true };
}

export async function desativarProcedimento(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM bowel_prep_procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Procedimento com preparo intestinal');
  if (!r.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE bowel_prep_procedures SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'bowel_prep_procedure', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

const PRESC = (a: string) => `(SELECT jsonb_build_object('id', x.id, 'esquema', x.regimen, 'orientacoes', x.instructions, 'prescritor', x.prescriber, 'em', x.recorded_at)
   FROM bowel_preps x WHERE x.appointment_id = ${a} ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1)`;
const CONF = (a: string) => `(SELECT jsonb_build_object('id', k.id, 'resultado', k.result, 'observacao', k.notes, 'em', k.recorded_at, 'por', k.recorded_by)
   FROM bowel_prep_checks k WHERE k.appointment_id = ${a} ORDER BY k.recorded_at DESC, k.id DESC LIMIT 1)`;
const situacao = (p: any, c: any) => !p ? 'sem_prescricao' : !c ? 'a_conferir' : c.resultado;

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT ${PRESC('a.id')} AS p, ${CONF('a.id')} AS c FROM appointments a JOIN bowel_prep_procedures g ON g.active AND g.procedure_id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  return r ? { prescricao: r.p, conferencia: r.c, situacao: situacao(r.p, r.c) } : null;
}

export async function aoMarcar(db: Db, o: { procedureId: string }) {
  const { rows: [r] } = await db.query(`SELECT 1 FROM bowel_prep_procedures WHERE active AND procedure_id = $1`, [o.procedureId]);
  return r ? 'Preparo intestinal: registre a prescrição (esquema e orientações); o preparo é conferido na chegada antes do check-in.' : null;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e) return;
  if (e.situacao === 'sem_prescricao') throw new AppError(422, 'PREPARO_INTESTINAL_PENDENTE', 'Registre a prescrição do preparo intestinal antes do check-in');
  if (e.situacao === 'a_conferir') throw new AppError(422, 'PREPARO_NAO_CONFERIDO', 'Confira o preparo intestinal com o paciente antes do check-in');
  if (e.situacao === 'inadequado') throw new AppError(422, 'PREPARO_INADEQUADO', 'Preparo intestinal inadequado: remarque ou repita o preparo e confira de novo');
}

async function travar(db: Db, appointmentId: string) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const e = await estado(db, appointmentId);
  if (!e) throw new AppError(422, 'SEM_PREPARO_INTESTINAL', 'O procedimento deste exame não exige o preparo intestinal');
  return e;
}

export async function prescrever(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof prescricaoSchema>) {
  await travar(db, appointmentId);
  const { rows: [p] } = await db.query(
    `INSERT INTO bowel_preps (tenant_id, appointment_id, regimen, instructions, prescriber, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, appointmentId, b.esquema, b.orientacoes, b.prescritor, ator(ctx)]);
  await audit(db, ctx, { entity: 'bowel_prep', entityId: p.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: p.id as string, agendamento_id: appointmentId, ...b };
}

export async function conferir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof conferenciaSchema>) {
  const e = await travar(db, appointmentId);
  if (!e.prescricao) throw new AppError(422, 'PREPARO_INTESTINAL_PENDENTE', 'Registre a prescrição antes de conferir');
  const { rows: [k] } = await db.query(`INSERT INTO bowel_prep_checks (tenant_id, appointment_id, result, notes, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, appointmentId, b.resultado, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'bowel_prep_check', entityId: k.id, action: 'conferencia', reason: b.observacao, diff: { agendamento: appointmentId, ...b } });
  return { id: k.id as string, agendamento_id: appointmentId, ...b, libera: b.resultado !== 'inadequado' };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, ${PRESC('a.id')} AS pr, ${CONF('a.id')} AS c
       FROM appointments a JOIN bowel_prep_procedures g ON g.active AND g.procedure_id = a.procedure_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia]);
  const itens = rows.map((r: any) => ({ id: r.id, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    prescricao: r.pr ? { ...r.pr, esquema_nome: ESQUEMAS[r.pr.esquema] } : null, conferencia: r.c, situacao: situacao(r.pr, r.c) }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { dia, resumo: { exames: itens.length, sem_prescricao: cont('sem_prescricao'), a_conferir: cont('a_conferir'), inadequados: cont('inadequado') }, itens };
}
