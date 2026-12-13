/**
 * Biomarcadores tumorais (ADR-124).
 *  - Catálogo com o tipo de resultado: percentual (RE, RP, Ki-67, PD-L1 TPS), escore (PD-L1 CPS, TMB), HER2 (IHQ 0 a
 *    3+ e ISH), mutação/fusão (detectada, não detectada, inconclusiva, com a variante) e categórico (MSI, MMR).
 *  - Interpretação: RE/RP positivo a partir de 1% (1 a 10% = baixo); HER2 positivo com 3+ ou 2+ com ISH amplificado,
 *    HER2-low com 1+ ou 2+ sem amplificação, 2+ sem ISH = inconclusivo; PD-L1 TPS ≥ 50% alto, ≥ 1% positivo; CPS ≥ 10
 *    alto, ≥ 1 positivo; TMB ≥ 10 mut/Mb alto; MSI-H e dMMR positivos.
 *  - Origem: laudo de anatomia patológica do hospital (AP-...) do mesmo paciente, ou laboratório externo.
 *  - Terapias-alvo elegíveis e contraindicações pelos vigentes (o último válido de cada biomarcador). A prescrição de QT
 *    avisa quando o protocolo tem anti-HER2 sem HER2 positivo/low ou anti-EGFR com KRAS/NRAS mutado.
 *  - O registro não muda; o errado é invalidado com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
type Tipo = 'percentual' | 'escore' | 'her2' | 'mutacao' | 'categorico';
export const CATALOGO: Record<string, { nome: string; tipo: Tipo; categorias?: [string, string, 'positivo' | 'negativo'][] }> = {
  re: { nome: 'Receptor de estrogênio (RE)', tipo: 'percentual' }, rp: { nome: 'Receptor de progesterona (RP)', tipo: 'percentual' },
  her2: { nome: 'HER2', tipo: 'her2' }, ki67: { nome: 'Ki-67', tipo: 'percentual' },
  pdl1_tps: { nome: 'PD-L1 (TPS)', tipo: 'percentual' }, pdl1_cps: { nome: 'PD-L1 (CPS)', tipo: 'escore' }, tmb: { nome: 'Carga mutacional (TMB, mut/Mb)', tipo: 'escore' },
  egfr: { nome: 'EGFR', tipo: 'mutacao' }, alk: { nome: 'ALK (rearranjo)', tipo: 'mutacao' }, ros1: { nome: 'ROS1 (rearranjo)', tipo: 'mutacao' },
  braf: { nome: 'BRAF', tipo: 'mutacao' }, kras: { nome: 'KRAS', tipo: 'mutacao' }, nras: { nome: 'NRAS', tipo: 'mutacao' },
  ntrk: { nome: 'NTRK (fusão)', tipo: 'mutacao' }, brca: { nome: 'BRCA1/2 somático', tipo: 'mutacao' }, pik3ca: { nome: 'PIK3CA', tipo: 'mutacao' },
  msi: { nome: 'Instabilidade de microssatélites (MSI)', tipo: 'categorico', categorias: [['msi_h', 'MSI-H (alta)', 'positivo'], ['mss', 'MSS (estável)', 'negativo'], ['msi_l', 'MSI-L (baixa)', 'negativo']] },
  mmr: { nome: 'Proteínas de reparo (MMR)', tipo: 'categorico', categorias: [['dmmr', 'dMMR (deficiente)', 'positivo'], ['pmmr', 'pMMR (proficiente)', 'negativo']] },
};
export const METODOS = { ihq: 'Imuno-histoquímica', ish: 'Hibridização in situ (FISH/SISH)', pcr: 'PCR', ngs: 'Sequenciamento (NGS)', outro: 'Outro' } as const;

const resultado = z.object({
  percentual: z.number().min(0).max(100).optional(), escore: z.number().min(0).max(1000).optional(),
  ihq: z.enum(['0', '1+', '2+', '3+']).optional(), ish: z.enum(['amplificado', 'nao_amplificado']).optional(),
  achado: z.enum(['detectada', 'nao_detectada', 'inconclusivo']).optional(), variante: z.string().trim().min(2).max(60).optional(),
  categoria: z.string().trim().max(20).optional(),
}).strict();
export const registroSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  biomarcador: z.string().trim().max(20),
  metodo: z.enum(Object.keys(METODOS) as [keyof typeof METODOS]),
  data_amostra: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sitio: z.string().trim().min(2).max(80),
  amostra: z.enum(['primario', 'metastase', 'biopsia_liquida']),
  laudo_ap: z.string().trim().min(3).max(40).optional(),
  laboratorio: z.string().trim().min(2).max(120).optional(),
  resultado,
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const invalidarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

/** Status e interpretação de um resultado. */
export function interpretar(bio: string, r: z.infer<typeof resultado>): { status: 'positivo' | 'negativo' | 'inconclusivo'; texto: string } {
  const c = CATALOGO[bio];
  if (!c) throw new AppError(422, 'BIOMARCADOR_INVALIDO', `Biomarcador desconhecido: use ${Object.keys(CATALOGO).join(', ')}`);
  const exige = (ok: boolean, msg: string) => { if (!ok) throw new AppError(422, 'RESULTADO_INVALIDO', `${c.nome}: ${msg}`); };
  const pct = (v: number) => `${String(v).replace('.', ',')}%`;
  switch (c.tipo) {
    case 'percentual': {
      exige(r.percentual !== undefined, 'informe o percentual');
      const v = r.percentual!;
      if (bio === 're' || bio === 'rp') return v >= 1 ? { status: 'positivo', texto: `Positivo (${pct(v)})${v <= 10 ? ', baixo' : ''}` } : { status: 'negativo', texto: `Negativo (${pct(v)})` };
      if (bio === 'pdl1_tps') return v >= 50 ? { status: 'positivo', texto: `Alto (TPS ${pct(v)})` } : v >= 1 ? { status: 'positivo', texto: `Positivo (TPS ${pct(v)})` } : { status: 'negativo', texto: `Negativo (TPS ${pct(v)})` };
      return { status: v >= 20 ? 'positivo' : 'negativo', texto: `Ki-67 ${pct(v)} (${v >= 20 ? 'alto' : 'baixo'})` };
    }
    case 'escore': {
      exige(r.escore !== undefined, 'informe o escore');
      const v = r.escore!;
      if (bio === 'tmb') return v >= 10 ? { status: 'positivo', texto: `TMB alto (${v} mut/Mb)` } : { status: 'negativo', texto: `TMB baixo (${v} mut/Mb)` };
      return v >= 10 ? { status: 'positivo', texto: `Alto (CPS ${v})` } : v >= 1 ? { status: 'positivo', texto: `Positivo (CPS ${v})` } : { status: 'negativo', texto: `Negativo (CPS ${v})` };
    }
    case 'her2': {
      exige(!!r.ihq || !!r.ish, 'informe a imuno-histoquímica (0 a 3+) e/ou a ISH');
      if (r.ish === 'amplificado' || r.ihq === '3+') return { status: 'positivo', texto: `HER2 positivo (${r.ihq ? `IHQ ${r.ihq}` : ''}${r.ihq && r.ish ? ', ' : ''}${r.ish ? `ISH ${r.ish.replace('_', ' ')}` : ''})` };
      if (r.ihq === '2+' && !r.ish) return { status: 'inconclusivo', texto: 'HER2 2+ (equívoco): fazer ISH' };
      if (r.ihq === '1+' || r.ihq === '2+') return { status: 'negativo', texto: `HER2-low (IHQ ${r.ihq}${r.ish ? ', ISH não amplificado' : ''})` };
      return { status: 'negativo', texto: `HER2 negativo (${r.ihq ? `IHQ ${r.ihq}` : 'ISH não amplificado'})` };
    }
    case 'mutacao': {
      exige(!!r.achado, 'informe se a alteração foi detectada');
      if (r.achado === 'inconclusivo') return { status: 'inconclusivo', texto: 'Inconclusivo' };
      if (r.achado === 'nao_detectada') return { status: 'negativo', texto: 'Não detectada (selvagem)' };
      return { status: 'positivo', texto: `Detectada${r.variante ? ` (${r.variante})` : ''}` };
    }
    case 'categorico': {
      const cat = c.categorias!.find(([k]) => k === r.categoria);
      exige(!!cat, `use ${c.categorias!.map(([k]) => k).join(', ')}`);
      return { status: cat![2], texto: cat![1] };
    }
  }
}

type Vigente = { biomarcador: string; status: string; interpretacao: string; resultado: any };
/** Terapias-alvo elegíveis e contraindicações pelos biomarcadores vigentes. */
export function alvos(v: Vigente[]) {
  const de = (b: string) => v.find((x) => x.biomarcador === b);
  const pos = (b: string) => de(b)?.status === 'positivo';
  const elegiveis: { terapia: string; motivo: string }[] = [], contraindicadas: { terapia: string; motivo: string }[] = [];
  if (pos('re') || pos('rp')) elegiveis.push({ terapia: 'Hormonioterapia', motivo: 'Receptor hormonal positivo' });
  if (pos('her2')) elegiveis.push({ terapia: 'Anti-HER2 (trastuzumabe, pertuzumabe, T-DM1)', motivo: 'HER2 positivo' });
  else if (de('her2')?.interpretacao.startsWith('HER2-low')) elegiveis.push({ terapia: 'Trastuzumabe deruxtecana', motivo: 'HER2-low' });
  if (pos('egfr')) elegiveis.push({ terapia: 'Inibidor de EGFR (osimertinibe)', motivo: `EGFR ${de('egfr')!.interpretacao.toLowerCase()}` });
  if (pos('alk')) elegiveis.push({ terapia: 'Inibidor de ALK (alectinibe, lorlatinibe)', motivo: 'Rearranjo de ALK' });
  if (pos('ros1')) elegiveis.push({ terapia: 'Inibidor de ROS1 (crizotinibe, entrectinibe)', motivo: 'Rearranjo de ROS1' });
  if (pos('braf') && /V600/i.test(de('braf')!.resultado?.variante ?? '')) elegiveis.push({ terapia: 'Inibidor de BRAF + MEK', motivo: 'BRAF V600' });
  if (pos('kras') && /G12C/i.test(de('kras')!.resultado?.variante ?? '')) elegiveis.push({ terapia: 'Inibidor de KRAS G12C (sotorasibe, adagrasibe)', motivo: 'KRAS G12C' });
  if (pos('ntrk')) elegiveis.push({ terapia: 'Inibidor de TRK (larotrectinibe, entrectinibe)', motivo: 'Fusão de NTRK' });
  if (pos('brca')) elegiveis.push({ terapia: 'Inibidor de PARP (olaparibe)', motivo: 'BRCA mutado' });
  if (pos('pik3ca') && (pos('re') || pos('rp'))) elegiveis.push({ terapia: 'Inibidor de PI3K (alpelisibe)', motivo: 'PIK3CA mutado com receptor hormonal positivo' });
  if (pos('msi') || pos('mmr')) elegiveis.push({ terapia: 'Imunoterapia (pembrolizumabe)', motivo: pos('msi') ? 'MSI-H' : 'dMMR' });
  else if (pos('tmb')) elegiveis.push({ terapia: 'Imunoterapia (pembrolizumabe)', motivo: 'TMB alto' });
  if (de('pdl1_tps')?.interpretacao.startsWith('Alto')) elegiveis.push({ terapia: 'Imunoterapia em monoterapia (pembrolizumabe)', motivo: 'PD-L1 TPS ≥ 50%' });
  if (pos('kras') || pos('nras')) contraindicadas.push({ terapia: 'Anti-EGFR (cetuximabe, panitumumabe)', motivo: `${pos('kras') ? 'KRAS' : 'NRAS'} mutado` });
  return { elegiveis, contraindicadas };
}

const B_SQL = `SELECT b.*, a.code AS ap_code FROM tumor_biomarkers b LEFT JOIN pathology_exams a ON a.id = b.pathology_exam_id`;
const view = (b: any) => ({
  id: b.id as string, biomarcador: b.biomarker as string, nome: CATALOGO[b.biomarker]?.nome ?? b.biomarker, metodo: b.method as string,
  data_amostra: b.sample_date as string, sitio: b.tumor_site as string, amostra: b.sample_kind as string,
  origem: b.ap_code ? `Laudo ${b.ap_code}` : b.external_lab as string, resultado: b.result, status: b.status as string, interpretacao: b.interpretation as string,
  observacao: b.notes as string | null, registrado: { em: b.recorded_at as Date, por: b.recorded_by as string },
  invalidacao: b.invalidated_at ? { em: b.invalidated_at as Date, por: b.invalidated_by as string, motivo: b.invalidate_reason as string } : null,
});

/** Vigentes: o último válido de cada biomarcador, pela data da amostra. */
async function vigentesDe(db: Db, patientId: string) {
  const { rows } = await db.query(`SELECT DISTINCT ON (b.biomarker) b.*, a.code AS ap_code FROM tumor_biomarkers b LEFT JOIN pathology_exams a ON a.id = b.pathology_exam_id
     WHERE b.patient_id = $1 AND b.invalidated_at IS NULL ORDER BY b.biomarker, b.sample_date DESC, b.recorded_at DESC`, [patientId]);
  return rows.map(view);
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof registroSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!!b.laudo_ap === !!b.laboratorio) throw new AppError(422, 'ORIGEM_INVALIDA', 'Informe a origem: o laudo de anatomia patológica do hospital ou o laboratório externo (um dos dois)');
  if (b.data_amostra > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da amostra não pode ser futura');
  let apId: string | null = null;
  if (b.laudo_ap) {
    const { rows: [ap] } = await db.query(`SELECT id, patient_id, status FROM pathology_exams WHERE code = upper($1)`, [b.laudo_ap]);
    if (!ap) throw new AppError(404, 'LAUDO_NAO_ENCONTRADO', `Laudo ${b.laudo_ap} não encontrado`);
    if (ap.patient_id !== p.id) throw new AppError(422, 'LAUDO_DE_OUTRO_PACIENTE', 'O laudo é de outro paciente');
    if (!['laudado', 'comunicado'].includes(ap.status)) throw new AppError(422, 'LAUDO_PENDENTE', `O exame ${b.laudo_ap} ainda não foi laudado`);
    apId = ap.id;
  }
  const it = interpretar(b.biomarcador, b.resultado);
  const { rows: [r] } = await db.query(
    `INSERT INTO tumor_biomarkers (tenant_id, patient_id, biomarker, method, sample_date, tumor_site, sample_kind, pathology_exam_id, external_lab, result, status, interpretation, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, p.id, b.biomarcador, b.metodo, b.data_amostra, b.sitio, b.amostra, apId, b.laboratorio ?? null, JSON.stringify(b.resultado), it.status, it.texto, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'tumor_biomarker', entityId: r.id, action: 'registro', newStatus: it.status, diff: { biomarcador: b.biomarcador, interpretacao: it.texto } });
  const { rows: [x] } = await db.query(`${B_SQL} WHERE b.id = $1`, [r.id]);
  return view(x);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof invalidarSchema>) {
  const { rows: [x] } = await db.query(`SELECT invalidated_at FROM tumor_biomarkers WHERE id = $1 FOR UPDATE`, [id]);
  if (!x) throw notFound('Biomarcador');
  if (x.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O registro já foi invalidado');
  await db.query(`UPDATE tumor_biomarkers SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'tumor_biomarker', entityId: id, action: 'invalidacao', reason: b.motivo });
  const { rows: [r] } = await db.query(`${B_SQL} WHERE b.id = $1`, [id]);
  return view(r);
}

export async function doPaciente(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const vigentes = await vigentesDe(db, p.id);
  const { rows } = await db.query(`${B_SQL} WHERE b.patient_id = $1 ORDER BY b.sample_date DESC, b.recorded_at DESC LIMIT 200`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, vigentes, alvos: alvos(vigentes), historico: rows.map(view) };
}

export async function listar(db: Db, _ctx: Ctx) {
  const { rows } = await db.query(`SELECT b.*, a.code AS ap_code, p.name AS paciente, p.medical_record FROM tumor_biomarkers b JOIN patients p ON p.id = b.patient_id
     LEFT JOIN pathology_exams a ON a.id = b.pathology_exam_id WHERE b.recorded_at > now() - interval '30 days' ORDER BY b.recorded_at DESC LIMIT 300`);
  const { rows: ind } = await db.query(
    `SELECT biomarker, count(*)::int AS n, count(*) FILTER (WHERE status = 'positivo')::int AS positivos, count(*) FILTER (WHERE status = 'inconclusivo')::int AS inconclusivos
       FROM tumor_biomarkers WHERE invalidated_at IS NULL AND recorded_at > now() - interval '12 months' GROUP BY biomarker ORDER BY 2 DESC`);
  return {
    recentes: rows.map((b: any) => ({ ...view(b), paciente: { nome: b.paciente as string, prontuario: b.medical_record as string } })),
    por_biomarcador_12m: ind.map((i: any) => ({ biomarcador: i.biomarker, nome: CATALOGO[i.biomarker]?.nome ?? i.biomarker, testes: i.n, positivos: i.positivos,
      inconclusivos: i.inconclusivos, positividade_pct: i.n ? Math.round((100 * i.positivos) / i.n) : null })),
  };
}

/** Resumo para o prontuário: os vigentes (só biomarcador e interpretação) e as terapias-alvo. */
export async function doProntuario(db: Db, patientId: string) {
  const v = await vigentesDe(db, patientId);
  if (!v.length) return null;
  return { vigentes: v.map((x) => ({ biomarcador: x.biomarcador, nome: x.nome, interpretacao: x.interpretacao, data: x.data_amostra })), ...alvos(v) };
}

/** Alertas da prescrição de QT: anti-HER2 sem HER2 positivo/low; anti-EGFR com KRAS/NRAS mutado. */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const antiHer2 = drogas.filter((d) => /trastuzumab|pertuzumab/i.test(d)), antiEgfr = drogas.filter((d) => /cetuximab|panitumumab/i.test(d));
  if (!antiHer2.length && !antiEgfr.length) return [];
  const v = await vigentesDe(db, patientId), de = (b: string) => v.find((x) => x.biomarcador === b);
  const out: string[] = [];
  const her2 = de('her2');
  if (antiHer2.length && !(her2?.status === 'positivo' || her2?.interpretacao.startsWith('HER2-low')))
    out.push(`${antiHer2.join(', ')}: ${her2 ? `HER2 registrado como "${her2.interpretacao}"` : 'sem HER2 registrado'} (aba Biomarcadores)`);
  const ras = [de('kras'), de('nras')].filter((x) => x?.status === 'positivo');
  if (antiEgfr.length && ras.length) out.unshift(`CONTRAINDICAÇÃO: ${antiEgfr.join(', ')} com ${ras.map((x) => `${x!.nome} ${x!.interpretacao.toLowerCase()}`).join(' e ')}`);
  return out;
}
