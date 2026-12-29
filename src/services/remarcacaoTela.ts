/**
 * Remarcação pela tela e correção de engano (ADR-594 a 597).
 *  - Opções (ADR-594): os próximos horários livres do mesmo serviço (o mesmo médico por padrão, ou qualquer um), a partir de
 *    uma data, de manhã, à tarde ou em qualquer período; até 30 dias, 4 por dia, 12 no total. Valem para o agendamento ativo
 *    (remarcar) e para a falta ou o cancelamento ainda não reagendados.
 *  - Reagendar falta ou cancelamento (ADR-596): o novo agendamento fica ligado ao original (rescheduled_from); o original
 *    continua como falta ou cancelado, para o histórico e os indicadores. Um reagendamento por agendamento.
 *  - Desfazer engano (ADR-597), só no dia do agendamento e com motivo:
 *      falta → o mesmo horário volta (novo agendamento ligado, que refaz o financeiro e as reservas); o original passa a
 *              "reagendado" com o motivo e a taxa de falta pendente fica isenta. Recusa se o horário já foi ocupado.
 *      check-in → volta para confirmado (se já estava) ou agendado; a senha em atendimento volta a aguardar.
 *              Não vale para cirurgia nem para infusão já iniciada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure, getProtocol, occupancyMinutes } from './catalog.js';
import { findSlots } from './availability.js';
import { createAppointment, getAppointment, publicView } from './appointments.js';   // importação circular: só dentro das funções

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const opcoesSchema = z.object({
  de: isoDate.optional(),
  mesmo_profissional: z.enum(['sim', 'nao']).default('sim'),
  periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
});
export const reagendarSchema = z.object({ slot_token: z.string().min(10), motivo: z.string().trim().min(3).max(300) }).strict();
export const desfazerSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const ATIVOS = ['agendado', 'confirmado'];
const ENCERRADOS = ['faltou', 'cancelado'];
const fmt = (d: Date | string, tz: string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hoje = (tz: string) => new Date().toLocaleDateString('sv-SE', { timeZone: tz });
const diaDe = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('sv-SE', { timeZone: tz });

async function linha(db: Db, id: string, lock = false) {
  const { rows: [a] } = await db.query(
    `SELECT a.*, (SELECT n.protocol FROM appointments n WHERE n.rescheduled_from = a.id ORDER BY n.created_at DESC LIMIT 1) AS reagendado_em
       FROM appointments a WHERE a.id = $1 ${lock ? 'FOR UPDATE OF a' : ''}`, [id]);
  if (!a) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
  return a;
}

/** Próximos horários livres para remarcar ou reagendar. */
export async function opcoes(db: Db, ctx: Ctx, id: string, q: z.infer<typeof opcoesSchema>) {
  const a = await linha(db, id);
  const modo = ATIVOS.includes(a.status) ? 'remarcar' : ENCERRADOS.includes(a.status) ? 'reagendar' : null;
  if (!modo) throw new AppError(409, 'NAO_REMARCAVEL', `Agendamento ${a.status}: não dá para remarcar`);
  if (modo === 'reagendar' && a.reagendado_em) throw new AppError(409, 'JA_REAGENDADO', `Já reagendado (${a.reagendado_em})`);
  if (a.type === 'cirurgia') throw new AppError(422, 'CIRURGIA_PELO_MAPA', 'Cirurgia é remarcada pelo mapa cirúrgico');
  const proc = await getProcedure(db, a.procedure_id);
  const proto = a.therapy_protocol_id ? await getProtocol(db, a.therapy_protocol_id, proc) : null;
  const de = q.de && q.de > hoje(ctx.timezone) ? q.de : hoje(ctx.timezone);
  const ate = new Date(Date.parse(`${de}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  const mesmo = q.mesmo_profissional === 'sim' && a.professional_id;
  const slots = await findSlots(db, { ...ctx, isBot: false }, { procedure: proc, protocol: proto, professionalId: mesmo ? a.professional_id : null,
    from: de, to: ate, periodo: q.periodo === 'qualquer' ? null : q.periodo, patientId: a.patient_id, limit: 12, perDay: 4, minStart: new Date() });
  return {
    agendamento: { id: a.id, protocolo: a.protocol, status: a.status, inicio: a.start_at, inicio_local: fmt(a.start_at, ctx.timezone), procedimento: proc.name },
    modo, de, ate, mesmo_profissional: !!mesmo,
    opcoes: slots.filter((s) => s.start_at.getTime() !== new Date(a.start_at).getTime() || s.professional_id !== a.professional_id).slice(0, 12).map((s) => ({
      slot_token: encodeSlot({ tn: ctx.tenantId, pc: proc.id, tp: proto?.id ?? null, s: s.start_at.toISOString(), e: s.end_at.toISOString(),
        pf: s.professional_id, rm: s.room_id, eq: s.equipment_id, ch: s.chair_id, bd: s.bed_id }),
      inicio: s.start_at, inicio_local: fmt(s.start_at, ctx.timezone), profissional: s.professional_name ?? null, sala: s.room_name ?? null })),
  };
}

async function novoDe(db: Db, ctx: Ctx, a: any, slot_token: string, observacao: string, desfazerFalta = false) {
  const { rows: [fin] } = await db.query(`SELECT * FROM financial_records WHERE appointment_id = $1`, [a.id]);
  return createAppointment(db, { ...ctx, isBot: false }, {
    slot_token, paciente: { id: a.patient_id },
    subtipo: ['primeira_consulta', 'retorno', 'parecer'].includes(a.subtype) ? a.subtype : undefined,
    convenio_id: fin?.insurer_id ?? undefined, plano_id: fin?.plan_id ?? undefined,
    aceita_particular: fin?.status?.startsWith('particular') ?? false, ciclo: a.cycle_number ?? undefined,
    guia: fin?.guide_number ? { numero: fin.guide_number, senha: fin.authorization_number ?? undefined } : undefined,
    observacoes: observacao.slice(0, 500),
  } as any, { rescheduledFrom: a.id, ignoreId: a.id, desfazerFalta });
}

/** Reagenda a falta ou o cancelamento: novo agendamento ligado ao original. */
export async function reagendar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reagendarSchema>) {
  const a = await linha(db, id, true);
  if (!ENCERRADOS.includes(a.status)) throw new AppError(409, 'NAO_ENCERRADO', 'Só a falta ou o cancelamento são reagendados aqui; o agendamento ativo é remarcado');
  if (a.reagendado_em) throw new AppError(409, 'JA_REAGENDADO', `Já reagendado (${a.reagendado_em})`);
  const novo = await novoDe(db, ctx, a, b.slot_token, `Reagendado de ${a.protocol} (${a.status === 'faltou' ? 'falta' : 'cancelado'}): ${b.motivo}`);
  await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'reagendamento_de_' + (a.status === 'faltou' ? 'falta' : 'cancelamento'),
    oldStatus: a.status, newStatus: a.status, reason: b.motivo, diff: { novo: novo.protocolo } });
  return { agendamento_anterior: { id, protocolo: a.protocol, status: a.status }, novo_agendamento: publicView(novo) };
}

/** Desfaz a falta ou o check-in marcados por engano, no dia do agendamento. */
export async function desfazer(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desfazerSchema>, opts: { outroDia?: boolean } = {}) {
  const a = await linha(db, id, true);
  if (!opts.outroDia && diaDe(a.start_at, ctx.timezone) !== hoje(ctx.timezone))
    throw new AppError(422, 'FORA_DO_DIA', 'Só dá para desfazer no dia do agendamento');
  if (a.status === 'faltou') {
    if (a.reagendado_em) throw new AppError(409, 'JA_REAGENDADO', `Já reagendado (${a.reagendado_em})`);
    // a duração vem do cadastro atual do procedimento (a mesma conta da busca de horários)
    const proc = await getProcedure(db, a.procedure_id);
    const proto = a.therapy_protocol_id ? await getProtocol(db, a.therapy_protocol_id, proc) : null;
    const ini = new Date(a.start_at);
    const slot = encodeSlot({ tn: ctx.tenantId, pc: a.procedure_id, tp: proto?.id ?? null, s: ini.toISOString(),
      e: new Date(ini.getTime() + occupancyMinutes(proc, proto) * 60_000).toISOString(), pf: a.professional_id, rm: a.room_id, eq: a.equipment_id, ch: a.chair_id, bd: null });
    let novo;
    try { novo = await novoDe(db, ctx, a, slot, `Falta desfeita (${a.protocol}): ${b.motivo}`, true); } catch (e: any) {
      if (['SLOT_INDISPONIVEL', 'HORARIO_RESERVADO', 'EQUIPE_INDISPONIVEL', 'LEITO_INDISPONIVEL', 'PACIENTE_COM_CONFLITO'].includes(e?.code))
        throw new AppError(409, 'HORARIO_OCUPADO', `O horário já foi ocupado: remarque o paciente (${e.message})`);
      throw e;
    }
    await db.query(`UPDATE appointments SET status = 'reagendado', cancel_reason = $2, version = version + 1 WHERE id = $1`,
      [id, `Falta desfeita: ${b.motivo}`.slice(0, 300)]);
    const { rowCount: taxa } = await db.query(
      `UPDATE appointment_fees SET status = 'isenta', waive_reason = $2, closed_by = $3 WHERE appointment_id = $1 AND status = 'pendente'`,
      [id, `Falta desfeita: ${b.motivo}`.slice(0, 300), ctx.actorName ?? ctx.actorId]);
    await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'falta_desfeita', oldStatus: 'faltou', newStatus: 'reagendado',
      reason: b.motivo, diff: { novo: novo.protocolo, taxa_isenta: !!taxa } });
    return { desfeito: 'falta', agendamento_anterior: { id, protocolo: a.protocol, status: 'reagendado' }, taxa_isenta: !!taxa,
      novo_agendamento: publicView(novo) };
  }
  if (a.status === 'em_atendimento') {
    if (a.type === 'cirurgia') throw new AppError(422, 'CIRURGIA_EM_SALA', 'Cirurgia em sala: corrija pelo mapa cirúrgico');
    if (a.type === 'medicacao' && (await db.query(`SELECT 1 FROM drug_administrations WHERE appointment_id = $1 LIMIT 1`, [id])).rowCount)
      throw new AppError(422, 'INFUSAO_INICIADA', 'A infusão já começou: não dá para desfazer o check-in');
    const volta = a.confirmed_at ? 'confirmado' : 'agendado';
    await db.query(`UPDATE appointments SET status = $2::appointment_status, started_at = NULL, version = version + 1 WHERE id = $1`, [id, volta]);
    const { rowCount: senha } = await db.query(
      `UPDATE queue_tickets SET status = 'aguardando', served_at = NULL WHERE appointment_id = $1 AND status = 'em_atendimento'`, [id]);
    await audit(db, ctx, { entity: 'appointment', entityId: id, action: 'checkin_desfeito', oldStatus: 'em_atendimento', newStatus: volta,
      reason: b.motivo, diff: { senha_voltou: !!senha } });
    return { desfeito: 'check-in', ...publicView(await getAppointment(db, ctx, id)), senha_voltou: !!senha };
  }
  throw new AppError(409, 'NADA_A_DESFAZER', `Agendamento ${a.status}: só a falta e o check-in são desfeitos`);
}
