/**
 * Amamentação no exame (ADR-240).
 *  - O admin define, por procedimento (radiofármaco, contraste...), as horas de interrupção da amamentação e a orientação.
 *    Só desativadas; uma ativa por procedimento.
 *  - Na marcação para paciente que não é do sexo masculino no cadastro, de 12 a 55 anos (sem nascimento: vale): aviso e a
 *    pergunta pendente no agendamento.
 *  - O paciente responde uma vez (bot, portal ou recepção): amamenta ou não. Quem amamenta recebe a orientação e a hora
 *    em que pode voltar (fim do exame + horas).
 *  - Check-in: sem resposta → 422 AMAMENTACAO_PENDENTE.
 *  - Painel do dia: as perguntas, com a hora de retomada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { assertOwnership, getAppointment } from './appointments.js';   // importação circular: só usado dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const canal = (ctx: Ctx) => ((ctx as { actorType?: string }).actorType === 'paciente' ? 'portal' : ctx.isBot ? 'bot' : 'recepcao');
const prazo = (h: number) => (h % 24 === 0 ? `${h / 24} dia(s)` : `${h} h`);
const hora = (d: Date, tz: string) => d.toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const regraSchema = z.object({
  procedimento_id: z.string().uuid(),
  horas: z.number().int().min(1).max(720),
  orientacao: z.string().trim().min(3).max(300).optional(),
}).strict();
export const respostaSchema = z.object({ amamenta: z.boolean(), telefone: z.string().optional(), cpf: z.string().optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function regras(db: Db) {
  const { rows } = await db.query(
    `SELECT b.*, pr.name AS procedimento, pr.code FROM breastfeeding_rules b JOIN procedures pr ON pr.id = b.procedure_id
      ORDER BY b.active DESC, pr.name LIMIT 300`);
  const { rows: procs } = await db.query(`SELECT id, code, name FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY name LIMIT 300`);
  return { itens: rows.map((b: any) => ({ id: b.id, procedimento_id: b.procedure_id, procedimento: b.procedimento, codigo: b.code, horas: b.interrupt_hours,
      prazo: prazo(b.interrupt_hours), orientacao: b.guidance, ativa: b.active, criada: { em: b.created_at, por: b.created_by } })),
    procedimentos: procs.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [pr] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!pr) throw notFound('Procedimento');
  const { rows: [dup] } = await db.query(`SELECT id FROM breastfeeding_rules WHERE active AND procedure_id = $1`, [b.procedimento_id]);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe regra ativa para este procedimento: desative-a antes', { id: dup.id });
  const { rows: [r] } = await db.query(
    `INSERT INTO breastfeeding_rules (tenant_id, procedure_id, interrupt_hours, guidance, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.procedimento_id, b.horas, b.orientacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'breastfeeding_rule', entityId: r.id, action: 'criacao', diff: b });
  return { id: r.id as string, ...b, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, active FROM breastfeeding_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra da amamentação');
  if (!r.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE breastfeeding_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'breastfeeding_rule', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (depois do INSERT). */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; procedureId: string }) {
  const { rows: [r] } = await db.query(
    `SELECT b.id, b.interrupt_hours, b.guidance FROM breastfeeding_rules b JOIN appointments a ON a.id = $2
       JOIN patients p ON p.id = a.patient_id JOIN patients_data pd ON pd.id = a.patient_id
      WHERE b.procedure_id = $1 AND b.active AND coalesce(pd.sex, '') <> 'M'
        AND (p.birth_date IS NULL OR date_part('year', age((a.start_at AT TIME ZONE $3)::date, p.birth_date)) BETWEEN 12 AND 55)`,
    [a.procedureId, a.appointmentId, ctx.timezone]);
  if (!r) return null;
  await db.query(`INSERT INTO breastfeeding_checks (tenant_id, appointment_id, patient_id, rule_id, interrupt_hours) VALUES ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, a.appointmentId, a.patientId, r.id, r.interrupt_hours]);
  return `Amamentação: se estiver amamentando, interrompa por ${prazo(r.interrupt_hours)} depois do exame${r.guidance ? ` (${r.guidance})` : ''}; retire e guarde o leite antes. O check-in pede a resposta.`;
}

export async function responder(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof respostaSchema>) {
  const dto = await getAppointment(db, ctx, appointmentId, true);
  await assertOwnership(db, ctx, dto, b);
  if (!['agendado', 'confirmado'].includes(dto.status)) throw new AppError(409, 'AGENDAMENTO_INATIVO', `O agendamento está ${dto.status}`);
  const { rows: [k] } = await db.query(
    `SELECT k.id, k.status, k.interrupt_hours, b.guidance, a.end_at FROM breastfeeding_checks k JOIN breastfeeding_rules b ON b.id = k.rule_id
       JOIN appointments a ON a.id = k.appointment_id WHERE k.appointment_id = $1`, [appointmentId]);
  if (!k) throw new AppError(422, 'AMAMENTACAO_NAO_EXIGIDA', 'Este agendamento não pede a pergunta da amamentação');
  if (k.status !== 'pendente') throw new AppError(409, 'AMAMENTACAO_JA_RESPONDIDA', 'A pergunta da amamentação já foi respondida', { resposta: k.status });
  const status = b.amamenta ? 'amamenta' : 'nao_amamenta';
  await db.query(`UPDATE breastfeeding_checks SET status = $2, channel = $3, answered_by = $4, answered_at = now() WHERE id = $1`,
    [k.id, status, canal(ctx), ator(ctx)]);
  await audit(db, ctx, { entity: 'breastfeeding_check', entityId: k.id, action: 'resposta', newStatus: status, diff: { canal: canal(ctx) } });
  const retomar = new Date(new Date(k.end_at).getTime() + k.interrupt_hours * 3600_000);
  const nome = String(dto.paciente.nome ?? '').split(' ')[0];
  const mensagem = b.amamenta
    ? `Obrigado, ${nome}. Depois do exame, interrompa a amamentação por ${prazo(k.interrupt_hours)} (até ${hora(retomar, ctx.timezone)})${k.guidance ? `: ${k.guidance}` : ''}. Retire e guarde o leite antes do exame e descarte o que for retirado nesse período.`
    : `Obrigado, ${nome}! Resposta registrada.`;
  return { id: k.id as string, agendamento: { id: appointmentId, protocolo: dto.protocolo }, situacao: status,
    horas: k.interrupt_hours, retomar_em: b.amamenta ? retomar : null, mensagem_whatsapp: mensagem };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [k] } = await db.query(`SELECT id, status FROM breastfeeding_checks WHERE appointment_id = $1`, [appointmentId]);
  if (k?.status === 'pendente')
    throw new AppError(422, 'AMAMENTACAO_PENDENTE', 'Pergunte se a paciente está amamentando antes do check-in (o exame pede interrupção)', { checagem_id: k.id });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT k.*, a.protocol, a.start_at, a.end_at, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame, b.guidance
       FROM breastfeeding_checks k JOIN appointments a ON a.id = k.appointment_id JOIN patients p ON p.id = k.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN breastfeeding_rules b ON b.id = k.rule_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY (k.status = 'pendente') DESC, a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((k: any) => ({ id: k.id, situacao: k.status, horas: k.interrupt_hours, prazo: prazo(k.interrupt_hours), orientacao: k.guidance,
    retomar_em: k.status === 'amamenta' ? new Date(new Date(k.end_at).getTime() + k.interrupt_hours * 3600_000) : null,
    resposta: k.answered_at ? { canal: k.channel, por: k.answered_by, em: k.answered_at } : null,
    agendamento: { id: k.appointment_id, protocolo: k.protocol, inicio: k.start_at, status: k.ag_status, exame: k.exame },
    paciente: { nome: k.name, prontuario: k.medical_record } }));
  const n = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { data: dia, resumo: { total: itens.length, pendentes: n('pendente'), amamentam: n('amamenta') }, itens };
}
