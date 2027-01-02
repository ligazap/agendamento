/**
 * Glicemia no paciente internado (ADR-739). Na nutrição parenteral, a glicemia segue também na tela dela.
 *  - O médico prescreve o esquema de correção: faixas de glicemia e unidades. O sistema lê a dose da faixa; não sugere faixas.
 *  - Abaixo de 70 mg/dL é hipoglicemia (abaixo de 54, grave): não recebe insulina, pede a conduta na hora e nova medida em 15 minutos, até passar de 70.
 *  - Dose diferente da faixa, ou menos de 4 horas depois da última, exige o motivo. Insulina sempre com um segundo conferente.
 *  - Duas medidas acima de 180 em 24 horas sem esquema, ou apesar dele, e a hipoglicemia com esquema pedem revisão pelo médico.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { INTERNADOS, exigirMedico, internado, medicos } from './internados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { HIPO: 70, GRAVE: 54, ALTA: 180, MUITO_ALTA: 300, NOVA_MEDIDA_MIN: 15, TOLERANCIA_MIN: 60, ENTRE_DOSES_H: 4, FAIXA_MIN: 100, INDICADOR_MIN: 20 } as const;
export const INSULINAS = { regular: 'Regular', ultrarrapida: 'Ultrarrápida' } as const;
export const MOMENTOS = { horario: 'No horário do esquema ou antes da refeição', apos_refeicao: 'Depois da refeição', sintoma: 'Por sintoma', controle: 'Controle depois de tratar' } as const;
export const CONDUTAS = { glicose_oral: 'Açúcar ou glicose pela boca', glicose_ev: 'Glicose na veia', glucagon: 'Glucagon', outra: 'Outra' } as const;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]], texto = (a: number, b: number) => z.string().trim().min(a).max(b), uuid = z.string().uuid();
const unidades = z.number().min(0).max(50).refine((n) => Number.isInteger(n * 2), 'de meia em meia unidade');
export const esquemaSchema = z.object({ paciente_id: uuid, insulina: z.enum(chaves(INSULINAS)), a_cada_horas: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(12)]), faixas: z.array(z.object({ de: z.number().int().min(REGRAS.FAIXA_MIN).max(600), unidades: unidades.refine((n) => n > 0, 'maior que zero') }).strict()).min(1).max(8), nota: texto(2, 500).optional(), medico_id: uuid }).strict()
  .superRefine((b, c) => b.faixas.forEach((f, i) => { const a = b.faixas[i - 1]; if (a && f.de <= a.de) c.addIssue({ code: 'custom', message: 'As faixas vão da menor para a maior', path: ['faixas', i, 'de'] }); if (a && f.unidades < a.unidades) c.addIssue({ code: 'custom', message: 'A dose não diminui na faixa maior', path: ['faixas', i, 'unidades'] }); }));
export const encerrarSchema = z.object({ motivo: texto(3, 300) }).strict();
export const medidaSchema = z.object({ paciente_id: uuid, valor: z.number().int().min(10).max(900), momento: z.enum(chaves(MOMENTOS)), em: z.string().datetime({ offset: true }).optional(), dose: unidades.optional(), conferente: texto(3, 160).optional(), motivo: texto(3, 300).optional() }).strict();
export const condutaSchema = z.object({ conduta: z.enum(chaves(CONDUTAS)), detalhe: texto(2, 300).optional() }).strict().refine((b) => b.conduta !== 'outra' || !!b.detalhe, { message: 'Escreva qual foi a conduta', path: ['detalhe'] });
export const pacienteSchema = z.object({ paciente_id: uuid });

type Faixa = { de: number; unidades: number };
/** Dose da faixa em que o valor caiu; abaixo da primeira, zero. */
export const doseDaFaixa = (faixas: Faixa[], valor: number) => [...faixas].reverse().find((f) => valor >= f.de)?.unidades ?? 0;

type Situacao = 'hipo_sem_conduta' | 'nova_medida' | 'muito_alta' | 'atrasada' | 'sem_esquema' | 'rever' | 'em_dia';
export const SITUACOES: Record<Situacao, string> = { hipo_sem_conduta: 'Hipoglicemia sem conduta', nova_medida: 'Medir de novo', muito_alta: 'Muito alta', atrasada: 'Medida atrasada', sem_esquema: 'Alta e sem esquema', rever: 'Rever o esquema', em_dia: 'Em dia' };
/** Internados com esquema ativo ou com medida nas últimas 48 horas, e a situação de cada um. */
const SITUACAO = `SELECT y.*, CASE WHEN y.value_mgdl < ${REGRAS.HIPO} AND y.hypo_at IS NULL THEN 'hipo_sem_conduta' WHEN y.value_mgdl < ${REGRAS.HIPO} THEN 'nova_medida' WHEN y.value_mgdl > ${REGRAS.MUITO_ALTA} AND (y.esquema_em IS NULL OR y.esquema_em < y.measured_at) THEN 'muito_alta'
      WHEN y.esquema_id IS NOT NULL AND y.proxima < now() - interval '${REGRAS.TOLERANCIA_MIN} minutes' THEN 'atrasada' WHEN y.esquema_id IS NULL AND y.altas >= 2 THEN 'sem_esquema' WHEN y.esquema_id IS NOT NULL AND (y.altas_esquema >= 2 OR y.hipos_esquema > 0) THEN 'rever' ELSE 'em_dia' END AS situacao,
    CASE WHEN y.value_mgdl < ${REGRAS.HIPO} THEN coalesce(y.hypo_at + interval '${REGRAS.NOVA_MEDIDA_MIN} minutes', y.measured_at) ELSE y.proxima END AS prazo
  FROM (SELECT i.*, g.id AS medida_id, g.value_mgdl, g.measured_at, g.dose_given, g.hypo_at, e.id AS esquema_id, e.insulin, e.every_hours, e.ranges, e.note AS esquema_nota, e.professional_id AS esquema_medico, e.created_at AS esquema_em,
      CASE WHEN e.id IS NOT NULL THEN greatest(h.ultima, e.created_at - make_interval(hours => e.every_hours)) + make_interval(hours => e.every_hours) END AS proxima, h.altas, h.altas_esquema, h.hipos_esquema
    FROM (${INTERNADOS}) i LEFT JOIN LATERAL (SELECT * FROM inpatient_glucose m WHERE m.patient_id = i.patient_id AND m.measured_at >= i.desde AND m.measured_at > now() - interval '48 hours' ORDER BY m.measured_at DESC, m.created_at DESC LIMIT 1) g ON true
    LEFT JOIN insulin_schemes e ON e.patient_id = i.patient_id AND e.ended_at IS NULL AND e.created_at >= i.desde
    CROSS JOIN LATERAL (SELECT max(m.measured_at) FILTER (WHERE m.moment IN ('horario', 'controle')) AS ultima, count(*) FILTER (WHERE m.value_mgdl > ${REGRAS.ALTA}) AS altas, count(*) FILTER (WHERE m.value_mgdl > ${REGRAS.ALTA} AND m.measured_at > e.created_at) AS altas_esquema, count(*) FILTER (WHERE m.value_mgdl < ${REGRAS.HIPO} AND m.measured_at > e.created_at) AS hipos_esquema
      FROM inpatient_glucose m WHERE m.patient_id = i.patient_id AND m.measured_at >= i.desde AND m.measured_at > now() - interval '24 hours') h
    WHERE g.id IS NOT NULL OR e.id IS NOT NULL) y`;
const faixasView = (f: Faixa[]) => f.map((x, i) => ({ de: x.de, ate: f[i + 1] ? f[i + 1].de - 1 : null, unidades: x.unidades }));
const LINHA = `SELECT k.*, p.name, p.medical_record, m.name AS medico FROM (${SITUACAO}) k JOIN patients p ON p.id = k.patient_id LEFT JOIN professionals m ON m.id = k.esquema_medico`;
const linha = (r: any) => ({ paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string }, leito: r.leito as string, unidade: r.unidade as string | null, situacao: r.situacao as Situacao, situacao_nome: SITUACOES[r.situacao as Situacao], prazo: r.prazo as Date | null,
  alerta: ['hipo_sem_conduta', 'muito_alta', 'atrasada'].includes(r.situacao) || (r.situacao === 'nova_medida' && +new Date(r.prazo) < Date.now()), ultima: r.medida_id ? { id: r.medida_id as string, valor: r.value_mgdl as number, em: r.measured_at as Date, grave: r.value_mgdl < REGRAS.GRAVE, dose: r.dose_given == null ? null : Number(r.dose_given) } : null,
  esquema: r.esquema_id ? { id: r.esquema_id as string, insulina: INSULINAS[r.insulin as keyof typeof INSULINAS], a_cada_horas: r.every_hours as number, faixas: faixasView(r.ranges), nota: r.esquema_nota as string | null, medico: r.medico as string, em: r.esquema_em as Date } : null });
const ORDEM = chaves(SITUACOES);

export async function painel(db: Db) {
  const { rows } = await db.query(`${LINHA} LIMIT 500`), l = rows.map(linha).sort((a, b) => Number(b.alerta) - Number(a.alerta) || ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || a.leito.localeCompare(b.leito));
  const { rows: todos } = await db.query(`SELECT i.patient_id AS id, p.name AS nome, p.medical_record AS prontuario, i.leito FROM (${INTERNADOS}) i JOIN patients p ON p.id = i.patient_id ORDER BY p.name LIMIT 500`);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS medidas, count(*) FILTER (WHERE g.value_mgdl BETWEEN ${REGRAS.HIPO} AND ${REGRAS.ALTA})::int AS na_faixa, count(*) FILTER (WHERE g.value_mgdl < ${REGRAS.HIPO})::int AS hipos, count(*) FILTER (WHERE g.value_mgdl < ${REGRAS.GRAVE})::int AS graves, count(DISTINCT g.patient_id)::int AS pacientes,
      count(*) FILTER (WHERE g.value_mgdl < ${REGRAS.HIPO} AND EXISTS (SELECT 1 FROM inpatient_glucose x WHERE x.patient_id = g.patient_id AND x.measured_at > g.measured_at AND x.measured_at <= g.hypo_at + interval '${REGRAS.INDICADOR_MIN} minutes'))::int AS no_prazo
    FROM inpatient_glucose g JOIN bed_reservations br ON br.id = g.reservation_id JOIN beds b ON b.id = br.bed_id WHERE g.measured_at > now() - interval '30 days' AND in_branch(b.branch_id)`);
  const n = (...s: Situacao[]) => l.filter((x) => s.includes(x.situacao)).length;
  return { pacientes: l, internados: todos as { id: string; nome: string; prontuario: string; leito: string }[], resumo: { acompanhados: l.length, hipo: n('hipo_sem_conduta', 'nova_medida'), atrasadas: n('atrasada'), rever: n('sem_esquema', 'rever', 'muito_alta') },
    indicadores: { ...(t as { medidas: number; na_faixa: number; hipos: number; graves: number; pacientes: number; no_prazo: number }), na_faixa_pct: t.medidas ? Math.round((t.na_faixa / t.medidas) * 100) : null }, medicos: await medicos(db), formulario: { insulinas: INSULINAS, momentos: MOMENTOS, condutas: CONDUTAS }, regras: REGRAS };
}
export async function ver(db: Db, patientId: string) {
  const i = await internado(db, patientId), { rows: [r] } = await db.query(`${LINHA} WHERE k.patient_id = $1`, [patientId]), { rows: [p] } = await db.query(`SELECT name, medical_record FROM patients WHERE id = $1`, [patientId]);
  const { rows: ms } = await db.query(`SELECT * FROM inpatient_glucose WHERE patient_id = $1 AND measured_at >= $2 ORDER BY measured_at DESC, created_at DESC LIMIT 200`, [patientId, i.desde]);
  const { rows: pn } = await db.query(`SELECT g.glucose_mgdl AS valor, g.recorded_at AS em FROM parenteral_glucose g JOIN parenteral_orders o ON o.id = g.order_id WHERE o.patient_id = $1 AND g.recorded_at >= $2 ORDER BY g.recorded_at DESC LIMIT 20`, [patientId, i.desde]);
  const { rows: es } = await db.query(`SELECT e.*, m.name AS medico FROM insulin_schemes e JOIN professionals m ON m.id = e.professional_id WHERE e.patient_id = $1 AND e.created_at >= $2 AND e.ended_at IS NOT NULL ORDER BY e.created_at DESC LIMIT 30`, [patientId, i.desde]);
  return { ...(r ? linha(r) : { paciente: { id: patientId, nome: p.name as string, prontuario: p.medical_record as string }, leito: i.leito, unidade: i.unidade, situacao: 'em_dia' as Situacao, situacao_nome: SITUACOES.em_dia, prazo: null, alerta: false, ultima: null, esquema: null }),
    medidas: ms.map((m: any) => ({ id: m.id as string, valor: m.value_mgdl as number, em: m.measured_at as Date, momento: MOMENTOS[m.moment as keyof typeof MOMENTOS], dose_prevista: m.dose_expected == null ? null : Number(m.dose_expected), dose: m.dose_given == null ? null : Number(m.dose_given), motivo: m.dose_reason as string | null, conferente: m.second_checker as string | null, por: m.recorded_by as string, conduta: m.hypo_at ? { nome: CONDUTAS[m.hypo_action as keyof typeof CONDUTAS], detalhe: m.hypo_detail as string | null, em: m.hypo_at as Date, por: m.hypo_by as string } : null })),
    parenteral: pn as { valor: number; em: Date }[], esquemas_antigos: es.map((e: any) => ({ insulina: INSULINAS[e.insulin as keyof typeof INSULINAS], a_cada_horas: e.every_hours as number, faixas: faixasView(e.ranges), medico: e.medico as string, em: e.created_at as Date, ate: e.ended_at as Date, motivo: e.end_reason as string })) };
}
const trava = (db: Db, id: string) => db.query(`SELECT pg_advisory_xact_lock(hashtext('glicemia:' || $1::text))`, [id]);
export async function prescrever(db: Db, ctx: Ctx, b: z.infer<typeof esquemaSchema>) {
  await trava(db, b.paciente_id); const i = await internado(db, b.paciente_id); await exigirMedico(db, b.medico_id);
  const { rows: velho } = await db.query(`UPDATE insulin_schemes SET ended_at = now(), ended_by = $2, end_reason = 'Trocado por outro esquema' WHERE patient_id = $1 AND ended_at IS NULL RETURNING id`, [b.paciente_id, ator(ctx)]);
  const { rows: [e] } = await db.query(`INSERT INTO insulin_schemes (tenant_id, patient_id, reservation_id, insulin, every_hours, ranges, note, professional_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [ctx.tenantId, b.paciente_id, i.reservation_id, b.insulina, b.a_cada_horas, JSON.stringify(b.faixas), b.nota ?? null, b.medico_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'insulin_scheme', entityId: e.id, action: velho.length ? 'troca' : 'prescricao', diff: { paciente: b.paciente_id, insulina: b.insulina, a_cada_horas: b.a_cada_horas, faixas: b.faixas, medico: b.medico_id } });
  return ver(db, b.paciente_id);
}
export async function suspender(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [e] } = await db.query(`UPDATE insulin_schemes SET ended_at = now(), ended_by = $2, end_reason = $3 WHERE id = $1 AND ended_at IS NULL RETURNING id`, [id, ator(ctx), b.motivo]);
  if (!e) throw notFound('Esquema de insulina ativo');
  await audit(db, ctx, { entity: 'insulin_scheme', entityId: id, action: 'suspensao', reason: b.motivo });
  return { id };
}
export async function medir(db: Db, ctx: Ctx, b: z.infer<typeof medidaSchema>) {
  await trava(db, b.paciente_id); const i = await internado(db, b.paciente_id), em = b.em ? new Date(b.em) : new Date(), dose = b.dose ?? 0, erro = (c: string, m: string) => { throw new AppError(422, c, m); };
  if (+em > Date.now() + 6e4 || +em < Math.max(Date.now() - 24 * 36e5, +new Date(i.desde) - 6e4)) erro('HORA_INVALIDA', 'A medida é das últimas 24 horas, durante a internação, e não pode ser futura');
  const { rows: [e] } = await db.query(`SELECT id, ranges FROM insulin_schemes WHERE patient_id = $1 AND ended_at IS NULL AND created_at >= $2`, [b.paciente_id, i.desde]);
  const prevista = e && b.momento === 'horario' ? (b.valor < REGRAS.HIPO ? 0 : doseDaFaixa(e.ranges, b.valor)) : null;
  if (dose > 0) {
    if (b.valor < REGRAS.HIPO) erro('HIPOGLICEMIA', 'Com hipoglicemia não se aplica insulina');
    if (!e) erro('SEM_ESQUEMA', 'Não há esquema prescrito para este paciente');
    if (!b.conferente) erro('CONFERENTE_OBRIGATORIO', 'Insulina pede um segundo conferente');
    const { rows: [u] } = await db.query(`SELECT measured_at FROM inpatient_glucose WHERE patient_id = $1 AND dose_given > 0 AND measured_at > $2::timestamptz - interval '${REGRAS.ENTRE_DOSES_H} hours' AND measured_at < $2::timestamptz + interval '${REGRAS.ENTRE_DOSES_H} hours' ORDER BY measured_at DESC LIMIT 1`, [b.paciente_id, em.toISOString()]);
    if (u && !b.motivo) erro('DOSE_RECENTE', `A última insulina foi há menos de ${REGRAS.ENTRE_DOSES_H} horas: explique o motivo`);
  }
  if (!b.motivo && prevista !== null && b.dose !== undefined && dose !== prevista) erro('DOSE_DIFERENTE', `O esquema pede ${String(prevista).replace('.', ',')} unidade(s): explique a diferença`);
  if (!b.motivo && prevista === null && dose > 0) erro('FORA_DO_HORARIO', 'O esquema vale para as medidas de horário: explique a dose');
  if (prevista && b.dose === undefined) erro('DOSE_NAO_INFORMADA', `O esquema pede ${String(prevista).replace('.', ',')} unidade(s): informe a dose aplicada, ou zero com o motivo`);
  const { rows: [r] } = await db.query(`INSERT INTO inpatient_glucose (tenant_id, patient_id, reservation_id, measured_at, value_mgdl, moment, scheme_id, dose_expected, dose_given, dose_reason, second_checker, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, b.paciente_id, i.reservation_id, em.toISOString(), b.valor, b.momento, e?.id ?? null, prevista, e ? dose : null, b.motivo ?? null, dose > 0 ? b.conferente : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'inpatient_glucose', entityId: r.id, action: 'medida', reason: b.motivo, diff: { paciente: b.paciente_id, valor: b.valor, dose, prevista } });
  return { ...(await ver(db, b.paciente_id)), medida_id: r.id as string, hipoglicemia: b.valor < REGRAS.HIPO, grave: b.valor < REGRAS.GRAVE };
}
export async function tratar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof condutaSchema>) {
  const { rows: [m] } = await db.query(`SELECT patient_id, value_mgdl, hypo_at FROM inpatient_glucose WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Medida'); if (m.value_mgdl >= REGRAS.HIPO) throw new AppError(422, 'SEM_HIPOGLICEMIA', 'A conduta é só para medida abaixo de 70'); if (m.hypo_at) throw new AppError(409, 'JA_TRATADA', 'A conduta desta medida já foi registrada');
  await db.query(`UPDATE inpatient_glucose SET hypo_action = $2, hypo_detail = $3, hypo_by = $4, hypo_at = clock_timestamp() WHERE id = $1`, [id, b.conduta, b.detalhe ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'inpatient_glucose', entityId: id, action: 'conduta_hipoglicemia', diff: { conduta: b.conduta } });
  return ver(db, m.patient_id);
}
/** Para a visita diária: quem não está em dia. */
export async function pendentes(db: Db, ids: string[]) {
  return (await db.query(`SELECT k.patient_id AS id, k.situacao, k.value_mgdl AS valor, k.prazo < now() AS vencida FROM (${SITUACAO}) k WHERE k.patient_id = ANY($1)`, [ids])).rows as { id: string; situacao: Situacao; valor: number | null; vencida: boolean }[];
}
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE k.situacao IN ('hipo_sem_conduta', 'muito_alta', 'atrasada') OR (k.situacao = 'nova_medida' AND k.prazo < now()))::int AS extra FROM (${SITUACAO}) k WHERE k.situacao <> 'em_dia'`;
