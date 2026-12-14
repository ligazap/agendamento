/**
 * Dessensibilização após reação de hipersensibilidade (ADR-140).
 *  - Plano por paciente e droga com a reação de origem (grau, imediata ou tardia), o teste cutâneo e a triptase.
 *  - Reação cutânea grave (Stevens-Johnson, NET, DRESS) contraindica a reexposição. Nos demais, protocolo de 12 passos em
 *    3 bolsas de 250 mL (1:100, 1:10 e 1:1 da concentração final; Brigham and Women's): taxas de 2, 5, 10, 20 / 5, 10, 20,
 *    40 / 10, 20, 40 e 80 mL/h, 15 min por passo; o 12º completa a dose-alvo.
 *  - Sessão: passos concluídos e a reação (passo e grau). Concluída, concluída com reação ou interrompida.
 *  - Prescrição de QT: droga com plano ativo avisa a dessensibilização; contraindicada bloqueia.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const br = (d: string) => d.split('-').reverse().join('/');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DESFECHOS = { concluida: 'Concluída', concluida_com_reacao: 'Concluída com reação', interrompida: 'Interrompida' } as const;
export const TESTES = { positivo: 'Positivo', negativo: 'Negativo', nao_feito: 'Não feito' } as const;
const TAXAS = [2, 5, 10, 20, 5, 10, 20, 40, 10, 20, 40, 80];

export const planoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  droga: z.string().trim().min(2).max(80),
  data_reacao: data,
  grau: z.number().int().min(1).max(4),
  tipo: z.enum(['imediata', 'tardia']),
  cutanea_grave: z.boolean().default(false),
  teste_cutaneo: z.enum(['positivo', 'negativo', 'nao_feito']),
  triptase: z.number().min(0).max(999).optional(),
  dose_alvo_mg: z.number().positive().max(100000).optional(),
  pre_medicacao: z.string().trim().min(3).max(300).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const sessaoSchema = z.object({
  data: data,
  passos: z.number().int().min(0).max(12),
  reacao_passo: z.number().int().min(1).max(12).optional(),
  reacao_grau: z.number().int().min(1).max(4).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const r4 = (x: number) => Math.round(x * 10000) / 10000;
/** Os 12 passos para a dose-alvo (mg). */
export function passos(alvo: number) {
  const conc = [alvo / 250 / 100, alvo / 250 / 10, alvo / 250];
  let acumulada = 0;
  return TAXAS.map((taxa, i) => {
    const bolsa = Math.floor(i / 4) + 1;
    const c = conc[bolsa - 1];
    let dose = taxa * 0.25 * c, minutos = 15;
    if (i === 11) { dose = alvo - acumulada; minutos = Math.round((dose / (taxa * c)) * 60); }
    acumulada += dose;
    return { passo: i + 1, bolsa, diluicao: ['1:100', '1:10', '1:1'][bolsa - 1], concentracao_mg_ml: r4(c), taxa_ml_h: taxa, minutos, dose_mg: r4(dose), acumulada_mg: r4(acumulada) };
  });
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `dss_${ano}`]);
  return `DSS-${ano}-${String(c.value).padStart(6, '0')}`;
}

const sessaoView = (s: any) => ({
  id: s.id as string, data: s.session_on as string, passos: s.steps_completed as number, reacao: s.reaction_step ? { passo: s.reaction_step as number, grau: s.reaction_grade as number } : null,
  desfecho: s.outcome as string, desfecho_nome: DESFECHOS[s.outcome as keyof typeof DESFECHOS], observacao: s.notes as string | null,
  registrada: { em: s.recorded_at as Date, por: s.recorded_by as string },
  invalidacao: s.invalidated_at ? { em: s.invalidated_at as Date, por: s.invalidated_by as string, motivo: s.invalidate_reason as string } : null,
});
const view = (a: any, sessoes: any[] = []) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  droga: a.drug as string, reacao: { data: a.reaction_on as string, grau: a.reaction_grade as number, tipo: a.reaction_type as string, cutanea_grave: a.severe_cutaneous as boolean },
  teste_cutaneo: a.skin_test as string, teste_cutaneo_nome: TESTES[a.skin_test as keyof typeof TESTES], triptase: a.tryptase === null ? null : Number(a.tryptase),
  decisao: a.decision as string, dose_alvo_mg: a.target_dose_mg === null ? null : Number(a.target_dose_mg), pre_medicacao: a.premedication as string | null,
  passos: a.target_dose_mg === null ? [] : passos(Number(a.target_dose_mg)), observacao: a.notes as string | null, status: a.status as string,
  registrado: { em: a.recorded_at as Date, por: a.recorded_by as string },
  encerramento: a.closed_at ? { em: a.closed_at as Date, por: a.closed_by as string, motivo: a.close_reason as string } : null,
  sessoes: sessoes.map(sessaoView),
});
const SQL = `SELECT d.*, p.name AS paciente, p.medical_record FROM desensitization_plans d JOIN patients p ON p.id = d.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  if (!a) throw notFound('Plano de dessensibilização');
  const { rows: s } = await db.query(`SELECT * FROM desensitization_sessions WHERE plan_id = $1 ORDER BY session_on DESC, recorded_at DESC`, [id]);
  return view(a, s);
}

export async function planejar(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data_reacao > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da reação não pode ser futura');
  const decisao = b.cutanea_grave ? 'contraindicada' : 'dessensibilizar';
  if (decisao === 'dessensibilizar' && !b.dose_alvo_mg) throw new AppError(422, 'DOSE_ALVO_OBRIGATORIA', 'Informe a dose-alvo (mg) para montar os 12 passos');
  if (decisao === 'contraindicada' && b.dose_alvo_mg) throw new AppError(422, 'REEXPOSICAO_CONTRAINDICADA', 'Reação cutânea grave: a reexposição é contraindicada, sem dose-alvo');
  const { rows: [dup] } = await db.query(`SELECT code FROM desensitization_plans WHERE patient_id = $1 AND status = 'ativo' AND lower(drug) = lower($2)`, [p.id, b.droga]);
  if (dup) throw new AppError(409, 'PLANO_ATIVO', `Já há o plano ${dup.code} ativo para ${b.droga}: encerre-o antes`);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO desensitization_plans (tenant_id, code, patient_id, drug, reaction_on, reaction_grade, reaction_type, severe_cutaneous, skin_test, tryptase, decision, target_dose_mg, premedication, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.droga, b.data_reacao, b.grau, b.tipo, b.cutanea_grave, b.teste_cutaneo, b.triptase ?? null, decisao, b.dose_alvo_mg ?? null,
     b.pre_medicacao ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'desensitization_plan', entityId: r.id, action: 'plano', newStatus: decisao, diff: { codigo: cod, droga: b.droga, grau: b.grau, dose_alvo_mg: b.dose_alvo_mg ?? null } });
  return ver(db, r.id);
}

export async function registrarSessao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof sessaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT patient_id, decision, status, reaction_on FROM desensitization_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Plano de dessensibilização');
  if (a.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano foi encerrado');
  if (a.decision === 'contraindicada') throw new AppError(422, 'REEXPOSICAO_CONTRAINDICADA', 'Reação cutânea grave: a reexposição é contraindicada');
  if (b.data > hojeDe(ctx) || b.data < a.reaction_on) throw new AppError(422, 'DATA_INVALIDA', 'A sessão fica entre a reação e hoje');
  if ((b.reacao_passo === undefined) !== (b.reacao_grau === undefined)) throw new AppError(422, 'REACAO_INCOMPLETA', 'Informe o passo e o grau da reação');
  if (b.reacao_passo !== undefined && b.reacao_passo > b.passos + 1) throw new AppError(422, 'REACAO_INVALIDA', 'A reação foi num passo que não chegou a começar');
  const desfecho = b.passos < 12 ? 'interrompida' : b.reacao_passo ? 'concluida_com_reacao' : 'concluida';
  const { rows: [s] } = await db.query(
    `INSERT INTO desensitization_sessions (tenant_id, plan_id, patient_id, session_on, steps_completed, reaction_step, reaction_grade, outcome, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, a.patient_id, b.data, b.passos, b.reacao_passo ?? null, b.reacao_grau ?? null, desfecho, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'desensitization_session', entityId: s.id, action: 'sessao', newStatus: desfecho, diff: { plano: id, passos: b.passos, reacao_grau: b.reacao_grau ?? null } });
  return ver(db, id);
}

export async function invalidarSessao(db: Db, ctx: Ctx, sessaoId: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [s] } = await db.query(`SELECT plan_id, invalidated_at FROM desensitization_sessions WHERE id = $1 FOR UPDATE`, [sessaoId]);
  if (!s) throw notFound('Sessão de dessensibilização');
  if (s.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A sessão já foi invalidada');
  await db.query(`UPDATE desensitization_sessions SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [sessaoId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'desensitization_session', entityId: sessaoId, action: 'invalidacao', reason: b.motivo });
  return ver(db, s.plan_id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT status FROM desensitization_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Plano de dessensibilização');
  if (a.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano já foi encerrado');
  await db.query(`UPDATE desensitization_plans SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'desensitization_plan', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  return ver(db, id);
}

async function comSessoes(db: Db, rows: any[]) {
  if (!rows.length) return [];
  const { rows: s } = await db.query(`SELECT * FROM desensitization_sessions WHERE plan_id = ANY($1) ORDER BY session_on DESC, recorded_at DESC`, [rows.map((r) => r.id)]);
  return rows.map((r) => view(r, s.filter((x: any) => x.plan_id === r.id)));
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE d.patient_id = $1 ORDER BY d.status, d.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, planos: await comSessoes(db, rows) };
}

/** Painel: os planos ativos, com as sessões. */
export async function painel(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE d.status = 'ativo' ORDER BY d.decision DESC, d.recorded_at DESC LIMIT 300`);
  const lista = await comSessoes(db, rows);
  const validas = lista.flatMap((a) => a.sessoes.filter((s) => !s.invalidacao));
  return {
    contagem: { planos: lista.length, contraindicadas: lista.filter((a) => a.decisao === 'contraindicada').length, sessoes: validas.length,
      com_reacao: validas.filter((s) => s.reacao).length, interrompidas: validas.filter((s) => s.desfecho === 'interrompida').length },
    planos: lista,
  };
}

/** Alertas e bloqueio para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const { rows } = await db.query(
    `SELECT d.code, d.drug, d.decision, d.target_dose_mg, d.reaction_on, d.reaction_grade,
            (SELECT outcome FROM desensitization_sessions s WHERE s.plan_id = d.id AND s.invalidated_at IS NULL ORDER BY session_on DESC, recorded_at DESC LIMIT 1) AS ultima
       FROM desensitization_plans d WHERE d.patient_id = $1 AND d.status = 'ativo'`, [patientId]);
  const alertas: string[] = [];
  let bloqueio: string | null = null;
  for (const r of rows) {
    const alvo = String(r.drug).toLowerCase();
    const casa = drogas.find((d) => { const x = d.toLowerCase(); return x.includes(alvo) || alvo.includes(x); });
    if (!casa) continue;
    if (r.decision === 'contraindicada') {
      bloqueio ??= `${casa}: reexposição contraindicada após reação cutânea grave em ${br(r.reaction_on)} (${r.code})`;
      alertas.unshift(`DESSENSIBILIZAÇÃO: ${bloqueio}`);
    } else {
      alertas.push(`${casa}: infundir em dessensibilização de 12 passos (${r.code}, alvo ${Number(r.target_dose_mg).toLocaleString('pt-BR')} mg)`
        + (r.ultima === 'interrompida' ? ' · a última sessão foi interrompida' : r.ultima === 'concluida_com_reacao' ? ' · a última sessão teve reação' : ''));
    }
  }
  return { alertas, bloqueio };
}
