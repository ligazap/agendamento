/**
 * Angio-TC coronária: frequência cardíaca e betabloqueador (ADR-296).
 *  - O admin marca os procedimentos de angio-TC coronária com a FC alvo (50 a 80 bpm; padrão 65). Um ativo por
 *    procedimento; só desativado.
 *  - A equipe afere a FC antes do exame e registra o betabloqueador dado (nenhum, metoprolol oral ou IV, ivabradina,
 *    esmolol; com a dose). Só inserção; vale a aferição mais recente.
 *  - Marcação: aviso. Check-in: sem aferição → 422 FC_PENDENTE; última FC acima do alvo sem betabloqueador no exame →
 *    422 FC_ACIMA_DO_ALVO (dar o betabloqueador e aferir de novo). Com betabloqueador dado, a equipe decide e libera.
 *  - Painel do dia: exames, última FC, betabloqueador e a situação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const BETABLOQUEADORES: Record<string, string> = { nenhum: 'Nenhum', metoprolol_oral: 'Metoprolol oral', metoprolol_iv: 'Metoprolol IV', ivabradina: 'Ivabradina', esmolol: 'Esmolol' };

export const regraSchema = z.object({ procedimento_id: z.string().uuid(), fc_alvo: z.number().int().min(50).max(80).default(65) }).strict();
export const afericaoSchema = z.object({ fc: z.number().int().min(30).max(200), betabloqueador: z.enum(['nenhum', 'metoprolol_oral', 'metoprolol_iv', 'ivabradina', 'esmolol']),
  dose_mg: z.number().positive().max(500).optional(), observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => (b.betabloqueador === 'nenhum') === (b.dose_mg === undefined), { message: 'informe a dose só com o betabloqueador', path: ['dose_mg'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export async function regras(db: Db) {
  const { rows } = await db.query(`SELECT r.id, r.target_hr, pr.id AS pid, pr.code, pr.name FROM coronary_cta_procedures r JOIN procedures pr ON pr.id = r.procedure_id WHERE r.active ORDER BY pr.name`);
  const { rows: ps } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY name LIMIT 300`);
  return { itens: rows.map((r: any) => ({ id: r.id, fc_alvo: r.target_hr, procedimento: { id: r.pid, codigo: r.code, nome: r.name } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [p] } = await db.query(`SELECT name FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM coronary_cta_procedures WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Este procedimento já tem a FC alvo', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO coronary_cta_procedures (tenant_id, procedure_id, target_hr, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.fc_alvo, ator(ctx)]);
  await audit(db, ctx, { entity: 'coronary_cta_procedure', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, procedimento: p.name, ativo: true };
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM coronary_cta_procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra');
  if (!r.active) return { id, ativo: false, ja_desativada: true };
  await db.query(`UPDATE coronary_cta_procedures SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'coronary_cta_procedure', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

const ESTADO = `(SELECT jsonb_build_object('fc', x.heart_rate, 'betabloqueador', x.beta_blocker, 'dose_mg', x.dose_mg, 'em', x.recorded_at, 'por', x.recorded_by)
   FROM coronary_hr_checks x WHERE x.appointment_id = a.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1) AS ultima,
  EXISTS (SELECT 1 FROM coronary_hr_checks x WHERE x.appointment_id = a.id AND x.beta_blocker <> 'nenhum') AS bb`;
const situacao = (alvo: number, u: any, bb: boolean) => !u ? 'sem_afericao' : u.fc <= alvo ? 'no_alvo' : bb ? 'acima_com_betabloqueador' : 'acima_do_alvo';

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT r.target_hr AS alvo, ${ESTADO} FROM appointments a JOIN coronary_cta_procedures r ON r.active AND r.procedure_id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  return r ? { alvo: r.alvo as number, ultima: r.ultima, situacao: situacao(r.alvo, r.ultima, r.bb) } : null;
}

export async function aoMarcar(db: Db, o: { procedureId: string }) {
  const { rows: [r] } = await db.query(`SELECT target_hr FROM coronary_cta_procedures WHERE active AND procedure_id = $1`, [o.procedureId]);
  return r ? `Angio-TC coronária: FC alvo até ${r.target_hr} bpm; a FC é aferida antes do exame (betabloqueador se acima do alvo).` : null;
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e) return;
  if (e.situacao === 'sem_afericao') throw new AppError(422, 'FC_PENDENTE', 'Afira a frequência cardíaca antes do check-in da angio-TC coronária');
  if (e.situacao === 'acima_do_alvo') throw new AppError(422, 'FC_ACIMA_DO_ALVO', `FC ${e.ultima.fc} bpm acima do alvo de ${e.alvo} bpm: dê o betabloqueador e afira de novo`, { fc: e.ultima.fc, alvo: e.alvo });
}

export async function aferir(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof afericaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  const antes = await estado(db, appointmentId);
  if (!antes) throw new AppError(422, 'NAO_E_ANGIO_CORONARIA', 'O procedimento deste exame não tem a FC alvo da angio-TC coronária');
  const { rows: [c] } = await db.query(
    `INSERT INTO coronary_hr_checks (tenant_id, appointment_id, heart_rate, beta_blocker, dose_mg, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.fc, b.betabloqueador, b.dose_mg ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'coronary_hr_check', entityId: c.id, action: 'afericao', diff: { agendamento: appointmentId, ...b } });
  const e = (await estado(db, appointmentId))!;
  return { id: c.id as string, agendamento_id: appointmentId, ...b, alvo: e.alvo, situacao: e.situacao, libera: e.situacao !== 'acima_do_alvo' };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, r.target_hr AS alvo, ${ESTADO}
       FROM appointments a JOIN coronary_cta_procedures r ON r.active AND r.procedure_id = a.procedure_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia]);
  const itens = rows.map((r: any) => ({ id: r.id, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    alvo: r.alvo, ultima: r.ultima ? { ...r.ultima, betabloqueador_nome: BETABLOQUEADORES[r.ultima.betabloqueador] } : null, situacao: situacao(r.alvo, r.ultima, r.bb) }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { dia, resumo: { exames: itens.length, sem_afericao: cont('sem_afericao'), acima_do_alvo: cont('acima_do_alvo'), acima_com_betabloqueador: cont('acima_com_betabloqueador') }, itens };
}
