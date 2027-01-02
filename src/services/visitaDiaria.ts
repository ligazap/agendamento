/**
 * Visita diária à beira do leito (ADR-734).
 *  - Para cada internado, junta o que está espalhado nas telas da enfermagem, do laboratório, da CCIH e da alta: o que precisa de atenção hoje.
 *  - Uma visita por paciente e dia, com quem participou, o resumo, a alta prevista e as metas. O que o sistema apontava fica gravado junto.
 *  - A meta aberta passa para a visita seguinte até ser cumprida ou fechada com o motivo.
 *  - A tela só mostra e organiza: cada pendência é resolvida na tela de origem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { DIURESE_MIN, INICIO_HORA, LIMITE_SALDO } from './balancoHidrico.js';
import { hojeEm, idadeHoje } from './dia.js';
import { pendentes as glicemias } from './glicemiaInternado.js';
import { INTERNADOS, internado } from './internados.js';
import { RESPOSTA } from './news.js';
import { REGRAS as SEPSE, porPaciente as sepse } from './sepse.js';
import { DIAS_ALERTA } from './sondaVesical.js';
import { SITUACAO as TEV, type Situacao as SituacaoTev } from './trombose.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const EQUIPE = { medico: 'Médico', enfermagem: 'Enfermagem', farmacia: 'Farmácia', fisioterapia: 'Fisioterapia', nutricao: 'Nutrição', psicologia: 'Psicologia', servico_social: 'Serviço social' } as const;
type Area = keyof typeof EQUIPE;
const area = z.enum(Object.keys(EQUIPE) as [Area, ...Area[]]), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const metaSchema = z.object({ meta: z.string().trim().min(3).max(200), responsavel: area }).strict();
export const visitaSchema = z.object({ equipe: z.array(area).min(1).max(7).refine((l) => new Set(l).size === l.length, 'item repetido'), resumo: z.string().trim().min(3).max(2000), alta_prevista: dia.optional(), metas: z.array(metaSchema).max(20).default([]) }).strict();
export const fecharSchema = z.object({ cumprida: z.boolean(), motivo: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.cumprida !== !!b.motivo, { message: 'O motivo é obrigatório quando a meta não foi cumprida, e só nesse caso', path: ['motivo'] });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) }).strict();

export type Pendencia = { grupo: string; texto: string; alerta: boolean; aba: string; meta: string | null; area: Area };
const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/'), dias = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), ml = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('pt-BR')} mL`;
const DIAS_CENTRAL = 7;

/** Tudo o que interessa à visita, por paciente, numa ida ao banco por assunto. */
async function juntar(db: Db, ctx: Ctx, ids: string[]) {
  const mapa = new Map<string, { pend: Pendencia[]; dados: { rotulo: string; valor: string }[] }>(ids.map((i) => [i, { pend: [], dados: [] }]));
  const hoje = hojeEm(ctx.timezone), q = async (sql: string, extra: unknown[] = []) => (ids.length ? (await db.query(sql, [ids, ...extra])).rows as any[] : []);
  const p = (id: string, grupo: string, texto: string, aba: string, a: Area, alerta: boolean, meta: string | null = null) => mapa.get(id)?.pend.push({ grupo, texto, alerta, aba, meta, area: a });
  const d = (id: string, rotulo: string, valor: string) => mapa.get(id)?.dados.push({ rotulo, valor });
  // sinais vitais
  for (const r of await q(`SELECT i.id, n.score, n.risk, n.recorded_at, n.next_due_at < now() AS atrasada, n.recorded_at < now() - interval '24 hours' AS velha, n.temperature, n.systolic_bp, n.heart_rate, n.spo2 FROM unnest($1::uuid[]) i(id) LEFT JOIN LATERAL (SELECT * FROM news_scores s WHERE s.patient_id = i.id ORDER BY s.recorded_at DESC LIMIT 1) n ON true`)) {
    if (!r.risk || r.velha) { p(r.id, 'Sinais vitais', 'Sem sinais vitais (NEWS2) nas últimas 24 horas', 'news', 'enfermagem', true, 'Medir os sinais vitais'); continue; }
    d(r.id, 'Sinais vitais', `NEWS2 ${r.score} (risco ${RESPOSTA[r.risk].nome}), PA sistólica ${r.systolic_bp}, FC ${r.heart_rate}, SpO2 ${r.spo2}%, ${String(Number(r.temperature)).replace('.', ',')} °C`);
    if (['medio', 'alto'].includes(r.risk)) p(r.id, 'Sinais vitais', `NEWS2 ${r.score}: risco ${RESPOSTA[r.risk].nome}`, 'news', 'medico', true, 'Reavaliar a piora dos sinais vitais');
    else if (r.atrasada) p(r.id, 'Sinais vitais', 'Aferição dos sinais vitais atrasada', 'news', 'enfermagem', false, 'Medir os sinais vitais');
  }
  // balanço: o último período fechado (7h às 7h)
  for (const r of await q(`WITH f AS (SELECT (date_trunc('day', (now() AT TIME ZONE $2) - make_interval(hours => $3)) + make_interval(hours => $3)) AT TIME ZONE $2 AS fim)
      SELECT e.patient_id AS id, sum(CASE WHEN direction = 'entrada' THEN volume_ml ELSE -volume_ml END)::int AS saldo, coalesce(sum(volume_ml) FILTER (WHERE category = 'diurese'), 0)::int AS diurese, bool_or(category = 'diurese') AS mede FROM fluid_balance_entries e, f WHERE e.patient_id = ANY($1) AND e.measured_at >= f.fim - interval '1 day' AND e.measured_at < f.fim GROUP BY 1`, [ctx.timezone, INICIO_HORA])) {
    d(r.id, 'Balanço de ontem', `${ml(r.saldo)}${r.mede ? `, diurese ${r.diurese.toLocaleString('pt-BR')} mL` : ''}`);
    if (Math.abs(r.saldo) > LIMITE_SALDO) p(r.id, 'Balanço', `Saldo de ${ml(r.saldo)} em 24 horas`, 'balancohidrico', 'medico', true, 'Rever o balanço hídrico');
    if (r.mede && r.diurese < DIURESE_MIN) p(r.id, 'Balanço', `Diurese de ${r.diurese} mL em 24 horas`, 'balancohidrico', 'medico', true, 'Investigar a diurese baixa');
  }
  // sondas, cateteres e acessos
  for (const r of await q(`SELECT u.patient_id AS id, u.indication, u.inserted_on::text AS em, k.still_indicated, (k.recorded_at AT TIME ZONE $2)::date::text AS checada FROM urinary_catheters u LEFT JOIN LATERAL (SELECT * FROM urinary_catheter_checks c WHERE c.catheter_id = u.id ORDER BY c.recorded_at DESC LIMIT 1) k ON true WHERE u.patient_id = ANY($1) AND u.removed_on IS NULL`, [ctx.timezone])) {
    const n = dias(r.em, hoje); d(r.id, 'Sonda vesical', `${n} dia(s)`);
    if (r.still_indicated === false) p(r.id, 'Sonda vesical', 'Sem indicação na última checagem', 'sondavesical', 'enfermagem', true, 'Retirar a sonda vesical');
    else if (n > (r.indication === 'perioperatorio' ? 1 : DIAS_ALERTA)) p(r.id, 'Sonda vesical', `Há ${n} dias`, 'sondavesical', 'medico', true, 'Decidir se a sonda vesical pode sair');
    if (r.checada !== hoje) p(r.id, 'Sonda vesical', 'Checagem de hoje pendente', 'sondavesical', 'enfermagem', false, null);
  }
  for (const r of await q(`SELECT patient_id AS id, kind, implanted_on::text AS em FROM vascular_devices WHERE patient_id = ANY($1) AND status = 'ativo'`)) {
    const n = dias(r.em, hoje), nome = r.kind === 'port_a_cath' ? 'Port-a-cath' : r.kind === 'picc' ? 'PICC' : 'Cateter tunelizado'; d(r.id, nome, `${n} dia(s)`);
    if (r.kind === 'picc' && n > DIAS_CENTRAL) p(r.id, 'Cateter', `PICC há ${n} dias: ainda precisa?`, 'cateteres', 'medico', false, 'Decidir se o PICC ainda é necessário');
  }
  for (const r of await q(`SELECT patient_id AS id, count(*)::int AS n, count(*) FILTER (WHERE due_at < now())::int AS vencidos FROM vascular_accesses WHERE patient_id = ANY($1) AND removed_at IS NULL GROUP BY 1`)) { d(r.id, 'Acesso periférico', `${r.n}`); if (r.vencidos) p(r.id, 'Acesso periférico', `${r.vencidos} com a troca vencida`, 'puncaovenosa', 'enfermagem', true, 'Trocar o acesso periférico'); }
  // infecção
  for (const r of await q(`SELECT patient_id AS id, drug, status, started_on::text AS inicio, planned_days, review_due::text AS revisar, reviewed_at FROM antimicrobial_requests WHERE patient_id = ANY($1) AND status IN ('aguardando', 'aprovada')`)) {
    const n = dias(r.inicio, hoje) + 1; if (r.status === 'aguardando') { p(r.id, 'Antibiótico', `${r.drug}: aguarda a CCIH`, 'ccih', 'farmacia', false); continue; }
    d(r.id, 'Antibiótico', `${r.drug}, dia ${n} de ${r.planned_days}`);
    if (n >= r.planned_days) p(r.id, 'Antibiótico', `${r.drug}: ${n > r.planned_days ? 'passou da duração prevista' : 'último dia previsto'}`, 'ccih', 'medico', true, `Encerrar ou justificar ${r.drug}`);
    else if (!r.reviewed_at && r.revisar <= hoje) p(r.id, 'Antibiótico', `${r.drug}: revisão do 3º dia pendente`, 'ccih', 'medico', true, `Rever ${r.drug} com as culturas`);
  }
  for (const r of await q(`SELECT patient_id AS id, result, organism FROM blood_cultures WHERE patient_id = ANY($1) AND ((result IS NULL AND collected_at > now() - interval '10 days') OR (result = 'positivo' AND resulted_at > now() - interval '3 days'))`))
    if (r.result) p(r.id, 'Hemocultura', `Positiva: ${r.organism}`, 'hemocultura', 'medico', true, 'Ajustar o antibiótico pela hemocultura'); else d(r.id, 'Hemocultura', 'aguarda resultado');
  for (const r of await q(`SELECT patient_id AS id, kind FROM patient_precautions WHERE patient_id = ANY($1) AND ended_at IS NULL`)) d(r.id, 'Precaução', ({ contato: 'contato', goticulas: 'gotículas', aerossois: 'aerossóis', protetora: 'protetora' } as Record<string, string>)[r.kind]);
  // exames
  for (const r of await q(`SELECT o.patient_id AS id, count(DISTINCT o.id) FILTER (WHERE o.status IN ('solicitado', 'coletado', 'em_analise'))::int AS n, count(r.id) FILTER (WHERE r.flag LIKE 'critico%' AND r.communicated_at IS NULL)::int AS criticos FROM lab_orders o LEFT JOIN lab_results r ON r.order_id = o.id WHERE o.patient_id = ANY($1) AND o.requested_at > now() - interval '7 days' AND o.status <> 'cancelado' GROUP BY 1`)) {
    if (r.criticos) p(r.id, 'Exames', `${r.criticos} valor(es) crítico(s) sem comunicação ao médico`, 'valorcritico', 'enfermagem', true, 'Comunicar o valor crítico ao médico');
    if (r.n) p(r.id, 'Exames', `${r.n} pedido(s) sem resultado`, 'laboratorio', 'enfermagem', false, null);
  }
  // riscos (só onde o hospital usa as escalas) e cuidados
  for (const r of await q(`SELECT i.id, EXISTS (SELECT 1 FROM risk_assessments a WHERE a.patient_id = i.id AND a.scale = 'morse' AND a.assessed_at > now() - interval '48 hours') AS queda, EXISTS (SELECT 1 FROM risk_assessments a WHERE a.patient_id = i.id AND a.scale = 'braden' AND a.assessed_at > now() - interval '48 hours') AS pele FROM unnest($1::uuid[]) i(id) WHERE EXISTS (SELECT 1 FROM risk_assessments u WHERE u.assessed_at > now() - interval '90 days')`))
    if (!r.queda || !r.pele) p(r.id, 'Riscos', `Sem avaliação do risco de ${[!r.queda && 'queda', !r.pele && 'lesão de pele'].filter(Boolean).join(' e de ')} em 48 horas`, 'riscos', 'enfermagem', false, 'Avaliar o risco de queda e de lesão de pele');
  for (const r of await q(`SELECT patient_id AS id, count(*)::int AS n FROM wounds WHERE patient_id = ANY($1) AND closed_on IS NULL GROUP BY 1`)) d(r.id, 'Feridas', `${r.n} em tratamento`);
  for (const r of await q(`SELECT patient_id AS id, expires_at < now() AS vencida FROM restraints WHERE patient_id = ANY($1) AND ended_at IS NULL`)) p(r.id, 'Contenção', r.vencida ? 'Contenção mecânica com a prescrição vencida' : 'Em contenção mecânica', 'contencao', 'medico', true, 'Rever a contenção');
  for (const r of await q(`SELECT patient_id AS id, started_on::text AS em FROM ventilations WHERE patient_id = ANY($1) AND ended_on IS NULL`)) { const n = dias(r.em, hoje); d(r.id, 'Ventilação mecânica', `${n} dia(s)`); p(r.id, 'Ventilação', `${n} dia(s) em ventilação: pode tentar retirar?`, 'ventilacao', 'fisioterapia', false, 'Avaliar a retirada da ventilação'); }
  // alta
  for (const r of await q(`SELECT i.id, x.id AS plano, x.expected_on::text AS prevista, cardinality(x.needs) - (SELECT count(*)::int FROM discharge_plan_items t WHERE t.plan_id = x.id) AS falta FROM unnest($1::uuid[]) i(id) LEFT JOIN LATERAL (SELECT * FROM discharge_plans g WHERE g.patient_id = i.id AND g.discharged_at IS NULL LIMIT 1) x ON true`)) {
    if (!r.plano) { p(r.id, 'Alta', 'Sem plano de alta', 'planoalta', 'enfermagem', false, 'Abrir o plano de alta'); continue; }
    const n = dias(hoje, r.prevista); d(r.id, 'Alta prevista', `${br(r.prevista)}${r.falta ? `, ${r.falta} item(ns) a resolver` : ''}`);
    if (n < 0) p(r.id, 'Alta', `Passou da alta prevista (${br(r.prevista)})`, 'planoalta', 'medico', true, 'Definir o que falta para a alta'); else if (n <= 1 && r.falta) p(r.id, 'Alta', `Alta ${n ? 'amanhã' : 'hoje'} com ${r.falta} item(ns) a resolver`, 'planoalta', 'enfermagem', true, 'Resolver as pendências da alta');
  }
  // glicemia
  for (const g of await glicemias(db, ids)) {
    if (g.valor != null) d(g.id, 'Glicemia', `${g.valor} mg/dL na última medida`);
    const t = ({ hipo_sem_conduta: [`Hipoglicemia (${g.valor} mg/dL) sem conduta`, 'Tratar a hipoglicemia'], nova_medida: ['Medir de novo depois da hipoglicemia', 'Medir a glicemia de novo'], muito_alta: [`${g.valor} mg/dL: muito alta`, 'Tratar a glicemia alta'], atrasada: ['Medida atrasada', 'Medir a glicemia'], sem_esquema: ['Alta e sem esquema de insulina', 'Decidir o esquema de insulina'], rever: ['Fora da faixa com o esquema atual', 'Rever o esquema de insulina'] } as Record<string, [string, string]>)[g.situacao];
    if (t) p(g.id, 'Glicemia', t[0], 'glicemia', ['sem_esquema', 'rever', 'muito_alta'].includes(g.situacao) ? 'medico' : 'enfermagem', g.situacao !== 'nova_medida' || g.vencida, t[1]);
  }
  // trombose e sepse
  const TXT: Record<SituacaoTev, string> = { sem_avaliacao: 'Sem avaliação do risco de trombose', sem_prescricao: 'Remédio decidido e não prescrito', reavaliar: 'Risco de trombose a avaliar de novo', em_dia: '' };
  for (const r of await q(`SELECT k.patient_id AS id, k.situacao, k.prazo < now() AS atrasada, k.risk, k.decision FROM (${TEV}) k WHERE k.patient_id = ANY($1)`)) if (r.situacao !== 'em_dia') p(r.id, 'Trombose', TXT[r.situacao as SituacaoTev], 'trombose', 'medico', r.situacao === 'sem_prescricao' || r.atrasada, 'Definir a prevenção de trombose');
  const s = await sepse(db);
  for (const [id, c] of s.casos) { const f = c.etapas.filter((e) => ['pendente', 'atrasada'].includes(e.situacao)); p(id, 'Sepse', `Protocolo aberto${f.length ? `, falta ${f.map((e) => e.nome.toLowerCase()).join(', ')}` : ''}`, 'sepse', 'medico', true, 'Concluir o protocolo de sepse'); }
  for (const [id, n] of s.alertas) p(id, 'Sepse', `Sinais de alerta (NEWS2 ${n}) sem avaliação de sepse`, 'sepse', 'medico', true, `Avaliar sepse em até ${SEPSE.PACOTE_MIN} minutos`);
  for (const x of mapa.values()) x.pend.sort((a, b) => Number(b.alerta) - Number(a.alerta));
  return mapa;
}

const metaView = (m: any) => ({ id: m.id as string, meta: m.goal as string, responsavel: m.owner as Area, responsavel_nome: EQUIPE[m.owner as Area], de: m.de as string, criada_por: m.created_by as string, cumprida: m.met as boolean | null, motivo: m.reason as string | null, fechada_em: m.closed_at as Date | null, fechada_por: m.closed_by as string | null });
const METAS = `SELECT g.*, r.round_date::text AS de FROM daily_round_goals g JOIN daily_rounds r ON r.id = g.round_id`;
const LISTA = `SELECT i.*, p.name, p.medical_record, p.birth_date::text AS nascimento, pr.name AS procedimento, pf.name AS medico, v.id AS visita_id, v.round_date::text AS visita_dia, v.expected_discharge::text AS alta
  FROM (${INTERNADOS}) i JOIN patients p ON p.id = i.patient_id JOIN procedures pr ON pr.id = i.procedure_id LEFT JOIN professionals pf ON pf.id = i.professional_id
  LEFT JOIN LATERAL (SELECT * FROM daily_rounds r WHERE r.patient_id = i.patient_id AND r.created_at >= i.desde ORDER BY r.round_date DESC LIMIT 1) v ON true`;
const cabeca = (r: any, ctx: Ctx, hoje: string) => ({ paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string, idade: r.nascimento ? idadeHoje(r.nascimento, ctx.timezone) : null }, leito: r.leito as string, unidade: r.unidade as string | null, medico: r.medico as string | null, motivo: r.procedimento as string, desde: r.desde as Date,
  dias: dias(hojeEm(ctx.timezone, new Date(r.desde)), hoje), visitado_hoje: r.visita_dia === hoje, ultima_visita: r.visita_dia as string | null, alta_prevista: r.alta as string | null });

export async function painel(db: Db, ctx: Ctx) {
  const hoje = hojeEm(ctx.timezone), { rows } = await db.query(`${LISTA} ORDER BY i.unidade NULLS LAST, i.leito LIMIT 300`), ids = rows.map((r: any) => r.patient_id as string), m = await juntar(db, ctx, ids);
  const { rows: ab } = ids.length ? await db.query(`${METAS} WHERE g.patient_id = ANY($1) AND g.closed_at IS NULL`, [ids]) : { rows: [] as any[] }, desde = new Map(rows.map((r: any) => [r.patient_id, +new Date(r.desde)]));
  const metas = (id: string) => ab.filter((g: any) => g.patient_id === id && +new Date(g.created_at) >= desde.get(id)!).length;
  const l = rows.map((r: any) => { const x = m.get(r.patient_id)!; return { ...cabeca(r, ctx, hoje), alertas: x.pend.filter((k) => k.alerta).map((k) => `${k.grupo}: ${k.texto}`), outras: x.pend.filter((k) => !k.alerta).length, metas_abertas: metas(r.patient_id) }; });
  l.sort((a, b) => Number(a.visitado_hoje) - Number(b.visitado_hoje) || b.alertas.length - a.alertas.length);
  const { rows: [g] } = await db.query(`SELECT count(*) FILTER (WHERE g.met)::int AS cumpridas, count(*)::int AS fechadas FROM daily_round_goals g JOIN daily_rounds r ON r.id = g.round_id JOIN bed_reservations br ON br.id = r.reservation_id JOIN beds b ON b.id = br.bed_id WHERE g.closed_at > now() - interval '30 days' AND in_branch(b.branch_id)`);
  return { hoje, internados: l, resumo: { internados: l.length, visitados: l.filter((x) => x.visitado_hoje).length, sem_visita: l.filter((x) => !x.visitado_hoje).length, com_alerta: l.filter((x) => x.alertas.length).length, metas_abertas: l.reduce((s, x) => s + x.metas_abertas, 0) },
    metas_30d: { ...(g as { cumpridas: number; fechadas: number }), pct: g.fechadas ? Math.round((g.cumpridas / g.fechadas) * 100) : null }, equipe: EQUIPE };
}
export async function ver(db: Db, ctx: Ctx, patientId: string) {
  const hoje = hojeEm(ctx.timezone), { rows: [r] } = await db.query(`${LISTA} WHERE i.patient_id = $1`, [patientId]);
  if (!r) throw new AppError(422, 'PACIENTE_NAO_INTERNADO', 'O paciente não está internado');
  const x = (await juntar(db, ctx, [patientId])).get(patientId)!;
  const { rows: gs } = await db.query(`${METAS} WHERE g.patient_id = $1 AND g.created_at >= $2 ORDER BY r.round_date, g.created_at`, [patientId, r.desde]);
  const { rows: vs } = await db.query(`SELECT id, round_date::text AS dia, team, summary, expected_discharge::text AS alta, issues, created_by, created_at FROM daily_rounds WHERE patient_id = $1 AND created_at >= $2 ORDER BY round_date DESC LIMIT 60`, [patientId, r.desde]);
  const { rows: al } = await db.query(`SELECT substance AS nome FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' ORDER BY 1`, [patientId]);
  return { ...cabeca(r, ctx, hoje), hoje, alergias: al.map((a: any) => a.nome as string), dados: x.dados, pendencias: x.pend, metas: gs.filter((g: any) => !g.closed_at).map(metaView), equipe: EQUIPE,
    visitas: vs.map((v: any) => ({ id: v.id as string, dia: v.dia as string, equipe: (v.team as Area[]).map((t) => EQUIPE[t]), resumo: v.summary as string, alta_prevista: v.alta as string | null, apontado: v.issues as string[], por: v.created_by as string, metas: gs.filter((g: any) => g.round_id === v.id).map(metaView) })) };
}
const incluir = async (db: Db, ctx: Ctx, visita: string, paciente: string, m: z.infer<typeof metaSchema>) => db.query(`INSERT INTO daily_round_goals (tenant_id, round_id, patient_id, goal, owner, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, visita, paciente, m.meta, m.responsavel, ator(ctx)]);

export async function registrar(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof visitaSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('visita:' || $1::text))`, [patientId]); const i = await internado(db, patientId), hoje = hojeEm(ctx.timezone);
  if (b.alta_prevista && b.alta_prevista < hoje) throw new AppError(422, 'DATA_INVALIDA', 'A alta prevista não pode ser antes de hoje');
  if ((await db.query(`SELECT 1 FROM daily_rounds WHERE patient_id = $1 AND round_date = $2`, [patientId, hoje])).rowCount) throw new AppError(409, 'JA_VISITADO', 'A visita de hoje já foi registrada. Inclua a meta nova na visita de hoje');
  const x = (await juntar(db, ctx, [patientId])).get(patientId)!;
  const { rows: [r] } = await db.query(`INSERT INTO daily_rounds (tenant_id, patient_id, reservation_id, round_date, team, summary, expected_discharge, issues, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, patientId, i.reservation_id, hoje, b.equipe, b.resumo, b.alta_prevista ?? null, x.pend.filter((k) => k.alerta).map((k) => `${k.grupo}: ${k.texto}`), ator(ctx)]);
  for (const m of b.metas) await incluir(db, ctx, r.id, patientId, m);
  await audit(db, ctx, { entity: 'daily_round', entityId: r.id, action: 'visita', diff: { paciente: patientId, equipe: b.equipe, metas: b.metas.length } });
  return ver(db, ctx, patientId);
}
export async function incluirMeta(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof metaSchema>) {
  await internado(db, patientId); const { rows: [v] } = await db.query(`SELECT id FROM daily_rounds WHERE patient_id = $1 AND round_date = $2`, [patientId, hojeEm(ctx.timezone)]);
  if (!v) throw new AppError(422, 'SEM_VISITA_HOJE', 'Registre a visita de hoje antes de incluir a meta');
  if ((await db.query(`SELECT count(*)::int AS n FROM daily_round_goals WHERE round_id = $1`, [v.id])).rows[0].n >= 20) throw new AppError(422, 'MUITAS_METAS', 'A visita já tem 20 metas');
  await incluir(db, ctx, v.id, patientId, b); await audit(db, ctx, { entity: 'daily_round', entityId: v.id, action: 'meta_incluida', diff: b });
  return ver(db, ctx, patientId);
}
export async function fecharMeta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fecharSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, patient_id, closed_at FROM daily_round_goals WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw notFound('Meta');
  if (g.closed_at) throw new AppError(409, 'META_FECHADA', 'Esta meta já foi fechada');
  await db.query(`UPDATE daily_round_goals SET met = $2, reason = $3, closed_by = $4, closed_at = now() WHERE id = $1`, [id, b.cumprida, b.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'daily_round_goal', entityId: id, action: b.cumprida ? 'cumprida' : 'nao_cumprida', reason: b.motivo });
  return { id, cumprida: b.cumprida, paciente_id: g.patient_id as string };
}
/** No prontuário: a última visita, as metas abertas, a trombose e a sepse do internado. */
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [r] } = await db.query(`${LISTA} WHERE upper(p.medical_record) = upper($1)`, [q.prontuario]);
  return { internado: r ? await ver(db, ctx, r.patient_id) : null };
}
/** Meu dia: internados sem visita hoje; o destaque é quem também não teve ontem (e já estava internado). */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE (k.desde AT TIME ZONE $1)::date < (now() AT TIME ZONE $1)::date AND NOT EXISTS (SELECT 1 FROM daily_rounds r WHERE r.patient_id = k.patient_id AND r.round_date >= (now() AT TIME ZONE $1)::date - 1))::int AS extra
  FROM (${INTERNADOS}) k WHERE NOT EXISTS (SELECT 1 FROM daily_rounds r WHERE r.patient_id = k.patient_id AND r.round_date = (now() AT TIME ZONE $1)::date)`;
