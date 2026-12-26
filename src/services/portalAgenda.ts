/**
 * Autoagendamento pelo portal do paciente (ADR-095).
 * O paciente, já identificado pela sessão do portal (link pessoal + data de nascimento), marca sozinho uma consulta ou
 * um exame num horário livre. Valem as mesmas regras do agente do WhatsApp, porque o contexto da sessão é o de um canal
 * automático (isBot): só procedimentos `bot_bookable`, antecedência mínima, cobertura do próprio convênio, carteirinha,
 * pendência financeira, estoque, conflito do paciente e o slot assinado revalidado sob lock.
 * Regras próprias do portal:
 *  - só consulta e exame (cirurgia e infusão continuam com a equipe);
 *  - no máximo `portal_max_agendamentos` (padrão 3) agendamentos futuros marcados pelo próprio portal; 0 desliga;
 *  - não marca de novo um procedimento que o paciente já tem marcado no futuro (remarcar é com a recepção);
 *  - sem convênio que cubra, o portal não converte para particular: mostra o motivo e oferece a fila de espera.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import { AppError } from '../lib/errors.js';
import { decodeSlot } from '../lib/slotToken.js';
import { getAvailability } from './availability.js';
import { createAppointment, createAppointmentSchema, rescheduleAppointment } from './appointments.js';
import { addToWaitlist, waitlistSchema } from './waitlist.js';
import type { Sessao } from './portal.js';
import * as debito from './bloqueioDebito.js';
import * as convitesSvc from './convites.js';
import * as rmt from './remarcacaoTela.js';

export const MAX_PADRAO = 3;
export const JANELA_DIAS = 14;
const TIPOS = ['consulta', 'exame'] as const;

const isoDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const buscaSchema = z.object({
  proc: z.string().uuid(),
  de: isoDia.optional(),
  periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
});
export const marcarSchema = z.object({ slot: z.string().min(20).max(2000) });
export const filaSchema = z.object({ proc: z.string().uuid(), periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer') });

export const limite = (s: Sessao) => {
  const v = Number((s.ctx.settings as any).portal_max_agendamentos);
  return Number.isInteger(v) && v >= 0 ? v : MAX_PADRAO;
};
/** Dia de hoje no fuso do hospital (AAAA-MM-DD). */
export const hojeLocal = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Marcados pelo portal: o agendamento leva o nome do paciente com o papel "paciente" em created_by. */
async function marcadosPeloPortal(db: Db, s: Sessao) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM appointments WHERE patient_id = $1 AND status IN ('agendado','confirmado') AND start_at > now()
        AND created_by LIKE '%(paciente)'`, [s.paciente.id]);
  return r.n as number;
}

async function procedimento(db: Db, id: string) {
  const { rows: [p] } = await db.query(
    `SELECT p.id, p.name, p.appointment_type, p.price_particular::float AS preco, sp.name AS especialidade
       FROM procedures p LEFT JOIN specialties sp ON sp.id = p.specialty_id
      WHERE p.id = $1 AND p.active AND p.bot_bookable AND p.appointment_type = ANY($2)`, [id, TIPOS]);
  return p ?? null;
}

async function jaMarcado(db: Db, s: Sessao, procId: string) {
  const { rows: [a] } = await db.query(
    `SELECT start_at FROM appointments WHERE patient_id = $1 AND procedure_id = $2 AND status IN ('agendado','confirmado') AND start_at > now()
      ORDER BY start_at LIMIT 1`, [s.paciente.id, procId]);
  return (a?.start_at as Date | undefined) ?? null;
}

/** Passo 1: o que o paciente pode marcar sozinho. */
export async function opcoes(db: Db, s: Sessao) {
  // em sequência: a transação usa um cliente só
  const { rows: procs } = await db.query(
      `SELECT p.id, p.name AS nome, p.appointment_type AS tipo, sp.name AS especialidade, pp.title AS preparo
         FROM procedures p LEFT JOIN specialties sp ON sp.id = p.specialty_id LEFT JOIN preparos pp ON pp.id = p.preparo_id
        WHERE p.active AND p.bot_bookable AND p.appointment_type = ANY($1)
          AND EXISTS (SELECT 1 FROM schedule_templates t WHERE t.active AND t.appointment_type = p.appointment_type)
        ORDER BY p.appointment_type, sp.name NULLS LAST, p.name LIMIT 200`, [TIPOS]);
  const { rows: [pac] } = await db.query(`SELECT i.name AS convenio, pl.name AS plano FROM patients p LEFT JOIN insurers i ON i.id = p.insurer_id
                LEFT JOIN insurance_plans pl ON pl.id = p.plan_id WHERE p.id = $1`, [s.paciente.id]);
  const max = limite(s), usados = await marcadosPeloPortal(db, s);
  return { procedimentos: procs, convenio: pac?.convenio ?? null, plano: pac?.plano ?? null,
           limite: max, marcados: usados, pode_marcar: max > 0 && usados < max };
}

/** Passo 2: horários livres do procedimento escolhido, com a cobertura do convênio do paciente. */
export async function horarios(db: Db, s: Sessao, q: z.infer<typeof buscaSchema>) {
  const p = await procedimento(db, q.proc);
  if (!p) throw new AppError(404, 'PROCEDIMENTO_INDISPONIVEL', 'Procedimento não disponível para marcação pelo portal');
  const hoje = hojeLocal(s.ctx.timezone);
  const de = q.de && q.de > hoje ? q.de : hoje;
  if (de > somaDias(hoje, 120)) throw new AppError(422, 'VALIDACAO', 'Escolha uma data nos próximos 120 dias');
  const ate = somaDias(de, JANELA_DIAS - 1);
  const { rows: [paciente] } = await db.query(`SELECT * FROM patients WHERE id = $1`, [s.paciente.id]);
  const fin = await debito.avaliar(db, s.ctx, s.paciente.id);   // bloqueio por débito (ADR-200) e pendência geral, numa ida ao banco
  const r = await getAvailability(db, s.ctx, {
    tipo: p.appointment_type, procedimento_id: p.id, data_inicio: de, data_fim: ate, periodo: q.periodo, limite: 60, max_por_dia: 8, preferencias: 'ignorar',
  }, { paciente, debito: fin });
  const res = r.resultados[0];
  // a pendência financeira barra a marcação no fim (createAppointment); aqui ela aparece antes de o paciente escolher
  const bloqueios = [...res.bloqueios];
  if (!fin.regra && s.ctx.settings.block_on_financial_pendency && fin.pendencia.quantidade > 0)
    bloqueios.push({ codigo: 'PENDENCIA_FINANCEIRA', mensagem: 'Pendência financeira no cadastro' });
  const max = limite(s), usados = await marcadosPeloPortal(db, s);
  return {
    procedimento: { id: p.id, nome: p.name, tipo: p.appointment_type, especialidade: p.especialidade },
    de, ate, periodo: q.periodo, proximo_de: somaDias(de, JANELA_DIAS), anterior_de: de > hoje ? somaDias(de, -JANELA_DIAS) : null,
    ja_marcado: await jaMarcado(db, s, p.id),
    limite_atingido: max === 0 || usados >= max, limite: max,
    bloqueios,
    cobertura: { particular: res.cobertura.tipo_pagamento === 'particular', convenio: res.cobertura.convenio?.nome ?? null,
                 valor: res.cobertura.tipo_pagamento === 'particular' ? res.cobertura.valor_previsto : null,
                 coparticipacao: res.cobertura.coparticipacao || null, exige_autorizacao: res.cobertura.exige_autorizacao,
                 prazo_autorizacao_dias: res.cobertura.prazo_autorizacao_dias },
    preparo: res.preparo,
    slots: res.slots.map((x) => ({ token: x.slot_token, inicio: x.inicio, profissional: x.profissional?.nome ?? null, sala: x.local.sala, video: x.modalidade === 'teleconsulta' })),
  };
}

/** Passo 3: marca o horário escolhido (o slot assinado é revalidado sob lock dentro de createAppointment). */
export async function marcar(db: Db, s: Sessao, b: z.infer<typeof marcarSchema>) {
  // serializa marcações simultâneas do mesmo paciente (duas abas) antes de contar o limite
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal-agenda:' || $1::text))`, [s.paciente.id]);
  const max = limite(s);
  if (max === 0 || await marcadosPeloPortal(db, s) >= max)
    throw new AppError(422, 'LIMITE_PORTAL', `Pelo portal dá para ter até ${max} agendamento(s) futuro(s) marcado(s) por você`);
  const slot = decodeSlot(b.slot, s.ctx.tenantId);
  const p = await procedimento(db, slot.pc);
  if (!p) throw new AppError(403, 'REQUER_ATENDIMENTO_HUMANO', 'Este procedimento é marcado somente pela equipe');
  if (await jaMarcado(db, s, p.id)) throw new AppError(409, 'JA_AGENDADO', 'Você já tem esse procedimento marcado');
  const body = createAppointmentSchema.parse({
    slot_token: b.slot, paciente: { prontuario: s.paciente.prontuario }, observacoes: 'Marcado pelo portal do paciente',
  });
  const ag = await createAppointment(db, s.ctx, body);
  await convitesSvc.marcadoPeloPortal(db, s.paciente.id, p.id, ag.id);   // convite de agendamento (ADR-199)
  return ag;
}

/** Sem horário no período: o paciente entra na fila de espera do procedimento (a recepção chama quando abrir vaga). */
export async function entrarNaFila(db: Db, s: Sessao, b: z.infer<typeof filaSchema>) {
  const p = await procedimento(db, b.proc);
  if (!p) throw new AppError(404, 'PROCEDIMENTO_INDISPONIVEL', 'Procedimento não disponível para marcação pelo portal');
  return addToWaitlist(db, s.ctx, waitlistSchema.parse({
    paciente: { prontuario: s.paciente.prontuario }, tipo: p.appointment_type, procedimento_id: p.id,
    periodo_preferido: b.periodo, observacoes: 'Pedido pelo portal do paciente (sem horário livre no período)',
  }));
}

// ------------------------------------------------------------------ remarcar e reagendar a falta pelo portal (ADR-607 e 608)
/**
 * Remarcar (ADR-607): o paciente troca o horário de um agendamento futuro dele pelos horários livres do mesmo
 * procedimento. Valem as regras do canal automático: o limite de remarcações (ADR-165), o prazo do cancelamento
 * (ADR-193) e o slot revalidado sob lock.
 * Reagendar a falta (ADR-608): quem faltou nos últimos 60 dias escolhe o novo horário; o novo agendamento fica ligado
 * à falta (a busca ativa vê como remarcado).
 */
export const FALTA_DIAS = 60;
export const trocaBuscaSchema = z.object({ de: isoDia.optional(), periodo: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer') });
export const trocaSchema = z.object({ slot: z.string().min(20).max(2000) });
const titularDe = (s: Sessao) => (s.paciente.telefone ? { telefone: s.paciente.telefone } : { cpf: s.paciente.cpf ?? '' });

async function doPortal(db: Db, s: Sessao, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status::text AS status, a.type::text AS tipo, a.start_at, a.procedure_id, pr.name AS procedimento,
            pr.bot_bookable, a.start_at > now() - make_interval(days => $3) AS recente,
            (SELECT n.protocol FROM appointments n WHERE n.rescheduled_from = a.id LIMIT 1) AS reagendado_em
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 AND a.patient_id = $2`, [id, s.paciente.id, FALTA_DIAS]);
  if (!a) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
  if (!a.bot_bookable || !(TIPOS as readonly string[]).includes(a.tipo))
    throw new AppError(403, 'REQUER_ATENDIMENTO_HUMANO', 'Este atendimento é remarcado somente pela equipe');
  return a;
}
function exigirModo(a: any, modo: 'remarcar' | 'reagendar') {
  if (modo === 'remarcar' && !(['agendado', 'confirmado'].includes(a.status) && new Date(a.start_at) > new Date()))
    throw new AppError(409, 'NAO_REMARCAVEL', 'Só um agendamento futuro e ativo é remarcado');
  if (modo === 'reagendar') {
    if (a.status !== 'faltou') throw new AppError(409, 'NAO_E_FALTA', 'Só a falta é reagendada por aqui');
    if (a.reagendado_em) throw new AppError(409, 'JA_REAGENDADO', 'Essa falta já foi reagendada');
    if (!a.recente) throw new AppError(422, 'FALTA_ANTIGA', `Faltas de mais de ${FALTA_DIAS} dias são reagendadas com a recepção`);
  }
}

export async function trocaOpcoes(db: Db, s: Sessao, id: string, modo: 'remarcar' | 'reagendar', q: z.infer<typeof trocaBuscaSchema>) {
  const a = await doPortal(db, s, id);
  exigirModo(a, modo);
  const h = await horarios(db, s, { proc: a.procedure_id, de: q.de, periodo: q.periodo });
  const atual = new Date(a.start_at).getTime();
  return { modo, agendamento: { id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, procedimento: a.procedimento as string },
    ...h, slots: h.slots.filter((x) => new Date(x.inicio).getTime() !== atual) };
}

export async function trocar(db: Db, s: Sessao, id: string, modo: 'remarcar' | 'reagendar', b: z.infer<typeof trocaSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal-agenda:' || $1::text))`, [s.paciente.id]);
  const a = await doPortal(db, s, id);
  exigirModo(a, modo);
  const slot = decodeSlot(b.slot, s.ctx.tenantId);
  if (slot.pc !== a.procedure_id) throw new AppError(422, 'OUTRO_PROCEDIMENTO', 'Escolha um horário do mesmo atendimento');
  if (modo === 'remarcar')
    return rescheduleAppointment(db, s.ctx, id, { ...titularDe(s), slot_token: b.slot, motivo: 'Remarcado pelo portal do paciente' } as any);
  return rmt.reagendar(db, s.ctx, id, { slot_token: b.slot, motivo: 'Pelo portal do paciente' });
}
