/**
 * Acompanhamento de linfedema após o tratamento do câncer de mama (ADR-128).
 *  - Caso por membro superior em risco (lado, cirurgia, esvaziamento axilar, radioterapia, fatores de risco).
 *  - Perimetria: circunferência do braço tratado e do outro no punho e a 10, 20, 30 e 40 cm dele. Volume de cada
 *    braço pela soma de troncos de cone (V = h·(C1² + C1·C2 + C2²) / 12π), diferença entre os braços e mudança
 *    relativa de volume (RVC) desde a primeira medida: (A2·U1)/(U2·A1) − 1.
 *  - Classificação pela RVC (ou pela diferença, na primeira medida): < 5% sem linfedema; 5 a 10% subclínico; ≥ 10%
 *    linfedema. Estágio ISL (0 a III) e sintomas pelo profissional.
 *  - Alertas: linfedema sem encaminhamento à fisioterapia; sem perimetria há mais de 90 dias.
 *  - A medida não muda; a última válida pode ser invalidada com motivo.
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
export const CIRURGIAS = { mastectomia: 'Mastectomia', setorectomia: 'Setorectomia', linfadenectomia_axilar: 'Linfadenectomia axilar',
  linfonodo_sentinela: 'Biópsia de linfonodo sentinela', outra: 'Outra' } as const;
export const SINTOMAS = { peso: 'Sensação de peso', aperto: 'Aperto (roupas, anéis)', edema_cacifo: 'Edema com cacifo', dor: 'Dor',
  reducao_mobilidade: 'Redução da mobilidade', infeccao: 'Infecção (erisipela/celulite)' } as const;
export const CLASSES = { sem_linfedema: 'Sem linfedema', subclinico: 'Subclínico', linfedema: 'Linfedema' } as const;
export const MOTIVOS_FIM = { alta: 'Alta', obito: 'Óbito', perda_seguimento: 'Perda de seguimento', transferencia: 'Transferência' } as const;
export const PONTOS = ['Punho', '10 cm', '20 cm', '30 cm', '40 cm'] as const;

const perimetria = z.array(z.number().min(8).max(90)).length(5);
export const casoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  lado: z.enum(['direito', 'esquerdo']),
  cirurgia: z.enum(Object.keys(CIRURGIAS) as [keyof typeof CIRURGIAS]),
  data_cirurgia: data,
  esvaziamento_axilar: z.boolean(),
  radioterapia: z.boolean(),
  fatores_risco: z.array(z.enum(['obesidade', 'quimioterapia_taxano', 'infeccao_previa', 'seroma', 'imc_alto_no_diagnostico'])).max(5).default([]),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const medidaSchema = z.object({
  profissional_id: z.string().uuid(),
  data: data,
  tratado_cm: perimetria,
  outro_cm: perimetria,
  isl: z.enum(['0', 'I', 'II', 'III']).optional(),
  sintomas: z.array(z.enum(Object.keys(SINTOMAS) as [keyof typeof SINTOMAS])).max(6).default([]),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const encaminharSchema = z.object({ destino: z.string().trim().min(3).max(200) }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(MOTIVOS_FIM) as [keyof typeof MOTIVOS_FIM]) }).strict();
export const invalidarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Volume (mL) pela soma de troncos de cone de 10 cm. */
export function volume(c: number[]) {
  let v = 0;
  for (let i = 0; i < c.length - 1; i++) v += (10 * (c[i] ** 2 + c[i] * c[i + 1] + c[i + 1] ** 2)) / (12 * Math.PI);
  return r1(v);
}
export function classificar(pct: number): keyof typeof CLASSES { return pct >= 10 ? 'linfedema' : pct >= 5 ? 'subclinico' : 'sem_linfedema'; }

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `linfedema_${ano}`]);
  return `LNF-${ano}-${String(c.value).padStart(6, '0')}`;
}

const mView = (m: any) => ({
  id: m.id as string, data: m.measured_on as string, profissional: m.profissional as string,
  tratado_cm: (m.affected_cm as string[]).map(Number), outro_cm: (m.contralateral_cm as string[]).map(Number),
  volume_tratado_ml: Number(m.affected_ml), volume_outro_ml: Number(m.contralateral_ml), diferenca_pct: Number(m.diff_pct),
  rvc_pct: m.rvc_pct === null ? null : Number(m.rvc_pct), classificacao: m.classification as keyof typeof CLASSES,
  classificacao_nome: CLASSES[m.classification as keyof typeof CLASSES], isl: m.isl_stage as string | null, sintomas: m.symptoms as string[],
  observacao: m.notes as string | null, registrada: { em: m.recorded_at as Date, por: m.recorded_by as string },
  invalidacao: m.invalidated_at ? { em: m.invalidated_at as Date, por: m.invalidated_by as string, motivo: m.invalidate_reason as string } : null,
});
const casoView = (c: any, ms: ReturnType<typeof mView>[], hoje: string) => {
  const validas = ms.filter((m) => !m.invalidacao), ultima = validas.at(-1) ?? null;
  const alertas: string[] = [];
  if (c.status === 'ativo') {
    if (ultima?.classificacao === 'linfedema' && !c.referred_at) alertas.push('Linfedema sem encaminhamento à fisioterapia');
    if (ultima?.classificacao === 'subclinico') alertas.push('Subclínico: orientar e reavaliar em até 3 meses');
    const desde = ultima?.data ?? null;
    if (desde && diasEntre(desde, hoje) > 90) alertas.push(`Sem perimetria há ${diasEntre(desde, hoje)} dias`);
    if (!desde) alertas.push('Sem perimetria de base');
  }
  return {
    id: c.id as string, codigo: c.code as string, paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    lado: c.side as string, cirurgia: c.surgery as string, cirurgia_nome: CIRURGIAS[c.surgery as keyof typeof CIRURGIAS], data_cirurgia: c.surgery_date as string,
    esvaziamento_axilar: c.axillary_dissection as boolean, radioterapia: c.radiotherapy as boolean, fatores_risco: c.risk_factors as string[], observacao: c.notes as string | null,
    status: c.status as string, aberto: { em: c.opened_at as Date, por: c.opened_by as string },
    encaminhamento: c.referred_at ? { em: c.referred_at as Date, por: c.referred_by as string, destino: c.referred_to as string } : null,
    encerramento: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, motivo: c.close_reason as string } : null,
    ultima: ultima ? { data: ultima.data, classificacao: ultima.classificacao, classificacao_nome: ultima.classificacao_nome, diferenca_pct: ultima.diferenca_pct, rvc_pct: ultima.rvc_pct, isl: ultima.isl } : null,
    alertas, medidas: ms,
  };
};
const C_SQL = `SELECT c.*, p.name AS paciente, p.medical_record FROM lymphedema_cases c JOIN patients p ON p.id = c.patient_id`;
async function carregar(db: Db, ctx: Ctx, where: string, params: unknown[]) {
  const { rows } = await db.query(
    `SELECT x.*, (SELECT coalesce(json_agg(m ORDER BY m.measured_on, m.recorded_at), '[]') FROM (SELECT lm.*, pr.name AS profissional FROM lymphedema_measurements lm
        JOIN professionals pr ON pr.id = lm.professional_id WHERE lm.case_id = x.id) m) AS ms
       FROM (${C_SQL} WHERE ${where} ORDER BY c.opened_at DESC LIMIT 300) x ORDER BY x.opened_at DESC`, params);
  const hoje = hojeDe(ctx);
  return rows.map((c: any) => casoView(c, (c.ms as any[]).map(mView), hoje));
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const [c] = await carregar(db, ctx, 'c.id = $1', [id]);
  if (!c) throw notFound('Caso de linfedema');
  return c;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof casoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data_cirurgia > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da cirurgia não pode ser futura');
  const { rows: [ja] } = await db.query(`SELECT code FROM lymphedema_cases WHERE patient_id = $1 AND side = $2 AND status = 'ativo'`, [p.id, b.lado]);
  if (ja) throw new AppError(409, 'CASO_ATIVO', `Já há o caso ${ja.code} ativo para o braço ${b.lado}`);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO lymphedema_cases (tenant_id, code, patient_id, side, surgery, surgery_date, axillary_dissection, radiotherapy, risk_factors, notes, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.lado, b.cirurgia, b.data_cirurgia, b.esvaziamento_axilar, b.radioterapia, b.fatores_risco, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'lymphedema_case', entityId: r.id, action: 'abertura', newStatus: 'ativo', diff: { codigo: cod, lado: b.lado, cirurgia: b.cirurgia } });
  return ver(db, ctx, r.id);
}

export async function medir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof medidaSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, patient_id, code FROM lymphedema_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de linfedema');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso está encerrado');
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['medico', 'enfermeiro', 'fisioterapeuta'].includes(pr.kind))
    throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A perimetria é feita por médico, enfermeiro ou fisioterapeuta ativo');
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da medida não pode ser futura');
  const { rows: ant } = await db.query(
    `SELECT measured_on, affected_ml, contralateral_ml FROM lymphedema_measurements WHERE case_id = $1 AND invalidated_at IS NULL ORDER BY measured_on, recorded_at`, [id]);
  if (ant.length && b.data <= ant.at(-1).measured_on) throw new AppError(422, 'DATA_INVALIDA', `Já há perimetria em ${ant.at(-1).measured_on}: registre em ordem`);
  const va = volume(b.tratado_cm), vc = volume(b.outro_cm);
  const diff = r1((100 * (va - vc)) / vc);
  const base = ant[0];
  const rvc = base ? r1(100 * ((va * Number(base.contralateral_ml)) / (vc * Number(base.affected_ml)) - 1)) : null;
  const classe = classificar(rvc ?? diff);
  const { rows: [r] } = await db.query(
    `INSERT INTO lymphedema_measurements (tenant_id, case_id, patient_id, professional_id, measured_on, affected_cm, contralateral_cm, affected_ml, contralateral_ml,
       diff_pct, rvc_pct, classification, isl_stage, symptoms, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ctx.tenantId, id, c.patient_id, b.profissional_id, b.data, b.tratado_cm, b.outro_cm, va, vc, diff, rvc, classe, b.isl ?? null, b.sintomas, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'lymphedema_measurement', entityId: r.id, action: 'perimetria', newStatus: classe, diff: { caso: c.code, diferenca_pct: diff, rvc_pct: rvc } });
  return ver(db, ctx, id);
}

export async function invalidar(db: Db, ctx: Ctx, medidaId: string, b: z.infer<typeof invalidarSchema>) {
  const { rows: [m] } = await db.query(`SELECT case_id, measured_on, invalidated_at FROM lymphedema_measurements WHERE id = $1 FOR UPDATE`, [medidaId]);
  if (!m) throw notFound('Perimetria');
  if (m.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A perimetria já foi invalidada');
  const { rows: [depois] } = await db.query(`SELECT 1 FROM lymphedema_measurements WHERE case_id = $1 AND invalidated_at IS NULL AND measured_on > $2`, [m.case_id, m.measured_on]);
  if (depois) throw new AppError(409, 'NAO_E_A_ULTIMA', 'Só a última perimetria válida pode ser invalidada (as seguintes dependem da base)');
  await db.query(`UPDATE lymphedema_measurements SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [medidaId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'lymphedema_measurement', entityId: medidaId, action: 'invalidacao', reason: b.motivo });
  return ver(db, ctx, m.case_id);
}

export async function encaminhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminharSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, referred_at FROM lymphedema_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de linfedema');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso está encerrado');
  if (c.referred_at) throw new AppError(409, 'JA_ENCAMINHADO', 'O caso já foi encaminhado à fisioterapia');
  await db.query(`UPDATE lymphedema_cases SET referred_at = now(), referred_by = $2, referred_to = $3 WHERE id = $1`, [id, ator(ctx), b.destino]);
  await audit(db, ctx, { entity: 'lymphedema_case', entityId: id, action: 'encaminhamento', diff: { destino: b.destino } });
  return ver(db, ctx, id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM lymphedema_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de linfedema');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso já está encerrado');
  await db.query(`UPDATE lymphedema_cases SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'lymphedema_case', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, casos: await carregar(db, ctx, 'c.patient_id = $1', [p.id]) };
}

/** Painel: casos ativos com a última classificação e os alertas. */
export async function painel(db: Db, ctx: Ctx) {
  const casos = (await carregar(db, ctx, `c.status = 'ativo'`, [])).map((c) => ({ ...c, medidas: undefined }));
  const cont = { ativos: casos.length, sem_linfedema: 0, subclinico: 0, linfedema: 0, sem_medida: 0, com_alerta: casos.filter((c) => c.alertas.length).length };
  for (const c of casos) cont[c.ultima?.classificacao ?? 'sem_medida']++;
  return { contagem: cont, casos };
}

/** Prontuário: casos ativos com linfedema ou subclínico. */
export async function doProntuario(db: Db, ctx: Ctx, patientId: string) {
  const cs = (await carregar(db, ctx, `c.patient_id = $1 AND c.status = 'ativo'`, [patientId])).filter((c) => c.ultima && c.ultima.classificacao !== 'sem_linfedema');
  return cs.length ? cs.map((c) => ({ codigo: c.codigo, lado: c.lado, classificacao: c.ultima!.classificacao_nome, diferenca_pct: c.ultima!.diferenca_pct, encaminhado: !!c.encaminhamento })) : null;
}
