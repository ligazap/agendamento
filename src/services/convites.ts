/**
 * Convite de agendamento (ADR-199).
 *  - A recepção convida o paciente a marcar um procedimento que o portal marca (consulta ou exame, ativo, liberado ao
 *    canal automático) até uma data (1 a 60 dias). Um convite pendente por paciente e procedimento.
 *  - O convite gera o link do portal (o anterior do paciente é substituído) e, com WhatsApp, vai como
 *    booking.invitation com a mensagem. No portal, o convite aparece com o atalho para os horários.
 *  - Marcado o procedimento pelo portal, o convite fica "agendado". Marcado por outro canal depois do convite, o painel
 *    mostra "marcado por outro canal". Vencido, só aparece como vencido. Só é cancelado, com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { gerarLink } from './portal.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  procedimento_id: z.string().uuid(),
  validade_dias: z.number().int().min(1).max(60).default(14),
  observacao: z.string().trim().max(300).optional(),
  enviar: z.boolean().default(true),
}).strict();
export const listaSchema = z.object({ situacao: z.enum(['todas', 'pendente', 'agendado', 'vencido', 'cancelado']).default('todas') });
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(200) }).strict();

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const SQL = `SELECT c.*, p.name AS paciente, p.medical_record, p.phone_whatsapp IS NOT NULL AS whatsapp, pr.name AS procedimento, pr.appointment_type,
                    ag.protocol AS ag_protocolo, ag.start_at AS ag_inicio,
                    (SELECT json_build_object('protocolo', o.protocol, 'inicio', o.start_at) FROM appointments o
                      WHERE o.patient_id = c.patient_id AND o.procedure_id = c.procedure_id AND o.created_at > c.created_at
                        AND o.status IN ('agendado','confirmado','em_atendimento','realizado') ORDER BY o.created_at LIMIT 1) AS outro
               FROM booking_invites c JOIN patients p ON p.id = c.patient_id JOIN procedures pr ON pr.id = c.procedure_id
               LEFT JOIN appointments ag ON ag.id = c.appointment_id`;
const view = (c: any, hoje: string) => {
  const situacao = c.status !== 'pendente' ? c.status : c.outro ? 'marcado_outro_canal' : String(c.valid_until) < hoje ? 'vencido' : 'pendente';
  return { id: c.id as string, situacao, paciente: { nome: c.paciente as string, prontuario: c.medical_record as string, whatsapp: c.whatsapp as boolean },
    procedimento: { id: c.procedure_id as string, nome: c.procedimento as string, tipo: c.appointment_type as string },
    valido_ate: String(c.valid_until), observacao: c.note as string | null, enviado_em: c.sent_at as Date | null,
    agendamento: c.ag_protocolo ? { protocolo: c.ag_protocolo, inicio: c.ag_inicio } : c.outro ?? null,
    criado: { em: c.created_at as Date, por: c.created_by as string },
    cancelamento: c.cancelled_at ? { em: c.cancelled_at, por: c.cancelled_by, motivo: c.cancel_reason } : null };
};

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`${SQL} ORDER BY c.created_at DESC LIMIT 300`);
  const hoje = hojeDe(ctx);
  const todos = rows.map((r: any) => view(r, hoje));
  const conta = (s: string) => todos.filter((c) => c.situacao === s).length;
  return { convites: q.situacao === 'todas' ? todos : todos.filter((c) => c.situacao === q.situacao),
    resumo: { pendentes: conta('pendente'), agendados: conta('agendado') + conta('marcado_outro_canal'), vencidos: conta('vencido'), cancelados: conta('cancelado') } };
}
async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`${SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Convite');
  return view(c, hojeDe(ctx));
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>, baseUrl: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, phone_whatsapp FROM patients WHERE medical_record = $1`, [b.prontuario]);
  if (!p) throw notFound('Paciente');
  const { rows: [pr] } = await db.query(`SELECT id, name, active, bot_bookable, appointment_type FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!pr) throw notFound('Procedimento');
  if (!pr.active || !pr.bot_bookable || !['consulta', 'exame'].includes(pr.appointment_type))
    throw new AppError(422, 'PROCEDIMENTO_FORA_DO_PORTAL', `${pr.name} não é marcado pelo portal: agende pela equipe`);
  const validade = new Date(Date.parse(`${hojeDe(ctx)}T12:00:00Z`) + b.validade_dias * 86_400_000).toISOString().slice(0, 10);
  const { rows: [c] } = await db.query(
    `INSERT INTO booking_invites (tenant_id, patient_id, procedure_id, note, valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, p.id, pr.id, b.observacao || null, validade, ator(ctx)]);
  if (!c) throw new AppError(409, 'CONVITE_EXISTENTE', 'Já há um convite pendente deste procedimento para o paciente');
  const lk = await gerarLink(db, ctx, { prontuario: b.prontuario, enviar_link: false }, baseUrl);
  const avisos = [...lk.avisos];
  let enviado = false;
  if (b.enviar && p.phone_whatsapp) {
    const ate = validade.split('-').reverse().join('/');
    await enqueue(db, ctx.tenantId, 'booking.invitation', {
      convite_id: c.id, paciente: { nome: p.name, telefone: p.phone_whatsapp, prontuario: b.prontuario },
      procedimento: pr.name, valido_ate: validade, link: lk.link,
      mensagem_whatsapp: [`📅 *Marque seu atendimento — ${ctx.tenantName}*`, `Olá, ${String(p.name).split(' ')[0]}! A equipe liberou para você marcar *${pr.name}* pelo portal, no horário que preferir, até ${ate}.`,
        ...(b.observacao ? ['', b.observacao] : []), '', lk.link, '', 'O link é pessoal e pede sua data de nascimento. Não repasse.'].join('\n'),
    });
    enviado = true;
  } else if (b.enviar) avisos.push('Paciente sem WhatsApp no cadastro: copie o link e envie por outro canal');
  await db.query(`UPDATE booking_invites SET portal_link_id = $2, sent_at = CASE WHEN $3 THEN now() END WHERE id = $1`, [c.id, lk.id, enviado]);
  await audit(db, ctx, { entity: 'booking_invite', entityId: c.id, action: 'inclusao', diff: { prontuario: b.prontuario, procedimento: pr.name, validade, enviado } });
  return { ...(await ver(db, ctx, c.id)), link: lk.link, avisos };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM booking_invites WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Convite');
  if (c.status !== 'pendente') throw new AppError(409, 'CONVITE_ENCERRADO', `O convite está ${c.status}`);
  await db.query(`UPDATE booking_invites SET status = 'cancelado', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'booking_invite', entityId: id, action: 'cancelamento', reason: b.motivo });
  return ver(db, ctx, id);
}

/** Portal: subconsulta dos convites válidos do paciente ($1), em JSON, para a consulta já existente do painel. */
export const SQL_PORTAL = `SELECT coalesce(json_agg(json_build_object('id', c.id, 'procedimento_id', c.procedure_id, 'procedimento', pr.name,
                                  'valido_ate', c.valid_until, 'observacao', c.note) ORDER BY c.valid_until), '[]'::json)
                              FROM booking_invites c JOIN procedures pr ON pr.id = c.procedure_id
                             WHERE c.patient_id = $1 AND c.status = 'pendente' AND c.valid_until >= (now() AT TIME ZONE $2)::date
                               AND NOT EXISTS (SELECT 1 FROM appointments o WHERE o.patient_id = c.patient_id AND o.procedure_id = c.procedure_id
                                                  AND o.created_at > c.created_at AND o.status IN ('agendado','confirmado'))`;

/** Portal: marcado o procedimento, o convite pendente vira "agendado". */
export async function marcadoPeloPortal(db: Db, patientId: string, procedureId: string, appointmentId: string) {
  await db.query(`UPDATE booking_invites SET status = 'agendado', appointment_id = $3 WHERE patient_id = $1 AND procedure_id = $2 AND status = 'pendente'`,
    [patientId, procedureId, appointmentId]);
}
