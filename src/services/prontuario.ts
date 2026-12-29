/**
 * Prontuário eletrônico (ADR-034).
 *  - alergias com gravidade, inativação só com motivo; "nega alergias" registrado (null = não verificado);
 *  - lista de problemas por CID-10, um ativo por código, resolução com data;
 *  - evoluções clínicas (SOAP) assinadas pelo profissional: não se alteram nem se apagam (o banco só permite inclusão);
 *    a correção é um adendo ligado à evolução original;
 *  - resumo do paciente (alergias, problemas, precauções, quimioterapia, dieta, exames recentes) e linha do tempo
 *    que junta agenda, quimioterapia, laboratório, vacinas, nutrição, CCIH, pronto atendimento, patologia, transfusão e evoluções;
 *  - a alergia ativa entra nos alertas da prescrição de quimioterapia e na central de infusão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { precaucoesAtivas } from './ccih.js';
import { emQuimioterapia } from './imunizacao.js';
import { laboratorioRecente } from './laboratorio.js';
import { alertaDiretiva, diretivaVigente } from './paliativos.js';
import { ultimas as riscosAtuais } from './escalasRisco.js';
import { ativosDoPaciente as cateteresAtivos } from './cateteres.js';
import { estudoDoPaciente } from './pesquisaClinica.js';
import { alertaGeneticoDe } from './oncogenetica.js';
import { dorDoPaciente } from './dorOncologica.js';
import { distressDoPaciente } from './distress.js';
import { navegacaoDoPaciente } from './navegacao.js';
import { fertilidadeDoPaciente } from './oncofertilidade.js';
import { vigenteDoPaciente as sobrevivenciaDoPaciente } from './sobrevivencia.js';
import { ultimaDoPaciente as toxicidadeDoPaciente } from './toxicidade.js';
import { doProntuario as consentimentosQt } from './consentimentoQuimio.js';
import { doProntuario as rastreamentoDoPaciente } from './rastreamento.js';
import { doProntuario as biomarcadoresDoPaciente } from './biomarcadores.js';
import { doProntuario as recistDoPaciente } from './recist.js';
import { doProntuario as marcadoresDoPaciente } from './marcadoresSericos.js';
import { doProntuario as linfedemaDoPaciente } from './linfedema.js';
import { HOJE_SQL, hojeEm, idadeHoje } from './dia.js';

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const pacienteRef = { atendimento: z.string().trim().min(3).max(40).optional(), prontuario: z.string().trim().min(1).max(40).optional() };
const umDos = (b: { atendimento?: string; prontuario?: string }) => !!b.atendimento !== !!b.prontuario;
const MSG_REF = { message: 'Informe o atendimento ou o prontuário (um dos dois)' };
const texto = (max: number) => z.string().trim().min(2).max(max);

export const alergiaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  substancia: z.string().trim().min(2).max(120),
  categoria: z.enum(['medicamento', 'alimento', 'latex', 'contraste', 'outro']),
  reacao: z.string().trim().min(3).max(500),
  gravidade: z.enum(['leve', 'moderada', 'grave', 'anafilaxia']),
});
export const inativarAlergiaSchema = z.object({ motivo: z.string().trim().min(10).max(500) });
export const negaAlergiaSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const problemaSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  cid10: z.string().trim().toUpperCase().regex(/^[A-Z][0-9]{2}(\.?[0-9A-Z])?$/, 'CID-10 no formato C50 ou C50.9'),
  descricao: z.string().trim().min(3).max(200),
  inicio: dia.optional(),
  observacao: z.string().trim().max(500).optional(),
});
export const resolverProblemaSchema = z.object({ data: dia.optional(), observacao: z.string().trim().min(3).max(500) });
export const evolucaoSchema = z.object({
  ...pacienteRef,
  profissional_id: z.string().uuid(),
  tipo: z.enum(['consulta', 'evolucao', 'intercorrencia', 'orientacao']),
  subjetivo: texto(4000).optional(),
  objetivo: texto(4000).optional(),
  avaliacao: texto(4000),
  plano: texto(4000),
}).refine(umDos, MSG_REF);
export const adendoSchema = z.object({ profissional_id: z.string().uuid(), texto: z.string().trim().min(5).max(4000) });
export const linhaDoTempoSchema = z.object({ prontuario: z.string().trim().min(1).max(40), tipo: z.string().trim().max(30).optional() });

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const ymd = (d: any) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));
/** minúsculas sem acento, para comparar nomes de substâncias */
export const normaliza = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

async function paciente(db: Db, b: { atendimento?: string; prontuario?: string }) {
  if (b.atendimento) {
    const { rows: [a] } = await db.query(`SELECT id, patient_id FROM appointments WHERE protocol = upper($1)`, [b.atendimento]);
    if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
    return { patientId: a.patient_id as string, apptId: a.id as string | null };
  }
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  return { patientId: p.id as string, apptId: null };
}

async function contador(db: Db, ctx: Ctx, prefixo: string) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_${ano}`]);
  return `${prefixo}-${ano}-${String(k.value).padStart(6, '0')}`;
}

async function profissionalAtivo(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT name, kind, active FROM professionals WHERE id = $1`, [id]);
  if (!p || !p.active) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A evolução é assinada por um profissional ativo');
  return p;
}

// ------------------------------------------------------------------ alergias
const alergiaView = (a: any) => ({
  id: a.id, substancia: a.substance, categoria: a.category, reacao: a.reaction, gravidade: a.severity, situacao: a.status,
  registrado: { por: a.recorded_by, em: a.recorded_at },
  inativacao: a.inactivated_at ? { por: a.inactivated_by, em: a.inactivated_at, motivo: a.inactivation_reason } : null,
});

export async function registrarAlergia(db: Db, ctx: Ctx, b: z.infer<typeof alergiaSchema>) {
  const { patientId } = await paciente(db, b);
  const { rows: [dup] } = await db.query(
    `SELECT 1 FROM patient_allergies WHERE patient_id = $1 AND lower(substance) = lower($2) AND status = 'ativa'`, [patientId, b.substancia]);
  if (dup) throw new AppError(409, 'ALERGIA_JA_REGISTRADA', `Alergia a ${b.substancia} já está registrada`);
  const { rows: [a] } = await db.query(
    `INSERT INTO patient_allergies (tenant_id, patient_id, substance, category, reaction, severity, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, patientId, b.substancia, b.categoria, b.reacao, b.gravidade, ator(ctx)]);
  await db.query(`UPDATE patients SET no_known_allergies = false, allergies_checked_by = $2, allergies_checked_at = now() WHERE id = $1`, [patientId, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_allergy', entityId: a.id, action: 'registro', newStatus: 'ativa',
                         diff: { substancia: b.substancia, categoria: b.categoria, gravidade: b.gravidade } });
  return alergiaView(a);
}

export async function inativarAlergia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inativarAlergiaSchema>) {
  const { rows: [a] } = await db.query(`SELECT * FROM patient_allergies WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Alergia');
  if (a.status !== 'ativa') throw new AppError(422, 'ALERGIA_INATIVA', 'A alergia já foi inativada');
  const { rows: [r] } = await db.query(
    `UPDATE patient_allergies SET status = 'inativada', inactivated_by = $2, inactivated_at = now(), inactivation_reason = $3 WHERE id = $1 RETURNING *`,
    [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'patient_allergy', entityId: id, action: 'inativacao', oldStatus: 'ativa', newStatus: 'inativada', reason: b.motivo });
  return alergiaView(r);
}

export async function negarAlergias(db: Db, ctx: Ctx, b: z.infer<typeof negaAlergiaSchema>) {
  const { patientId } = await paciente(db, b);
  const { rows: [c] } = await db.query(`SELECT count(*)::int AS n FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa'`, [patientId]);
  if (c.n) throw new AppError(422, 'ALERGIAS_ATIVAS', `O paciente tem ${c.n} alergia(s) ativa(s): inative antes de registrar que nega alergias`);
  await db.query(`UPDATE patients SET no_known_allergies = true, allergies_checked_by = $2, allergies_checked_at = now() WHERE id = $1`, [patientId, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: patientId, action: 'nega_alergias' });
  return resumo(db, ctx, { prontuario: b.prontuario });
}

/** Alergias ativas por paciente (central de infusão). */
export async function alergiasAtivas(db: Db, patientIds: string[]) {
  const m = new Map<string, any[]>();
  if (!patientIds.length) return m;
  const { rows } = await db.query(`SELECT * FROM patient_allergies WHERE patient_id = ANY($1) AND status = 'ativa' ORDER BY recorded_at`, [patientIds]);
  for (const a of rows) { const l = m.get(a.patient_id) ?? []; l.push({ substancia: a.substance, gravidade: a.severity, reacao: a.reaction }); m.set(a.patient_id, l); }
  return m;
}

/** Alergias ativas cujo nome casa com algum dos nomes (droga contém a substância ou o contrário, sem acento). */
export async function alergiasQueCasam(db: Db, patientId: string, nomes: string[]) {
  const { rows } = await db.query(`SELECT substance, severity, reaction FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa'`, [patientId]);
  const out: { substancia: string; gravidade: string; reacao: string; nome: string }[] = [];
  for (const a of rows) {
    const s = normaliza(a.substance);
    const nome = nomes.find((x) => { const d = normaliza(x); return s.length >= 4 && (d.includes(s) || s.includes(d)); });
    if (nome) out.push({ substancia: a.substance, gravidade: a.severity, reacao: a.reaction, nome });
  }
  return out;
}

// ------------------------------------------------------------------ problemas
const problemaView = (p: any) => ({
  id: p.id, cid10: p.cid10, descricao: p.description, inicio: ymd(p.onset_on), situacao: p.status, observacao: p.notes,
  registrado: { por: p.recorded_by, em: p.recorded_at }, resolucao: p.resolved_on ? { por: p.resolved_by, data: ymd(p.resolved_on), observacao: p.resolution_note } : null,
});

export async function registrarProblema(db: Db, ctx: Ctx, b: z.infer<typeof problemaSchema>) {
  const { patientId } = await paciente(db, b);
  const cid = b.cid10.replace(/^([A-Z][0-9]{2})([0-9A-Z])$/, '$1.$2');
  if (b.inicio && b.inicio > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'O início do problema não pode ser no futuro');
  const { rows: [dup] } = await db.query(`SELECT 1 FROM patient_problems WHERE patient_id = $1 AND cid10 = $2 AND status = 'ativo'`, [patientId, cid]);
  if (dup) throw new AppError(409, 'PROBLEMA_JA_ATIVO', `${cid} já está na lista de problemas ativos`);
  const { rows: [p] } = await db.query(
    `INSERT INTO patient_problems (tenant_id, patient_id, cid10, description, onset_on, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, patientId, cid, b.descricao, b.inicio ?? null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_problem', entityId: p.id, action: 'registro', newStatus: 'ativo', diff: { cid10: cid, descricao: b.descricao } });
  return problemaView(p);
}

export async function resolverProblema(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolverProblemaSchema>) {
  const { rows: [p] } = await db.query(`SELECT * FROM patient_problems WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Problema');
  if (p.status !== 'ativo') throw new AppError(422, 'PROBLEMA_RESOLVIDO', 'O problema já foi resolvido');
  const data = b.data ?? hojeDe(ctx);
  if (data > hojeDe(ctx) || (p.onset_on && data < ymd(p.onset_on)!)) throw new AppError(422, 'DATA_INVALIDA', 'A resolução fica entre o início e hoje');
  const { rows: [r] } = await db.query(
    `UPDATE patient_problems SET status = 'resolvido', resolved_by = $2, resolved_on = $3, resolution_note = $4 WHERE id = $1 RETURNING *`,
    [id, ator(ctx), data, b.observacao]);
  await audit(db, ctx, { entity: 'patient_problem', entityId: id, action: 'resolucao', oldStatus: 'ativo', newStatus: 'resolvido', reason: b.observacao });
  return problemaView(r);
}

// ------------------------------------------------------------------ evoluções
const NOTA_SQL = `
  SELECT n.*, pr.name AS profissional, pr.kind AS categoria, a.protocol AS atendimento
    FROM clinical_notes n JOIN professionals pr ON pr.id = n.professional_id LEFT JOIN appointments a ON a.id = n.appointment_id`;
const notaView = (n: any, adendos: any[] = []) => ({
  id: n.id, codigo: n.code, tipo: n.kind, atendimento: n.atendimento, profissional: n.profissional, categoria: n.categoria,
  subjetivo: n.subjective, objetivo: n.objective, avaliacao: n.assessment, plano: n.plan, assinado: { por: n.signed_by, em: n.signed_at },
  adendos: adendos.map((d) => ({ id: d.id, codigo: d.code, texto: d.addendum_text, profissional: d.profissional, assinado: { por: d.signed_by, em: d.signed_at } })),
});

async function evolucoesDe(db: Db, patientId: string) {
  const { rows } = await db.query(`${NOTA_SQL} WHERE n.patient_id = $1 ORDER BY n.signed_at DESC`, [patientId]);
  return rows.filter((n: any) => n.kind !== 'adendo')
    .map((n: any) => notaView(n, rows.filter((d: any) => d.addendum_of === n.id).sort((x: any, y: any) => +new Date(x.signed_at) - +new Date(y.signed_at))));
}

export async function evoluir(db: Db, ctx: Ctx, b: z.infer<typeof evolucaoSchema>) {
  const { patientId, apptId } = await paciente(db, b);
  await profissionalAtivo(db, b.profissional_id);
  const code = await contador(db, ctx, 'EVO');
  const { rows: [n] } = await db.query(
    `INSERT INTO clinical_notes (tenant_id, code, patient_id, appointment_id, professional_id, kind, subjective, objective, assessment, plan, signed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, code, patientId, apptId, b.profissional_id, b.tipo, b.subjetivo ?? null, b.objetivo ?? null, b.avaliacao, b.plano, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_note', entityId: n.id, action: 'assinatura', diff: { codigo: code, tipo: b.tipo } });
  const { rows: [v] } = await db.query(`${NOTA_SQL} WHERE n.id = $1`, [n.id]);
  return notaView(v);
}

export async function adendo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof adendoSchema>) {
  const { rows: [orig] } = await db.query(`SELECT * FROM clinical_notes WHERE id = $1`, [id]);
  if (!orig) throw notFound('Evolução');
  if (orig.kind === 'adendo') throw new AppError(422, 'ADENDO_DE_ADENDO', 'O adendo é feito na evolução original');
  await profissionalAtivo(db, b.profissional_id);
  const code = await contador(db, ctx, 'EVO');
  const { rows: [n] } = await db.query(
    `INSERT INTO clinical_notes (tenant_id, code, patient_id, appointment_id, professional_id, kind, addendum_of, addendum_text, signed_by)
     VALUES ($1,$2,$3,$4,$5,'adendo',$6,$7,$8) RETURNING id`,
    [ctx.tenantId, code, orig.patient_id, orig.appointment_id, b.profissional_id, id, b.texto, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_note', entityId: n.id, action: 'adendo', diff: { codigo: code, evolucao: orig.code } });
  const { rows } = await db.query(`${NOTA_SQL} WHERE n.id = $1 OR n.addendum_of = $1 ORDER BY n.signed_at`, [id]);
  return notaView(rows.find((x: any) => x.id === id), rows.filter((x: any) => x.id !== id));
}

// ------------------------------------------------------------------ modelos de evolução (SOAP) — ADR-648
export const modeloEvolucaoSchema = z.object({
  nome: texto(80),
  tipo: z.enum(['consulta', 'evolucao', 'intercorrencia', 'orientacao']).default('evolucao'),
  especialidade: z.string().trim().max(60).optional(),
  subjetivo: texto(4000).optional(),
  objetivo: texto(4000).optional(),
  avaliacao: texto(4000).optional(),
  plano: texto(4000).optional(),
}).refine((b) => !!(b.subjetivo || b.objetivo || b.avaliacao || b.plano), { message: 'Preencha ao menos um campo do modelo (S, O, A ou P)' });

const modeloView = (m: any) => ({
  id: m.id, code: m.code, nome: m.name, tipo: m.kind, especialidade: m.specialty,
  subjetivo: m.subjective, objetivo: m.objective, avaliacao: m.assessment, plano: m.plan, ativo: m.active,
});
export async function listarModelos(db: Db, _ctx: Ctx) {
  const { rows } = await db.query(`SELECT * FROM note_templates WHERE active ORDER BY name`);
  return { modelos: rows.map(modeloView) };
}
export async function criarModelo(db: Db, ctx: Ctx, b: z.infer<typeof modeloEvolucaoSchema>) {
  const code = await contador(db, ctx, 'MEV');
  const { rows: [m] } = await db.query(
    `INSERT INTO note_templates (tenant_id, code, name, kind, specialty, subjective, objective, assessment, plan, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ctx.tenantId, code, b.nome, b.tipo, b.especialidade ?? null, b.subjetivo ?? null, b.objetivo ?? null, b.avaliacao ?? null, b.plano ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'note_template', entityId: m.id, action: 'criacao', diff: { codigo: code, nome: b.nome, tipo: b.tipo } });
  return modeloView(m);
}
export async function inativarModelo(db: Db, ctx: Ctx, id: string) {
  const { rows: [m] } = await db.query(`UPDATE note_templates SET active = false WHERE id = $1 RETURNING *`, [id]);
  if (!m) throw notFound('Modelo de evolução');
  await audit(db, ctx, { entity: 'note_template', entityId: id, action: 'inativacao', diff: { codigo: m.code } });
  return modeloView(m);
}

// ------------------------------------------------------------------ série de sinais vitais p/ gráfico — ADR-649
export async function sinaisVitais(db: Db, _ctx: Ctx, q: { prontuario: string }) {
  const { patientId } = await paciente(db, q);
  const { rows } = await db.query(
    `SELECT measured_at, phase, temperature, heart_rate, resp_rate, systolic_bp, diastolic_bp, spo2, pain, weight_kg
       FROM vital_signs WHERE patient_id = $1 ORDER BY measured_at DESC LIMIT 200`, [patientId]);
  const afericoes = rows.map((r: any) => ({
    em: r.measured_at, fase: r.phase,
    temperatura: r.temperature == null ? null : Number(r.temperature),
    fc: r.heart_rate, fr: r.resp_rate, pas: r.systolic_bp, pad: r.diastolic_bp,
    spo2: r.spo2, dor: r.pain, peso: r.weight_kg == null ? null : Number(r.weight_kg),
  }));
  return { afericoes };
}

// ------------------------------------------------------------------ resumo e linha do tempo
export async function resumo(db: Db, ctx: Ctx, q: { prontuario: string }) {
  const { rows: [p] } = await db.query(
    `SELECT p.*, i.name AS convenio, pl.name AS plano, pd.social_name, pd.sex,
            EXISTS (SELECT 1 FROM patient_photos f WHERE f.patient_id = p.id AND f.removed_at IS NULL) AS tem_foto,
            (SELECT count(*)::int FROM patient_attachments x WHERE x.patient_id = p.id AND x.removed_at IS NULL) AS anexos
       FROM patients p JOIN patients_data pd ON pd.id = p.id LEFT JOIN insurers i ON i.id = p.insurer_id LEFT JOIN insurance_plans pl ON pl.id = p.plan_id
      WHERE p.medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const patientId = p.id as string;
  const [{ rows: als }, { rows: prs }, prec, quimio, lab, { rows: [nd] }, evolucoes] = await Promise.all([
    db.query(`SELECT * FROM patient_allergies WHERE patient_id = $1 ORDER BY status, recorded_at DESC`, [patientId]),
    db.query(`SELECT * FROM patient_problems WHERE patient_id = $1 ORDER BY status, recorded_at DESC`, [patientId]),
    precaucoesAtivas(db, [patientId]),
    emQuimioterapia(db, patientId),
    laboratorioRecente(db, patientId),
    // avaliação nutricional mais recente e dieta ativa numa consulta só
    db.query(`SELECT n.code, n.assessed_at, n.weight_kg, n.bmi, n.nrs_total, n.at_risk, n.cachexia,
                     d.code AS d_code, d.route AS d_route, d.consistency AS d_consistency, d.kcal_day AS d_kcal_day, d.protein_g_day AS d_protein_g_day
                FROM (SELECT 1) x
                LEFT JOIN LATERAL (SELECT * FROM nutrition_assessments WHERE patient_id = $1 ORDER BY assessed_at DESC LIMIT 1) n ON true
                LEFT JOIN LATERAL (SELECT * FROM diet_prescriptions WHERE patient_id = $1 AND status = 'ativa' LIMIT 1) d ON true`, [patientId]),
    evolucoesDe(db, patientId),
  ]);
  const nut = nd?.code ? nd : null;
  const dieta = nd?.d_code ? { code: nd.d_code, route: nd.d_route, consistency: nd.d_consistency, kcal_day: nd.d_kcal_day, protein_g_day: nd.d_protein_g_day } : null;
  const diretiva = alertaDiretiva(await diretivaVigente(db, patientId));
  const riscos = await riscosAtuais(db, patientId);
  const cateteres = await cateteresAtivos(db, patientId);
  const pesquisa = await estudoDoPaciente(db, patientId);
  const dorAtual = await dorDoPaciente(db, patientId);
  const distressAtual = await distressDoPaciente(db, patientId);
  const navegacao = await navegacaoDoPaciente(db, ctx, patientId);
  const oncofertilidade = await fertilidadeDoPaciente(db, ctx, patientId);
  const sobrevivencia = await sobrevivenciaDoPaciente(db, ctx, patientId);
  const toxicidade = await toxicidadeDoPaciente(db, patientId);
  const consentimentos_qt = await consentimentosQt(db, patientId);
  const rastreamento = await rastreamentoDoPaciente(db, ctx, patientId);
  const biomarcadores = await biomarcadoresDoPaciente(db, patientId);
  const resposta_recist = await recistDoPaciente(db, patientId);
  const marcadores_sericos = await marcadoresDoPaciente(db, ctx, patientId);
  const linfedema = await linfedemaDoPaciente(db, ctx, patientId);
  // cardio-oncologia, Khorana, G-CSF e G8 (ADR-129 a ADR-132) numa consulta só
  const { rows: [pq] } = await db.query(
    `SELECT (SELECT jsonb_build_object('codigo', c.code, 'anti_her2_suspenso', c.her2_hold, 'motivo', c.hold_reason, 'feve', e.lvef, 'classificacao', e.classification, 'data', e.exam_date)
               FROM cardio_onc_cases c LEFT JOIN LATERAL (SELECT lvef, classification, exam_date FROM cardio_onc_echos WHERE case_id = c.id AND invalidated_at IS NULL
                 ORDER BY exam_date DESC, recorded_at DESC LIMIT 1) e ON true WHERE c.patient_id = $1 AND c.status = 'ativo') AS cardio,
            (SELECT jsonb_build_object('codigo', code, 'pontos', score, 'risco', risk, 'data', assessed_on, 'decisao', decision, 'anticoagulante', anticoagulant)
               FROM khorana_assessments WHERE patient_id = $1 AND invalidated_at IS NULL ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1) AS khorana,
            (SELECT jsonb_build_object('codigo', g.code, 'protocolo', t.code, 'indicada', g.indicated, 'decisao', g.decision, 'agente', g.agent, 'data', g.assessed_on)
               FROM gcsf_assessments g JOIN therapy_protocols t ON t.id = g.protocol_id WHERE g.patient_id = $1 AND g.invalidated_at IS NULL
              ORDER BY g.assessed_on DESC, g.recorded_at DESC LIMIT 1) AS gcsf,
            (SELECT jsonb_build_object('codigo', code, 'total', score, 'alterado', abnormal, 'data', assessed_on, 'encaminhada', cga_referred_at IS NOT NULL, 'aga', cga_conclusion)
               FROM g8_assessments WHERE patient_id = $1 AND invalidated_at IS NULL ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1) AS g8,
            (SELECT jsonb_build_object('gene', gene, 'variant', variant, 'result', result) FROM genetic_assessments
              WHERE patient_id = $1 AND result IN ('patogenica','provavelmente_patogenica') ORDER BY result_on DESC LIMIT 1) AS genetica,
            (SELECT jsonb_build_object('codigo', code, 'categoria', category, 'indicacao', indication, 'decisao', decision, 'antiviral', antiviral, 'data', collected_on)
               FROM hbv_screenings WHERE patient_id = $1 AND invalidated_at IS NULL ORDER BY collected_on DESC, recorded_at DESC LIMIT 1) AS hepatite_b,
            (SELECT jsonb_build_object('codigo', code, 'risco', risk, 'slt_laboratorial', lab_tls, 'plano', plan, 'data', assessed_on)
               FROM tls_assessments WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 30 ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1) AS lise_tumoral,
            (SELECT jsonb_build_object('codigo', c.code, 'agente', c.agent, 'status', c.status, 'suspeita_osteonecrose', c.onj_suspected,
                    'ultima_dose', (SELECT max(given_on) FROM bone_agent_doses d WHERE d.course_id = c.id AND d.invalidated_at IS NULL), 'intervalo_semanas', c.interval_weeks)
               FROM bone_agent_courses c WHERE c.patient_id = $1 AND c.status <> 'encerrado') AS protecao_ossea,
            (SELECT jsonb_build_object('abertos', count(*) FILTER (WHERE resolved_at IS NULL), 'maior_grau', max(grade) FILTER (WHERE resolved_at IS NULL),
                    'descontinuada', coalesce(bool_or(conduct = 'descontinuar'), false), 'orgaos', array_agg(DISTINCT organ) FILTER (WHERE resolved_at IS NULL))
               FROM irae_events WHERE patient_id = $1 AND invalidated_at IS NULL HAVING count(*) FILTER (WHERE resolved_at IS NULL OR conduct = 'descontinuar') > 0) AS imunoterapia,
            (SELECT jsonb_build_object('codigo', code, 'qtc', qtc_ms, 'classificacao', classification, 'liberado', released_at IS NOT NULL, 'data', ecg_on)
               FROM qtc_ecgs WHERE patient_id = $1 AND invalidated_at IS NULL ORDER BY ecg_on DESC, recorded_at DESC LIMIT 1) AS qtc,
            (SELECT jsonb_build_object('codigo', code, 'pjp', pjp_agent, 'hsv', hsv_agent, 'aderente', adherent, 'data', assessed_on)
               FROM infection_prophylaxis_plans WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 180 ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1) AS profilaxia,
            (SELECT jsonb_agg(jsonb_build_object('codigo', code, 'droga', drug, 'decisao', decision)) FROM desensitization_plans WHERE patient_id = $1 AND status = 'ativo') AS dessensibilizacao`, [patientId]);
  const genetica = alertaGeneticoDe(pq.genetica);
  const alergias = als.map(alergiaView), ativas = alergias.filter((a) => a.situacao === 'ativa');
  let idade: number | null = null;
  if (p.birth_date) idade = idadeHoje(p.birth_date, ctx.timezone);
  return {
    paciente: { id: p.id, nome: p.name, prontuario: p.medical_record, nascimento: ymd(p.birth_date), idade, convenio: p.convenio ?? 'Particular/SUS', cns: p.cns,
      // faixa do paciente no PEP (ADR-707): o CPF só sai mascarado
      nome_social: p.social_name ?? null, sexo: p.sex ?? null, plano: p.plano ?? null, tem_foto: p.tem_foto as boolean, anexos: p.anexos as number,
      cpf_mascarado: p.cpf ? `***.${String(p.cpf).slice(3, 6)}.${String(p.cpf).slice(6, 9)}-**` : null },
    alergias: {
      situacao: ativas.length ? 'com_alergias' : p.no_known_allergies ? 'nega' : 'nao_verificado',
      verificado: p.allergies_checked_at ? { por: p.allergies_checked_by, em: p.allergies_checked_at } : null,
      ativas, inativadas: alergias.filter((a) => a.situacao !== 'ativa'),
    },
    problemas: prs.map(problemaView),
    precaucoes: (prec.get(patientId) ?? []).map((x: any) => ({ tipo: x.tipo, motivo: x.motivo })),
    em_quimioterapia: quimio,
    diretiva_antecipada: diretiva,
    cateteres,
    pesquisa_clinica: pesquisa,
    oncogenetica: genetica,
    dor: dorAtual,
    distress: distressAtual,
    navegacao,
    oncofertilidade,
    sobrevivencia,
    toxicidade,
    consentimentos_qt,
    rastreamento,
    biomarcadores,
    resposta_recist,
    marcadores_sericos,
    linfedema,
    cardio_oncologia: pq.cardio, khorana: pq.khorana, gcsf: pq.gcsf, g8: pq.g8, hepatite_b: pq.hepatite_b, lise_tumoral: pq.lise_tumoral, protecao_ossea: pq.protecao_ossea,
    imunoterapia: pq.imunoterapia, qtc: pq.qtc, profilaxia_infecciosa: pq.profilaxia, dessensibilizacao: pq.dessensibilizacao ?? [],
    riscos: { morse: riscos.morse ? { pontos: riscos.morse.pontos, risco: riscos.morse.risco, em: riscos.morse.em } : null,
              braden: riscos.braden ? { pontos: riscos.braden.pontos, risco: riscos.braden.risco, em: riscos.braden.em } : null, alertas: riscos.alertas },
    laboratorio: lab,
    nutricao: nut ? { avaliacao: nut.code, em: nut.assessed_at, peso: Number(nut.weight_kg), imc: Number(nut.bmi), nrs: nut.nrs_total, em_risco: nut.at_risk,
                      caquexia: nut.cachexia, dieta: dieta ? { codigo: dieta.code, via: dieta.route, consistencia: dieta.consistency, kcal: dieta.kcal_day,
                      proteina_g: dieta.protein_g_day } : null } : null,
    evolucoes,
  };
}

const TIMELINE_SQL = `
  SELECT * FROM (
    SELECT a.start_at AS em, 'agendamento'::text AS tipo, coalesce(pc.name, a.type::text) AS titulo, a.protocol::text AS ref, a.status::text AS situacao, NULL::text AS detalhe
      FROM appointments a LEFT JOIN procedures pc ON pc.id = a.procedure_id WHERE a.patient_id = $1
    UNION ALL
    SELECT q.prescribed_at, 'quimioterapia', coalesce(tp.name, 'Prescrição') || ' · ciclo ' || q.cycle, q.code, q.status, NULL
      FROM chemo_prescriptions q LEFT JOIN therapy_protocols tp ON tp.id = q.protocol_id WHERE q.patient_id = $1
    UNION ALL
    SELECT coalesce(l.released_at, l.requested_at), 'laboratorio', array_to_string(l.exams, ', '), l.code, l.status, NULL FROM lab_orders l WHERE l.patient_id = $1
    UNION ALL
    SELECT i.applied_at, 'vacina', v.name || ' · dose ' || i.dose_number, NULL, 'aplicada', i.site
      FROM immunizations i JOIN vaccines v ON v.id = i.vaccine_id WHERE i.patient_id = $1
    UNION ALL
    SELECT n.assessed_at, 'nutricao', 'Avaliação nutricional · NRS 2002 = ' || n.nrs_total, n.code, CASE WHEN n.at_risk THEN 'em_risco' ELSE 'sem_risco' END, n.conduct
      FROM nutrition_assessments n WHERE n.patient_id = $1
    UNION ALL
    SELECT d.prescribed_at, 'dieta', 'Dieta ' || d.route, d.code, d.status, NULL FROM diet_prescriptions d WHERE d.patient_id = $1
    UNION ALL
    SELECT r.requested_at, 'antimicrobiano', r.drug || ' ' || r.dose, r.code, r.status, NULL FROM antimicrobial_requests r WHERE r.patient_id = $1
    UNION ALL
    SELECT c.reported_at, 'iras', 'Infecção relacionada à assistência · ' || c.site, c.code, c.status, c.microorganism FROM infection_cases c WHERE c.patient_id = $1
    UNION ALL
    SELECT e.arrived_at, 'pronto_atendimento', e.complaint, e.code, e.status, e.outcome FROM emergency_visits e WHERE e.patient_id = $1
    UNION ALL
    SELECT coalesce(pe.result_recorded_at, pe.created_at), 'patologia', pe.exam_kind || ' · ' || pe.specimen, pe.code, pe.status, pe.diagnosis
      FROM pathology_exams pe WHERE pe.patient_id = $1
    UNION ALL
    SELECT t.requested_at, 'transfusao', t.component || ' × ' || t.quantity, t.code, t.status, t.indication FROM transfusion_requests t WHERE t.patient_id = $1
    UNION ALL
    SELECT x.occurred_at, 'reacao_infusional', 'Reação ' || x.kind || ' grau ' || x.grade, NULL, NULL, x.conduct FROM infusion_reactions x WHERE x.patient_id = $1
    UNION ALL
    SELECT rc.created_at, 'radioterapia', coalesce(rc.technique, 'Radioterapia') || ' · ' || rc.total_dose_gy || ' Gy em ' || rc.fractions, NULL, rc.status, rc.target
      FROM radiotherapy_courses rc WHERE rc.patient_id = $1
    UNION ALL
    SELECT cn.signed_at, 'evolucao', initcap(cn.kind) || ' · ' || pr.name, cn.code, NULL, left(coalesce(cn.assessment, cn.addendum_text), 160)
      FROM clinical_notes cn JOIN professionals pr ON pr.id = cn.professional_id WHERE cn.patient_id = $1
    UNION ALL
    SELECT rr.called_at, 'sos', 'Código ' || rr.color || ' · ' || rr.location, rr.code, coalesce(rr.outcome, 'aberto'), rr.reason
      FROM rapid_response_calls rr WHERE rr.patient_id = $1
    UNION ALL
    SELECT cc.diagnosis_date::timestamptz, 'diagnostico_cancer', 'Diagnóstico de câncer · ' || cc.topography || coalesce(' · ' || cc.morphology, '')
             || coalesce(' · estádio ' || cc.stage_group, ''), cc.code, cc.status, NULL
      FROM cancer_cases cc WHERE cc.patient_id = $1
    UNION ALL
    SELECT ad.recorded_at, 'diretiva_antecipada', 'Diretiva antecipada de vontade · RCP ' || replace(ad.cpr, '_', ' '), NULL, ad.status, left(ad.statement, 160)
      FROM advance_directives ad WHERE ad.patient_id = $1
    UNION ALL
    SELECT pa.assessed_at, 'paliativo', 'Avaliação ESAS · dor ' || pa.pain || ', total ' || (pa.pain + pa.tiredness + pa.drowsiness + pa.nausea + pa.appetite + pa.dyspnea
             + pa.depression + pa.anxiety + pa.wellbeing) || coalesce(' · PPS ' || pa.pps || '%', ''), NULL, NULL, pa.notes
      FROM palliative_assessments pa WHERE pa.patient_id = $1
    UNION ALL
    SELECT tc.decided_at, 'reuniao_multidisciplinar', 'Reunião multidisciplinar · ' || tc.decision, tb.code, CASE WHEN tc.implemented_at IS NULL THEN 'a_executar' ELSE 'executada' END,
           left(tc.decision_detail, 160)
      FROM tumor_board_cases tc JOIN tumor_boards tb ON tb.id = tc.board_id WHERE tc.patient_id = $1 AND tc.status = 'discutido'
    UNION ALL
    SELECT ar.reported_at, 'reacao_adversa', 'Reação adversa a ' || ar.drug || coalesce(' · CTCAE ' || ar.ctcae_grade, '')
             || CASE WHEN cardinality(ar.serious_criteria) > 0 THEN ' · grave' ELSE '' END || coalesce(' · ' || ar.causality, ''), ar.code, ar.status, left(ar.description, 160)
      FROM adverse_drug_reactions ar WHERE ar.patient_id = $1 AND ar.status <> 'descartada'
    UNION ALL
    SELECT ra.assessed_at, 'escala_risco', CASE ra.scale WHEN 'morse' THEN 'Risco de queda (Morse ' ELSE 'Risco de lesão por pressão (Braden ' END || ra.score || ') · '
             || replace(ra.risk, '_', ' '), NULL, ra.risk, nullif(array_to_string(ra.interventions, ', '), '')
      FROM risk_assessments ra WHERE ra.patient_id = $1
    UNION ALL
    SELECT vd.created_at, 'cateter', vd.code || ' · implante de ' || CASE vd.kind WHEN 'port_a_cath' THEN 'port-a-cath' WHEN 'picc' THEN 'PICC' ELSE 'cateter tunelizado' END
             || ' (' || vd.site || ')' || CASE WHEN vd.status = 'retirado' THEN ' · retirado em ' || to_char(vd.removed_on, 'DD/MM/YYYY') || ' (' || replace(vd.removal_reason, '_', ' ') || ')' ELSE '' END,
           vd.code, vd.status, vd.notes FROM vascular_devices vd WHERE vd.patient_id = $1
    UNION ALL
    SELECT ve.occurred_at, 'cateter', 'Complicação do cateter ' || vd.code || ': ' || replace(ve.complication, '_', ' '), vd.code, 'complicacao', ve.conduct
      FROM vascular_device_events ve JOIN vascular_devices vd ON vd.id = ve.device_id WHERE vd.patient_id = $1 AND ve.kind = 'complicacao'
    UNION ALL
    SELECT tp.included_on::timestamptz, 'pesquisa_clinica', 'Inclusão no estudo ' || ct.acronym || ' (sujeito ' || tp.subject_number || ')'
             || CASE WHEN tp.ended_on IS NOT NULL THEN ' · ' || tp.status || ' em ' || to_char(tp.ended_on, 'DD/MM/YYYY') ELSE '' END, ct.acronym, tp.status, tp.end_reason
      FROM trial_participants tp JOIN clinical_trials ct ON ct.id = tp.trial_id WHERE tp.patient_id = $1 AND tp.status <> 'inelegivel'
    UNION ALL
    SELECT ga.assessed_at, 'oncogenetica', 'Triagem de risco hereditário · ' || CASE WHEN cardinality(ga.criteria) > 0 THEN cardinality(ga.criteria) || ' critério(s)' ELSE 'sem critério' END
             || coalesce(' · resultado: ' || replace(ga.result, '_', ' ') || coalesce(' (' || ga.gene || ')', ''), ''), ga.code, ga.status, ga.decline_reason
      FROM genetic_assessments ga WHERE ga.patient_id = $1
    UNION ALL
    SELECT pp.started_at, 'dor', 'Plano analgésico · degrau ' || pp.step || ' · ' || pp.mme_day || ' mg/dia de morfina oral (equivalente)', pp.code, pp.status, pp.end_reason
      FROM pain_plans pp WHERE pp.patient_id = $1
    UNION ALL
    SELECT pq.assessed_at, 'dor', 'Dor ' || pq.score || '/10' || CASE WHEN pq.rescues_24h > 0 THEN ' · ' || pq.rescues_24h || ' resgate(s) em 24 h' ELSE '' END, NULL, NULL,
           nullif(array_to_string(pq.side_effects, ', '), '') FROM pain_assessments pq WHERE pq.patient_id = $1
    UNION ALL
    SELECT ds.screened_at, 'distress', 'Termômetro de distress ' || ds.score || '/10' || CASE WHEN ds.channel = 'portal' THEN ' (portal)' ELSE '' END
             || CASE WHEN ds.significant THEN ' · significativo' ELSE '' END, ds.code, CASE WHEN ds.reviewed_at IS NOT NULL THEN 'revisada' WHEN ds.significant THEN 'a_revisar' ELSE 'sem_distress' END,
           ds.review_note FROM distress_screenings ds WHERE ds.patient_id = $1
    UNION ALL
    SELECT dr.created_at, 'distress', 'Encaminhamento psicossocial · ' || replace(dr.service, '_', ' ') || CASE WHEN dr.urgent THEN ' (urgente)' ELSE '' END, NULL, dr.status, dr.outcome
      FROM distress_referrals dr WHERE dr.patient_id = $1    UNION ALL
    SELECT nc.opened_at, 'navegacao', 'Navegação aberta · ' || nc.site, nc.code, nc.status, nc.close_reason FROM navigation_cases nc WHERE nc.patient_id = $1
    UNION ALL
    SELECT ne.recorded_at, 'navegacao', CASE ne.kind WHEN 'marco' THEN 'Marco: ' || ne.milestone || ' em ' || to_char(ne.milestone_on, 'DD/MM/YYYY')
             WHEN 'barreira' THEN 'Barreira: ' || ne.barrier WHEN 'resolucao' THEN 'Barreira resolvida' ELSE 'Contato (' || ne.channel || ')' END, nc.code, NULL, ne.summary
      FROM navigation_events ne JOIN navigation_cases nc ON nc.id = ne.case_id WHERE nc.patient_id = $1    UNION ALL
    SELECT fc.created_at, 'oncofertilidade', 'Oncofertilidade · risco ' || fc.risk || ' · ' || fc.treatment_plan
             || coalesce(' · ' || replace(fc.decision, '_', ' '), '') || coalesce(' · ' || replace(fc.method, '_', ' '), ''), fc.code, fc.status, fc.not_done_reason
      FROM fertility_counselings fc WHERE fc.patient_id = $1    UNION ALL
    SELECT sp.issued_at, 'sobrevivencia', 'Plano de sobrevivência · ' || sp.diagnosis || ' · fim do tratamento em ' || to_char(sp.treatment_end_on, 'DD/MM/YYYY'), sp.code, sp.status,
           CASE WHEN sp.replaced_by IS NOT NULL THEN 'Substituído por ' || sp.replaced_by END FROM survivorship_plans sp WHERE sp.patient_id = $1    UNION ALL
    SELECT ce.recorded_at, 'cardio', 'FEVE ' || replace(ce.lvef::text, '.', ',') || '% em ' || to_char(ce.exam_date, 'DD/MM/YYYY')
             || coalesce(' (queda de ' || replace(ce.drop_points::text, '.', ',') || ' pontos)', ' (base)'), cc.code,
           CASE WHEN ce.invalidated_at IS NOT NULL THEN 'invalidado' ELSE ce.classification END, ce.invalidate_reason
      FROM cardio_onc_echos ce JOIN cardio_onc_cases cc ON cc.id = ce.case_id WHERE ce.patient_id = $1    UNION ALL
    SELECT ka.recorded_at, 'khorana', 'Khorana ' || ka.score || ' (' || ka.risk || ')' || coalesce(' · ' || replace(ka.decision, '_', ' '), '') || coalesce(' · ' || ka.anticoagulant, ''),
           ka.code, CASE WHEN ka.invalidated_at IS NOT NULL THEN 'invalidada' ELSE ka.risk END, ka.invalidate_reason FROM khorana_assessments ka WHERE ka.patient_id = $1    UNION ALL
    SELECT ga.recorded_at, 'gcsf', 'G-CSF · ' || gt.code || ' (risco ' || ga.fn_risk || '): ' || CASE WHEN ga.indicated THEN 'indicado' ELSE 'não indicado' END
             || coalesce(' · ' || replace(ga.decision, '_', ' '), '') || coalesce(' · ' || ga.agent, ''), ga.code,
           CASE WHEN ga.invalidated_at IS NOT NULL THEN 'invalidada' ELSE coalesce(ga.decision, 'avaliada') END, ga.invalidate_reason
      FROM gcsf_assessments ga JOIN therapy_protocols gt ON gt.id = ga.protocol_id WHERE ga.patient_id = $1    UNION ALL
    SELECT hb.recorded_at, 'hepatite_b', 'Hepatite B: ' || replace(hb.category, '_', ' ') || ' · indicação ' || hb.indication || coalesce(' · ' || hb.decision, '')
             || coalesce(' (' || hb.antiviral || ')', ''), hb.code, CASE WHEN hb.invalidated_at IS NOT NULL THEN 'invalidada' ELSE hb.category END, hb.invalidate_reason
      FROM hbv_screenings hb WHERE hb.patient_id = $1    UNION ALL
    SELECT ta.recorded_at, 'lise_tumoral', 'Lise tumoral: risco ' || ta.risk || CASE WHEN ta.lab_tls THEN ' · SLT laboratorial' ELSE '' END
             || coalesce(' · ' || array_to_string(ta.plan, ', '), ''), ta.code, CASE WHEN ta.invalidated_at IS NOT NULL THEN 'invalidada' ELSE ta.risk END, ta.invalidate_reason
      FROM tls_assessments ta WHERE ta.patient_id = $1    UNION ALL
    SELECT ap.recorded_at, 'antiemetico', 'Antiemético · ' || apt.code || ' (risco ' || ap.emetogenic_risk || ')' || CASE WHEN ap.adherent THEN '' ELSE ' · fora da diretriz' END,
           ap.code, CASE WHEN ap.invalidated_at IS NOT NULL THEN 'invalidado' WHEN ap.adherent THEN 'aderente' ELSE 'justificado' END, coalesce(ap.invalidate_reason, ap.justification)
      FROM antiemetic_plans ap JOIN therapy_protocols apt ON apt.id = ap.protocol_id WHERE ap.patient_id = $1    UNION ALL
    SELECT bd.recorded_at, 'protecao_ossea', replace(bc.agent, '_', ' ') || ' ' || bd.dose || ' em ' || to_char(bd.given_on, 'DD/MM/YYYY') || ' · Ca ' || replace(bd.corrected_calcium::text, '.', ','),
           bc.code, CASE WHEN bd.invalidated_at IS NOT NULL THEN 'invalidada' ELSE 'aplicada' END, bd.invalidate_reason
      FROM bone_agent_doses bd JOIN bone_agent_courses bc ON bc.id = bd.course_id WHERE bd.patient_id = $1    UNION ALL
    SELECT ie.recorded_at, 'imunoterapia', 'irAE: ' || ie.organ || ' grau ' || ie.grade || ' · ' || replace(ie.conduct, '_', ' ')
             || coalesce(' · resolvido em ' || to_char(ie.resolved_on, 'DD/MM/YYYY'), ''), ie.code,
           CASE WHEN ie.invalidated_at IS NOT NULL THEN 'invalidado' WHEN ie.resolved_at IS NOT NULL THEN 'resolvido' ELSE ie.conduct END, coalesce(ie.invalidate_reason, ie.conduct_reason)
      FROM irae_events ie WHERE ie.patient_id = $1    UNION ALL
    SELECT qe.recorded_at, 'qtc', 'ECG: QTc ' || qe.qtc_ms || ' ms (FC ' || qe.heart_rate || ')' || coalesce(' · variação ' || qe.delta_ms || ' ms', ' · base'), qe.code,
           CASE WHEN qe.invalidated_at IS NOT NULL THEN 'invalidado' ELSE qe.classification END, coalesce(qe.invalidate_reason, qe.release_reason)
      FROM qtc_ecgs qe WHERE qe.patient_id = $1    UNION ALL
    SELECT pf.recorded_at, 'profilaxia_infecciosa', 'Profilaxia: ' || coalesce(pf.pjp_agent, 'sem PJP') || ' · ' || coalesce(pf.hsv_agent, 'sem antiviral'), pf.code,
           CASE WHEN pf.invalidated_at IS NOT NULL THEN 'invalidada' WHEN pf.adherent THEN 'aderente' ELSE 'justificada' END, coalesce(pf.invalidate_reason, pf.justification)
      FROM infection_prophylaxis_plans pf WHERE pf.patient_id = $1    UNION ALL
    SELECT ds.recorded_at, 'dessensibilizacao', 'Dessensibilização de ' || dp.drug || ': ' || ds.steps_completed || ' de 12 passos'
             || coalesce(' · reação grau ' || ds.reaction_grade || ' no passo ' || ds.reaction_step, ''), dp.code,
           CASE WHEN ds.invalidated_at IS NOT NULL THEN 'invalidada' ELSE ds.outcome END, ds.invalidate_reason
      FROM desensitization_sessions ds JOIN desensitization_plans dp ON dp.id = ds.plan_id WHERE ds.patient_id = $1    UNION ALL
    SELECT g8.recorded_at, 'g8', 'G8 = ' || replace(trim(trailing '.' FROM trim(trailing '0' FROM g8.score::text)), '.', ',') || ' (' || g8.age || ' anos)'
             || coalesce(' · AGA: ' || replace(g8.cga_conclusion, '_', ' '), ''), g8.code,
           CASE WHEN g8.invalidated_at IS NOT NULL THEN 'invalidada' WHEN g8.abnormal THEN 'alterado' ELSE 'normal' END, g8.invalidate_reason
      FROM g8_assessments g8 WHERE g8.patient_id = $1    UNION ALL
    SELECT lm.recorded_at, 'linfedema', 'Perimetria (' || lc.side || ') em ' || to_char(lm.measured_on, 'DD/MM/YYYY') || ': diferença de ' || replace(lm.diff_pct::text, '.', ',') || '%'
             || coalesce(', RVC ' || replace(lm.rvc_pct::text, '.', ',') || '%', '') || coalesce(' · ISL ' || lm.isl_stage, ''), lc.code,
           CASE WHEN lm.invalidated_at IS NOT NULL THEN 'invalidada' ELSE lm.classification END, lm.invalidate_reason
      FROM lymphedema_measurements lm JOIN lymphedema_cases lc ON lc.id = lm.case_id WHERE lm.patient_id = $1    UNION ALL
    SELECT smr.recorded_at, 'marcador', smr.marker || ' ' || replace(trim(trailing '.' FROM trim(trailing '0' FROM smr.value::text)), '.', ',') || ' em ' || to_char(smr.collected_on, 'DD/MM/YYYY') || ' (' || smr.lab || ')',
           NULL, CASE WHEN smr.invalidated_at IS NOT NULL THEN 'invalidado' ELSE 'externo' END, smr.invalidate_reason
      FROM serum_marker_results smr WHERE smr.patient_id = $1    UNION ALL
    SELECT smv.reviewed_at, 'marcador', 'Ciência do ' || smv.marker || ' de ' || to_char(smv.value_date, 'DD/MM/YYYY') || ': ' || replace(smv.conduct, '_', ' '), NULL, 'ciente', smv.notes
      FROM serum_marker_reviews smv WHERE smv.patient_id = $1    UNION ALL
    SELECT ra.recorded_at, 'recist', 'RECIST ' || rs.code || ' · ' || rs.treatment || ' · exame de ' || to_char(ra.exam_date, 'DD/MM/YYYY') || ': ' || ra.response
             || coalesce(' (' || CASE WHEN ra.pct_baseline > 0 THEN '+' ELSE '' END || replace(ra.pct_baseline::text, '.', ',') || '% da base)', ''), rs.code,
           CASE WHEN ra.invalidated_at IS NOT NULL THEN 'invalidada' ELSE ra.response END, ra.invalidate_reason
      FROM recist_assessments ra JOIN recist_series rs ON rs.id = ra.series_id WHERE ra.patient_id = $1    UNION ALL
    SELECT tb.recorded_at, 'biomarcador', 'Biomarcador ' || tb.biomarker || ' (' || tb.tumor_site || ', amostra de ' || to_char(tb.sample_date, 'DD/MM/YYYY') || '): ' || tb.interpretation,
           NULL, CASE WHEN tb.invalidated_at IS NOT NULL THEN 'invalidado' ELSE tb.status END, tb.invalidate_reason
      FROM tumor_biomarkers tb WHERE tb.patient_id = $1    UNION ALL
    SELECT se.recorded_at, 'rastreamento', 'Rastreamento · ' || CASE se.program WHEN 'mama' THEN 'mamografia' WHEN 'colo' THEN 'citopatológico' ELSE 'sangue oculto nas fezes' END
             || ' de ' || to_char(se.exam_date, 'DD/MM/YYYY') || ' · ' || se.classification || coalesce(' · encaminhado a ' || se.referred_to, ''), NULL, se.outcome,
           CASE se.resolution WHEN 'cancer_confirmado' THEN 'Câncer confirmado' WHEN 'lesao_precursora' THEN 'Lesão precursora' WHEN 'benigno' THEN 'Benigno' WHEN 'perda_seguimento' THEN 'Perda de seguimento' END
      FROM screening_exams se WHERE se.patient_id = $1    UNION ALL
    SELECT cc.issued_at, 'consentimento_qt', 'Consentimento para quimioterapia · ' || cc.drugs[1] || CASE WHEN cardinality(cc.drugs) > 1 THEN ' e outras' ELSE '' END
             || ' · ' || CASE WHEN cc.channel = 'papel' THEN 'papel' ELSE 'eletrônico' END, cc.code,
           CASE WHEN cc.cancelled_at IS NOT NULL THEN 'cancelado' WHEN cc.revoked_at IS NOT NULL THEN 'revogado' WHEN cc.paper_signed_at IS NOT NULL THEN 'assinado'
                ELSE coalesce((SELECT s.status FROM signature_requests s WHERE s.id = cc.signature_request_id), 'pendente') END, coalesce(cc.revoke_reason, cc.cancel_reason)
      FROM chemo_consents cc WHERE cc.patient_id = $1    UNION ALL
    SELECT ct.assessed_at, 'toxicidade', 'Toxicidade · ciclo ' || ct.cycle || ' · grau máximo ' || ct.max_grade || ' · ECOG ' || ct.ecog || ' · '
             || CASE ct.decision WHEN 'liberar' THEN 'ciclo liberado' WHEN 'reduzir' THEN 'reduzir ' || ct.reduction_pct || '%'
                                 WHEN 'adiar' THEN 'adiar ' || ct.postpone_days || ' dia(s)' ELSE 'suspender o tratamento' END, ct.code, ct.status, ct.justification
      FROM chemo_toxicity_assessments ct WHERE ct.patient_id = $1    UNION ALL
    SELECT ar.started_at, 'anestesia', 'Anestesia · ASA ' || pa.asa || ' · ' || ar.technique, NULL, CASE WHEN pd.id IS NOT NULL THEN 'alta da recuperação' WHEN ar.ended_at IS NOT NULL THEN 'recuperação' ELSE 'em anestesia' END,
           CASE WHEN pd.id IS NOT NULL THEN 'Destino: ' || pd.destination END
      FROM anesthesia_records ar JOIN preanesthetic_assessments pa ON pa.id = ar.assessment_id JOIN surgeries sg ON sg.id = ar.surgery_id JOIN appointments ap ON ap.id = sg.appointment_id
      LEFT JOIN pacu_discharges pd ON pd.surgery_id = sg.id WHERE ap.patient_id = $1    UNION ALL
    SELECT od.created_at, 'quimio_oral', 'Quimioterapia oral · ' || ot.drug || ' · ciclo ' || od.cycle || ' · ' || od.quantity || ' comprimidos', ot.code,
           CASE WHEN od.counted_on IS NULL THEN 'em uso' ELSE 'contado' END, CASE WHEN od.adherence_pct IS NOT NULL THEN 'Adesão de ' || replace(od.adherence_pct::text, '.', ',') || '%' ELSE od.count_reason END
      FROM oral_chemo_dispensings od JOIN oral_chemo_treatments ot ON ot.id = od.treatment_id WHERE ot.patient_id = $1    UNION ALL
    SELECT fe.signed_at, 'ficha', fe.form_name || ' · ' || pr.name, fe.code, NULL, NULL FROM clinical_form_entries fe JOIN professionals pr ON pr.id = fe.professional_id
     WHERE fe.patient_id = $1 AND NOT EXISTS (SELECT 1 FROM clinical_form_entries s WHERE s.replaces_id = fe.id)
    UNION ALL
    SELECT wa.recorded_at, 'ferida', CASE w.category WHEN 'estomia' THEN 'Estomia · ' ELSE 'Ferida · ' END || w.site || CASE WHEN wa.area_cm2 IS NOT NULL THEN ' · ' || replace(wa.area_cm2::text, '.', ',') || ' cm²' ELSE '' END,
           w.code, NULL, wa.dressing FROM wound_assessments wa JOIN wounds w ON w.id = wa.wound_id WHERE w.patient_id = $1 AND wa.voided_at IS NULL
    UNION ALL
    SELECT sn.started_at, 'cirurgia', 'Cirurgia · ' || sn.performed, sn.code, CASE WHEN sn.complications IS NULL THEN 'sem intercorrências' ELSE 'com intercorrências' END,
           (SELECT 'Implantes: ' || string_agg(si.name || coalesce(' (lote ' || si.lot || ')', ' (série ' || si.serial || ')'), ', ') FROM surgical_implants si WHERE si.note_id = sn.id) FROM surgical_notes sn WHERE sn.patient_id = $1 AND sn.cancelled_at IS NULL
    UNION ALL
    SELECT pa.recorded_at, 'alergia', 'Alergia a ' || pa.substance || ' (' || pa.severity || ')', NULL, pa.status, pa.reaction FROM patient_allergies pa WHERE pa.patient_id = $1
  ) t WHERE ($2::text IS NULL OR t.tipo = $2) ORDER BY t.em DESC LIMIT 300`;

export async function linhaDoTempo(db: Db, ctx: Ctx, q: z.infer<typeof linhaDoTempoSchema>) {
  const { patientId } = await paciente(db, q);
  const { rows } = await db.query(TIMELINE_SQL, [patientId, q.tipo || null]);
  const eventos = rows.map((r: any) => ({ em: r.em, tipo: r.tipo, titulo: r.titulo, ref: r.ref, situacao: r.situacao, detalhe: r.detalhe }));
  // Duas linhas do tempo (ADR-671/674). "agendados": agenda em aberto de hoje em diante e quem está em atendimento agora.
  // "nao_encerrados": ficou "em atendimento" num dia que já passou (ninguém concluiu); não é um próximo atendimento (ADR-708).
  // "anteriores": só o que aconteceu; do agendamento, apenas o realizado (falta, cancelado, reagendado e o que ficou em aberto
  // sem o paciente vir não entram; continuam no Histórico de agendamentos), e nada que tenha sido cancelado.
  const hoje = hojeDe(ctx), dia = (e: typeof eventos[number]) => hojeEm(ctx.timezone, new Date(e.em));
  const futuro = (e: typeof eventos[number]) => e.tipo === 'agendamento' && ['agendado', 'confirmado', 'em_atendimento'].includes(e.situacao ?? '') && dia(e) >= hoje;
  const ocorreu = (e: typeof eventos[number]) => (e.tipo === 'agendamento' ? e.situacao === 'realizado' : !/^cancelad/.test(e.situacao ?? ''));
  const agendados = eventos.filter(futuro).sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime());
  const anteriores = eventos.filter(ocorreu);   // já vem em ordem decrescente do SQL
  const nao_encerrados = eventos.filter((e) => e.tipo === 'agendamento' && e.situacao === 'em_atendimento' && dia(e) < hoje);
  return { eventos, anteriores, agendados, nao_encerrados };
}
