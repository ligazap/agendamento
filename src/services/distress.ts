/**
 * Distress psicossocial (ADR-117).
 *  - Termômetro de distress (NCCN): nota de 0 a 10 na última semana, a lista de problemas (práticos, familiares,
 *    emocionais, espirituais e físicos), se quer ajuda e se pensou em se machucar. Respondido com a equipe
 *    (enfermeiro, médico ou psicólogo) ou pelo portal, uma vez a cada 7 dias.
 *  - Significativo: nota ≥ 4, pedido de ajuda ou risco de autolesão. Vai para a revisão da equipe, que encaminha
 *    (psicologia, serviço social, nutrição, capelania, psiquiatria, equipe médica, cuidados paliativos) ou registra a
 *    conduta. Os serviços sugeridos vêm dos problemas marcados. Risco de autolesão pede encaminhamento urgente
 *    à psicologia ou à psiquiatria.
 *  - Nova triagem em 14 dias depois de um distress significativo; em 30 nos demais.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const SERVICOS = { psicologia: 'Psicologia', servico_social: 'Serviço social', nutricao: 'Nutrição', capelania: 'Capelania',
  psiquiatria: 'Psiquiatria', equipe_medica: 'Equipe médica', cuidados_paliativos: 'Cuidados paliativos' } as const;
type Servico = keyof typeof SERVICOS;

/** problema → grupo, nome e o serviço sugerido */
export const PROBLEMAS = {
  moradia: ['pratico', 'Moradia', 'servico_social'], financeiro: ['pratico', 'Dinheiro ou plano de saúde', 'servico_social'],
  transporte: ['pratico', 'Transporte', 'servico_social'], trabalho: ['pratico', 'Trabalho ou escola', 'servico_social'],
  cuidado_dependentes: ['pratico', 'Cuidado de filhos ou dependentes', 'servico_social'],
  relacao_parceiro: ['familiar', 'Relação com o(a) parceiro(a)', 'psicologia'], relacao_filhos: ['familiar', 'Relação com os filhos', 'psicologia'],
  familia: ['familiar', 'Saúde ou problemas da família', 'psicologia'],
  preocupacao: ['emocional', 'Preocupação', 'psicologia'], tristeza: ['emocional', 'Tristeza', 'psicologia'], medo: ['emocional', 'Medo', 'psicologia'],
  nervosismo: ['emocional', 'Nervosismo', 'psicologia'], perda_interesse: ['emocional', 'Perda de interesse nas atividades', 'psicologia'],
  solidao: ['emocional', 'Solidão', 'psicologia'],
  fe_espiritualidade: ['espiritual', 'Fé, religião ou espiritualidade', 'capelania'],
  dor: ['fisico', 'Dor', 'equipe_medica'], fadiga: ['fisico', 'Cansaço', 'equipe_medica'], sono: ['fisico', 'Sono', 'equipe_medica'],
  alimentacao: ['fisico', 'Alimentação ou peso', 'nutricao'], nausea: ['fisico', 'Enjoo', 'equipe_medica'],
  memoria: ['fisico', 'Memória ou concentração', 'equipe_medica'], sexualidade: ['fisico', 'Sexualidade', 'equipe_medica'],
} as const satisfies Record<string, readonly [string, string, Servico]>;
type Problema = keyof typeof PROBLEMAS;
export const GRUPOS = { pratico: 'Práticos', familiar: 'Familiares', emocional: 'Emocionais', espiritual: 'Espirituais', fisico: 'Físicos' } as const;

export const REGRAS = { CORTE: 4, DIAS_SIGNIFICATIVO: 14, DIAS_NORMAL: 30, PORTAL_DIAS: 7 } as const;

const encaminhamento = z.object({ servico: z.enum(k(SERVICOS)), urgente: z.boolean().default(false), motivo: z.string().trim().min(3).max(500).optional() }).strict();
const respostas = {
  nota: z.number().int().min(0).max(10),
  problemas: z.array(z.enum(k(PROBLEMAS))).max(22).default([]),
  quer_ajuda: z.boolean().default(false),
  autolesao: z.boolean().default(false),
};
export const triagemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  ...respostas,
  profissional_id: z.string().uuid(),
  observacao: z.string().trim().min(3).max(1000).optional(),
  encaminhar: z.array(encaminhamento).max(7).default([]),
  conduta: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const portalSchema = z.object({ ...respostas, observacao: z.string().trim().min(3).max(1000).optional() }).strict();
export const revisaoSchema = z.object({ encaminhar: z.array(encaminhamento).max(7).default([]), conduta: z.string().trim().min(3).max(1000).optional() }).strict();
export const atendimentoSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), desfecho: z.string().trim().min(3).max(1000) }).strict();
export const recusaSchema = z.object({ motivo: z.string().trim().min(3).max(1000) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const significativo = (nota: number, querAjuda: boolean, autolesao: boolean) => nota >= REGRAS.CORTE || querAjuda || autolesao;

/** Serviços sugeridos: os dos problemas marcados; psicologia sem problema marcado; risco de autolesão, psiquiatria urgente. */
export function sugerir(nota: number, problemas: Problema[], querAjuda: boolean, autolesao: boolean) {
  if (!significativo(nota, querAjuda, autolesao)) return [] as { servico: Servico; nome: string; urgente: boolean; motivos: string[] }[];
  const m = new Map<Servico, string[]>();
  for (const p of problemas) { const s = PROBLEMAS[p][2] as Servico; m.set(s, [...(m.get(s) ?? []), PROBLEMAS[p][1]]); }
  if (autolesao) m.set('psiquiatria', ['Risco de autolesão', ...(m.get('psiquiatria') ?? [])]);
  if (!m.size) m.set('psicologia', [nota >= REGRAS.CORTE ? `Distress ${nota}/10` : 'Pediu ajuda']);
  return [...m].map(([servico, motivos]) => ({ servico, nome: SERVICOS[servico], urgente: servico === 'psiquiatria' && autolesao, motivos }));
}

function alertas(t: { score: number; self_harm: boolean; significant: boolean; wants_help: boolean }) {
  const al: string[] = [];
  if (t.self_harm) al.push('Risco de autolesão relatado: avaliação no mesmo dia');
  if (t.score >= 7) al.push(`Distress intenso (${t.score}/10)`);
  else if (t.score >= REGRAS.CORTE) al.push(`Distress significativo (${t.score}/10)`);
  if (t.wants_help && t.score < REGRAS.CORTE) al.push('Pediu para conversar com alguém da equipe');
  return al;
}

// ---------------------------------------------------------------- consultar

const T_SQL = `SELECT t.*, p.name AS paciente, p.medical_record, pr.name AS profissional FROM distress_screenings t
  JOIN patients p ON p.id = t.patient_id LEFT JOIN professionals pr ON pr.id = t.professional_id`;
const E_SQL = `SELECT e.*, p.name AS paciente, p.medical_record, t.code AS triagem FROM distress_referrals e
  JOIN patients p ON p.id = e.patient_id JOIN distress_screenings t ON t.id = e.screening_id`;

function encView(e: any) {
  return { id: e.id as string, triagem: e.triagem as string, servico: e.service as Servico, servico_nome: SERVICOS[e.service as Servico], urgente: e.urgent as boolean,
    motivo: e.reason as string | null, situacao: e.status as 'pendente' | 'atendido' | 'recusado', criado: { em: e.created_at as Date, por: e.created_by as string },
    paciente: { id: e.patient_id as string, nome: e.paciente as string, prontuario: e.medical_record as string },
    fechado: e.closed_on ? { em: e.closed_on as string, desfecho: e.outcome as string, por: e.closed_by as string } : null };
}
function triView(t: any, encs: any[] = []) {
  const problemas = t.problems as Problema[];
  return {
    id: t.id as string, codigo: t.code as string, nota: t.score as number, quer_ajuda: t.wants_help as boolean, autolesao: t.self_harm as boolean,
    significativo: t.significant as boolean, canal: t.channel as 'presencial' | 'portal',
    problemas: problemas.map((p) => ({ codigo: p, grupo: PROBLEMAS[p][0], nome: PROBLEMAS[p][1] })),
    paciente: { id: t.patient_id as string, nome: t.paciente as string, prontuario: t.medical_record as string },
    profissional: t.profissional as string | null, observacao: t.notes as string | null, em: t.screened_at as Date, registrado_por: t.recorded_by as string,
    revisao: t.reviewed_at ? { em: t.reviewed_at as Date, por: t.reviewed_by as string, conduta: t.review_note as string | null } : null,
    alertas: alertas(t), sugeridos: sugerir(t.score, problemas, t.wants_help, t.self_harm),
    encaminhamentos: encs.filter((e) => e.screening_id === t.id).map(encView),
    proxima: new Date(new Date(t.screened_at).getTime() + (t.significant ? REGRAS.DIAS_SIGNIFICATIVO : REGRAS.DIAS_NORMAL) * 86_400_000),
  };
}

/** Fila: triagens significativas a revisar (autolesão primeiro), encaminhamentos pendentes (urgentes primeiro) e indicadores de 30 dias. */
export async function fila(db: Db, ctx: Ctx) {
  const [{ rows: rv }, { rows: es }, { rows: [i] }] = await Promise.all([
    db.query(`${T_SQL} WHERE t.significant AND t.reviewed_at IS NULL ORDER BY t.self_harm DESC, t.score DESC, t.screened_at LIMIT 200`),
    db.query(`${E_SQL} WHERE e.status = 'pendente' ORDER BY e.urgent DESC, e.created_at LIMIT 300`),
    db.query(`WITH t AS (SELECT * FROM distress_screenings WHERE screened_at > now() - interval '30 days')
      SELECT (SELECT count(*) FROM t)::int AS triagens, (SELECT count(*) FROM t WHERE significant)::int AS significativas,
             (SELECT count(*) FROM t WHERE significant AND reviewed_at IS NOT NULL)::int AS revisadas,
             (SELECT count(*) FROM t WHERE significant AND EXISTS (SELECT 1 FROM distress_referrals e WHERE e.screening_id = t.id))::int AS encaminhadas,
             (SELECT count(*) FROM t WHERE channel = 'portal')::int AS portal,
             (SELECT round(avg(e.closed_on - (e.created_at AT TIME ZONE $1)::date), 1) FROM distress_referrals e
               WHERE e.status = 'atendido' AND e.closed_on > ${HOJE_SQL} - 30) AS dias_atendimento`, [ctx.timezone]),
  ]);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  const revisar = rv.map((t: any) => triView(t));
  const encaminhamentos = es.map(encView);
  return {
    revisar, encaminhamentos,
    contagem: { a_revisar: revisar.length, autolesao: revisar.filter((t) => t.autolesao).length, pendentes: encaminhamentos.length,
      urgentes: encaminhamentos.filter((e) => e.urgente).length },
    indicadores: { triagens_30d: i.triagens as number, significativo_pct: pct(i.significativas, i.triagens), revisado_pct: pct(i.revisadas, i.significativas),
      encaminhado_pct: pct(i.encaminhadas, i.significativas), portal_pct: pct(i.portal, i.triagens),
      dias_ate_atendimento: i.dias_atendimento === null ? null : Number(i.dias_atendimento) },
  };
}

async function pacientePorProntuario(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${prontuario} não encontrado`);
  return p;
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await pacientePorProntuario(db, q.prontuario);
  const [{ rows: ts }, { rows: es }] = await Promise.all([
    db.query(`${T_SQL} WHERE t.patient_id = $1 ORDER BY t.screened_at DESC LIMIT 50`, [p.id]),
    db.query(`${E_SQL} WHERE e.patient_id = $1 ORDER BY e.created_at DESC`, [p.id]),
  ]);
  const triagens = ts.map((t: any) => triView(t, es));
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, triagens,
    pendentes: es.filter((e: any) => e.status === 'pendente').map(encView), proxima: triagens[0]?.proxima ?? null };
}

/** Resumo para o prontuário: a última triagem, os encaminhamentos pendentes e os alertas (revisão pendente ou autolesão recente). */
export async function distressDoPaciente(db: Db, patientId: string) {
  const [{ rows: [t] }, { rows: es }] = await Promise.all([
    db.query(`SELECT * FROM distress_screenings WHERE patient_id = $1 ORDER BY screened_at DESC LIMIT 1`, [patientId]),
    db.query(`SELECT service, urgent FROM distress_referrals WHERE patient_id = $1 AND status = 'pendente'`, [patientId]),
  ]);
  if (!t) return null;
  const al = t.significant && !t.reviewed_at ? alertas(t) : t.self_harm && Date.now() - +new Date(t.screened_at) < 30 * 86_400_000 ? ['Risco de autolesão relatado nos últimos 30 dias'] : [];
  return { ultima: { codigo: t.code as string, nota: t.score as number, significativo: t.significant as boolean, em: t.screened_at as Date, revisada: !!t.reviewed_at },
    pendentes: es.map((e: any) => SERVICOS[e.service as Servico] + (e.urgent ? ' (urgente)' : '')), alertas: al };
}

/** Portal: a última resposta e se já pode responder de novo. */
/** Colunas do portal (o painel junta numa consulta só, por causa do teto de consultas): $1 = paciente. */
export const PORTAL_SQL = `(SELECT max(screened_at) FROM distress_screenings WHERE patient_id = $1) AS distress_ultima,
            coalesce((SELECT array_agg(service ORDER BY created_at) FROM distress_referrals WHERE patient_id = $1 AND status = 'pendente'), '{}') AS distress_pendentes`;
export async function doPortal(db: Db, patientId: string) {
  const { rows: [x] } = await db.query(`SELECT ${PORTAL_SQL}`, [patientId]);
  return portalDe(x);
}
export function portalDe(x: { distress_ultima: Date | null; distress_pendentes: string[] }) {
  const t = x.distress_ultima ? { screened_at: x.distress_ultima } : null, es = x.distress_pendentes.map((service) => ({ service }));
  const libera = t ? new Date(new Date(t.screened_at).getTime() + REGRAS.PORTAL_DIAS * 86_400_000) : null;
  return { ultima: t ? (t.screened_at as Date) : null, pode: !libera || libera <= new Date(), libera,
    encaminhamentos: es.map((e: any) => SERVICOS[e.service as Servico]) };
}

// ---------------------------------------------------------------- registrar

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `distress_${ano}`]);
  return `DT-${ano}-${String(c.value).padStart(6, '0')}`;
}

/** Encaminha (sem repetir um pendente do mesmo serviço) e marca a revisão. */
async function revisarInterno(db: Db, ctx: Ctx, t: any, b: z.infer<typeof revisaoSchema>) {
  const servs = b.encaminhar.map((e) => e.servico);
  if (new Set(servs).size !== servs.length) throw new AppError(422, 'SERVICO_REPETIDO', 'Um encaminhamento por serviço');
  if (t.self_harm && !b.encaminhar.some((e) => ['psicologia', 'psiquiatria'].includes(e.servico) && e.urgente)) {
    throw new AppError(422, 'AUTOLESAO_SEM_URGENCIA', 'Risco de autolesão: encaminhe com urgência à psicologia ou à psiquiatria');
  }
  if (!b.encaminhar.length && !b.conduta) throw new AppError(422, 'SEM_CONDUTA', 'Encaminhe ou registre a conduta');
  const { rows: pend } = servs.length ? await db.query(`SELECT service FROM distress_referrals WHERE patient_id = $1 AND status = 'pendente' AND service = ANY($2::text[])`, [t.patient_id, servs]) : { rows: [] as any[] };
  if (pend.length) throw new AppError(409, 'JA_ENCAMINHADO', `Já há encaminhamento pendente para ${pend.map((x: any) => SERVICOS[x.service as Servico]).join(', ')}`);
  for (const e of b.encaminhar) {
    const { rows: [r] } = await db.query(
      `INSERT INTO distress_referrals (tenant_id, screening_id, patient_id, service, urgent, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [ctx.tenantId, t.id, t.patient_id, e.servico, e.urgente, e.motivo ?? null, ator(ctx)]);
    await audit(db, ctx, { entity: 'distress_screening', entityId: t.id, action: 'encaminhamento', newStatus: 'pendente', diff: { encaminhamento: r.id, servico: e.servico, urgente: e.urgente } });
  }
  await db.query(`UPDATE distress_screenings SET reviewed_at = now(), reviewed_by = $2, review_note = $3 WHERE id = $1`, [t.id, ator(ctx), b.conduta ?? null]);
  await audit(db, ctx, { entity: 'distress_screening', entityId: t.id, action: 'revisao', oldStatus: 'a_revisar', newStatus: 'revisada', diff: { encaminhamentos: servs } });
}

async function verTriagem(db: Db, id: string) {
  const [{ rows: [t] }, { rows: es }] = await Promise.all([db.query(`${T_SQL} WHERE t.id = $1`, [id]), db.query(`${E_SQL} WHERE e.screening_id = $1`, [id])]);
  return triView(t, es);
}

async function gravar(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof portalSchema>, canal: 'presencial' | 'portal', profissionalId: string | null) {
  if (canal === 'portal') {
    const { rows: [n] } = await db.query(`SELECT 1 FROM distress_screenings WHERE patient_id = $1 AND screened_at > now() - make_interval(days => $2)`, [patientId, REGRAS.PORTAL_DIAS]);
    if (n) throw new AppError(422, 'LIMITE_DISTRESS', `Uma resposta a cada ${REGRAS.PORTAL_DIAS} dias pelo portal`);
  }
  const sig = significativo(b.nota, b.quer_ajuda, b.autolesao);
  const { rows: [t] } = await db.query(
    `INSERT INTO distress_screenings (tenant_id, code, patient_id, score, problems, wants_help, self_harm, significant, channel, professional_id, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, await codigo(db, ctx), patientId, b.nota, [...new Set(b.problemas)], b.quer_ajuda, b.autolesao, sig, canal, profissionalId, b.observacao ?? null,
     canal === 'portal' ? `${ctx.actorName} (portal do paciente)` : ator(ctx)]);
  await audit(db, ctx, { entity: 'distress_screening', entityId: t.id, action: 'triagem', newStatus: sig ? 'a_revisar' : 'sem_distress',
    diff: { canal, nota: b.nota, problemas: b.problemas.length, autolesao: b.autolesao } });
  return t;
}

export async function triar(db: Db, ctx: Ctx, b: z.infer<typeof triagemSchema>) {
  const p = await pacientePorProntuario(db, b.prontuario);
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['enfermeiro', 'medico', 'psicologo'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A triagem é de um enfermeiro, médico ou psicólogo ativo');
  const t = await gravar(db, ctx, p.id, { nota: b.nota, problemas: b.problemas, quer_ajuda: b.quer_ajuda, autolesao: b.autolesao, observacao: b.observacao }, 'presencial', b.profissional_id);
  // com a equipe, risco de autolesão já sai encaminhado (com urgência); nos demais, encaminhar ou a conduta fazem a revisão
  if (b.autolesao || b.encaminhar.length || b.conduta) await revisarInterno(db, ctx, t, { encaminhar: b.encaminhar, conduta: b.conduta });
  return verTriagem(db, t.id);
}

export async function triarPeloPortal(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof portalSchema>) {
  const t = await gravar(db, ctx, patientId, b, 'portal', null);
  return { significativo: t.significant as boolean, autolesao: t.self_harm as boolean };
}

export async function revisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisaoSchema>) {
  const { rows: [t] } = await db.query(`SELECT * FROM distress_screenings WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Triagem');
  if (t.reviewed_at) throw new AppError(409, 'JA_REVISADA', 'Esta triagem já foi revisada');
  await revisarInterno(db, ctx, t, b);
  return verTriagem(db, id);
}

async function fechar(db: Db, ctx: Ctx, id: string, situacao: 'atendido' | 'recusado', data: string, texto: string) {
  const { rows: [e] } = await db.query(`SELECT * FROM distress_referrals WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Encaminhamento');
  if (e.status !== 'pendente') throw new AppError(409, 'ENCAMINHAMENTO_FECHADO', 'O encaminhamento já foi fechado');
  if (data < new Date(e.created_at).toLocaleDateString('sv-SE', { timeZone: ctx.timezone }) || data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre o encaminhamento e hoje');
  await db.query(`UPDATE distress_referrals SET status = $2, closed_on = $3, outcome = $4, closed_by = $5 WHERE id = $1`, [id, situacao, data, texto, ator(ctx)]);
  await audit(db, ctx, { entity: 'distress_screening', entityId: e.screening_id, action: situacao === 'atendido' ? 'atendimento' : 'recusa',
    oldStatus: 'pendente', newStatus: situacao, diff: { encaminhamento: id, servico: e.service } });
  const { rows: [x] } = await db.query(`${E_SQL} WHERE e.id = $1`, [id]);
  return encView(x);
}
export const atender = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof atendimentoSchema>) => fechar(db, ctx, id, 'atendido', b.data, b.desfecho);
export const recusar = (db: Db, ctx: Ctx, id: string, b: z.infer<typeof recusaSchema>) => fechar(db, ctx, id, 'recusado', hojeDe(ctx), b.motivo);
