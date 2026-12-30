/**
 * Reabilitação (ADR-725): fisioterapia, fonoaudiologia e terapia ocupacional.
 *  - O plano começa com a avaliação e até 5 atividades que o paciente quer recuperar, com nota de 0 (não consegue) a 10 (faz como antes).
 *    É a escala funcional específica do paciente: a média que sobe 2 pontos ou mais conta como melhora importante.
 *  - Sessões com a dor antes e depois; falta também se registra. A sessão lançada por engano é anulada, com o motivo.
 *  - Avisa a reavaliação vencida, duas faltas seguidas, o paciente sem sessão há 14 dias e as sessões previstas já feitas.
 *  - O caso de linfedema encaminhado à fisioterapia (ADR-128) aparece na fila e sai dela quando o plano é aberto.
 *  - Um plano ativo por área e paciente. A agenda das sessões continua na Agenda.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, somaDias } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const REGRAS = { SEM_SESSAO_DIAS: 14, FALTAS: 2, MELHORA: 2 } as const;
export const AREAS = { fisioterapia: 'Fisioterapia', fonoaudiologia: 'Fonoaudiologia', terapia_ocupacional: 'Terapia ocupacional' } as const;
export const LOCAIS = { ambulatorio: 'Ambulatório', internado: 'Internado', domicilio: 'Em casa', distancia: 'A distância' } as const;
export const DESFECHOS = { metas: 'Alta com as metas atingidas', estavel: 'Alta sem ganho a mais esperado', encaminhado: 'Encaminhado a outro serviço', abandono: 'Abandono', piora: 'Interrompido por piora clínica', obito: 'Óbito' } as const;

const texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), nota10 = z.number().int().min(0).max(10);
export const listaSchema = z.object({ situacao: z.enum(['ativos', 'atencao', 'encerrados', 'todos']).default('ativos'), area: z.enum(chaves(AREAS)).optional(), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const planoSchema = z.object({ prontuario: texto(1, 40), area: z.enum(chaves(AREAS)), local: z.enum(chaves(LOCAIS)).default('ambulatorio'), motivo: texto(3, 500), avaliacao: texto(3, 3000), cuidados: texto(2, 1000).optional(), profissional: texto(3, 160), sessoes: z.number().int().min(1).max(200), por_semana: z.number().int().min(1).max(14),
  reavaliar_dias: z.number().int().min(7).max(180).default(30), inicio: dia.optional(), linfedema_id: z.string().uuid().optional(),
  atividades: z.array(z.object({ nome: texto(3, 160), hoje: nota10, meta: z.number().int().min(1).max(10) }).strict().refine((a) => a.meta > a.hoje, { message: 'A meta precisa ser maior que a nota de hoje', path: ['meta'] })).min(1).max(5) }).strict();
export const sessaoSchema = z.object({ data: dia.optional(), compareceu: z.boolean(), profissional: texto(3, 160).optional(), dor_antes: nota10.optional(), dor_depois: nota10.optional(), nota: texto(2, 2000).optional() }).strict()
  .refine((b) => !b.compareceu || (!!b.nota && !!b.profissional), { message: 'Escreva o que foi feito e quem atendeu', path: ['nota'] }).refine((b) => b.compareceu || (b.dor_antes === undefined && b.dor_depois === undefined), { message: 'Falta não tem dor antes e depois', path: ['dor_antes'] });
export const anularSchema = z.object({ motivo: texto(3, 300) }).strict();
export const reavaliarSchema = z.object({ data: dia.optional(), profissional: texto(3, 160), notas: z.array(nota10).min(1).max(5), mais_sessoes: z.number().int().min(0).max(100).default(0), nota: texto(2, 2000).optional() }).strict();
export const encerrarSchema = z.object({ data: dia.optional(), desfecho: z.enum(chaves(DESFECHOS)), nota: texto(3, 2000) }).strict();

// $1 = fuso
const HOJE = `(now() AT TIME ZONE $1)::date`;
const BASE = `SELECT r.*, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone, (SELECT max(d.death_date)::text FROM patient_deaths d WHERE d.patient_id = r.patient_id AND d.revoked_at IS NULL) AS obito,
    s.feitas, s.faltas, s.ultima, s.seguidas, rv.em AS reavaliado_em, rv.scores, r.planned_sessions + coalesce(rv.extra, 0) AS previstas, g.metas,
    coalesce(rv.em, r.started_on) + r.review_days AS reavaliar_em
  FROM rehab_plans r JOIN patients p ON p.id = r.patient_id
  LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x.attended)::int AS feitas, count(*) FILTER (WHERE NOT x.attended)::int AS faltas, max(x.happened_on) FILTER (WHERE x.attended) AS ultima,
      count(*) FILTER (WHERE NOT x.attended AND x.happened_on > coalesce((SELECT max(z.happened_on) FROM rehab_sessions z WHERE z.plan_id = r.id AND z.attended AND z.voided_at IS NULL), '-infinity'))::int AS seguidas FROM rehab_sessions x WHERE x.plan_id = r.id AND x.voided_at IS NULL) s ON true
  LEFT JOIN LATERAL (SELECT max(v.happened_on) AS em, sum(v.extra_sessions)::int AS extra, (SELECT to_json(w.scores) FROM rehab_reviews w WHERE w.plan_id = r.id ORDER BY w.happened_on DESC, w.created_at DESC LIMIT 1) AS scores FROM rehab_reviews v WHERE v.plan_id = r.id) rv ON true
  LEFT JOIN LATERAL (SELECT json_agg(json_build_object('nome', a.activity, 'inicio', a.baseline, 'meta', a.target) ORDER BY a.position) AS metas FROM rehab_goals a WHERE a.plan_id = r.id) g ON true`;
const SQL = `SELECT y.*, y.status = 'ativo' AND y.reavaliar_em <= ${HOJE} AS reavaliar, y.status = 'ativo' AND y.seguidas >= ${REGRAS.FALTAS} AS faltando, y.status = 'ativo' AND coalesce(y.ultima, y.started_on) < ${HOJE} - ${REGRAS.SEM_SESSAO_DIAS} AS parado, y.status = 'ativo' AND y.feitas >= y.previstas AS cumprido FROM (${BASE}) y`;
const ATENCAO = `(z.reavaliar OR z.faltando OR z.parado OR z.cumprido OR (z.status = 'ativo' AND z.obito IS NOT NULL))`;
const br = (d: string) => d.split('-').reverse().join('/'), media = (v: number[]) => Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10;
function view(r: any) {
  const metas = r.metas as { nome: string; inicio: number; meta: number }[], notas = r.scores as number[] | null, ini = media(metas.map((m) => m.inicio)), agora = notas ? media(notas) : null, ganho = notas ? Math.round((notas.reduce((a, b) => a + b, 0) - metas.reduce((a, m) => a + m.inicio, 0)) / metas.length * 10) / 10 : null;
  const alertas: { texto: string; grave: boolean }[] = [];
  if (r.status === 'ativo') {
    if (r.obito) alertas.push({ texto: `Paciente falecido em ${br(r.obito)}: encerre o plano`, grave: false });
    else {
      if (r.faltando) alertas.push({ texto: `${r.seguidas} faltas seguidas: ligar para o paciente`, grave: true });
      else if (r.parado) alertas.push({ texto: r.ultima ? `Sem sessão desde ${br(r.ultima)}` : `Nenhuma sessão desde o início, em ${br(r.started_on)}`, grave: true });
      if (r.cumprido) alertas.push({ texto: 'Sessões previstas cumpridas: reavaliar ou dar alta', grave: false }); else if (r.reavaliar) alertas.push({ texto: `Reavaliação prevista para ${br(r.reavaliar_em)}`, grave: false });
    }
  }
  return { id: r.id as string, codigo: r.code as string, paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null }, area: r.area as string, area_nome: AREAS[r.area as keyof typeof AREAS], local: LOCAIS[r.setting as keyof typeof LOCAIS], motivo: r.reason as string, avaliacao: r.assessment as string, cuidados: r.precautions as string | null, profissional: r.professional as string,
    situacao: r.status as 'ativo' | 'encerrado', inicio: r.started_on as string, por_semana: r.per_week as number, previstas: r.previstas as number, feitas: r.feitas as number, faltas: r.faltas as number, ultima: r.ultima as string | null, reavaliar_em: r.reavaliar_em as string,
    atividades: metas.map((m, i) => ({ ...m, agora: notas ? notas[i] : null, atingida: notas ? notas[i] >= m.meta : false })), nota_inicial: ini, nota_atual: agora, ganho, melhora_importante: ganho !== null && ganho >= REGRAS.MELHORA, alertas,
    encerrado: r.closed_on ? { em: r.closed_on as string, desfecho: DESFECHOS[r.outcome as keyof typeof DESFECHOS] as string, nota: r.closing_note as string, por: r.closed_by as string } : null, criado: { em: r.created_at as Date, por: r.created_by as string } };
}

const FILA = `SELECT c.id, c.code, c.side, c.referred_at, c.referred_to, p.name AS paciente, p.medical_record FROM lymphedema_cases c JOIN patients p ON p.id = c.patient_id
  WHERE c.referred_at IS NOT NULL AND c.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM rehab_plans r WHERE r.lymphedema_id = c.id OR (r.patient_id = c.patient_id AND r.area = 'fisioterapia' AND (r.status = 'ativo' OR r.started_on >= c.referred_at::date)))`;
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const dig = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`SELECT z.* FROM (${SQL}) z WHERE CASE $2::text WHEN 'ativos' THEN z.status = 'ativo' WHEN 'atencao' THEN ${ATENCAO} WHEN 'encerrados' THEN z.status = 'encerrado' ELSE true END AND ($3::text IS NULL OR z.area = $3)
      AND ($4::text IS NULL OR z.paciente ILIKE '%' || $4 || '%' OR upper(z.medical_record) = upper($4) OR upper(z.code) = upper($4) OR (length($5) = 11 AND EXISTS (SELECT 1 FROM patients c WHERE c.id = z.patient_id AND c.cpf = $5)))
    ORDER BY (z.status = 'encerrado'), z.faltando DESC, z.parado DESC, z.cumprido DESC, z.reavaliar DESC, z.reavaliar_em, z.created_at DESC LIMIT 300`, [ctx.timezone, q.situacao, q.area ?? null, q.busca || null, dig]);
  const { rows: [k] } = await db.query(`SELECT count(*) FILTER (WHERE z.status = 'ativo')::int AS ativos, count(*) FILTER (WHERE ${ATENCAO})::int AS atencao, count(*) FILTER (WHERE z.reavaliar OR z.cumprido)::int AS reavaliar, count(*) FILTER (WHERE z.faltando OR z.parado)::int AS sumidos FROM (${SQL}) z`, [ctx.timezone]);
  const { rows: fila } = await db.query(`${FILA} ORDER BY c.referred_at LIMIT 100`);
  const { rows: fim } = await db.query(`SELECT z.* FROM (${SQL}) z WHERE z.status = 'encerrado' AND z.closed_on > ${HOJE} - 180`, [ctx.timezone]);
  const altas = fim.map(view), com = altas.filter((a) => a.ganho !== null);
  return { itens: rows.map(view), resumo: k as { ativos: number; atencao: number; reavaliar: number; sumidos: number }, fila: fila.map((c: any) => ({ id: c.id as string, codigo: c.code as string, lado: c.side as string, em: c.referred_at as Date, destino: c.referred_to as string | null, paciente: { nome: c.paciente as string, prontuario: c.medical_record as string } })),
    semestre: { encerrados: altas.length, avaliados: com.length, melhoraram: com.filter((a) => a.melhora_importante).length, abandono: fim.filter((r: any) => r.outcome === 'abandono').length }, opcoes: { areas: AREAS, locais: LOCAIS, desfechos: DESFECHOS } };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE y.id = $2`, [ctx.timezone, id]); if (!r) throw notFound('Plano de reabilitação');
  const { rows: ss } = await db.query(`SELECT * FROM rehab_sessions WHERE plan_id = $1 ORDER BY happened_on DESC, created_at DESC LIMIT 400`, [id]);
  const { rows: rs } = await db.query(`SELECT happened_on, to_json(scores) AS scores, professional, extra_sessions, note, created_by FROM rehab_reviews WHERE plan_id = $1 ORDER BY happened_on DESC, created_at DESC`, [id]);
  return { ...view(r), sessoes: ss.map((s: any) => ({ id: s.id as string, data: s.happened_on as string, compareceu: s.attended as boolean, profissional: s.professional as string | null, dor_antes: s.pain_before as number | null, dor_depois: s.pain_after as number | null, nota: s.note as string | null, por: s.created_by as string, anulada: s.voided_at ? { motivo: s.void_reason as string, por: s.voided_by as string } : null })),
    reavaliacoes: rs.map((v: any) => ({ data: v.happened_on as string, notas: v.scores as number[], media: media(v.scores), profissional: v.professional as string, mais_sessoes: v.extra_sessions as number, nota: v.note as string | null })) };
}
const achar = async (db: Db, prontuario: string) => { const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [prontuario]); if (!p) throw notFound('Paciente'); return p; };
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const p = await achar(db, q.prontuario), { rows } = await db.query(`${SQL} WHERE y.patient_id = $2 ORDER BY (y.status = 'encerrado'), y.created_at DESC`, [ctx.timezone, p.id]);
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, planos: rows.map(view) };
}

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const p = await achar(db, b.prontuario), hoje = diaIso(new Date(), ctx.timezone), inicio = b.inicio ?? hoje;
  if (inicio > hoje || inicio < somaDias(hoje, -365)) throw new AppError(422, 'DATA_INVALIDA', 'O início fica entre um ano atrás e hoje');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('rea:' || $1::text))`, [p.id]);
  const { rows: [ja] } = await db.query(`SELECT code FROM rehab_plans WHERE patient_id = $1 AND area = $2 AND status = 'ativo'`, [p.id, b.area]);
  if (ja) throw new AppError(409, 'PLANO_ATIVO', `O paciente já tem o plano ${ja.code} de ${AREAS[b.area].toLowerCase()}`);
  if (b.linfedema_id) { const { rows: [c] } = await db.query(`SELECT patient_id FROM lymphedema_cases WHERE id = $1`, [b.linfedema_id]); if (!c || c.patient_id !== p.id || b.area !== 'fisioterapia') throw new AppError(422, 'CASO_INVALIDO', 'O caso de linfedema não é deste paciente para a fisioterapia'); }
  const ano = hoje.slice(0, 4), { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rea_${ano}`]), code = `REA-${ano}-${String(n.value).padStart(6, '0')}`;
  const { rows: [r] } = await db.query(`INSERT INTO rehab_plans (tenant_id, code, patient_id, area, setting, lymphedema_id, reason, assessment, precautions, professional, planned_sessions, per_week, review_days, started_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, code, p.id, b.area, b.local, b.linfedema_id ?? null, b.motivo, b.avaliacao, b.cuidados ?? null, b.profissional, b.sessoes, b.por_semana, b.reavaliar_dias, inicio, ator(ctx)]);
  for (const [i, a] of b.atividades.entries()) await db.query(`INSERT INTO rehab_goals (tenant_id, plan_id, position, activity, baseline, target) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, r.id, i + 1, a.nome, a.hoje, a.meta]);
  await audit(db, ctx, { entity: 'rehab_plan', entityId: r.id, action: 'abertura', newStatus: 'ativo', diff: { codigo: code, area: b.area, sessoes: b.sessoes, atividades: b.atividades.length } });
  return ver(db, ctx, r.id);
}
async function ativo(db: Db, ctx: Ctx, id: string, data?: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM rehab_plans WHERE id = $1 FOR UPDATE`, [id]); if (!r) throw notFound('Plano de reabilitação');
  if (r.status !== 'ativo') throw new AppError(409, 'PLANO_ENCERRADO', 'O plano já foi encerrado');
  const hoje = diaIso(new Date(), ctx.timezone), d = data ?? hoje;
  if (d > hoje || d < r.started_on) throw new AppError(422, 'DATA_INVALIDA', `A data fica entre o início do plano (${br(r.started_on)}) e hoje`);
  return { r, data: d };
}
export async function sessao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof sessaoSchema>) {
  const { data } = await ativo(db, ctx, id, b.data);
  const { rows: [s] } = await db.query(`INSERT INTO rehab_sessions (tenant_id, plan_id, happened_on, attended, professional, pain_before, pain_after, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [ctx.tenantId, id, data, b.compareceu, b.profissional ?? null, b.dor_antes ?? null, b.dor_depois ?? null, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'rehab_plan', entityId: id, action: b.compareceu ? 'sessao' : 'falta', diff: { sessao: s.id, data } });
  return ver(db, ctx, id);
}
export async function anular(db: Db, ctx: Ctx, sessaoId: string, b: z.infer<typeof anularSchema>) {
  const { rows: [s] } = await db.query(`SELECT plan_id, voided_at FROM rehab_sessions WHERE id = $1 FOR UPDATE`, [sessaoId]); if (!s) throw notFound('Sessão');
  await ativo(db, ctx, s.plan_id); if (s.voided_at) throw new AppError(409, 'JA_ANULADA', 'A sessão já foi anulada');
  await db.query(`UPDATE rehab_sessions SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1`, [sessaoId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'rehab_plan', entityId: s.plan_id, action: 'sessao_anulada', reason: b.motivo, diff: { sessao: sessaoId } });
  return ver(db, ctx, s.plan_id);
}
export async function reavaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reavaliarSchema>) {
  const { data } = await ativo(db, ctx, id, b.data);
  const { rows: [g] } = await db.query(`SELECT count(*)::int AS n, (SELECT max(happened_on) FROM rehab_reviews WHERE plan_id = $1) AS ultima FROM rehab_goals WHERE plan_id = $1`, [id]);
  if (b.notas.length !== g.n) throw new AppError(422, 'NOTAS_INCOMPLETAS', `Dê a nota das ${g.n} atividade(s)`);
  if (g.ultima && data < g.ultima) throw new AppError(422, 'DATA_INVALIDA', `Já há uma reavaliação em ${br(g.ultima)}`);
  await db.query(`INSERT INTO rehab_reviews (tenant_id, plan_id, happened_on, professional, scores, extra_sessions, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, id, data, b.profissional, b.notas, b.mais_sessoes, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'rehab_plan', entityId: id, action: 'reavaliacao', diff: { data, notas: b.notas, mais_sessoes: b.mais_sessoes } });
  return ver(db, ctx, id);
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { data } = await ativo(db, ctx, id, b.data);
  await db.query(`UPDATE rehab_plans SET status = 'encerrado', closed_on = $2, outcome = $3, closing_note = $4, closed_by = $5 WHERE id = $1`, [id, data, b.desfecho, b.nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'rehab_plan', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.nota, diff: { desfecho: b.desfecho } });
  return ver(db, ctx, id);
}
/** Meu dia: planos que pedem atenção e casos encaminhados sem plano; o destaque é quem sumiu das sessões. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT (count(*) FILTER (WHERE ${ATENCAO}) + (SELECT count(*) FROM (${FILA}) f))::int AS n, count(*) FILTER (WHERE z.faltando OR z.parado)::int AS extra FROM (${SQL}) z WHERE z.status = 'ativo'`;
