/**
 * Oncogenética (ADR-115): triagem de risco hereditário de câncer, encaminhamento ao aconselhamento genético, o teste e
 * o aviso de variante patogênica no prontuário.
 *  - Triagem: os cânceres do paciente (tipo e idade ao diagnóstico, mama bilateral), os da família (grau de parentesco
 *    1º a 3º, lado, tipo e idade), ascendência judaica asquenaze e variante patogênica já conhecida na família.
 *  - Critérios (simplificados do NCCN para síndromes de mama/ovário/pâncreas/próstata e de Lynch): o sistema calcula
 *    quais foram atendidos; com ao menos um, o teste está indicado. Sem critério, pode encaminhar com justificativa.
 *  - Fluxo: indicado → encaminhado (serviço e data) → aconselhado (data, quem e o painel pedido) → resultado
 *    (laboratório, genes, classificação; patogênica e provavelmente patogênica pedem o gene e a variante, e quantos
 *    parentes devem ser testados em cascata). Recusa com motivo. Uma avaliação aberta por paciente.
 *  - Resultado patogênico vira alerta no prontuário. Indicadores de 12 meses.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const k = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const CANCERES = { mama: 'Mama', mama_triplo_negativo: 'Mama triplo-negativo', mama_masculina: 'Mama masculina', ovario: 'Ovário (trompa ou peritônio)',
  pancreas: 'Pâncreas', prostata_metastatico: 'Próstata metastática', prostata: 'Próstata', colorretal: 'Colorretal', endometrio: 'Endométrio',
  gastrico: 'Gástrico', outro: 'Outro' } as const;
export const CRITERIOS = {
  mama_ate_50: 'Câncer de mama até 50 anos', triplo_negativo_ate_60: 'Mama triplo-negativo até 60 anos', mama_masculina: 'Câncer de mama masculino',
  ovario: 'Câncer de ovário, trompa ou peritônio', pancreas: 'Câncer de pâncreas', prostata_metastatico: 'Câncer de próstata metastático',
  dois_primarios: 'Dois tumores primários de mama (ou mama e ovário)', asquenaze: 'Ascendência asquenaze com câncer de mama, ovário, pâncreas ou próstata',
  variante_familiar: 'Variante patogênica conhecida na família', familiar_proximo: 'Parente de 1º ou 2º grau com mama até 50, ovário, pâncreas, próstata metastática ou mama masculina',
  familiares_mama: 'Dois ou mais parentes de 1º ou 2º grau com câncer de mama', lynch_pessoal: 'Câncer colorretal ou de endométrio até 50 anos',
  lynch_familiar: 'Três ou mais casos do espectro de Lynch na família (um até 50 anos)',
} as const;
type Criterio = keyof typeof CRITERIOS;
export const RESULTADOS = { patogenica: 'Patogênica', provavelmente_patogenica: 'Provavelmente patogênica', vus: 'Variante de significado incerto', negativa: 'Negativa' } as const;

const pessoal = z.object({ tipo: z.enum(k(CANCERES)), idade: z.number().int().min(0).max(120), bilateral: z.boolean().optional() }).strict();
const familiar = z.object({ parente: z.string().trim().min(2).max(40), grau: z.number().int().min(1).max(3), lado: z.enum(['materno', 'paterno', 'nao_se_aplica']),
  tipo: z.enum(k(CANCERES)), idade: z.number().int().min(0).max(120).optional() }).strict();
export const triagemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  historia_pessoal: z.array(pessoal).max(10).default([]),
  historia_familiar: z.array(familiar).max(40).default([]),
  asquenaze: z.boolean().default(false),
  variante_familiar: z.string().trim().min(2).max(120).optional(),
  observacao: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const encaminharSchema = z.object({ servico: z.string().trim().min(3).max(120), data: dia, justificativa: z.string().trim().min(3).max(500).optional() }).strict();
export const aconselhamentoSchema = z.object({ data: dia, profissional: z.string().trim().min(3).max(120), painel: z.string().trim().min(2).max(300).optional() }).strict();
export const resultadoSchema = z.object({
  data: dia, laboratorio: z.string().trim().min(2).max(120), resultado: z.enum(k(RESULTADOS)),
  gene: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/).optional(), variante: z.string().trim().min(3).max(120).optional(),
  parentes_a_testar: z.number().int().min(0).max(50).optional(),
}).strict();
export const recusaSchema = z.object({ motivo: z.string().trim().min(3).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertas', 'resultado', 'todas']).default('abertas'), busca: z.string().trim().max(40).optional() });

const LYNCH = ['colorretal', 'endometrio', 'gastrico'];
const MAMA = ['mama', 'mama_triplo_negativo', 'mama_masculina'];

/** Critérios atendidos pela história (simplificação dos critérios do NCCN; a decisão final é do aconselhamento). */
export function criterios(b: Pick<z.infer<typeof triagemSchema>, 'historia_pessoal' | 'historia_familiar' | 'asquenaze' | 'variante_familiar'>): Criterio[] {
  const P = b.historia_pessoal, F = b.historia_familiar, out = new Set<Criterio>();
  if (P.some((c) => MAMA.includes(c.tipo) && c.idade <= 50)) out.add('mama_ate_50');
  if (P.some((c) => c.tipo === 'mama_triplo_negativo' && c.idade <= 60)) out.add('triplo_negativo_ate_60');
  if (P.some((c) => c.tipo === 'mama_masculina')) out.add('mama_masculina');
  if (P.some((c) => c.tipo === 'ovario')) out.add('ovario');
  if (P.some((c) => c.tipo === 'pancreas')) out.add('pancreas');
  if (P.some((c) => c.tipo === 'prostata_metastatico')) out.add('prostata_metastatico');
  if (P.filter((c) => MAMA.includes(c.tipo) || c.tipo === 'ovario').length >= 2 || P.some((c) => MAMA.includes(c.tipo) && c.bilateral)) out.add('dois_primarios');
  if (b.asquenaze && P.some((c) => [...MAMA, 'ovario', 'pancreas', 'prostata', 'prostata_metastatico'].includes(c.tipo))) out.add('asquenaze');
  if (b.variante_familiar) out.add('variante_familiar');
  const prox = F.filter((f) => f.grau <= 2);
  if (prox.some((f) => (MAMA.includes(f.tipo) && f.tipo !== 'mama_masculina' && f.idade !== undefined && f.idade <= 50)
    || ['ovario', 'pancreas', 'prostata_metastatico', 'mama_masculina'].includes(f.tipo))) out.add('familiar_proximo');
  if (prox.filter((f) => MAMA.includes(f.tipo)).length >= 2) out.add('familiares_mama');
  if (P.some((c) => ['colorretal', 'endometrio'].includes(c.tipo) && c.idade < 50)) out.add('lynch_pessoal');
  const lynch = [...P.filter((c) => LYNCH.includes(c.tipo)), ...F.filter((f) => LYNCH.includes(f.tipo))];
  if (lynch.length >= 3 && lynch.some((x) => x.idade !== undefined && x.idade <= 50)) out.add('lynch_familiar');
  return [...out];
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `og_${ano}`]);
  return `OG-${ano}-${String(c.value).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- consultar

const G_SQL = `SELECT g.*, p.name AS paciente, p.medical_record FROM genetic_assessments g JOIN patients p ON p.id = g.patient_id`;
function view(g: any) {
  return {
    id: g.id as string, codigo: g.code as string, situacao: g.status as string,
    paciente: { id: g.patient_id as string, nome: g.paciente as string, prontuario: g.medical_record as string },
    historia_pessoal: g.personal_history as z.infer<typeof pessoal>[], historia_familiar: g.family_history as z.infer<typeof familiar>[],
    asquenaze: g.ashkenazi as boolean, variante_familiar: g.familial_variant as string | null,
    criterios: (g.criteria as Criterio[]).map((c) => ({ codigo: c, nome: CRITERIOS[c] })), indicado: (g.criteria as string[]).length > 0,
    observacao: g.notes as string | null, triagem: { em: g.assessed_at as Date, por: g.assessed_by as string },
    encaminhamento: g.referred_on ? { servico: g.referral_service as string, em: g.referred_on as string, justificativa: g.referral_reason as string | null } : null,
    aconselhamento: g.counseled_on ? { em: g.counseled_on as string, profissional: g.counselor as string, painel: g.test_panel as string | null } : null,
    resultado: g.result ? { em: g.result_on as string, laboratorio: g.lab as string, classificacao: g.result as keyof typeof RESULTADOS, gene: g.gene as string | null,
      variante: g.variant as string | null, parentes_a_testar: g.relatives_to_test as number | null } : null,
    recusa: g.decline_reason as string | null,
  };
}
export type Avaliacao = ReturnType<typeof view>;

export async function ver(db: Db, id: string) {
  const { rows: [g] } = await db.query(`${G_SQL} WHERE g.id = $1`, [id]);
  if (!g) throw notFound('Avaliação');
  return view(g);
}

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const sit = q.situacao === 'abertas' ? ['indicado', 'encaminhado', 'aconselhado'] : q.situacao === 'resultado' ? ['resultado']
    : ['indicado', 'nao_indicado', 'encaminhado', 'aconselhado', 'resultado', 'recusado'];
  const { rows } = await db.query(`${G_SQL} WHERE g.status = ANY($1) AND ($2::text IS NULL OR upper(p.medical_record) = upper($2) OR upper(g.code) = upper($2))
    ORDER BY g.assessed_at ${q.situacao === 'abertas' ? 'ASC' : 'DESC'} LIMIT 300`, [sit, q.busca || null]);
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS triagens, count(*) FILTER (WHERE cardinality(criteria) > 0)::int AS indicados,
            count(*) FILTER (WHERE cardinality(criteria) > 0 AND referred_on IS NOT NULL)::int AS indicados_encaminhados,
            count(*) FILTER (WHERE status = 'resultado')::int AS testados,
            count(*) FILTER (WHERE result IN ('patogenica','provavelmente_patogenica'))::int AS patogenicas,
            round(avg(result_on - referred_on) FILTER (WHERE result_on IS NOT NULL))::int AS dias_ate_resultado
       FROM genetic_assessments WHERE assessed_at > now() - interval '12 months'`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return { avaliacoes: rows.map(view), indicadores: { triagens_12m: i.triagens as number, indicados: i.indicados as number, indicados_pct: pct(i.indicados, i.triagens),
    encaminhados_pct: pct(i.indicados_encaminhados, i.indicados), testados: i.testados as number, patogenicas: i.patogenicas as number,
    dias_encaminhamento_resultado: i.dias_ate_resultado as number | null } };
}

/** Variante patogênica do paciente: alerta para o prontuário. */
export async function alertaGenetico(db: Db, patientId: string) {
  const { rows: [g] } = await db.query(`SELECT gene, variant, result FROM genetic_assessments WHERE patient_id = $1 AND result IN ('patogenica','provavelmente_patogenica')
    ORDER BY result_on DESC LIMIT 1`, [patientId]);
  return alertaGeneticoDe(g);
}
/** O alerta a partir da linha (gene, variant, result), para quem já a buscou junto com outras. */
export function alertaGeneticoDe(g: { gene: string; variant: string; result: string } | null | undefined) {
  return g ? { gene: g.gene, variante: g.variant, classificacao: g.result,
    texto: `Variante ${g.result === 'patogenica' ? 'patogênica' : 'provavelmente patogênica'} em ${g.gene} (síndrome hereditária)` } : null;
}

// ---------------------------------------------------------------- registrar

export async function triar(db: Db, ctx: Ctx, b: z.infer<typeof triagemSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!b.historia_pessoal.length && !b.historia_familiar.length && !b.variante_familiar)
    throw new AppError(422, 'SEM_HISTORIA', 'Registre a história pessoal ou familiar de câncer');
  const { rows: [ja] } = await db.query(`SELECT code FROM genetic_assessments WHERE patient_id = $1 AND status IN ('indicado','encaminhado','aconselhado')`, [p.id]);
  if (ja) throw new AppError(409, 'AVALIACAO_ABERTA', `O paciente já tem a avaliação ${ja.code} em andamento`);
  const crit = criterios(b);
  const code = await codigo(db, ctx);
  const { rows: [g] } = await db.query(
    `INSERT INTO genetic_assessments (tenant_id, code, patient_id, personal_history, family_history, ashkenazi, familial_variant, criteria, notes, status, assessed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, code, p.id, JSON.stringify(b.historia_pessoal), JSON.stringify(b.historia_familiar), b.asquenaze, b.variante_familiar ?? null, crit,
     b.observacao ?? null, crit.length ? 'indicado' : 'nao_indicado', ator(ctx)]);
  await audit(db, ctx, { entity: 'genetic_assessment', entityId: g.id, action: 'triagem', newStatus: crit.length ? 'indicado' : 'nao_indicado', diff: { codigo: code, criterios: crit } });
  return ver(db, g.id);
}

async function daAvaliacao(db: Db, id: string) {
  const { rows: [g] } = await db.query(`SELECT * FROM genetic_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Avaliação');
  if (['resultado', 'recusado'].includes(g.status)) throw new AppError(409, 'AVALIACAO_ENCERRADA', 'A avaliação já foi encerrada');
  return g;
}
const naoFutura = (ctx: Ctx, d: string) => { if (d > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro'); };

export async function encaminhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminharSchema>) {
  const g = await daAvaliacao(db, id);
  if (!['indicado', 'nao_indicado'].includes(g.status)) throw new AppError(409, 'JA_ENCAMINHADO', 'A avaliação já foi encaminhada');
  if (g.status === 'nao_indicado') {
    if (!b.justificativa) throw new AppError(422, 'SEM_CRITERIO', 'Sem critério atendido: justifique o encaminhamento');
    const { rows: [ja] } = await db.query(`SELECT code FROM genetic_assessments WHERE patient_id = $1 AND status IN ('indicado','encaminhado','aconselhado')`, [g.patient_id]);
    if (ja) throw new AppError(409, 'AVALIACAO_ABERTA', `O paciente já tem a avaliação ${ja.code} em andamento`);
  }
  naoFutura(ctx, b.data);
  await db.query(`UPDATE genetic_assessments SET status = 'encaminhado', referral_service = $2, referred_on = $3, referral_reason = $4, updated_by = $5, updated_at = now() WHERE id = $1`,
    [id, b.servico, b.data, b.justificativa ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'genetic_assessment', entityId: id, action: 'encaminhamento', oldStatus: g.status, newStatus: 'encaminhado', diff: { servico: b.servico } });
  return ver(db, id);
}

export async function aconselhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aconselhamentoSchema>) {
  const g = await daAvaliacao(db, id);
  if (g.status !== 'encaminhado') throw new AppError(409, 'FORA_DE_ORDEM', 'O aconselhamento vem depois do encaminhamento');
  naoFutura(ctx, b.data);
  if (b.data < g.referred_on) throw new AppError(422, 'ANTES_DO_ENCAMINHAMENTO', 'O aconselhamento é anterior ao encaminhamento');
  await db.query(`UPDATE genetic_assessments SET status = 'aconselhado', counseled_on = $2, counselor = $3, test_panel = $4, updated_by = $5, updated_at = now() WHERE id = $1`,
    [id, b.data, b.profissional, b.painel ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'genetic_assessment', entityId: id, action: 'aconselhamento', oldStatus: 'encaminhado', newStatus: 'aconselhado', diff: { painel: b.painel ?? null } });
  return ver(db, id);
}

export async function registrarResultado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resultadoSchema>) {
  const g = await daAvaliacao(db, id);
  if (g.status !== 'aconselhado') throw new AppError(409, 'FORA_DE_ORDEM', 'O resultado vem depois do aconselhamento (pré-teste)');
  naoFutura(ctx, b.data);
  if (b.data < g.counseled_on) throw new AppError(422, 'ANTES_DO_ACONSELHAMENTO', 'O resultado é anterior ao aconselhamento');
  const pat = ['patogenica', 'provavelmente_patogenica'].includes(b.resultado);
  if (pat && (!b.gene || !b.variante)) throw new AppError(422, 'SEM_VARIANTE', 'Variante patogênica pede o gene e a variante');
  if (pat && b.parentes_a_testar === undefined) throw new AppError(422, 'CASCATA', 'Informe quantos parentes devem ser testados em cascata');
  await db.query(`UPDATE genetic_assessments SET status = 'resultado', result_on = $2, lab = $3, result = $4, gene = $5, variant = $6, relatives_to_test = $7,
      updated_by = $8, updated_at = now() WHERE id = $1`,
    [id, b.data, b.laboratorio, b.resultado, b.gene ?? null, b.variante ?? null, b.parentes_a_testar ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'genetic_assessment', entityId: id, action: 'resultado', oldStatus: 'aconselhado', newStatus: 'resultado', diff: { resultado: b.resultado, gene: b.gene ?? null } });
  return ver(db, id);
}

export async function recusar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof recusaSchema>) {
  const g = await daAvaliacao(db, id);
  if (g.status === 'nao_indicado') throw new AppError(409, 'NAO_INDICADO', 'A avaliação não indicou o teste');
  await db.query(`UPDATE genetic_assessments SET status = 'recusado', decline_reason = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'genetic_assessment', entityId: id, action: 'recusa', oldStatus: g.status, newStatus: 'recusado', reason: b.motivo });
  return ver(db, id);
}
