/**
 * Sepse no paciente internado (ADR-736). O pronto-atendimento tem o alerta dele (ADR-027).
 *  - Alerta: último NEWS2 das 24 horas com risco médio ou alto, ou febre com neutrófilos abaixo de 1.000. A equipe abre o protocolo ou afasta a suspeita.
 *  - Afastada, a suspeita só volta se uma aferição posterior pontuar mais, ou depois de 12 horas.
 *  - Protocolo: a hora zero é a dos sinais. Em 1 hora: lactato, hemocultura (antes do antibiótico) e antibiótico. Volume em 3 horas quando há hipotensão
 *    ou lactato de 4 ou mais. Novo lactato em até 4 horas quando o primeiro passa de 2.
 *  - Vale o último registro de cada etapa. Quem confirma ou descarta a sepse no encerramento é o médico.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { coletar } from './hemoculturas.js';
import { INTERNADOS, ULTIMO_EXAME, exigirMedico, internado, medicos } from './internados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { PACOTE_MIN: 60, VOLUME_MIN: 180, LACTATO2_MIN: 240, LACTATO_ALTO: 2, LACTATO_CHOQUE: 4, ML_KG: 30, FEBRE: 38, NEUTROFILOS: 1000, AFASTADA_H: 12, PAS: 90, ZERO_ATE_H: 24 } as const;
export const FOCOS = { pulmao: 'Pulmão', urina: 'Urina', abdome: 'Abdome', cateter: 'Cateter', pele: 'Pele', ferida: 'Ferida da cirurgia', sistema_nervoso: 'Sistema nervoso', boca: 'Boca ou mucosa', indefinido: 'Ainda não se sabe' } as const;
export const ETAPAS = { lactato: 'Lactato', hemocultura: 'Hemocultura', antibiotico: 'Antibiótico', volume: 'Volume', lactato2: 'Novo lactato', vasopressor: 'Vasopressor' } as const;
export const DESFECHOS = { melhora: 'Melhorou', uti: 'Foi para a UTI', transferencia: 'Transferido para outro hospital', outro_diagnostico: 'Era outro diagnóstico', obito: 'Óbito' } as const;
type Etapa = keyof typeof ETAPAS;
const chaves = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const hora = z.string().datetime({ offset: true });
export const abrirSchema = z.object({ paciente_id: z.string().uuid(), foco: z.enum(chaves(FOCOS)), hora_zero: hora.optional(), hipotensao: z.boolean().default(false), peso_kg: z.number().min(2).max(350).optional() }).strict();
export const afastarSchema = z.object({ paciente_id: z.string().uuid(), motivo: z.string().trim().min(5).max(500) }).strict();
export const etapaSchema = z.object({ etapa: z.enum(chaves(ETAPAS)), feito: z.boolean(), em: hora.optional(), valor: z.number().min(0).max(20000).optional(), detalhe: z.string().trim().min(2).max(200).optional(), motivo: z.string().trim().min(5).max(300).optional() }).strict()
  .superRefine((b, c) => {
    const erro = (path: string, message: string) => c.addIssue({ code: 'custom', path: [path], message });
    if (!b.feito) { if (!b.motivo) erro('motivo', 'Informe por que não foi feito'); return; }
    if (b.motivo) erro('motivo', 'O motivo é só para o que não foi feito');
    const v = b.valor;
    if ((b.etapa === 'lactato' || b.etapa === 'lactato2') && (v == null || v > 40)) erro('valor', 'Informe o lactato em mmol/L (até 40)');
    if (b.etapa === 'volume' && (v == null || v < 50)) erro('valor', 'Informe o volume em mL');
    if (b.etapa === 'hemocultura' && (v == null || !Number.isInteger(v) || v < 1 || v > 4)) erro('valor', 'Informe o número de pares (1 a 4)');
    if (['antibiotico', 'vasopressor'].includes(b.etapa) && !b.detalhe) erro('detalhe', 'Informe qual foi o remédio');
  });
export const encerrarSchema = z.object({ confirmada: z.boolean(), desfecho: z.enum(chaves(DESFECHOS)), medico_id: z.string().uuid(), nota: z.string().trim().min(3).max(1000).optional() }).strict()
  .refine((b) => !(b.confirmada && b.desfecho === 'outro_diagnostico'), { message: 'Com outro diagnóstico, a sepse não foi confirmada', path: ['desfecho'] });

/** Internados com sinal de alerta que ninguém avaliou. */
const ALERTAS = `SELECT i.patient_id, i.reservation_id, i.leito, i.unidade, n.*, x.neut, (x.neut->>'valor')::numeric < ${REGRAS.NEUTROFILOS} AND n.temperature >= ${REGRAS.FEBRE} AS neutropenia_febril,
    n.recorded_at + make_interval(mins => CASE WHEN n.risk = 'alto' THEN 15 ELSE 60 END) AS prazo
  FROM (${INTERNADOS}) i JOIN LATERAL (SELECT s.id AS news_id, s.score, s.risk, s.resp_rate, s.spo2, s.on_oxygen, s.temperature, s.systolic_bp, s.heart_rate, s.consciousness, s.recorded_at FROM news_scores s WHERE s.patient_id = i.patient_id AND s.recorded_at > now() - interval '24 hours' ORDER BY s.recorded_at DESC LIMIT 1) n ON true
  CROSS JOIN LATERAL (SELECT ${ULTIMO_EXAME('i.patient_id', 'NEUT', 7)} AS neut) x
  WHERE (n.risk IN ('medio', 'alto') OR coalesce((x.neut->>'valor')::numeric < ${REGRAS.NEUTROFILOS} AND n.temperature >= ${REGRAS.FEBRE}, false))
    AND NOT EXISTS (SELECT 1 FROM sepsis_cases c WHERE c.patient_id = i.patient_id AND ((c.kind = 'protocolo' AND (c.closed_at IS NULL OR c.closed_at >= n.recorded_at))
      OR (c.kind = 'afastada' AND (c.created_at >= n.recorded_at OR (c.created_at > now() - interval '${REGRAS.AFASTADA_H} hours' AND n.score <= c.news_score)))))`;
const alertaView = (a: any) => ({ paciente: { id: a.patient_id as string, nome: a.name as string, prontuario: a.medical_record as string }, leito: a.leito as string, unidade: a.unidade as string | null, escore: a.score as number, risco: a.risk as string, em: a.recorded_at as Date, prazo: a.prazo as Date, atrasado: +new Date(a.prazo) < Date.now(),
  neutropenia_febril: !!a.neutropenia_febril, neutrofilos: a.neut ? Number(a.neut.valor) : null, hipotensao: a.systolic_bp <= REGRAS.PAS, sinais: { fr: a.resp_rate as number, spo2: a.spo2 as number, temperatura: Number(a.temperature), pas: a.systolic_bp as number, fc: a.heart_rate as number, consciencia: a.consciousness as string } });

const CASOS = `SELECT c.*, p.name, p.medical_record, m.name AS medico, b.code AS leito,
    (SELECT coalesce(jsonb_object_agg(e.step, to_jsonb(e)), '{}') FROM (SELECT DISTINCT ON (s.step) s.step, s.done_at, s.value, s.detail, s.reason, s.created_by FROM sepsis_steps s WHERE s.case_id = c.id ORDER BY s.step, s.created_at DESC) e) AS etapas,
    (SELECT jsonb_build_object('done_at', h.collected_at, 'value', h.sets, 'created_by', h.created_by) FROM blood_cultures h WHERE h.patient_id = c.patient_id AND h.collected_at BETWEEN c.zero_at - interval '6 hours' AND coalesce(c.closed_at, now()) ORDER BY h.collected_at LIMIT 1) AS cultura
  FROM sepsis_cases c JOIN patients p ON p.id = c.patient_id JOIN bed_reservations br ON br.id = c.reservation_id JOIN beds b ON b.id = br.bed_id LEFT JOIN professionals m ON m.id = c.professional_id WHERE in_branch(b.branch_id) AND c.kind = 'protocolo'`;
function casoView(c: any) {
  const zero = +new Date(c.zero_at), e = { ...c.etapas } as Record<string, any>; if (!e.hemocultura && c.cultura) e.hemocultura = { ...c.cultura, reason: null, detail: 'Coleta já registrada' };
  const lac = e.lactato?.done_at ? Number(e.lactato.value) : null, atb = e.antibiotico?.done_at ? +new Date(e.antibiotico.done_at) : null;
  const pede: [Etapa, number | null][] = [['lactato', zero + REGRAS.PACOTE_MIN * 6e4], ['hemocultura', zero + REGRAS.PACOTE_MIN * 6e4], ['antibiotico', zero + REGRAS.PACOTE_MIN * 6e4]];
  if (c.hypotension || (lac ?? 0) >= REGRAS.LACTATO_CHOQUE || e.volume) pede.push(['volume', zero + REGRAS.VOLUME_MIN * 6e4]);
  if ((lac ?? 0) > REGRAS.LACTATO_ALTO || e.lactato2) pede.push(['lactato2', e.lactato?.done_at ? +new Date(e.lactato.done_at) + REGRAS.LACTATO2_MIN * 6e4 : null]);
  if (e.vasopressor) pede.push(['vasopressor', null]);
  const etapas = pede.map(([k, ate]) => { const x = e[k], em = x?.done_at ? +new Date(x.done_at) : null; return { etapa: k, nome: ETAPAS[k], prazo: ate ? new Date(ate) : null, feita_em: em ? new Date(em) : null, minutos: em ? Math.round((em - zero) / 6e4) : null, valor: x?.value == null ? null : Number(x.value), detalhe: (x?.detail ?? null) as string | null, motivo: (x?.reason ?? null) as string | null, por: (x?.created_by ?? null) as string | null,
    situacao: (em ? (ate && em > ate ? 'fora_do_prazo' : 'feita') : x?.reason ? 'nao_feita' : ate && ate < Date.now() ? 'atrasada' : 'pendente') as 'feita' | 'fora_do_prazo' | 'nao_feita' | 'atrasada' | 'pendente' }; });
  const cult = e.hemocultura?.done_at ? +new Date(e.hemocultura.done_at) : null, base = etapas.slice(0, 3), limite = zero + REGRAS.PACOTE_MIN * 6e4;
  return { id: c.id as string, codigo: c.code as string, paciente: { id: c.patient_id as string, nome: c.name as string, prontuario: c.medical_record as string }, leito: c.leito as string, foco: FOCOS[c.focus as keyof typeof FOCOS], hora_zero: c.zero_at as Date, fim_da_hora: new Date(limite), escore: c.news_score as number | null, neutropenia: c.neutropenic as boolean, hipotensao: c.hypotension as boolean,
    peso_kg: c.weight_kg == null ? null : Number(c.weight_kg), volume_sugerido_ml: c.weight_kg == null ? null : Math.round(Number(c.weight_kg) * REGRAS.ML_KG / 50) * 50, lactato: lac, etapas, atrasada: !c.closed_at && etapas.some((x) => x.situacao === 'atrasada'), cultura_depois: !!(cult && atb && cult > atb), antibiotico_min: atb ? Math.round((atb - zero) / 6e4) : null,
    pacote_completo: base.every((x) => x.feita_em && +x.feita_em <= limite) && !(cult && atb && cult > atb), aberto_por: c.created_by as string, encerramento: c.closed_at ? { em: c.closed_at as Date, por: c.closed_by as string, medico: c.medico as string, confirmada: c.confirmed as boolean, desfecho: DESFECHOS[c.outcome as keyof typeof DESFECHOS], nota: c.closing_note as string | null } : null };
}
export async function ver(db: Db, id: string) {
  const { rows: [c] } = await db.query(`${CASOS} AND c.id = $1`, [id]);
  if (!c) throw notFound('Protocolo de sepse');
  return casoView(c);
}
export async function painel(db: Db) {
  const { rows: al } = await db.query(`SELECT a.*, p.name, p.medical_record FROM (${ALERTAS}) a JOIN patients p ON p.id = a.patient_id ORDER BY a.prazo LIMIT 200`);
  const { rows: ab } = await db.query(`${CASOS} AND c.closed_at IS NULL ORDER BY c.zero_at`), { rows: fe } = await db.query(`${CASOS} AND c.closed_at > now() - interval '90 days' ORDER BY c.closed_at DESC LIMIT 500`);
  const { rows: ls } = await db.query(`SELECT i.patient_id AS id, p.name AS nome, p.medical_record AS prontuario, i.leito FROM (${INTERNADOS}) i JOIN patients p ON p.id = i.patient_id WHERE NOT EXISTS (SELECT 1 FROM sepsis_cases c WHERE c.patient_id = i.patient_id AND c.kind = 'protocolo' AND c.closed_at IS NULL) ORDER BY p.name LIMIT 500`);
  const abertos = ab.map(casoView), fechados = fe.map(casoView), conf = fechados.filter((x) => x.encerramento!.confirmada), atb = conf.map((x) => x.antibiotico_min).filter((x) => x !== null).sort((x, y) => x - y), m = atb.length >> 1, pct = (n: number) => (conf.length ? Math.round((n / conf.length) * 100) : null);
  return { alertas: al.map(alertaView), abertos, encerrados: fechados.slice(0, 50), internados: ls as { id: string; nome: string; prontuario: string; leito: string }[],
    indicadores: { encerrados: fechados.length, confirmados: conf.length, pacote_pct: pct(conf.filter((x) => x.pacote_completo).length), antibiotico_mediana_min: atb.length ? Math.round(atb.length % 2 ? atb[m] : (atb[m - 1] + atb[m]) / 2) : null, obitos: conf.filter((x) => x.encerramento!.desfecho === DESFECHOS.obito).length, obitos_pct: pct(conf.filter((x) => x.encerramento!.desfecho === DESFECHOS.obito).length) },
    medicos: await medicos(db), formulario: { focos: FOCOS, etapas: ETAPAS, desfechos: DESFECHOS }, regras: REGRAS };
}
async function codigo(db: Db, ctx: Ctx) {
  const ano = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 4);
  const { rows: [c] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `sepse_${ano}`]);
  return `SEP-${ano}-${String(c.value).padStart(6, '0')}`;
}
async function alertaDe(db: Db, id: string) { return (await db.query(`SELECT a.* FROM (${ALERTAS}) a WHERE a.patient_id = $1`, [id])).rows[0] as any; }
const trava = (db: Db, id: string) => db.query(`SELECT pg_advisory_xact_lock(hashtext('sepse:' || $1::text))`, [id]);

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  await trava(db, b.paciente_id); const i = await internado(db, b.paciente_id), a = await alertaDe(db, b.paciente_id);
  if ((await db.query(`SELECT 1 FROM sepsis_cases WHERE patient_id = $1 AND kind = 'protocolo' AND closed_at IS NULL`, [b.paciente_id])).rowCount) throw new AppError(409, 'PROTOCOLO_ABERTO', 'Já há um protocolo de sepse aberto para este paciente');
  const zero = b.hora_zero ? new Date(b.hora_zero) : a ? new Date(a.recorded_at) : new Date();
  if (+zero > Date.now() + 6e4 || +zero < Date.now() - REGRAS.ZERO_ATE_H * 36e5) throw new AppError(422, 'HORA_INVALIDA', 'A hora zero é das últimas 24 horas e não pode ser futura');
  const { rows: [n] } = await db.query(`SELECT (${ULTIMO_EXAME('$1', 'NEUT', 7)}->>'valor')::numeric < ${REGRAS.NEUTROFILOS} AS neutropenico`, [b.paciente_id]);
  const { rows: [r] } = await db.query(`INSERT INTO sepsis_cases (tenant_id, code, patient_id, reservation_id, kind, news_id, news_score, zero_at, focus, neutropenic, hypotension, weight_kg, created_by) VALUES ($1,$2,$3,$4,'protocolo',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, await codigo(db, ctx), b.paciente_id, i.reservation_id, a?.news_id ?? null, a?.score ?? null, zero.toISOString(), b.foco, n.neutropenico ?? false, b.hipotensao || (a?.systolic_bp ?? 999) <= REGRAS.PAS, b.peso_kg ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'sepsis_case', entityId: r.id, action: 'abertura', diff: { paciente: b.paciente_id, foco: b.foco, escore: a?.score ?? null } });
  return ver(db, r.id);
}
export async function afastar(db: Db, ctx: Ctx, b: z.infer<typeof afastarSchema>) {
  await trava(db, b.paciente_id); const i = await internado(db, b.paciente_id), a = await alertaDe(db, b.paciente_id);
  if (!a) throw new AppError(422, 'SEM_ALERTA', 'Este paciente não tem alerta de sepse a avaliar');
  const { rows: [r] } = await db.query(`INSERT INTO sepsis_cases (tenant_id, code, patient_id, reservation_id, kind, news_id, news_score, zero_at, neutropenic, reason, created_by) VALUES ($1,$2,$3,$4,'afastada',$5,$6,$7,$8,$9,$10) RETURNING id, created_at`,
    [ctx.tenantId, await codigo(db, ctx), b.paciente_id, i.reservation_id, a.news_id, a.score, a.recorded_at, !!a.neutropenia_febril, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'sepsis_case', entityId: r.id, action: 'suspeita_afastada', reason: b.motivo, diff: { paciente: b.paciente_id, escore: a.score } });
  return { id: r.id as string, vale_ate: new Date(+new Date(r.created_at) + REGRAS.AFASTADA_H * 36e5) };
}
async function aberto(db: Db, id: string) {
  const c = (await db.query(`SELECT id, patient_id, zero_at, closed_at FROM sepsis_cases WHERE id = $1 AND kind = 'protocolo' FOR UPDATE`, [id])).rows[0];
  if (!c) throw notFound('Protocolo de sepse');
  if (c.closed_at) throw new AppError(409, 'PROTOCOLO_ENCERRADO', 'Este protocolo já foi encerrado');
  return c as { id: string; patient_id: string; zero_at: Date };
}
export async function registrarEtapa(db: Db, ctx: Ctx, id: string, b: z.infer<typeof etapaSchema>) {
  const c = await aberto(db, id), antes = await ver(db, id), em = b.feito ? new Date(b.em ?? Date.now()) : null;
  if (em && (+em > Date.now() + 6e4 || +em < +new Date(c.zero_at) - REGRAS.ZERO_ATE_H * 36e5)) throw new AppError(422, 'HORA_INVALIDA', 'O horário não pode ser futuro nem de mais de 24 horas antes da hora zero');
  if (b.etapa === 'lactato2' && antes.lactato === null) throw new AppError(422, 'SEM_PRIMEIRO_LACTATO', 'Registre o primeiro lactato antes');
  const ja = antes.etapas.find((x) => x.etapa === b.etapa)?.feita_em;
  // a primeira coleta vai também para a lista de hemoculturas, onde o resultado é registrado
  if (b.etapa === 'hemocultura' && em && !ja) { const atb = antes.etapas.find((x) => x.etapa === 'antibiotico')?.feita_em; await coletar(db, ctx, { paciente_id: c.patient_id, coletada_em: em.toISOString(), pares: b.valor!, antes_antibiotico: !atb || +em <= +atb }); }
  const { rows: [r] } = await db.query(`INSERT INTO sepsis_steps (tenant_id, case_id, step, done_at, value, detail, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ctx.tenantId, id, b.etapa, em?.toISOString() ?? null, b.feito ? b.valor ?? null : null, b.detalhe ?? null, b.feito ? null : b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'sepsis_step', entityId: r.id, action: b.feito ? b.etapa : `${b.etapa}_nao_feito`, diff: { caso: id, valor: b.valor ?? null, correcao: !!ja } });
  return ver(db, id);
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await aberto(db, id); await exigirMedico(db, b.medico_id); const x = await ver(db, id), falta = x.etapas.filter((e) => ['pendente', 'atrasada'].includes(e.situacao));
  if (b.confirmada && b.desfecho !== 'obito' && falta.length) throw new AppError(422, 'ETAPAS_PENDENTES', `Registre antes: ${falta.map((e) => e.nome.toLowerCase()).join(', ')}. Se não foi feito, informe o motivo`);
  await db.query(`UPDATE sepsis_cases SET confirmed = $2, outcome = $3, closing_note = $4, professional_id = $5, closed_by = $6, closed_at = now() WHERE id = $1`, [id, b.confirmada, b.desfecho, b.nota ?? null, b.medico_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'sepsis_case', entityId: id, action: 'encerramento', newStatus: b.confirmada ? 'confirmada' : 'descartada', diff: { desfecho: b.desfecho } });
  return ver(db, id);
}
/** Para o prontuário e a visita: o protocolo aberto ou o alerta do paciente. */
export async function situacaoDe(db: Db, patientId: string) {
  const { rows: [c] } = await db.query(`${CASOS} AND c.patient_id = $1 AND c.closed_at IS NULL`, [patientId]), a = c ? null : await alertaDe(db, patientId);
  return { protocolo: c ? casoView(c) : null, alerta: a ? { escore: a.score as number, em: a.recorded_at as Date, prazo: a.prazo as Date, neutropenia_febril: !!a.neutropenia_febril } : null };
}
export const MEU_DIA_SQL = `SELECT ((SELECT count(*) FROM (${ALERTAS}) a) + (SELECT count(*) FROM (${CASOS} AND c.closed_at IS NULL) x))::int AS n,
  ((SELECT count(*) FROM (${ALERTAS}) a WHERE a.prazo < now()) + (SELECT count(*) FROM (${CASOS} AND c.closed_at IS NULL) x WHERE x.zero_at < now() - interval '${REGRAS.PACOTE_MIN} minutes' AND NOT (x.etapas ? 'lactato' AND x.etapas ? 'antibiotico' AND (x.etapas ? 'hemocultura' OR x.cultura IS NOT NULL))))::int AS extra`;
/** Pacientes com alerta e com protocolo aberto, para a visita. */
export async function porPaciente(db: Db) {
  const { rows: a } = await db.query(`SELECT a.patient_id, a.score FROM (${ALERTAS}) a`), { rows: c } = await db.query(`${CASOS} AND c.closed_at IS NULL`);
  return { alertas: new Map(a.map((x: any) => [x.patient_id as string, x.score as number])), casos: new Map(c.map((x: any) => [x.patient_id as string, casoView(x)])) };
}
