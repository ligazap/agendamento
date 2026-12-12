/**
 * Estadiamento e Registro Hospitalar de Câncer (ADR-108): uma ficha por tumor primário do paciente.
 *  - Identificação do tumor: topografia e morfologia (CID-O-3), lateralidade, data e base do diagnóstico; partindo do
 *    laudo de anatomia patológica, a ficha herda a data do laudo, a morfologia e a base "histologia do primário".
 *  - Situação na chegada (sem diagnóstico; com diagnóstico, sem tratamento; com diagnóstico e tratamento), primeira
 *    consulta no hospital, estadiamento TNM clínico e patológico (8ª edição por padrão) com o grupo, e ECOG.
 *  - Primeiro tratamento (data e tipos) ou o motivo de não tratar; o sistema sugere a partir da agenda (quimio, cirurgia
 *    ou radioterapia realizadas desde o diagnóstico). Estado da doença ao fim do primeiro tratamento.
 *  - Fechar exige os campos do RHC; a ficha fechada não muda (gatilho) e só a reabre o admin, com motivo.
 *  - Indicadores do ano de diagnóstico (estádio, tempo até o tratamento, completude) e exportação CSV das fichas fechadas,
 *    para conferir e transcrever no sistema do RHC.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { celula } from '../lib/csv.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const ymd = (d: any) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));
const difDias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');

export const BASES = { clinica: 'Clínica', imagem: 'Exame de imagem', marcador: 'Marcador tumoral', citologia: 'Citologia',
  histologia_metastase: 'Histologia da metástase', histologia_primario: 'Histologia do tumor primário', autopsia: 'Autópsia' } as const;
export const CHEGADA = { sem_diagnostico: 'Sem diagnóstico e sem tratamento', diagnostico_sem_tratamento: 'Com diagnóstico, sem tratamento',
  diagnostico_com_tratamento: 'Com diagnóstico e com tratamento' } as const;
export const TRATAMENTOS = ['cirurgia', 'quimioterapia', 'radioterapia', 'hormonioterapia', 'imunoterapia', 'transplante', 'nenhum', 'outro'] as const;
export const ESTADOS = { sem_evidencia: 'Sem evidência da doença', remissao_parcial: 'Remissão parcial', doenca_estavel: 'Doença estável',
  progressao: 'Doença em progressão', suporte: 'Suporte terapêutico oncológico', obito: 'Óbito', nao_se_aplica: 'Não se aplica' } as const;
export const GRUPOS = ['0', 'I', 'IA', 'IB', 'IC', 'II', 'IIA', 'IIB', 'IIC', 'III', 'IIIA', 'IIIB', 'IIIC', 'IV', 'IVA', 'IVB', 'IVC', 'nao_se_aplica', 'desconhecido'] as const;
const chaves = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const T_RE = /^T(X|0|is|[1-4](mi|[a-e])?)$/, N_RE = /^N(X|0|[1-3][a-c]?)$/, M_RE = /^M(X|0|1[a-e]?)$/;
const tnm = (re: RegExp, nome: string) => z.string().trim().transform((s) => s.replace(/^([tnm])/i, (x) => x.toUpperCase()).replace(/^T(IS)$/i, 'Tis'))
  .refine((s) => re.test(s), `${nome} inválido (ex.: ${nome === 'T' ? 'T2, T1c, Tis' : nome === 'N' ? 'N0, N1a' : 'M0, M1'})`).nullable().optional();

const campos = {
  topografia: z.string().trim().toUpperCase().regex(/^C\d{2}\.\d$/, 'Topografia CID-O-3 no formato C50.4'),
  morfologia: z.string().trim().regex(/^[89]\d{3}\/[0-3]$/, 'Morfologia CID-O-3 no formato 8500/3').nullable().optional(),
  lateralidade: z.enum(['direita', 'esquerda', 'bilateral', 'nao_se_aplica']).nullable().optional(),
  data_diagnostico: dia,
  base_diagnostico: z.enum(chaves(BASES)),
  primeira_consulta: dia.nullable().optional(),
  chegada: z.enum(chaves(CHEGADA)).nullable().optional(),
  edicao_tnm: z.number().int().min(6).max(9).optional(),
  ct: tnm(T_RE, 'T'), cn: tnm(N_RE, 'N'), cm: tnm(M_RE, 'M'), pt: tnm(T_RE, 'T'), pn: tnm(N_RE, 'N'), pm: tnm(M_RE, 'M'),
  grupo: z.enum(GRUPOS).nullable().optional(),
  ecog: z.number().int().min(0).max(4).nullable().optional(),
  tratamento_data: dia.nullable().optional(),
  tratamento_tipos: z.array(z.enum(TRATAMENTOS)).max(8).optional(),
  sem_tratamento_motivo: z.string().trim().min(5).max(500).nullable().optional(),
  estado_final: z.enum(chaves(ESTADOS)).nullable().optional(),
};
export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  exame_patologia: z.string().trim().min(3).max(40).optional(),
  ...campos,
  data_diagnostico: dia.optional(),
  base_diagnostico: campos.base_diagnostico.optional(),
}).strict();
export const alterarSchema = z.object(campos).partial().strict();
export const listaSchema = z.object({
  ano: z.coerce.number().int().min(2000).max(2100).optional(),
  situacao: z.enum(['aberta', 'fechada', 'todas']).default('todas'),
  busca: z.string().trim().max(40).optional(),
});
export const anoSchema = z.object({ ano: z.coerce.number().int().min(2000).max(2100) });
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();

const COL: Record<string, string> = {
  topografia: 'topography', morfologia: 'morphology', lateralidade: 'laterality', data_diagnostico: 'diagnosis_date', base_diagnostico: 'diagnosis_basis',
  primeira_consulta: 'first_visit_date', chegada: 'arrival_status', edicao_tnm: 'tnm_edition', ct: 'ct', cn: 'cn', cm: 'cm', pt: 'pt', pn: 'pn', pm: 'pm',
  grupo: 'stage_group', ecog: 'ecog', tratamento_data: 'first_treatment_date', tratamento_tipos: 'first_treatment_types',
  sem_tratamento_motivo: 'no_treatment_reason', estado_final: 'end_state',
};

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rhc_${ano}`]);
  return `RHC-${ano}-${String(k.value).padStart(5, '0')}`;
}

// ---------------------------------------------------------------- consultar

const TRAT_SQL = `(a.type IN ('medicacao','cirurgia') OR a.radiotherapy_course_id IS NOT NULL)`;
const FICHA_SQL = `
  SELECT f.*, p.name AS paciente, p.medical_record, to_char(p.birth_date, 'YYYY-MM-DD') AS nascimento, pe.code AS exame_codigo,
         to_char(f.diagnosis_date, 'YYYY-MM-DD') AS dx, to_char(f.first_visit_date, 'YYYY-MM-DD') AS consulta, to_char(f.first_treatment_date, 'YYYY-MM-DD') AS trat,
         (SELECT to_char((a.start_at AT TIME ZONE $1)::date, 'YYYY-MM-DD') || '|' || CASE WHEN a.radiotherapy_course_id IS NOT NULL THEN 'radioterapia'
                 WHEN a.type = 'cirurgia' THEN 'cirurgia' ELSE 'quimioterapia' END
            FROM appointments a WHERE a.patient_id = f.patient_id AND a.status IN ('realizado','em_atendimento') AND ${TRAT_SQL}
             AND (a.start_at AT TIME ZONE $1)::date >= f.diagnosis_date ORDER BY a.start_at LIMIT 1) AS sugestao
    FROM cancer_cases f JOIN patients p ON p.id = f.patient_id LEFT JOIN pathology_exams pe ON pe.id = f.pathology_exam_id`;

/** O que falta para fechar a ficha (obrigatório) e o que convém preencher. */
function pendencias(f: any) {
  const falta: string[] = [];
  if (!f.arrival_status) falta.push('situação na chegada');
  if (!f.stage_group) falta.push('grupo do estadiamento');
  if (!f.first_treatment_date && !f.no_treatment_reason) falta.push('primeiro tratamento (data) ou o motivo de não tratar');
  if (f.first_treatment_date && !(f.first_treatment_types ?? []).length) falta.push('tipo do primeiro tratamento');
  if (!f.end_state) falta.push('estado da doença ao fim do primeiro tratamento');
  if (['histologia_primario', 'histologia_metastase', 'citologia'].includes(f.diagnosis_basis) && !f.morphology) falta.push('morfologia (diagnóstico microscópico)');
  const convem: string[] = [];
  if (f.ecog == null) convem.push('ECOG');
  if (!f.first_visit_date) convem.push('data da primeira consulta');
  if (!f.ct && !f.pt && !['nao_se_aplica', 'desconhecido'].includes(f.stage_group)) convem.push('TNM');
  return { falta, convem };
}

function view(f: any) {
  const [sDia, sTipo] = f.sugestao ? String(f.sugestao).split('|') : [null, null];
  const dias = f.trat ? difDias(f.dx, f.trat) : null;
  return {
    id: f.id as string, codigo: f.code as string, situacao: f.status as 'aberta' | 'fechada',
    paciente: { id: f.patient_id as string, nome: f.paciente as string, prontuario: f.medical_record as string, nascimento: f.nascimento as string | null },
    exame_patologia: f.exame_codigo as string | null,
    topografia: f.topography as string, morfologia: f.morphology as string | null, lateralidade: f.laterality as string | null,
    data_diagnostico: f.dx as string, base_diagnostico: f.diagnosis_basis as keyof typeof BASES, primeira_consulta: f.consulta as string | null,
    chegada: f.arrival_status as keyof typeof CHEGADA | null,
    tnm: { edicao: f.tnm_edition as number, ct: f.ct, cn: f.cn, cm: f.cm, pt: f.pt, pn: f.pn, pm: f.pm } as Record<string, string | number | null>,
    grupo: f.stage_group as string | null, ecog: f.ecog as number | null,
    tratamento: { data: f.trat as string | null, tipos: (f.first_treatment_types ?? []) as string[], sem_tratamento_motivo: f.no_treatment_reason as string | null,
      dias_do_diagnostico: dias, no_prazo_60: dias === null ? null : dias <= 60 },
    sugestao_tratamento: sDia ? { data: sDia, tipo: sTipo } : null,
    estado_final: f.end_state as keyof typeof ESTADOS | null,
    pendencias: pendencias(f),
    fechamento: f.closed_at ? { por: f.closed_by as string, em: f.closed_at as Date } : null, reabertura: f.reopen_reason as string | null,
    registro: { por: f.created_by as string, em: f.created_at as Date, alterado_por: f.updated_by as string | null, alterado_em: f.updated_at as Date | null },
  };
}
export type Ficha = ReturnType<typeof view>;

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [f] } = await db.query(`${FICHA_SQL} WHERE f.id = $2`, [ctx.timezone, id]);
  if (!f) throw notFound('Ficha');
  return view(f);
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${FICHA_SQL} WHERE ($2::int IS NULL OR extract(year FROM f.diagnosis_date) = $2) AND ($3 = 'todas' OR f.status = $3)
        AND ($4::text IS NULL OR upper(p.medical_record) = upper($4) OR upper(f.code) = upper($4) OR f.topography ILIKE $4 || '%')
      ORDER BY f.status, f.diagnosis_date DESC LIMIT 500`, [ctx.timezone, q.ano ?? null, q.situacao, q.busca || null]);
  return { fichas: rows.map(view) };
}

/** Indicadores do ano de diagnóstico. */
export async function indicadores(db: Db, ctx: Ctx, q: z.infer<typeof anoSchema>) {
  const { rows } = await db.query(`${FICHA_SQL} WHERE extract(year FROM f.diagnosis_date) = $2`, [ctx.timezone, q.ano]);
  const fs = rows.map(view);
  const estadio = (g: string | null) => !g || g === 'desconhecido' ? 'desconhecido' : g === 'nao_se_aplica' ? 'nao_se_aplica' : g === '0' ? '0' : g.replace(/[ABC]$/, '');
  const porEstadio: Record<string, number> = {};
  for (const f of fs) porEstadio[estadio(f.grupo)] = (porEstadio[estadio(f.grupo)] ?? 0) + 1;
  const estadiados = fs.filter((f) => ['0', 'I', 'II', 'III', 'IV'].includes(estadio(f.grupo)));
  const dias = fs.map((f) => f.tratamento.dias_do_diagnostico).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const mediana = dias.length ? (dias.length % 2 ? dias[(dias.length - 1) / 2] : Math.round((dias[dias.length / 2 - 1] + dias[dias.length / 2]) / 2)) : null;
  const topo: Record<string, number> = {};
  for (const f of fs) topo[f.topografia.slice(0, 3)] = (topo[f.topografia.slice(0, 3)] ?? 0) + 1;
  const pct = (n: number, d: number) => d ? Math.round((100 * n) / d) : null;
  return {
    ano: q.ano, fichas: fs.length, fechadas: fs.filter((f) => f.situacao === 'fechada').length,
    completas_pct: pct(fs.filter((f) => !f.pendencias.falta.length).length, fs.length),
    por_estadio: porEstadio, inicial_pct: pct(estadiados.filter((f) => ['0', 'I', 'II'].includes(estadio(f.grupo))).length, estadiados.length),
    tratamento: { tratados: dias.length, mediana_dias: mediana, ate_60_dias_pct: pct(dias.filter((d) => d <= 60).length, dias.length) },
    ecog_pct: pct(fs.filter((f) => f.ecog !== null).length, fs.length),
    chegou_sem_diagnostico_pct: pct(fs.filter((f) => f.chegada === 'sem_diagnostico').length, fs.filter((f) => f.chegada).length),
    topografias: Object.entries(topo).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([codigo, n]) => ({ codigo, n })),
  };
}

// ---------------------------------------------------------------- registrar

function coerente(b: Partial<z.infer<typeof alterarSchema>>, base: { data_diagnostico: string }) {
  if (b.tratamento_tipos?.includes('nenhum') && b.tratamento_tipos.length > 1) throw new AppError(422, 'TRATAMENTO_INCOERENTE', '"Nenhum" não combina com outro tratamento');
  if (b.tratamento_data && b.tratamento_data < base.data_diagnostico && difDias(b.tratamento_data, base.data_diagnostico) > 30)
    throw new AppError(422, 'TRATAMENTO_ANTES_DO_DIAGNOSTICO', 'O primeiro tratamento é depois do diagnóstico (até 30 dias antes, no caso de cirurgia diagnóstica)');
  if (b.primeira_consulta && b.primeira_consulta > hojeIso()) throw new AppError(422, 'DATA_FUTURA', 'A primeira consulta não pode ser no futuro');
  if (base.data_diagnostico > hojeIso()) throw new AppError(422, 'DATA_FUTURA', 'O diagnóstico não pode ser no futuro');
}
const hojeIso = () => new Date().toISOString().slice(0, 10);

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  let exame: any = null;
  if (b.exame_patologia) {
    ({ rows: [exame] } = await db.query(`SELECT id, patient_id, status, malignant, morphology, to_char(result_on, 'YYYY-MM-DD') AS laudo FROM pathology_exams WHERE code = upper($1)`, [b.exame_patologia]));
    if (!exame) throw new AppError(404, 'EXAME_NAO_ENCONTRADO', `Exame ${b.exame_patologia} não encontrado`);
    if (exame.patient_id !== p.id) throw new AppError(422, 'EXAME_DE_OUTRO_PACIENTE', 'O exame é de outro paciente');
    if (!['laudado', 'comunicado'].includes(exame.status) || !exame.malignant) throw new AppError(422, 'EXAME_SEM_MALIGNIDADE', 'A ficha parte de um laudo de malignidade');
  }
  const dx = b.data_diagnostico ?? exame?.laudo;
  if (!dx) throw new AppError(422, 'SEM_DATA_DIAGNOSTICO', 'Informe a data do diagnóstico (ou o exame de patologia)');
  const base = b.base_diagnostico ?? (exame ? 'histologia_primario' : null);
  if (!base) throw new AppError(422, 'SEM_BASE_DIAGNOSTICO', 'Informe a base do diagnóstico');
  coerente(b, { data_diagnostico: dx });
  const { rows: [dup] } = await db.query(`SELECT code FROM cancer_cases WHERE patient_id = $1 AND left(topography, 3) = left($2, 3)`, [p.id, b.topografia]);
  if (dup) throw new AppError(409, 'JA_REGISTRADO', `O paciente já tem a ficha ${dup.code} para a topografia ${b.topografia.slice(0, 3)}`);
  const morf = b.morfologia ?? (exame?.morphology && /^[89]\d{3}\/[0-3]$/.test(exame.morphology) ? exame.morphology : null);
  const code = await codigo(db, ctx);
  const { rows: [f] } = await db.query(
    `INSERT INTO cancer_cases (tenant_id, code, patient_id, pathology_exam_id, topography, morphology, laterality, diagnosis_date, diagnosis_basis,
       first_visit_date, arrival_status, tnm_edition, ct, cn, cm, pt, pn, pm, stage_group, ecog, first_treatment_date, first_treatment_types,
       no_treatment_reason, end_state, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25) RETURNING id`,
    [ctx.tenantId, code, p.id, exame?.id ?? null, b.topografia, morf, b.lateralidade ?? null, dx, base, b.primeira_consulta ?? null, b.chegada ?? null,
     b.edicao_tnm ?? 8, b.ct ?? null, b.cn ?? null, b.cm ?? null, b.pt ?? null, b.pn ?? null, b.pm ?? null, b.grupo ?? null, b.ecog ?? null,
     b.tratamento_data ?? null, b.tratamento_tipos ?? [], b.sem_tratamento_motivo ?? null, b.estado_final ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancer_case', entityId: f.id, action: 'criacao', newStatus: 'aberta', diff: { codigo: code, topografia: b.topografia } });
  return ver(db, ctx, f.id);
}

async function paraAlterar(db: Db, id: string) {
  const { rows: [f] } = await db.query(`SELECT *, to_char(diagnosis_date, 'YYYY-MM-DD') AS dx FROM cancer_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Ficha');
  return f;
}

export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const f = await paraAlterar(db, id);
  if (f.status === 'fechada') throw new AppError(409, 'FICHA_FECHADA', 'A ficha está fechada: o admin reabre, com motivo');
  const chavesB = Object.keys(b) as (keyof typeof b)[];
  if (!chavesB.length) throw new AppError(400, 'SEM_ALTERACAO', 'Nada a alterar');
  coerente(b, { data_diagnostico: b.data_diagnostico ?? f.dx });
  if (b.topografia && b.topografia.slice(0, 3) !== f.topography.slice(0, 3)) {
    const { rows: [dup] } = await db.query(`SELECT code FROM cancer_cases WHERE patient_id = $1 AND left(topography, 3) = left($2, 3) AND id <> $3`, [f.patient_id, b.topografia, id]);
    if (dup) throw new AppError(409, 'JA_REGISTRADO', `O paciente já tem a ficha ${dup.code} para a topografia ${b.topografia.slice(0, 3)}`);
  }
  const sets = chavesB.map((k, i) => `${COL[k]} = $${i + 2}`);
  const vals = chavesB.map((k) => (k === 'tratamento_tipos' ? (b[k] ?? []) : b[k] ?? null));
  await db.query(`UPDATE cancer_cases SET ${sets.join(', ')}, updated_by = $${chavesB.length + 2}, updated_at = now() WHERE id = $1`, [id, ...vals, ator(ctx)]);
  const diff: Record<string, unknown> = {};
  for (const k of chavesB) diff[k] = { de: k === 'data_diagnostico' ? f.dx : ymd(f[COL[k]]) ?? f[COL[k]], para: b[k] };
  await audit(db, ctx, { entity: 'cancer_case', entityId: id, action: 'alteracao', diff });
  return ver(db, ctx, id);
}

export async function fechar(db: Db, ctx: Ctx, id: string) {
  const f = await paraAlterar(db, id);
  if (f.status === 'fechada') throw new AppError(409, 'FICHA_FECHADA', 'A ficha já está fechada');
  const { falta } = pendencias(f);
  if (falta.length) throw new AppError(422, 'FICHA_INCOMPLETA', `Para fechar, falta: ${falta.join('; ')}`);
  await db.query(`UPDATE cancer_cases SET status = 'fechada', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancer_case', entityId: id, action: 'fechamento', oldStatus: 'aberta', newStatus: 'fechada' });
  return ver(db, ctx, id);
}

export async function reabrir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const f = await paraAlterar(db, id);
  if (f.status !== 'fechada') throw new AppError(409, 'FICHA_ABERTA', 'A ficha já está aberta');
  await db.query(`UPDATE cancer_cases SET status = 'aberta', reopen_reason = $2, closed_at = NULL, closed_by = NULL, updated_by = $3, updated_at = now() WHERE id = $1`,
    [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancer_case', entityId: id, action: 'reabertura', oldStatus: 'fechada', newStatus: 'aberta', reason: b.motivo });
  return ver(db, ctx, id);
}

// ---------------------------------------------------------------- exportação

export async function exportar(db: Db, ctx: Ctx, q: z.infer<typeof anoSchema>) {
  const { rows } = await db.query(`${FICHA_SQL} WHERE f.status = 'fechada' AND extract(year FROM f.diagnosis_date) = $2 ORDER BY f.diagnosis_date, f.code`, [ctx.timezone, q.ano]);
  const cols = ['codigo', 'prontuario', 'nascimento', 'topografia', 'morfologia', 'lateralidade', 'data_diagnostico', 'base_diagnostico', 'primeira_consulta',
    'chegada', 'edicao_tnm', 'ct', 'cn', 'cm', 'pt', 'pn', 'pm', 'grupo', 'ecog', 'data_primeiro_tratamento', 'primeiro_tratamento', 'motivo_sem_tratamento',
    'dias_diagnostico_tratamento', 'estado_final'];
  const linhas = [cols.join(';')];
  for (const f of rows.map(view)) {
    const reg: Record<string, unknown> = {
      codigo: f.codigo, prontuario: f.paciente.prontuario, nascimento: f.paciente.nascimento, topografia: f.topografia, morfologia: f.morfologia,
      lateralidade: f.lateralidade, data_diagnostico: f.data_diagnostico, base_diagnostico: f.base_diagnostico, primeira_consulta: f.primeira_consulta,
      chegada: f.chegada, edicao_tnm: f.tnm.edicao, ct: f.tnm.ct, cn: f.tnm.cn, cm: f.tnm.cm, pt: f.tnm.pt, pn: f.tnm.pn, pm: f.tnm.pm, grupo: f.grupo,
      ecog: f.ecog, data_primeiro_tratamento: f.tratamento.data, primeiro_tratamento: f.tratamento.tipos.join('+'), motivo_sem_tratamento: f.tratamento.sem_tratamento_motivo,
      dias_diagnostico_tratamento: f.tratamento.dias_do_diagnostico, estado_final: f.estado_final,
    };
    linhas.push(cols.map((k) => celula(reg[k])).join(';'));
  }
  await audit(db, ctx, { entity: 'relatorio', entityId: 'rhc', action: 'exportacao', diff: { ano: q.ano, linhas: rows.length } });
  return { nome: `ligasystem-rhc-${q.ano}.csv`, csv: '﻿' + linhas.join('\r\n') + '\r\n', linhas: rows.length };
}
