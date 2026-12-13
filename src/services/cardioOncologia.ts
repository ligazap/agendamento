/**
 * Cardio-oncologia: vigilância da FEVE com antraciclina e anti-HER2 (ADR-129).
 *  - Caso por paciente: agentes cardiotóxicos, risco basal (HFA-ICOS) e intervalo entre os ecocardiogramas.
 *  - O primeiro exame válido é a base. Nos seguintes: queda em pontos desde a base; alerta com queda ≥ 10 pontos ou
 *    FEVE < 50%; disfunção com as duas, FEVE < 40% ou sintomas de insuficiência cardíaca.
 *  - Alerta ou disfunção num caso com anti-HER2 suspende o anti-HER2: a prescrição de QT com trastuzumabe ou
 *    pertuzumabe é bloqueada até o médico liberar (com motivo).
 *  - Alertas: sem exame de base, FEVE de base < 50%, exame atrasado, disfunção, anti-HER2 suspenso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const somaDias = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const br = (d: string) => d.split('-').reverse().join('/');
const num = (v: number) => String(v).replace('.', ',');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const AGENTES = { antraciclina: 'Antraciclina', anti_her2: 'Anti-HER2', outro: 'Outro cardiotóxico' } as const;
export const RISCOS = { baixo: 'Baixo', moderado: 'Moderado', alto: 'Alto', muito_alto: 'Muito alto' } as const;
export const METODOS = { eco: 'Ecocardiograma', eco_3d: 'Ecocardiograma 3D', rm: 'Ressonância cardíaca', ventriculografia: 'Ventriculografia (MUGA)' } as const;
export const CLASSES = { base: 'Base', normal: 'Normal', alerta: 'Alerta', disfuncao: 'Disfunção' } as const;
export const MOTIVOS_FIM = { fim_tratamento: 'Fim do tratamento', alta: 'Alta', obito: 'Óbito', transferencia: 'Transferência' } as const;
export const ANTRACICLINA = /doxorrubicin|epirrubicin|daunorrubicin|idarrubicin|antraciclin/i;
export const ANTI_HER2 = /trastuzumab|pertuzumab|t-dm1/i;

export const casoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  agentes: z.array(z.enum(Object.keys(AGENTES) as [keyof typeof AGENTES])).min(1).max(3),
  risco: z.enum(Object.keys(RISCOS) as [keyof typeof RISCOS]),
  intervalo_dias: z.number().int().min(30).max(180).default(90),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const exameSchema = z.object({
  profissional_id: z.string().uuid(),
  data: data,
  metodo: z.enum(Object.keys(METODOS) as [keyof typeof METODOS]).default('eco'),
  feve: z.number().min(10).max(90),
  gls: z.number().min(-35).max(0).optional(),
  sintomas: z.boolean().default(false),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(MOTIVOS_FIM) as [keyof typeof MOTIVOS_FIM]) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Classe do exame de seguimento pela FEVE, a queda desde a base e os sintomas. */
export function classificar(feve: number, base: number, sintomas: boolean): keyof typeof CLASSES {
  const queda = base - feve;
  if (feve < 40 || sintomas || (queda >= 10 && feve < 50)) return 'disfuncao';
  if (queda >= 10 || feve < 50) return 'alerta';
  return 'normal';
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `cardio_onc_${ano}`]);
  return `CDO-${ano}-${String(c.value).padStart(6, '0')}`;
}

const eView = (e: any) => ({
  id: e.id as string, data: e.exam_date as string, profissional: e.profissional as string, metodo: e.method as string,
  metodo_nome: METODOS[e.method as keyof typeof METODOS], feve: Number(e.lvef), gls: e.gls === null ? null : Number(e.gls), sintomas: e.symptomatic as boolean,
  feve_base: e.baseline_lvef === null ? null : Number(e.baseline_lvef), queda_pontos: e.drop_points === null ? null : Number(e.drop_points),
  classificacao: e.classification as keyof typeof CLASSES, classificacao_nome: CLASSES[e.classification as keyof typeof CLASSES],
  observacao: e.notes as string | null, registrado: { em: e.recorded_at as Date, por: e.recorded_by as string },
  invalidacao: e.invalidated_at ? { em: e.invalidated_at as Date, por: e.invalidated_by as string, motivo: e.invalidate_reason as string } : null,
});
const casoView = (c: any, es: ReturnType<typeof eView>[], hoje: string) => {
  const validos = es.filter((e) => !e.invalidacao), base = validos[0] ?? null, ultimo = validos.at(-1) ?? null;
  const proximo = ultimo ? somaDias(ultimo.data, c.echo_interval_days) : null;
  const alertas: string[] = [];
  if (c.status === 'ativo') {
    if (c.her2_hold) alertas.push(`Anti-HER2 suspenso: ${c.hold_reason}`);
    if (!base) alertas.push('Sem ecocardiograma de base');
    else if (base.feve < 50) alertas.push(`FEVE de base ${num(base.feve)}%: avaliar com a cardiologia antes do cardiotóxico`);
    if (ultimo?.classificacao === 'disfuncao') alertas.push('Disfunção cardíaca relacionada ao tratamento: encaminhar à cardio-oncologia');
    if (proximo && proximo < hoje) alertas.push(`Ecocardiograma atrasado desde ${br(proximo)}`);
  }
  return {
    id: c.id as string, codigo: c.code as string, paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    agentes: c.agents as string[], risco: c.baseline_risk as string, risco_nome: RISCOS[c.baseline_risk as keyof typeof RISCOS],
    intervalo_dias: c.echo_interval_days as number, observacao: c.notes as string | null, status: c.status as string,
    aberto: { em: c.opened_at as Date, por: c.opened_by as string },
    suspensao_anti_her2: c.her2_hold ? { desde: c.hold_since as Date, motivo: c.hold_reason as string } : null,
    ultima_liberacao: c.released_at ? { em: c.released_at as Date, por: c.released_by as string, motivo: c.release_reason as string } : null,
    encerramento: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, motivo: c.close_reason as string } : null,
    feve_base: base?.feve ?? null, ultimo: ultimo ? { data: ultimo.data, feve: ultimo.feve, queda_pontos: ultimo.queda_pontos, classificacao: ultimo.classificacao, classificacao_nome: ultimo.classificacao_nome } : null,
    proximo_exame: c.status === 'ativo' ? proximo : null, alertas, exames: es,
  };
};
async function carregar(db: Db, ctx: Ctx, where: string, params: unknown[]) {
  const { rows } = await db.query(
    `SELECT x.*, (SELECT coalesce(json_agg(e ORDER BY e.exam_date, e.recorded_at), '[]') FROM (SELECT ce.*, pr.name AS profissional FROM cardio_onc_echos ce
        JOIN professionals pr ON pr.id = ce.professional_id WHERE ce.case_id = x.id) e) AS es
       FROM (SELECT c.*, p.name AS paciente, p.medical_record FROM cardio_onc_cases c JOIN patients p ON p.id = c.patient_id
              WHERE ${where} ORDER BY c.opened_at DESC LIMIT 300) x ORDER BY x.opened_at DESC`, params);
  const hoje = hojeDe(ctx);
  return rows.map((c: any) => casoView(c, (c.es as any[]).map(eView), hoje));
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const [c] = await carregar(db, ctx, 'c.id = $1', [id]);
  if (!c) throw notFound('Caso de cardio-oncologia');
  return c;
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof casoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [ja] } = await db.query(`SELECT code FROM cardio_onc_cases WHERE patient_id = $1 AND status = 'ativo'`, [p.id]);
  if (ja) throw new AppError(409, 'CASO_ATIVO', `Já há o caso ${ja.code} ativo`);
  const cod = await codigo(db, ctx);
  const agentes = [...new Set(b.agentes)];
  const { rows: [r] } = await db.query(
    `INSERT INTO cardio_onc_cases (tenant_id, code, patient_id, agents, baseline_risk, echo_interval_days, notes, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ctx.tenantId, cod, p.id, agentes, b.risco, b.intervalo_dias, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'cardio_onc_case', entityId: r.id, action: 'abertura', newStatus: 'ativo', diff: { codigo: cod, agentes, risco: b.risco } });
  return ver(db, ctx, r.id);
}

export async function registrarExame(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exameSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, patient_id, code, agents, her2_hold FROM cardio_onc_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de cardio-oncologia');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso está encerrado');
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || pr.kind !== 'medico') throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'O laudo do exame é de médico ativo');
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data do exame não pode ser futura');
  const { rows: ant } = await db.query(
    `SELECT exam_date, lvef FROM cardio_onc_echos WHERE case_id = $1 AND invalidated_at IS NULL ORDER BY exam_date, recorded_at`, [id]);
  if (ant.length && b.data <= ant.at(-1).exam_date) throw new AppError(422, 'DATA_INVALIDA', `Já há exame em ${br(ant.at(-1).exam_date)}: registre em ordem`);
  const base = ant.length ? Number(ant[0].lvef) : null;
  const classe = base === null ? 'base' : classificar(b.feve, base, b.sintomas);
  const queda = base === null ? null : r1(base - b.feve);
  const { rows: [r] } = await db.query(
    `INSERT INTO cardio_onc_echos (tenant_id, case_id, patient_id, professional_id, exam_date, method, lvef, gls, symptomatic, baseline_lvef, drop_points,
       classification, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, id, c.patient_id, b.profissional_id, b.data, b.metodo, b.feve, b.gls ?? null, b.sintomas, base, queda, classe, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'cardio_onc_echo', entityId: r.id, action: 'exame', newStatus: classe, diff: { caso: c.code, feve: b.feve, queda_pontos: queda } });
  if ((classe === 'alerta' || classe === 'disfuncao') && (c.agents as string[]).includes('anti_her2') && !c.her2_hold) {
    const motivo = `FEVE ${num(b.feve)}% em ${br(b.data)} (base ${num(base!)}%, queda de ${num(queda!)} pontos)${b.sintomas ? ', com sintomas' : ''}`;
    await db.query(`UPDATE cardio_onc_cases SET her2_hold = true, hold_since = now(), hold_reason = $2 WHERE id = $1`, [id, motivo]);
    await audit(db, ctx, { entity: 'cardio_onc_case', entityId: id, action: 'suspensao_anti_her2', reason: motivo });
  }
  return ver(db, ctx, id);
}

export async function invalidar(db: Db, ctx: Ctx, exameId: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [e] } = await db.query(`SELECT case_id, exam_date, invalidated_at FROM cardio_onc_echos WHERE id = $1 FOR UPDATE`, [exameId]);
  if (!e) throw notFound('Ecocardiograma');
  if (e.invalidated_at) throw new AppError(409, 'JA_INVALIDADO', 'O exame já foi invalidado');
  const { rows: [depois] } = await db.query(`SELECT 1 FROM cardio_onc_echos WHERE case_id = $1 AND invalidated_at IS NULL AND exam_date > $2`, [e.case_id, e.exam_date]);
  if (depois) throw new AppError(409, 'NAO_E_O_ULTIMO', 'Só o último exame válido pode ser invalidado (os seguintes dependem da base)');
  await db.query(`UPDATE cardio_onc_echos SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [exameId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'cardio_onc_echo', entityId: exameId, action: 'invalidacao', reason: b.motivo });
  return ver(db, ctx, e.case_id);
}

/** Libera o anti-HER2 suspenso (decisão médica, com motivo). */
export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, her2_hold FROM cardio_onc_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de cardio-oncologia');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso está encerrado');
  if (!c.her2_hold) throw new AppError(409, 'SEM_SUSPENSAO', 'O anti-HER2 não está suspenso');
  await db.query(`UPDATE cardio_onc_cases SET her2_hold = false, hold_since = NULL, hold_reason = NULL, released_at = now(), released_by = $2, release_reason = $3 WHERE id = $1`,
    [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'cardio_onc_case', entityId: id, action: 'liberacao_anti_her2', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, her2_hold FROM cardio_onc_cases WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Caso de cardio-oncologia');
  if (c.status !== 'ativo') throw new AppError(409, 'CASO_ENCERRADO', 'O caso já está encerrado');
  await db.query(`UPDATE cardio_onc_cases SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'cardio_onc_case', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, casos: await carregar(db, ctx, 'c.patient_id = $1', [p.id]) };
}

export async function painel(db: Db, ctx: Ctx) {
  const casos = (await carregar(db, ctx, `c.status = 'ativo'`, [])).map((c) => ({ ...c, exames: undefined }));
  const hoje = hojeDe(ctx);
  return {
    contagem: { ativos: casos.length, sem_base: casos.filter((c) => c.feve_base === null).length, anti_her2_suspenso: casos.filter((c) => c.suspensao_anti_her2).length,
      disfuncao: casos.filter((c) => c.ultimo?.classificacao === 'disfuncao').length, atrasados: casos.filter((c) => c.proximo_exame && c.proximo_exame < hoje).length,
      com_alerta: casos.filter((c) => c.alertas.length).length },
    casos,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, ctx: Ctx, patientId: string, drogas: string[]) {
  const antra = drogas.filter((d) => ANTRACICLINA.test(d)), her2 = drogas.filter((d) => ANTI_HER2.test(d));
  const { rows: [c] } = await db.query(
    `SELECT c.code, c.her2_hold, c.hold_reason, c.echo_interval_days,
            (SELECT max(exam_date) FROM cardio_onc_echos e WHERE e.case_id = c.id AND e.invalidated_at IS NULL) AS ultimo
       FROM cardio_onc_cases c WHERE c.patient_id = $1 AND c.status = 'ativo'`, [patientId]);
  const alertas: string[] = [];
  if (!c) {
    if (antra.length || her2.length) alertas.push(`${[...antra, ...her2].join(', ')}: sem acompanhamento cardio-oncológico (FEVE de base) aberto`);
    return { alertas, bloqueio: null as string | null };
  }
  let bloqueio: string | null = null;
  if (c.her2_hold && her2.length) {
    bloqueio = `Anti-HER2 suspenso pela cardio-oncologia (${c.code}): ${c.hold_reason}`;
    alertas.unshift(`ANTI-HER2 SUSPENSO (${c.code}): ${c.hold_reason}; ${her2.join(', ')} só depois da liberação médica`);
  }
  if (antra.length || her2.length) {
    if (!c.ultimo) alertas.push(`Cardio-oncologia ${c.code}: sem ecocardiograma de base`);
    else if (somaDias(c.ultimo, c.echo_interval_days) < hojeDe(ctx)) alertas.push(`Cardio-oncologia ${c.code}: ecocardiograma atrasado (último em ${br(c.ultimo)})`);
  }
  return { alertas, bloqueio };
}
