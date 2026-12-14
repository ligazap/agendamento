/**
 * Pré-check-in (ADR-168).
 *  - Nas 72 h antes do atendimento, o paciente (bot, portal) ou a recepção confirma os dados cadastrais, o convênio e a
 *    carteirinha e se tem os documentos (ADR-171), com uma observação. Um por agendamento.
 *  - O pré-check-in de um agendamento ainda não confirmado também confirma a presença.
 *  - O que não confere (ou a observação) vira pendência, que a recepção revisa antes da chegada; a revisão é final.
 *  - Painel do dia: quem fez, quem tem pendência e quem não fez.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { canalDe } from '../lib/canal.js';
import { audit } from './audit.js';
import { assertOwnership, confirmAppointment, getAppointment, ownershipSchema } from './appointments.js';

export const JANELA_HORAS = 72;
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const registrarSchema = ownershipSchema.extend({
  dados_ok: z.boolean(),
  convenio_ok: z.boolean(),
  documentos_ok: z.boolean(),
  observacao: z.string().trim().min(3).max(300).optional(),
});
export const diaSchema = z.object({ data: dia.optional() });
export const revisarSchema = z.object({ observacao: z.string().trim().min(3).max(300) }).strict();

const situacaoDe = (r: any) => (!r.pc_id ? 'nao_feito' : !r.has_issues ? 'ok' : r.reviewed_at ? 'revisado' : 'pendente');
const view = (r: any) => ({ id: r.pc_id as string, canal: r.channel as string, dados_ok: r.data_confirmed as boolean,
  convenio_ok: r.insurance_confirmed as boolean, documentos_ok: r.documents_ready as boolean, observacao: r.notes as string | null,
  pendencia: r.has_issues as boolean, situacao: situacaoDe(r), feito: { em: r.pc_created_at as Date, por: r.pc_created_by as string },
  revisao: r.reviewed_at ? { em: r.reviewed_at as Date, por: r.reviewed_by as string, observacao: r.review_notes as string } : null });
const SQL = `SELECT pc.id AS pc_id, pc.channel, pc.data_confirmed, pc.insurance_confirmed, pc.documents_ready, pc.notes, pc.has_issues,
    pc.created_at AS pc_created_at, pc.created_by AS pc_created_by, pc.reviewed_at, pc.reviewed_by, pc.review_notes,
    a.id AS appt_id, a.protocol, a.start_at, a.status, pr.name AS proc_name, p.name AS patient_name, p.medical_record
  FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
  LEFT JOIN prechecks pc ON pc.appointment_id = a.id`;
const linha = (r: any) => ({ agendamento: { id: r.appt_id as string, protocolo: r.protocol as string, inicio: r.start_at as Date,
    status: r.status as string, procedimento: r.proc_name as string },
  paciente: { nome: r.patient_name as string, prontuario: r.medical_record as string },
  situacao: situacaoDe(r), pre_checkin: r.pc_id ? view(r) : null });

export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof registrarSchema>) {
  const dto = await getAppointment(db, ctx, id, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status))
    throw new AppError(422, 'PRECHECK_INDISPONIVEL', 'O pré-check-in é só para agendamento ativo');
  const falta = new Date(dto.inicio).getTime() - Date.now();
  if (falta <= 0) throw new AppError(422, 'PRECHECK_FORA_DO_PRAZO', 'O horário do atendimento já passou: faça o check-in na recepção');
  if (falta > JANELA_HORAS * 3_600_000)
    throw new AppError(422, 'PRECHECK_FORA_DO_PRAZO', `O pré-check-in abre ${JANELA_HORAS} h antes do atendimento`);
  const pend = !b.dados_ok || !b.convenio_ok || !b.documentos_ok || !!b.observacao;
  const { rows: [r] } = await db.query(
    `INSERT INTO prechecks (tenant_id, appointment_id, patient_id, channel, data_confirmed, insurance_confirmed, documents_ready, notes, has_issues, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, id, dto._internal.patient_id, canalDe(ctx), b.dados_ok, b.convenio_ok, b.documentos_ok, b.observacao ?? null, pend, ator(ctx)]);
  if (!r) throw new AppError(409, 'PRECHECK_EXISTENTE', 'O pré-check-in deste agendamento já foi feito');
  await audit(db, ctx, { entity: 'precheck', entityId: r.id, action: 'criacao',
    diff: { agendamento: dto.protocolo, dados_ok: b.dados_ok, convenio_ok: b.convenio_ok, documentos_ok: b.documentos_ok, pendencia: pend } });
  const confirmou = dto.status === 'agendado';
  if (confirmou) await confirmAppointment(db, ctx, id, b);
  const { rows: [x] } = await db.query(`${SQL} WHERE a.id = $1`, [id]);
  return { ...view(x), agendamento: { id, protocolo: dto.protocolo, inicio: dto.inicio }, presenca_confirmada: confirmou,
    mensagem: pend ? 'Pré-check-in feito. A recepção vai conferir o que você informou antes da sua chegada.' : 'Pré-check-in feito. Na chegada, é só apresentar o documento com foto.' };
}

export async function doDia(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const data = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `${SQL} WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY (pc.has_issues AND pc.reviewed_at IS NULL) DESC NULLS LAST, a.start_at`, [data, ctx.timezone]);
  const lista = rows.map(linha);
  const n = (s: string) => lista.filter((x) => x.situacao === s).length;
  return { data, janela_horas: JANELA_HORAS, agendamentos: lista,
    contagem: { total: lista.length, feitos: lista.length - n('nao_feito'), ok: n('ok'), pendentes: n('pendente'), revisados: n('revisado'), nao_feitos: n('nao_feito') } };
}

export async function revisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisarSchema>) {
  const { rows: [r] } = await db.query(`SELECT appointment_id, has_issues, reviewed_at FROM prechecks WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Pré-check-in');
  if (!r.has_issues) throw new AppError(422, 'SEM_PENDENCIA', 'Este pré-check-in não tem pendência');
  if (r.reviewed_at) throw new AppError(409, 'PRECHECK_REVISADO', 'A pendência já foi revisada');
  await db.query(`UPDATE prechecks SET reviewed_at = now(), reviewed_by = $2, review_notes = $3 WHERE id = $1`, [id, ator(ctx), b.observacao]);
  await audit(db, ctx, { entity: 'precheck', entityId: id, action: 'revisao', reason: b.observacao });
  const { rows: [x] } = await db.query(`${SQL} WHERE a.id = $1`, [r.appointment_id]);
  return linha(x);
}
