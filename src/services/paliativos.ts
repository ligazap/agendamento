/**
 * Cuidados paliativos (ADR-109).
 *  - Acompanhamento: o paciente entra com o motivo, os objetivos do cuidado e o intervalo de revisão (1 a 90 dias); um
 *    ativo por paciente; encerra por óbito, alta, transferência ou recusa. Sem avaliação no intervalo, fica atrasado.
 *  - Avaliação de sintomas pela ESAS-r (Edmonton, 9 itens de 0 a 10, mais um problema livre) e a PPS (0 a 100%), por quem
 *    respondeu (paciente, cuidador ou profissional). Não muda depois de gravada.
 *    Alertas: item ≥ 7 é sintoma intenso; piora de 3 pontos ou mais no mesmo item desde a avaliação anterior.
 *  - Diretivas antecipadas de vontade (Res. CFM 1.995/2012): o médico registra no prontuário o que o paciente (ou o
 *    representante que ele indicou) deseja sobre reanimação, ventilação mecânica, UTI, nutrição artificial, diálise e o
 *    local de preferência, com a declaração. Uma vigente por paciente; para mudar, revoga (com motivo) e registra outra.
 *    A vigente aparece como alerta no prontuário.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const INTENSO = 7;
export const PIORA = 3;
export const ITENS = {
  dor: ['pain', 'Dor'], cansaco: ['tiredness', 'Cansaço'], sonolencia: ['drowsiness', 'Sonolência'], nausea: ['nausea', 'Náusea'],
  apetite: ['appetite', 'Falta de apetite'], falta_de_ar: ['dyspnea', 'Falta de ar'], depressao: ['depression', 'Depressão'],
  ansiedade: ['anxiety', 'Ansiedade'], bem_estar: ['wellbeing', 'Mal-estar'],
} as const;
type Item = keyof typeof ITENS;
const ITEM_KEYS = Object.keys(ITENS) as Item[];
export const FIM = { obito: 'Óbito', alta: 'Alta do acompanhamento', transferencia: 'Transferência', recusa: 'Recusa do paciente' } as const;
const VONTADE = z.enum(['deseja', 'nao_deseja', 'nao_decidido']);
const pront = z.string().trim().min(1).max(40);
const escore = z.number().int().min(0).max(10);

export const acompanhamentoSchema = z.object({
  prontuario: pront, motivo: z.string().trim().min(5).max(1000), objetivos: z.string().trim().min(5).max(2000),
  revisao_dias: z.number().int().min(1).max(90).default(14),
}).strict();
export const alterarSchema = z.object({ objetivos: z.string().trim().min(5).max(2000).optional(), revisao_dias: z.number().int().min(1).max(90).optional() })
  .strict().refine((b) => b.objetivos !== undefined || b.revisao_dias !== undefined, { message: 'Nada a alterar' });
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(FIM) as [keyof typeof FIM, ...(keyof typeof FIM)[]]), nota: z.string().trim().min(5).max(1000) }).strict();
export const avaliacaoSchema = z.object({
  prontuario: pront, profissional_id: z.string().uuid(), respondente: z.enum(['paciente', 'cuidador', 'profissional']),
  escores: z.object(Object.fromEntries(ITEM_KEYS.map((k) => [k, escore])) as Record<Item, typeof escore>).strict(),
  outro_problema: z.string().trim().min(2).max(80).optional(), outro_escore: escore.optional(),
  pps: z.number().int().min(0).max(100).refine((n) => n % 10 === 0, 'PPS em múltiplos de 10').optional(),
  observacao: z.string().trim().min(3).max(2000).optional(),
}).strict().refine((b) => (b.outro_problema === undefined) === (b.outro_escore === undefined), { message: 'Informe o outro problema e o escore juntos', path: ['outro_escore'] });
export const diretivaSchema = z.object({
  prontuario: pront, medico_id: z.string().uuid(),
  reanimacao: VONTADE, ventilacao: VONTADE, uti: VONTADE, nutricao_artificial: VONTADE, dialise: VONTADE,
  local_preferido: z.enum(['domicilio', 'hospital', 'nao_decidido']),
  declarado_por: z.enum(['paciente', 'representante']),
  representante: z.object({ nome: z.string().trim().min(3).max(120), vinculo: z.string().trim().min(3).max(60) }).strict().optional(),
  declaracao: z.string().trim().min(10).max(3000),
}).strict().refine((b) => b.declarado_por !== 'representante' || !!b.representante, { message: 'Declarada pelo representante: informe quem é', path: ['representante'] });
export const revogarSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['ativos', 'encerrados']).default('ativos'), busca: z.string().trim().max(40).optional() });
export const pacienteSchema = z.object({ prontuario: pront });

async function pacienteId(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${prontuario} não encontrado`);
  return p.id as string;
}

// ---------------------------------------------------------------- avaliações

const AV_SQL = `SELECT a.*, pr.name AS profissional FROM palliative_assessments a JOIN professionals pr ON pr.id = a.professional_id`;
function avView(a: any, anterior?: any) {
  const escores = Object.fromEntries(ITEM_KEYS.map((k) => [k, a[ITENS[k][0]] as number])) as Record<Item, number>;
  const intensos = ITEM_KEYS.filter((k) => escores[k] >= INTENSO).map((k) => ITENS[k][1]);
  if (a.other_score != null && a.other_score >= INTENSO) intensos.push(a.other_problem);
  const pioras = anterior ? ITEM_KEYS.filter((k) => escores[k] - anterior[ITENS[k][0]] >= PIORA).map((k) => `${ITENS[k][1]} (${anterior[ITENS[k][0]]} → ${escores[k]})`) : [];
  return {
    id: a.id as string, em: a.assessed_at as Date, profissional: a.profissional as string, respondente: a.respondent as string,
    escores, total: ITEM_KEYS.reduce((s, k) => s + escores[k], 0), outro: a.other_problem ? { problema: a.other_problem as string, escore: a.other_score as number } : null,
    pps: a.pps as number | null, observacao: a.notes as string | null, alertas: { intensos, pioras },
  };
}
export type Avaliacao = ReturnType<typeof avView>;

async function avaliacoesDe(db: Db, patientId: string, limite = 20) {
  const { rows } = await db.query(`${AV_SQL} WHERE a.patient_id = $1 ORDER BY a.assessed_at DESC LIMIT $2`, [patientId, limite + 1]);
  return rows.slice(0, limite).map((a: any, i: number) => avView(a, rows[i + 1]));
}

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const pid = await pacienteId(db, b.prontuario);
  const { rows: [pr] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A avaliação é de um profissional ativo');
  const { rows: [ac] } = await db.query(`SELECT id FROM palliative_followups WHERE patient_id = $1 AND status = 'ativo'`, [pid]);
  const cols = ITEM_KEYS.map((k) => ITENS[k][0]);
  const { rows: [a] } = await db.query(
    `INSERT INTO palliative_assessments (tenant_id, patient_id, followup_id, professional_id, respondent, ${cols.join(', ')}, other_problem, other_score, pps, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,${cols.map((_, i) => `$${i + 6}`).join(',')},$15,$16,$17,$18,$19) RETURNING id`,
    [ctx.tenantId, pid, ac?.id ?? null, b.profissional_id, b.respondente, ...ITEM_KEYS.map((k) => b.escores[k]),
     b.outro_problema ?? null, b.outro_escore ?? null, b.pps ?? null, b.observacao ?? null, ator(ctx)]);
  const [v] = await avaliacoesDe(db, pid, 1);
  await audit(db, ctx, { entity: 'palliative_assessment', entityId: a.id, action: 'avaliacao',
    diff: { total: v.total, intensos: v.alertas.intensos, pioras: v.alertas.pioras, acompanhamento: ac?.id ?? null } });
  return v;
}

// ---------------------------------------------------------------- diretivas

const DIR_SQL = `SELECT d.*, pr.name AS medico, pr.council FROM advance_directives d JOIN professionals pr ON pr.id = d.physician_id`;
const dirView = (d: any) => ({
  id: d.id as string, situacao: d.status as 'vigente' | 'revogada', medico: { nome: d.medico as string, conselho: d.council as string | null },
  reanimacao: d.cpr as string, ventilacao: d.mechanical_ventilation as string, uti: d.icu as string, nutricao_artificial: d.artificial_nutrition as string,
  dialise: d.dialysis as string, local_preferido: d.place_of_death as string, declarado_por: d.declared_by as string,
  representante: d.proxy_name ? { nome: d.proxy_name as string, vinculo: d.proxy_relation as string } : null, declaracao: d.statement as string,
  registro: { por: d.recorded_by as string, em: d.recorded_at as Date },
  revogacao: d.revoked_at ? { por: d.revoked_by as string, em: d.revoked_at as Date, motivo: d.revoke_reason as string } : null,
});
export type Diretiva = ReturnType<typeof dirView>;

/** Resumo para o alerta do prontuário: só o que limita o suporte (não deseja). */
export function alertaDiretiva(d: Diretiva | null) {
  if (!d) return null;
  const NOMES: Record<string, string> = { reanimacao: 'reanimação (RCP)', ventilacao: 'ventilação mecânica', uti: 'UTI', nutricao_artificial: 'nutrição artificial', dialise: 'diálise' };
  const nao = Object.keys(NOMES).filter((k) => (d as any)[k] === 'nao_deseja').map((k) => NOMES[k]);
  return { id: d.id, nao_deseja: nao, texto: nao.length ? `Não deseja: ${nao.join(', ')}` : 'Diretiva registrada (sem limitação de suporte)', em: d.registro.em };
}

export async function diretivaVigente(db: Db, patientId: string) {
  const { rows: [d] } = await db.query(`${DIR_SQL} WHERE d.patient_id = $1 AND d.status = 'vigente'`, [patientId]);
  return d ? dirView(d) : null;
}

export async function registrarDiretiva(db: Db, ctx: Ctx, b: z.infer<typeof diretivaSchema>) {
  const pid = await pacienteId(db, b.prontuario);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'A diretiva é registrada por um médico ativo (Res. CFM 1.995/2012)');
  const vig = await diretivaVigente(db, pid);
  if (vig) throw new AppError(409, 'DIRETIVA_VIGENTE', 'O paciente já tem uma diretiva vigente: revogue-a antes de registrar outra');
  const { rows: [d] } = await db.query(
    `INSERT INTO advance_directives (tenant_id, patient_id, physician_id, cpr, mechanical_ventilation, icu, artificial_nutrition, dialysis, place_of_death,
       proxy_name, proxy_relation, statement, declared_by, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, pid, b.medico_id, b.reanimacao, b.ventilacao, b.uti, b.nutricao_artificial, b.dialise, b.local_preferido,
     b.representante?.nome ?? null, b.representante?.vinculo ?? null, b.declaracao, b.declarado_por, ator(ctx)]);
  await audit(db, ctx, { entity: 'advance_directive', entityId: d.id, action: 'registro', newStatus: 'vigente',
    diff: { reanimacao: b.reanimacao, ventilacao: b.ventilacao, uti: b.uti } });
  return (await diretivaVigente(db, pid))!;
}

export async function revogarDiretiva(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revogarSchema>) {
  const { rows: [d] } = await db.query(`SELECT status FROM advance_directives WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Diretiva');
  if (d.status !== 'vigente') throw new AppError(409, 'JA_REVOGADA', 'A diretiva já foi revogada');
  await db.query(`UPDATE advance_directives SET status = 'revogada', revoked_at = now(), revoked_by = $2, revoke_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'advance_directive', entityId: id, action: 'revogacao', oldStatus: 'vigente', newStatus: 'revogada', reason: b.motivo });
  const { rows: [v] } = await db.query(`${DIR_SQL} WHERE d.id = $1`, [id]);
  return dirView(v);
}

// ---------------------------------------------------------------- acompanhamento

const AC_SQL = `
  SELECT f.*, p.name AS paciente, p.medical_record,
         (SELECT max(a.assessed_at) FROM palliative_assessments a WHERE a.patient_id = f.patient_id AND a.assessed_at >= f.started_at) AS ultima
    FROM palliative_followups f JOIN patients p ON p.id = f.patient_id`;
function acView(f: any) {
  const base = new Date(f.ultima ?? f.started_at);
  const proxima = new Date(base.getTime() + f.review_days * 86_400_000);
  return {
    id: f.id as string, situacao: f.status as 'ativo' | 'encerrado', paciente: { id: f.patient_id as string, nome: f.paciente as string, prontuario: f.medical_record as string },
    motivo: f.referral_reason as string, objetivos: f.goals as string, revisao_dias: f.review_days as number,
    inicio: { por: f.started_by as string, em: f.started_at as Date }, ultima_avaliacao: f.ultima as Date | null,
    proxima_revisao: f.status === 'ativo' ? proxima : null, revisao_atrasada: f.status === 'ativo' && proxima < new Date(),
    encerramento: f.ended_at ? { motivo: f.end_reason as keyof typeof FIM, nota: f.end_note as string, por: f.ended_by as string, em: f.ended_at as Date } : null,
  };
}

export async function iniciar(db: Db, ctx: Ctx, b: z.infer<typeof acompanhamentoSchema>) {
  const pid = await pacienteId(db, b.prontuario);
  const { rows: [ja] } = await db.query(`SELECT id FROM palliative_followups WHERE patient_id = $1 AND status = 'ativo'`, [pid]);
  if (ja) throw new AppError(409, 'JA_EM_ACOMPANHAMENTO', 'O paciente já está em acompanhamento paliativo');
  const { rows: [f] } = await db.query(
    `INSERT INTO palliative_followups (tenant_id, patient_id, referral_reason, goals, review_days, started_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, pid, b.motivo, b.objetivos, b.revisao_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'palliative_followup', entityId: f.id, action: 'inicio', newStatus: 'ativo' });
  return paciente(db, { prontuario: b.prontuario });
}

async function acParaAlterar(db: Db, id: string) {
  const { rows: [f] } = await db.query(`SELECT * FROM palliative_followups WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Acompanhamento');
  if (f.status !== 'ativo') throw new AppError(409, 'ACOMPANHAMENTO_ENCERRADO', 'O acompanhamento está encerrado');
  return f;
}

export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const f = await acParaAlterar(db, id);
  await db.query(`UPDATE palliative_followups SET goals = coalesce($2, goals), review_days = coalesce($3, review_days), updated_by = $4, updated_at = now() WHERE id = $1`,
    [id, b.objetivos ?? null, b.revisao_dias ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'palliative_followup', entityId: id, action: 'alteracao',
    diff: { objetivos: b.objetivos !== undefined ? { de: f.goals, para: b.objetivos } : undefined, revisao_dias: b.revisao_dias !== undefined ? { de: f.review_days, para: b.revisao_dias } : undefined } });
  const { rows: [v] } = await db.query(`${AC_SQL} WHERE f.id = $1`, [id]);
  return acView(v);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await acParaAlterar(db, id);
  await db.query(`UPDATE palliative_followups SET status = 'encerrado', end_reason = $2, end_note = $3, ended_at = now(), ended_by = $4 WHERE id = $1`, [id, b.motivo, b.nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'palliative_followup', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: b.motivo });
  const { rows: [v] } = await db.query(`${AC_SQL} WHERE f.id = $1`, [id]);
  return acView(v);
}

/** Fila do acompanhamento: as revisões atrasadas e os sintomas intensos primeiro. */
export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${AC_SQL} WHERE f.status = $1 AND ($2::text IS NULL OR upper(p.medical_record) = upper($2))
      ORDER BY f.started_at DESC LIMIT 300`, [q.situacao === 'ativos' ? 'ativo' : 'encerrado', q.busca || null]);
  const ids = rows.map((r: any) => r.patient_id);
  const { rows: avs } = ids.length ? await db.query(
    `SELECT * FROM (SELECT a.*, pr.name AS profissional, row_number() OVER (PARTITION BY a.patient_id ORDER BY a.assessed_at DESC) AS n
       FROM palliative_assessments a JOIN professionals pr ON pr.id = a.professional_id WHERE a.patient_id = ANY($1::uuid[])) x WHERE n <= 2`, [ids]) : { rows: [] as any[] };
  const { rows: dirs } = ids.length ? await db.query(`${DIR_SQL} WHERE d.patient_id = ANY($1::uuid[]) AND d.status = 'vigente'`, [ids]) : { rows: [] as any[] };
  const itens = rows.map((r: any) => {
    const doP = avs.filter((a: any) => a.patient_id === r.patient_id).sort((a: any, b: any) => Number(a.n) - Number(b.n));
    const d = dirs.find((x: any) => x.patient_id === r.patient_id);
    return { ...acView(r), ultima: doP[0] ? avView(doP[0], doP[1]) : null, diretiva: alertaDiretiva(d ? dirView(d) : null) };
  });
  const peso = (x: (typeof itens)[number]) => (x.revisao_atrasada ? 0 : 2) + (x.ultima?.alertas.intensos.length ? 0 : 1);
  itens.sort((a, b) => peso(a) - peso(b));
  const ativos = q.situacao === 'ativos' ? itens : [];
  return {
    acompanhamentos: itens,
    contagem: { ativos: ativos.length, revisao_atrasada: ativos.filter((x) => x.revisao_atrasada).length,
      com_sintoma_intenso: ativos.filter((x) => x.ultima?.alertas.intensos.length).length, com_diretiva: ativos.filter((x) => x.diretiva).length },
  };
}

/** Tudo do paciente: acompanhamento, avaliações (com a série) e diretivas. */
export async function paciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const pid = await pacienteId(db, q.prontuario);
  const { rows: [p] } = await db.query(`SELECT name, medical_record FROM patients WHERE id = $1`, [pid]);
  const { rows: acs } = await db.query(`${AC_SQL} WHERE f.patient_id = $1 ORDER BY f.started_at DESC`, [pid]);
  const { rows: ds } = await db.query(`${DIR_SQL} WHERE d.patient_id = $1 ORDER BY d.recorded_at DESC`, [pid]);
  const diretivas = ds.map(dirView), vigente = diretivas.find((d) => d.situacao === 'vigente') ?? null;
  return {
    paciente: { id: pid, nome: p.name as string, prontuario: p.medical_record as string },
    acompanhamento: acs.map(acView).find((a) => a.situacao === 'ativo') ?? null, anteriores: acs.map(acView).filter((a) => a.situacao !== 'ativo'),
    avaliacoes: await avaliacoesDe(db, pid), diretiva: vigente, alerta_diretiva: alertaDiretiva(vigente), diretivas,
  };
}
