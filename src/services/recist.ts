/**
 * Resposta ao tratamento pelo RECIST 1.1 (ADR-125).
 *  - Base: até 5 lesões-alvo, no máximo 2 por órgão; não linfonodo mensurável com ≥ 10 mm no maior eixo e linfonodo
 *    com ≥ 15 mm no menor eixo. As demais lesões entram como não-alvo (só descritas).
 *  - Reavaliação: as medidas de cada lesão-alvo (linfonodo pelo menor eixo; lesão que sumiu = 0; não medida = vazia),
 *    o estado das não-alvo e a lesão nova. Soma, variação desde a base e desde o nadir (a menor soma até ali).
 *  - Resposta: DP com lesão nova, progressão inequívoca das não-alvo ou soma ≥ 20% acima do nadir com aumento ≥ 5 mm;
 *    NA com lesão-alvo não medida; RC com todas as não linfonodais em 0, linfonodos < 10 mm e não-alvo ausentes; RP
 *    com queda ≥ 30% da soma (ou RC nas alvo com não-alvo presentes ou não avaliadas); DE no resto.
 *  - Melhor resposta da série e sobrevida livre de progressão (dias da base à primeira DP).
 *  - A série e as reavaliações não mudam; a reavaliação errada é invalidada com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const MODALIDADES = { tc: 'Tomografia', rm: 'Ressonância', pet_tc: 'PET-TC', rx: 'Radiografia' } as const;
export const RESPOSTAS = { RC: 'Resposta completa', RP: 'Resposta parcial', DE: 'Doença estável', DP: 'Doença em progressão', NA: 'Não avaliável' } as const;
export const NAO_ALVO = { ausente: 'Ausentes (desapareceram)', presente: 'Presentes, sem progressão', progressao: 'Progressão inequívoca', nao_avaliado: 'Não avaliadas', sem_lesao: 'Sem lesões não-alvo' } as const;
export const MOTIVOS_FIM = { progressao: 'Progressão', fim_tratamento: 'Fim do tratamento', troca_linha: 'Troca de linha', obito: 'Óbito', perda_seguimento: 'Perda de seguimento' } as const;
const modalidade = z.enum(Object.keys(MODALIDADES) as [keyof typeof MODALIDADES]);

export const serieSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  medico_id: z.string().uuid(),
  tratamento: z.string().trim().min(3).max(200),
  data_base: data,
  modalidade,
  lesoes: z.array(z.object({
    orgao: z.string().trim().min(2).max(60), descricao: z.string().trim().min(2).max(120), linfonodo: z.boolean().default(false), mm: z.number().min(0).max(500),
  }).strict()).min(1).max(5),
  nao_alvo: z.array(z.string().trim().min(2).max(120)).max(10).default([]),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const reavaliacaoSchema = z.object({
  data_exame: data,
  modalidade,
  medidas: z.record(z.string().regex(/^L[1-5]$/), z.number().min(0).max(500).nullable()),
  nao_alvo: z.enum(Object.keys(NAO_ALVO) as [keyof typeof NAO_ALVO]),
  lesao_nova: z.string().trim().min(3).max(300).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const invalidarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(MOTIVOS_FIM) as [keyof typeof MOTIVOS_FIM]) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

type Lesao = { id: string; orgao: string; descricao: string; linfonodo: boolean; mm: number };
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Resposta de uma reavaliação. */
export function responder(lesoes: Lesao[], medidas: Record<string, number | null>, base: number, nadir: number, naoAlvo: keyof typeof NAO_ALVO, novas: boolean) {
  const vals = lesoes.map((l) => medidas[l.id]);
  const completas = vals.every((v) => v !== null && v !== undefined);
  const soma = completas ? r1((vals as number[]).reduce((s, v) => s + v, 0)) : null;
  const pctBase = soma === null ? null : r1((100 * (soma - base)) / base);
  const pctNadir = soma === null || nadir === 0 ? null : r1((100 * (soma - nadir)) / nadir);
  let resposta: keyof typeof RESPOSTAS;
  if (novas || naoAlvo === 'progressao') resposta = 'DP';
  else if (soma !== null && soma - nadir >= 5 && soma >= nadir * 1.2) resposta = 'DP';
  else if (soma === null) resposta = 'NA';
  else if (lesoes.every((l) => (l.linfonodo ? (medidas[l.id] as number) < 10 : medidas[l.id] === 0)))
    resposta = ['ausente', 'sem_lesao'].includes(naoAlvo) ? 'RC' : 'RP';
  else resposta = soma <= base * 0.7 ? 'RP' : 'DE';
  return { soma, pct_base: pctBase, pct_nadir: pctNadir, resposta };
}

const ORDEM: Record<string, number> = { RC: 4, RP: 3, DE: 2, DP: 1 };

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `recist_${ano}`]);
  return `RCT-${ano}-${String(c.value).padStart(6, '0')}`;
}

const avView = (a: any) => ({
  id: a.id as string, data_exame: a.exam_date as string, modalidade: a.modality as string, medidas: a.measurements as Record<string, number | null>,
  soma_mm: a.sum_mm === null ? null : Number(a.sum_mm), nadir_mm: Number(a.nadir_mm),
  variacao_base_pct: a.pct_baseline === null ? null : Number(a.pct_baseline), variacao_nadir_pct: a.pct_nadir === null ? null : Number(a.pct_nadir),
  nao_alvo: a.non_target as string, lesao_nova: a.new_lesions_desc as string | null, resposta: a.response as string, resposta_nome: RESPOSTAS[a.response as keyof typeof RESPOSTAS],
  observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});

/** Resumo da série a partir das reavaliações válidas. */
function resumo(s: any, avs: ReturnType<typeof avView>[]) {
  const validas = avs.filter((a) => !a.invalidacao);
  const ultima = validas.at(-1) ?? null;
  const melhor = validas.filter((a) => a.resposta !== 'NA').sort((a, b) => ORDEM[b.resposta] - ORDEM[a.resposta])[0]?.resposta ?? null;
  const dp = validas.find((a) => a.resposta === 'DP');
  return {
    ultima_resposta: ultima ? { resposta: ultima.resposta, nome: ultima.resposta_nome, data: ultima.data_exame, variacao_base_pct: ultima.variacao_base_pct } : null,
    melhor_resposta: melhor ? { resposta: melhor, nome: RESPOSTAS[melhor as keyof typeof RESPOSTAS] } : null,
    progressao: dp ? { data: dp.data_exame, dias_desde_base: diasEntre(s.baseline_date, dp.data_exame) } : null,
    curva: [{ data: s.baseline_date as string, soma_mm: Number(s.baseline_sum_mm) }, ...validas.filter((a) => a.soma_mm !== null).map((a) => ({ data: a.data_exame, soma_mm: a.soma_mm! }))],
  };
}
const serieView = (s: any, avs: ReturnType<typeof avView>[]) => ({
  id: s.id as string, codigo: s.code as string, paciente: { id: s.patient_id as string, nome: s.paciente as string, prontuario: s.medical_record as string },
  medico: s.medico as string, tratamento: s.treatment as string, data_base: s.baseline_date as string, modalidade: s.modality as string,
  lesoes: s.lesions as Lesao[], soma_base_mm: Number(s.baseline_sum_mm), nao_alvo: s.non_target as string[], observacao: s.notes as string | null,
  status: s.status as string, criada: { em: s.created_at as Date, por: s.created_by as string },
  encerramento: s.closed_at ? { em: s.closed_at as Date, por: s.closed_by as string, motivo: s.close_reason as string, motivo_nome: MOTIVOS_FIM[s.close_reason as keyof typeof MOTIVOS_FIM] } : null,
  reavaliacoes: avs, ...resumo(s, avs),
});
const S_SQL = `SELECT s.*, p.name AS paciente, p.medical_record, pr.name AS medico FROM recist_series s JOIN patients p ON p.id = s.patient_id JOIN professionals pr ON pr.id = s.physician_id`;

async function carregar(db: Db, where: string, params: unknown[]) {
  const { rows } = await db.query(
    `SELECT x.*, (SELECT coalesce(json_agg(a ORDER BY a.exam_date, a.recorded_at), '[]') FROM recist_assessments a WHERE a.series_id = x.id) AS avs
       FROM (${S_SQL} WHERE ${where} ORDER BY s.baseline_date DESC, s.created_at DESC LIMIT 300) x ORDER BY x.baseline_date DESC, x.created_at DESC`, params);
  return rows.map((s: any) => serieView(s, (s.avs as any[]).map(avView)));
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof serieSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'A série RECIST é definida por um médico ativo');
  if (b.data_base > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'O exame de base não pode ser futuro');
  const porOrgao = new Map<string, number>();
  for (const l of b.lesoes) {
    const k = l.orgao.toLocaleLowerCase('pt-BR');
    porOrgao.set(k, (porOrgao.get(k) ?? 0) + 1);
    if (porOrgao.get(k)! > 2) throw new AppError(422, 'LESOES_POR_ORGAO', `No máximo 2 lesões-alvo por órgão (${l.orgao})`);
    if (l.linfonodo ? l.mm < 15 : l.mm < 10)
      throw new AppError(422, 'LESAO_NAO_MENSURAVEL', `${l.descricao}: ${l.linfonodo ? 'linfonodo-alvo precisa de ≥ 15 mm no menor eixo' : 'lesão-alvo precisa de ≥ 10 mm no maior eixo'}; descreva-a como não-alvo`);
  }
  const lesoes: Lesao[] = b.lesoes.map((l, i) => ({ id: `L${i + 1}`, orgao: l.orgao, descricao: l.descricao, linfonodo: l.linfonodo, mm: l.mm }));
  const soma = r1(lesoes.reduce((s, l) => s + l.mm, 0));
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO recist_series (tenant_id, code, patient_id, physician_id, treatment, baseline_date, modality, lesions, baseline_sum_mm, non_target, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.medico_id, b.tratamento, b.data_base, b.modalidade, JSON.stringify(lesoes), soma, b.nao_alvo, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'recist_series', entityId: r.id, action: 'criacao', newStatus: 'ativa', diff: { codigo: cod, soma_base_mm: soma, lesoes: lesoes.length } });
  return ver(db, ctx, r.id);
}

export async function reavaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reavaliacaoSchema>) {
  const { rows: [s] } = await db.query(`SELECT * FROM recist_series WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Série RECIST');
  if (s.status !== 'ativa') throw new AppError(409, 'SERIE_ENCERRADA', 'A série está encerrada');
  const lesoes = s.lesions as Lesao[];
  const chaves = Object.keys(b.medidas).sort(), esperadas = lesoes.map((l) => l.id).sort();
  if (chaves.join() !== esperadas.join()) throw new AppError(422, 'MEDIDAS_INVALIDAS', `Informe a medida de cada lesão-alvo: ${esperadas.join(', ')} (vazia se não medida)`);
  if (b.data_exame <= s.baseline_date || b.data_exame > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'O exame é depois da base e não pode ser futuro');
  const semNaoAlvo = !(s.non_target as string[]).length;
  if (semNaoAlvo !== (b.nao_alvo === 'sem_lesao')) throw new AppError(422, 'NAO_ALVO_INVALIDO', semNaoAlvo ? 'A série não tem lesões não-alvo: use sem_lesao' : 'Informe o estado das lesões não-alvo');
  const { rows: ant } = await db.query(`SELECT exam_date, sum_mm FROM recist_assessments WHERE series_id = $1 AND invalidated_at IS NULL ORDER BY exam_date`, [id]);
  if (ant.length && b.data_exame <= ant.at(-1).exam_date) throw new AppError(422, 'DATA_INVALIDA', `Já há reavaliação em ${ant.at(-1).exam_date}: registre em ordem`);
  const nadir = Math.min(Number(s.baseline_sum_mm), ...ant.filter((a: any) => a.sum_mm !== null).map((a: any) => Number(a.sum_mm)));
  const c = responder(lesoes, b.medidas, Number(s.baseline_sum_mm), nadir, b.nao_alvo, !!b.lesao_nova);
  const { rows: [r] } = await db.query(
    `INSERT INTO recist_assessments (tenant_id, series_id, patient_id, exam_date, modality, measurements, sum_mm, nadir_mm, pct_baseline, pct_nadir, non_target, new_lesions, new_lesions_desc, response, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ctx.tenantId, id, s.patient_id, b.data_exame, b.modalidade, JSON.stringify(b.medidas), c.soma, nadir, c.pct_base, c.pct_nadir, b.nao_alvo, !!b.lesao_nova, b.lesao_nova ?? null, c.resposta, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'recist_assessment', entityId: r.id, action: 'reavaliacao', newStatus: c.resposta, diff: { serie: s.code, soma_mm: c.soma, variacao_base_pct: c.pct_base } });
  return ver(db, ctx, id);
}

export async function invalidar(db: Db, ctx: Ctx, avId: string, b: z.infer<typeof invalidarSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.invalidated_at, a.series_id, s.status FROM recist_assessments a JOIN recist_series s ON s.id = a.series_id WHERE a.id = $1 FOR UPDATE OF a`, [avId]);
  if (!a) throw notFound('Reavaliação');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A reavaliação já foi invalidada');
  const { rows: [depois] } = await db.query(
    `SELECT 1 FROM recist_assessments x WHERE x.series_id = $1 AND x.invalidated_at IS NULL AND x.exam_date > (SELECT exam_date FROM recist_assessments WHERE id = $2)`, [a.series_id, avId]);
  if (depois) throw new AppError(409, 'NAO_E_A_ULTIMA', 'Só a última reavaliação válida pode ser invalidada (o nadir das seguintes depende dela)');
  await db.query(`UPDATE recist_assessments SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [avId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'recist_assessment', entityId: avId, action: 'invalidacao', reason: b.motivo });
  return ver(db, ctx, a.series_id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [s] } = await db.query(`SELECT status FROM recist_series WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Série RECIST');
  if (s.status !== 'ativa') throw new AppError(409, 'SERIE_ENCERRADA', 'A série já está encerrada');
  await db.query(`UPDATE recist_series SET status = 'encerrada', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'recist_series', entityId: id, action: 'encerramento', oldStatus: 'ativa', newStatus: 'encerrada', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function ver(db: Db, _ctx: Ctx, id: string) {
  const [s] = await carregar(db, 's.id = $1', [id]);
  if (!s) throw notFound('Série RECIST');
  return s;
}

export async function doPaciente(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, series: await carregar(db, 's.patient_id = $1', [p.id]) };
}

/** Painel: séries ativas com a última resposta; alertas de progressão e reavaliação atrasada (> 90 dias). */
export async function painel(db: Db, ctx: Ctx) {
  const hoje = hojeDe(ctx);
  const ativas = (await carregar(db, `s.status = 'ativa'`, [])).map((s) => {
    const ultimoExame = s.ultima_resposta?.data ?? s.data_base, dias = diasEntre(ultimoExame, hoje);
    const alertas: string[] = [];
    if (s.ultima_resposta?.resposta === 'DP') alertas.push('Progressão: rever a linha de tratamento');
    if (dias > 90) alertas.push(`Sem reavaliação há ${dias} dias`);
    return { ...s, reavaliacoes: undefined, curva: undefined, dias_desde_ultimo_exame: dias, alertas };
  });
  const cont: Record<string, number> = { RC: 0, RP: 0, DE: 0, DP: 0, NA: 0, sem_reavaliacao: 0 };
  for (const s of ativas) cont[s.ultima_resposta?.resposta ?? 'sem_reavaliacao']++;
  return { contagem: { ativas: ativas.length, ...cont, com_alerta: ativas.filter((s) => s.alertas.length).length }, series: ativas };
}

/** Prontuário: as séries ativas com a última e a melhor resposta. */
export async function doProntuario(db: Db, patientId: string) {
  const ss = await carregar(db, `s.patient_id = $1 AND s.status = 'ativa'`, [patientId]);
  if (!ss.length) return null;
  return ss.map((s) => ({ codigo: s.codigo, tratamento: s.tratamento, ultima_resposta: s.ultima_resposta, melhor_resposta: s.melhor_resposta, progressao: s.progressao }));
}
