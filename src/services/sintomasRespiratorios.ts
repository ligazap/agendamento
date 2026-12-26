/**
 * Sintomas respiratórios antes do atendimento (ADR-239).
 *  - O paciente responde uma vez por agendamento (bot, portal ou recepção): febre, tosse, coriza ou dor de garganta,
 *    falta de ar, contato com caso confirmado. Lista vazia = sem sintomas. O bot recebe a mensagem para a conversa.
 *  - Sintomático: a equipe registra a conduta uma vez: máscara e isolamento na espera, remarcar, ou liberado pelo médico
 *    (só o admin, com observação).
 *  - Check-in: sintomático sem conduta → 422 SINTOMAS_RESPIRATORIOS_SEM_CONDUTA; conduta "remarcar" →
 *    422 SINTOMAS_RESPIRATORIOS_REMARCAR. A triagem não é obrigatória.
 *  - Painel do dia: as respostas, os sintomáticos sem conduta primeiro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import { ehAdmin, type Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment } from './appointments.js';   // importação circular: só usado dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const canal = (ctx: Ctx) => ((ctx as { actorType?: string }).actorType === 'paciente' ? 'portal' : ctx.isBot ? 'bot' : 'recepcao');
export const SINTOMAS: Record<string, string> = {
  febre: 'febre', tosse: 'tosse', coriza_garganta: 'coriza ou dor de garganta', falta_de_ar: 'falta de ar', contato_caso: 'contato com caso confirmado',
};
export const CONDUTAS: Record<string, string> = { mascara_isolamento: 'máscara e isolamento na espera', remarcar: 'remarcar', liberado_medico: 'liberado pelo médico' };

export const triagemSchema = z.object({
  sintomas: z.array(z.enum(Object.keys(SINTOMAS) as [string, ...string[]])).max(5),
  telefone: z.string().optional(), cpf: z.string().optional(),
}).strict();
export const condutaSchema = z.object({ conduta: z.enum(Object.keys(CONDUTAS) as [string, ...string[]]), observacao: z.string().trim().min(5).max(500).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function responder(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof triagemSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const { rows: [ja] } = await db.query(`SELECT id FROM respiratory_screenings WHERE appointment_id = $1`, [appointmentId]);
  if (ja) throw new AppError(409, 'TRIAGEM_JA_RESPONDIDA', 'Os sintomas respiratórios deste agendamento já foram respondidos', { id: ja.id });
  const sintomas = [...new Set(b.sintomas)];
  const status = sintomas.length ? 'sintomatico' : 'sem_sintomas';
  const { rows: [t] } = await db.query(
    `INSERT INTO respiratory_screenings (tenant_id, appointment_id, patient_id, symptoms, status, channel, answered_by)
     SELECT tenant_id, id, patient_id, $2, $3, $4, $5 FROM appointments WHERE id = $1 RETURNING id`,
    [appointmentId, sintomas, status, canal(ctx), ator(ctx)]);
  await audit(db, ctx, { entity: 'respiratory_screening', entityId: t.id, action: 'resposta', newStatus: status, diff: { sintomas, canal: canal(ctx) } });
  const nome = String(dto.paciente.nome ?? '').split(' ')[0];
  const mensagem = status === 'sem_sintomas' ? `Obrigado, ${nome}! Sem sintomas respiratórios registrados. Até o seu atendimento.`
    : `Obrigado, ${nome}. Por causa dos sintomas (${sintomas.map((s) => SINTOMAS[s]).join(', ')}), a equipe vai falar com você antes do atendimento. Se vier, use máscara.`;
  return { id: t.id as string, agendamento: { id: appointmentId, protocolo: dto.protocolo }, situacao: status, sintomas,
    precisa_contato: status === 'sintomatico', mensagem_whatsapp: mensagem };
}

export async function registrarConduta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof condutaSchema>) {
  const { rows: [t] } = await db.query(`SELECT id, status, conduct FROM respiratory_screenings WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Triagem respiratória');
  if (t.status !== 'sintomatico') throw new AppError(422, 'CONDUTA_INVALIDA', 'A conduta é registrada só para o paciente com sintomas');
  if (t.conduct) throw new AppError(409, 'CONDUTA_JA_REGISTRADA', 'A conduta desta triagem já foi registrada', { conduta: t.conduct });
  if (b.conduta === 'liberado_medico') {
    if (!ehAdmin(ctx.role)) throw new AppError(403, 'FORBIDDEN', 'Só o admin (ou o suporte) registra a liberação médica');
    if (!b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Informe o médico e o motivo da liberação');
  }
  await db.query(`UPDATE respiratory_screenings SET conduct = $2, conduct_notes = $3, conduct_by = $4, conduct_at = now() WHERE id = $1`,
    [id, b.conduta, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'respiratory_screening', entityId: id, action: 'conduta', newStatus: b.conduta, reason: b.observacao });
  return { id, conduta: b.conduta, conduta_nome: CONDUTAS[b.conduta] };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [t] } = await db.query(`SELECT id, status, symptoms, conduct FROM respiratory_screenings WHERE appointment_id = $1`, [appointmentId]);
  if (t?.status !== 'sintomatico') return;
  if (!t.conduct) throw new AppError(422, 'SINTOMAS_RESPIRATORIOS_SEM_CONDUTA',
    `Paciente com sintomas respiratórios (${(t.symptoms as string[]).map((s) => SINTOMAS[s]).join(', ')}): registre a conduta antes do check-in`, { triagem_id: t.id });
  if (t.conduct === 'remarcar') throw new AppError(422, 'SINTOMAS_RESPIRATORIOS_REMARCAR', 'A conduta da triagem respiratória é remarcar o atendimento', { triagem_id: t.id });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT t.*, a.protocol, a.start_at, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame
       FROM respiratory_screenings t JOIN appointments a ON a.id = t.appointment_id JOIN patients p ON p.id = t.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date
      ORDER BY (t.status = 'sintomatico' AND t.conduct IS NULL) DESC, a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((t: any) => ({ id: t.id, situacao: t.status, sintomas: t.symptoms, sintomas_nomes: (t.symptoms as string[]).map((s) => SINTOMAS[s]),
    canal: t.channel, respondida: { em: t.answered_at, por: t.answered_by },
    conduta: t.conduct ? { tipo: t.conduct, nome: CONDUTAS[t.conduct], observacao: t.conduct_notes, por: t.conduct_by, em: t.conduct_at } : null,
    agendamento: { id: t.appointment_id, protocolo: t.protocol, inicio: t.start_at, status: t.ag_status, exame: t.exame },
    paciente: { nome: t.name, prontuario: t.medical_record } }));
  return { data: dia, resumo: { respostas: itens.length, sintomaticos: itens.filter((i) => i.situacao === 'sintomatico').length,
    sem_conduta: itens.filter((i) => i.situacao === 'sintomatico' && !i.conduta).length }, itens };
}
