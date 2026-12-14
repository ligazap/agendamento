/**
 * Segunda opinião (ADR-206).
 *  - A recepção registra o pedido vindo de fora: paciente, especialidade, a pergunta clínica, a origem (serviço e médico)
 *    e a lista dos exames trazidos (só a descrição: o arquivo fica com o paciente ou no prontuário).
 *  - Triagem: o especialista aceita, com prioridade e o profissional que vai atender, ou recusa com o motivo. Prazo para
 *    marcar a consulta a partir da triagem: urgente 3 dias, alta 7, normal 15. O paciente é avisado pelo WhatsApp
 *    (second_opinion.triaged); o motivo da recusa não vai na mensagem (a recepção explica).
 *  - A consulta é marcada pelo horário livre (slot_token) da mesma especialidade, com as regras de sempre.
 *  - O pedido só anda para a frente (gatilho): recebido → aceito/recusado/cancelado; aceito → agendado/cancelado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { createAppointment, createAppointmentSchema, patientRefSchema } from './appointments.js';
import { resolvePatient } from './patients.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PRAZO_DIAS = { urgente: 3, alta: 7, normal: 15 } as const;
const TIPOS_DOC = ['laudo', 'exame_imagem', 'anatomopatologico', 'exame_laboratorial', 'relatorio', 'outro'] as const;

export const criarSchema = z.object({
  paciente: z.lazy(() => patientRefSchema),
  especialidade_id: z.string().uuid(),
  pergunta: z.string().trim().min(10).max(2000),
  diagnostico_informado: z.string().trim().max(300).optional(),
  instituicao_origem: z.string().trim().max(200).optional(),
  medico_origem: z.string().trim().max(120).optional(),
  documentos: z.array(z.object({ tipo: z.enum(TIPOS_DOC), descricao: z.string().trim().min(3).max(200), data: isoDia.optional() }).strict()).max(30).default([]),
}).strict();
export const triagemSchema = z.discriminatedUnion('decisao', [
  z.object({ decisao: z.literal('aceito'), prioridade: z.enum(['urgente', 'alta', 'normal']), profissional_id: z.string().uuid(),
    observacao: z.string().trim().max(500).optional() }).strict(),
  z.object({ decisao: z.literal('recusado'), observacao: z.string().trim().min(5).max(500) }).strict(),
]);
export const marcarSchema = z.object({ slot_token: z.string().min(20), aceita_particular: z.boolean().default(false) }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const listaSchema = z.object({
  situacao: z.enum(['abertos', 'recebido', 'aceito', 'recusado', 'agendado', 'cancelado', 'todos']).default('abertos'),
});

const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const somaDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diaBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const pac = await resolvePatient(db, ctx, b.paciente as any);
  const { rows: [esp] } = await db.query(`SELECT id, name FROM specialties WHERE id = $1`, [b.especialidade_id]);
  if (!esp) throw notFound('Especialidade');
  const { rows: [dup] } = await db.query(
    `SELECT id FROM second_opinion_requests WHERE patient_id = $1 AND specialty_id = $2 AND status IN ('recebido','aceito')`, [pac.id, esp.id]);
  if (dup) throw new AppError(409, 'PEDIDO_EM_ABERTO', 'O paciente já tem um pedido de segunda opinião em aberto nesta especialidade', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO second_opinion_requests (tenant_id, patient_id, specialty_id, origin_institution, origin_physician, question,
                                          informed_diagnosis, documents, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at`,
    [ctx.tenantId, pac.id, esp.id, b.instituicao_origem ?? null, b.medico_origem ?? null, b.pergunta, b.diagnostico_informado ?? null,
     JSON.stringify(b.documentos), ator(ctx)]);
  await audit(db, ctx, { entity: 'second_opinion', entityId: r.id, action: 'pedido', diff: { especialidade: esp.name, documentos: b.documentos.length } });
  return { id: r.id as string, status: 'recebido', paciente: { nome: pac.name }, especialidade: esp.name, documentos: b.documentos.length };
}

async function travar(db: Db, id: string) {
  const { rows: [s] } = await db.query(
    `SELECT s.*, p.name, p.phone_whatsapp, p.medical_record, e.name AS especialidade
       FROM second_opinion_requests s JOIN patients p ON p.id = s.patient_id JOIN specialties e ON e.id = s.specialty_id
      WHERE s.id = $1 FOR UPDATE OF s`, [id]);
  if (!s) throw notFound('Pedido de segunda opinião');
  return s;
}

export async function triar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof triagemSchema>) {
  const s = await travar(db, id);
  if (s.status !== 'recebido') throw new AppError(409, 'PEDIDO_JA_TRIADO', `O pedido está ${s.status}`);
  let prazo: string | null = null, prof: any = null;
  if (b.decisao === 'aceito') {
    ({ rows: [prof] } = await db.query(`SELECT id, name, specialty_id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]));
    if (!prof) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'Profissional inativo ou inexistente');
    if (prof.specialty_id && prof.specialty_id !== s.specialty_id)
      throw new AppError(422, 'PROFISSIONAL_OUTRA_ESPECIALIDADE', `O profissional não é de ${s.especialidade}`);
    prazo = somaDias(hojeDe(ctx), PRAZO_DIAS[b.prioridade]);
    await db.query(
      `UPDATE second_opinion_requests SET status = 'aceito', priority = $2, due_date = $3, professional_id = $4, triage_note = $5,
              triaged_at = now(), triaged_by = $6 WHERE id = $1`, [id, b.prioridade, prazo, prof.id, b.observacao ?? null, ator(ctx)]);
  } else {
    await db.query(
      `UPDATE second_opinion_requests SET status = 'recusado', triage_note = $2, triaged_at = now(), triaged_by = $3,
              closed_at = now(), closed_by = $3 WHERE id = $1`, [id, b.observacao, ator(ctx)]);
  }
  await audit(db, ctx, { entity: 'second_opinion', entityId: id, action: 'triagem', oldStatus: 'recebido', newStatus: b.decisao,
    reason: b.observacao, diff: b.decisao === 'aceito' ? { prioridade: b.prioridade, prazo, profissional: prof.name } : {} });
  const nome = String(s.name).split(' ')[0];
  const mensagem = b.decisao === 'aceito'
    ? `🩺 *Segunda opinião — ${ctx.tenantName}*\nOlá, ${nome}! O seu pedido de segunda opinião em ${s.especialidade} foi aceito. A consulta será marcada até ${diaBR(prazo!)}: a recepção vai entrar em contato com o horário.`
    : `🩺 *Segunda opinião — ${ctx.tenantName}*\nOlá, ${nome}. O seu pedido de segunda opinião em ${s.especialidade} não pôde ser aceito pelo nosso serviço. A recepção vai entrar em contato para explicar e orientar os próximos passos.`;
  await enqueue(db, ctx.tenantId, 'second_opinion.triaged', { pedido_id: id, decisao: b.decisao, especialidade: s.especialidade,
    prioridade: b.decisao === 'aceito' ? b.prioridade : null, prazo_marcacao: prazo, profissional: prof?.name ?? null,
    paciente: { nome: s.name, telefone: s.phone_whatsapp, prontuario: s.medical_record }, mensagem_whatsapp: mensagem });
  return { id, status: b.decisao, prioridade: b.decisao === 'aceito' ? b.prioridade : null, prazo_marcacao: prazo, profissional: prof?.name ?? null };
}

export async function marcar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof marcarSchema>) {
  const s = await travar(db, id);
  if (s.status !== 'aceito') throw new AppError(409, s.status === 'recebido' ? 'PEDIDO_SEM_TRIAGEM' : 'PEDIDO_ENCERRADO', `O pedido está ${s.status}`);
  const ag = await createAppointment(db, ctx, createAppointmentSchema.parse({ slot_token: b.slot_token, paciente: { id: s.patient_id },
    aceita_particular: b.aceita_particular, observacoes: `Segunda opinião em ${s.especialidade}` }));
  const { rows: [pr] } = await db.query(
    `SELECT p.specialty_id FROM appointments a JOIN procedures p ON p.id = a.procedure_id WHERE a.id = $1`, [ag.id]);
  if (pr.specialty_id !== s.specialty_id) throw new AppError(422, 'ESPECIALIDADE_DIFERENTE', `O horário não é de ${s.especialidade}`);
  await db.query(`UPDATE second_opinion_requests SET status = 'agendado', appointment_id = $2, closed_at = now(), closed_by = $3 WHERE id = $1`,
    [id, ag.id, ator(ctx)]);
  const dentro = hojeDe(ctx) <= String(s.due_date);
  await audit(db, ctx, { entity: 'second_opinion', entityId: id, action: 'marcacao', oldStatus: 'aceito', newStatus: 'agendado',
    diff: { agendamento: ag.protocolo, no_prazo: dentro } });
  return { id, status: 'agendado', no_prazo: dentro, agendamento: ag };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const s = await travar(db, id);
  if (!['recebido', 'aceito'].includes(s.status)) throw new AppError(409, 'PEDIDO_ENCERRADO', `O pedido está ${s.status}`);
  await db.query(`UPDATE second_opinion_requests SET status = 'cancelado', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'second_opinion', entityId: id, action: 'cancelamento', oldStatus: s.status, newStatus: 'cancelado', reason: b.motivo });
  return { id, status: 'cancelado' };
}

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const filtro = q.situacao === 'abertos' ? `s.status IN ('recebido','aceito')` : q.situacao === 'todos' ? 'true' : 's.status = $2';
  const { rows } = await db.query(
    `SELECT s.*, p.name, p.medical_record, e.name AS especialidade, pf.name AS profissional, a.protocol, a.start_at
       FROM second_opinion_requests s JOIN patients p ON p.id = s.patient_id JOIN specialties e ON e.id = s.specialty_id
       LEFT JOIN professionals pf ON pf.id = s.professional_id LEFT JOIN appointments a ON a.id = s.appointment_id
      WHERE ${filtro} AND $1::date IS NOT NULL
      ORDER BY CASE s.status WHEN 'recebido' THEN 0 WHEN 'aceito' THEN 1 ELSE 2 END,
               CASE s.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, s.due_date NULLS LAST, s.created_at DESC
      LIMIT 300`, q.situacao === 'abertos' || q.situacao === 'todos' ? [hoje] : [hoje, q.situacao]);
  const { rows: [tot] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'recebido')::int AS recebidos, count(*) FILTER (WHERE status = 'aceito')::int AS aguardando_marcacao,
            count(*) FILTER (WHERE status = 'aceito' AND due_date < $1::date)::int AS vencidos,
            count(*) FILTER (WHERE status = 'agendado' AND closed_at >= now() - interval '30 days')::int AS agendados_30d
       FROM second_opinion_requests`, [hoje]);
  return {
    resumo: tot,
    pedidos: rows.map((r: any) => ({
      id: r.id as string, situacao: r.status as string, paciente: { id: r.patient_id, nome: r.name, prontuario: r.medical_record },
      especialidade: r.especialidade, especialidade_id: r.specialty_id, profissional_id: r.professional_id,
      pergunta: r.question, diagnostico_informado: r.informed_diagnosis, origem: { instituicao: r.origin_institution, medico: r.origin_physician },
      documentos: r.documents, prioridade: r.priority, prazo_marcacao: r.due_date, vencido: r.status === 'aceito' && String(r.due_date) < hoje,
      profissional: r.profissional, triagem: r.triaged_at ? { em: r.triaged_at, por: r.triaged_by, observacao: r.triage_note } : null,
      agendamento: r.protocol ? { protocolo: r.protocol, inicio: r.start_at } : null, criado: { em: r.created_at, por: r.created_by },
    })),
  };
}
