/**
 * Avaliação de toxicidade antes de cada ciclo de quimioterapia (ADR-121).
 *  - O médico gradua os eventos adversos pela CTCAE v5 (0 a 4) e o ECOG; o hemograma (informado ou o liberado nos
 *    últimos 7 dias) é graduado sozinho: neutrófilos (< 2.000 / 1.500 / 1.000 / 500), plaquetas (< 150 / 75 / 50 /
 *    25 mil) e hemoglobina (< 12 / 10 / 8 g/dL). Vale o maior grau entre o clínico e o do exame.
 *  - Conduta: liberar, reduzir a dose (10 a 50%), adiar (1 a 28 dias) ou suspender o tratamento (com justificativa).
 *    Liberar com grau ≥ 3, neutrófilos < 1.500 ou plaquetas < 100 mil exige justificativa.
 *  - Integração com a prescrição de QT: a partir do 2º ciclo a prescrição exige a avaliação vigente do atendimento
 *    liberando ou reduzindo, e a redução precisa estar aplicada em ao menos uma droga; adiar ou suspender impede.
 *  - A avaliação não muda; uma nova substitui a vigente do atendimento (não com prescrição ativa, se impedir).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { laboratorioRecente } from './laboratorio.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const EVENTOS = {
  neutropenia: 'Neutropenia', plaquetopenia: 'Plaquetopenia', anemia: 'Anemia', neutropenia_febril: 'Neutropenia febril',
  neuropatia_periferica: 'Neuropatia periférica', mucosite: 'Mucosite oral', nausea: 'Náusea', vomito: 'Vômito', diarreia: 'Diarreia',
  fadiga: 'Fadiga', hepatotoxicidade: 'Hepatotoxicidade (transaminases)', nefrotoxicidade: 'Nefrotoxicidade (creatinina)',
  cardiotoxicidade: 'Cardiotoxicidade', sindrome_mao_pe: 'Síndrome mão-pé', rash: 'Rash cutâneo', outro: 'Outro',
} as const;
type Evento = keyof typeof EVENTOS;
export const CONDUTAS = { liberar: 'Liberar o ciclo', reduzir: 'Reduzir a dose', adiar: 'Adiar o ciclo', suspender: 'Suspender o tratamento' } as const;

/** CTCAE v5: grau pelo valor do exame. */
export const grauNeutrofilos = (v: number) => (v < 500 ? 4 : v < 1000 ? 3 : v < 1500 ? 2 : v < 2000 ? 1 : 0);
export const grauPlaquetas = (v: number) => (v < 25000 ? 4 : v < 50000 ? 3 : v < 75000 ? 2 : v < 150000 ? 1 : 0);
export const grauHemoglobina = (v: number) => (v < 8 ? 3 : v < 10 ? 2 : v < 12 ? 1 : 0);

const evento = z.object({ evento: z.enum(k(EVENTOS)), grau: z.number().int().min(0).max(4), descricao: z.string().trim().min(3).max(200).optional() }).strict()
  .refine((e) => e.evento !== 'outro' || !!e.descricao, { message: 'Descreva o evento "outro"', path: ['descricao'] })
  .refine((e) => e.evento !== 'neutropenia_febril' || e.grau === 0 || e.grau >= 3, { message: 'Neutropenia febril é grau 3 ou 4', path: ['grau'] });
export const avaliacaoSchema = z.object({
  atendimento: z.string().trim().min(3).max(40),
  medico_id: z.string().uuid(),
  ecog: z.number().int().min(0).max(4),
  eventos: z.array(evento).max(20).default([]),
  neutrofilos: z.number().min(0).max(100000).optional(),
  plaquetas: z.number().min(0).max(2000000).optional(),
  hemoglobina: z.number().min(1).max(25).optional(),
  conduta: z.enum(k(CONDUTAS)),
  reducao_pct: z.number().int().min(10).max(50).optional(),
  adiar_dias: z.number().int().min(1).max(28).optional(),
  justificativa: z.string().trim().min(10).max(1000).optional(),
  observacao: z.string().trim().max(2000).optional(),
}).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const T_SQL = `SELECT t.*, a.protocol AS atendimento, a.start_at, p.name AS paciente, p.medical_record, tp.code AS protocolo, m.name AS medico
  FROM chemo_toxicity_assessments t JOIN appointments a ON a.id = t.appointment_id JOIN patients p ON p.id = t.patient_id
  JOIN therapy_protocols tp ON tp.id = t.protocol_id JOIN professionals m ON m.id = t.physician_id`;

const view = (t: any) => ({
  id: t.id as string, codigo: t.code as string, situacao: t.status as 'vigente' | 'substituida', substituida_por: t.replaced_by as string | null,
  atendimento: { id: t.appointment_id as string, protocolo: t.atendimento as string, inicio: t.start_at as Date },
  paciente: { id: t.patient_id as string, nome: t.paciente as string, prontuario: t.medical_record as string },
  protocolo: t.protocolo as string, ciclo: t.cycle as number, medico: t.medico as string, ecog: t.ecog as number,
  eventos: (t.events as { evento: Evento; grau: number; origem: string; descricao?: string }[]).map((e) => ({ ...e, nome: e.descricao ?? EVENTOS[e.evento] })),
  exames: t.labs as Record<string, unknown>, grau_maximo: t.max_grade as number,
  conduta: t.decision as keyof typeof CONDUTAS, conduta_nome: CONDUTAS[t.decision as keyof typeof CONDUTAS],
  reducao_pct: t.reduction_pct as number | null, adiar_dias: t.postpone_days as number | null,
  justificativa: t.justification as string | null, observacao: t.notes as string | null,
  avaliada: { em: t.assessed_at as Date, por: t.assessed_by as string },
});

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `toxicidade_${ano}`]);
  return `TOX-${ano}-${String(c.value).padStart(6, '0')}`;
}

/** Ciclo do atendimento: o informado no agendamento, ou o nº de prescrições validadas do protocolo + 1. */
export async function cicloDo(db: Db, a: { cycle_number: number | null; patient_id: string; therapy_protocol_id: string }) {
  if (a.cycle_number) return a.cycle_number;
  const { rows: [n] } = await db.query(
    `SELECT count(*)::int AS n FROM chemo_prescriptions WHERE patient_id = $1 AND protocol_id = $2 AND status = 'validada'`, [a.patient_id, a.therapy_protocol_id]);
  return (n.n as number) + 1;
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT id, protocol, type, status, patient_id, therapy_protocol_id, cycle_number FROM appointments WHERE protocol = upper($1) FOR UPDATE`, [b.atendimento]);
  if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
  if (a.type !== 'medicacao' || !a.therapy_protocol_id) throw new AppError(422, 'ATENDIMENTO_SEM_PROTOCOLO', 'O atendimento não é uma infusão com protocolo terapêutico');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'ATENDIMENTO_INVALIDO', `O atendimento está ${a.status}: a avaliação é antes do ciclo`);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'A avaliação de toxicidade é feita por um médico ativo');
  if (new Set(b.eventos.filter((e) => e.evento !== 'outro').map((e) => e.evento)).size !== b.eventos.filter((e) => e.evento !== 'outro').length)
    throw new AppError(422, 'EVENTO_REPETIDO', 'Cada evento aparece uma vez');
  if ((b.conduta === 'reduzir') !== (b.reducao_pct !== undefined)) throw new AppError(422, 'REDUCAO_INVALIDA', 'Informe a redução (10 a 50%) só ao reduzir a dose');
  if ((b.conduta === 'adiar') !== (b.adiar_dias !== undefined)) throw new AppError(422, 'ADIAMENTO_INVALIDO', 'Informe os dias (1 a 28) só ao adiar o ciclo');
  if (b.conduta === 'suspender' && !b.justificativa) throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA', 'Suspender o tratamento exige a justificativa');

  // hemograma: o informado, senão o liberado nos últimos 7 dias
  const lab = await laboratorioRecente(db, a.patient_id);
  const exames: Record<string, { valor: number; grau: number; origem: string }> = {};
  const neut = b.neutrofilos ?? lab.NEUT?.valor, plaq = b.plaquetas ?? lab.PLAQ?.valor, hb = b.hemoglobina ?? lab.HB?.valor;
  const origem = (informado: unknown, l: any) => (informado !== undefined ? 'informado' : `exame ${l?.pedido}`);
  if (neut !== undefined) exames.neutrofilos = { valor: neut, grau: grauNeutrofilos(neut), origem: origem(b.neutrofilos, lab.NEUT) };
  if (plaq !== undefined) exames.plaquetas = { valor: plaq, grau: grauPlaquetas(plaq), origem: origem(b.plaquetas, lab.PLAQ) };
  if (hb !== undefined) exames.hemoglobina = { valor: hb, grau: grauHemoglobina(hb), origem: origem(b.hemoglobina, lab.HB) };
  const eventos: { evento: Evento; grau: number; origem: string; descricao?: string }[] = b.eventos.map((e) => ({ ...e, origem: 'clinico' }));
  for (const [ev, ex] of [['neutropenia', exames.neutrofilos], ['plaquetopenia', exames.plaquetas], ['anemia', exames.hemoglobina]] as const) {
    if (!ex || !ex.grau) continue;
    const x = eventos.find((e) => e.evento === ev);
    if (!x) eventos.push({ evento: ev, grau: ex.grau, origem: 'exame' });
    else if (ex.grau > x.grau) { x.grau = ex.grau; x.origem = 'exame'; }
  }
  const grauMax = Math.max(0, ...eventos.map((e) => e.grau));
  const motivos = [
    ...(grauMax >= 3 ? [`toxicidade grau ${grauMax}`] : []),
    ...(neut !== undefined && neut < 1500 ? ['neutrófilos abaixo de 1.500'] : []),
    ...(plaq !== undefined && plaq < 100000 ? ['plaquetas abaixo de 100 mil'] : []),
  ];
  if (b.conduta === 'liberar' && motivos.length && !b.justificativa)
    throw new AppError(422, 'LIBERACAO_SEM_JUSTIFICATIVA', `Liberar com ${motivos.join(', ')} exige a justificativa do médico`, motivos);

  const { rows: [atual] } = await db.query(`SELECT id, code FROM chemo_toxicity_assessments WHERE appointment_id = $1 AND status = 'vigente' FOR UPDATE`, [a.id]);
  if (['adiar', 'suspender'].includes(b.conduta)) {
    const { rows: [pq] } = await db.query(`SELECT code FROM chemo_prescriptions WHERE appointment_id = $1 AND status IN ('prescrita','validada')`, [a.id]);
    if (pq) throw new AppError(409, 'PRESCRICAO_ATIVA', `O atendimento tem a prescrição ${pq.code}: suspenda-a antes de ${b.conduta === 'adiar' ? 'adiar o ciclo' : 'suspender o tratamento'}`);
  }
  const ciclo = await cicloDo(db, a);
  const code = await codigo(db, ctx);
  if (atual) await db.query(`UPDATE chemo_toxicity_assessments SET status = 'substituida', replaced_by = $2 WHERE id = $1`, [atual.id, code]);
  const { rows: [t] } = await db.query(
    `INSERT INTO chemo_toxicity_assessments (tenant_id, code, appointment_id, patient_id, protocol_id, cycle, physician_id, ecog, events, labs, max_grade,
                                             decision, reduction_pct, postpone_days, justification, notes, assessed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [ctx.tenantId, code, a.id, a.patient_id, a.therapy_protocol_id, ciclo, b.medico_id, b.ecog, JSON.stringify(eventos), JSON.stringify(exames), grauMax,
     b.conduta, b.reducao_pct ?? null, b.adiar_dias ?? null, b.justificativa ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_toxicity', entityId: t.id, action: 'avaliacao', newStatus: b.conduta,
    diff: { codigo: code, atendimento: a.protocol, ciclo, ecog: b.ecog, grau_maximo: grauMax, substitui: atual?.code ?? null } });
  return { ...(await ver(db, ctx, t.id)), substituiu: atual?.code ?? null };
}

export async function ver(db: Db, _ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`${T_SQL} WHERE t.id = $1`, [id]);
  if (!t) throw notFound('Avaliação de toxicidade');
  return view(t);
}

/** Usada pela prescrição de QT: a avaliação vigente do atendimento. */
export async function vigenteDoAtendimento(db: Db, appointmentId: string) {
  const { rows: [t] } = await db.query(
    `SELECT code, decision, reduction_pct, postpone_days, max_grade, ecog FROM chemo_toxicity_assessments WHERE appointment_id = $1 AND status = 'vigente'`, [appointmentId]);
  return t as { code: string; decision: keyof typeof CONDUTAS; reduction_pct: number | null; postpone_days: number | null; max_grade: number; ecog: number } | undefined;
}

/** Regra da prescrição: do 2º ciclo em diante, só com avaliação liberando ou reduzindo (com a redução aplicada). */
export async function exigirParaPrescrever(db: Db, appointmentId: string, ciclo: number, reducoes: number[]) {
  const t = await vigenteDoAtendimento(db, appointmentId);
  if (!t) {
    if (ciclo >= 2) throw new AppError(422, 'TOXICIDADE_NAO_AVALIADA', `Ciclo ${ciclo}: registre a avaliação de toxicidade antes de prescrever (aba Toxicidade)`);
    return null;
  }
  if (t.decision === 'adiar' || t.decision === 'suspender')
    throw new AppError(422, 'TOXICIDADE_IMPEDE', `A avaliação ${t.code} decidiu ${t.decision === 'adiar' ? `adiar o ciclo ${t.postpone_days} dia(s)` : 'suspender o tratamento'}`);
  if (t.decision === 'reduzir' && !reducoes.some((r) => r >= (t.reduction_pct ?? 0)))
    throw new AppError(422, 'REDUCAO_NAO_APLICADA', `A avaliação ${t.code} decidiu reduzir a dose em ${t.reduction_pct}%: aplique a redução em ao menos uma droga`);
  return `Toxicidade ${t.code}: ${t.decision === 'reduzir' ? `redução de ${t.reduction_pct}%` : 'ciclo liberado'} (grau máximo ${t.max_grade}, ECOG ${t.ecog})`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  // infusões dos próximos dias, a partir do 2º ciclo, sem avaliação vigente
  const { rows: pend } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.cycle_number, p.name AS paciente, p.medical_record, tp.code AS protocolo,
            coalesce(a.cycle_number, (SELECT count(*)::int + 1 FROM chemo_prescriptions q WHERE q.patient_id = a.patient_id AND q.protocol_id = a.therapy_protocol_id AND q.status = 'validada')) AS ciclo
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN therapy_protocols tp ON tp.id = a.therapy_protocol_id
      WHERE a.type = 'medicacao' AND a.status IN ('agendado','confirmado') AND a.start_at BETWEEN now() - interval '1 day' AND now() + make_interval(days => $1)
        AND NOT EXISTS (SELECT 1 FROM chemo_toxicity_assessments t WHERE t.appointment_id = a.id AND t.status = 'vigente')
      ORDER BY a.start_at LIMIT 300`, [q.dias]);
  const { rows } = await db.query(`${T_SQL} WHERE t.status = 'vigente' AND t.assessed_at > now() - interval '30 days' ORDER BY t.assessed_at DESC LIMIT 300`);
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE decision = 'liberar')::int AS liberar, count(*) FILTER (WHERE decision = 'reduzir')::int AS reduzir,
            count(*) FILTER (WHERE decision = 'adiar')::int AS adiar, count(*) FILTER (WHERE decision = 'suspender')::int AS suspender,
            count(*) FILTER (WHERE max_grade >= 3)::int AS grau3
       FROM chemo_toxicity_assessments WHERE status = 'vigente' AND assessed_at > now() - interval '30 days'`);
  const { rows: ev } = await db.query(
    `SELECT e->>'evento' AS evento, count(*)::int AS n FROM chemo_toxicity_assessments t, jsonb_array_elements(t.events) e
      WHERE t.status = 'vigente' AND t.assessed_at > now() - interval '30 days' AND (e->>'grau')::int >= 3 GROUP BY 1 ORDER BY 2 DESC, 1`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return {
    horizonte_dias: q.dias,
    pendentes: pend.filter((a: any) => a.ciclo >= 2).map((a: any) => ({ id: a.id, atendimento: a.protocol, inicio: a.start_at, ciclo: a.ciclo,
      paciente: { nome: a.paciente, prontuario: a.medical_record }, protocolo: a.protocolo })),
    avaliacoes: rows.map(view),
    indicadores: { avaliacoes_30_dias: i.total, por_conduta: { liberar: i.liberar, reduzir: i.reduzir, adiar: i.adiar, suspender: i.suspender },
      adiadas_ou_reduzidas_pct: pct(i.reduzir + i.adiar, i.total), grau_3_ou_mais: i.grau3,
      eventos_grau_3: ev.map((e: any) => ({ evento: e.evento, nome: EVENTOS[e.evento as Evento] ?? e.evento, n: e.n })) },
  };
}

export async function doPaciente(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${T_SQL} WHERE t.patient_id = $1 ORDER BY t.assessed_at DESC LIMIT 100`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: rows.map(view) };
}

/** Resumo para o prontuário: a última avaliação vigente. */
export async function ultimaDoPaciente(db: Db, patientId: string) {
  const { rows: [t] } = await db.query(
    `SELECT t.code, t.cycle, t.ecog, t.max_grade, t.decision, t.assessed_at, tp.code AS protocolo FROM chemo_toxicity_assessments t
       JOIN therapy_protocols tp ON tp.id = t.protocol_id WHERE t.patient_id = $1 AND t.status = 'vigente' ORDER BY t.assessed_at DESC LIMIT 1`, [patientId]);
  if (!t) return null;
  return { codigo: t.code as string, protocolo: t.protocolo as string, ciclo: t.cycle as number, ecog: t.ecog as number, grau_maximo: t.max_grade as number,
    conduta: t.decision as string, conduta_nome: CONDUTAS[t.decision as keyof typeof CONDUTAS], em: t.assessed_at as Date };
}
