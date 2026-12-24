/**
 * Cessação do tabagismo (ADR-509 a ADR-511; resumo em ADR-512).
 *  - Avaliação: cigarros por dia, anos fumando, teste de Fagerström (as 6 respostas; a pontuação é calculada aqui) e fase
 *    de motivação; um acompanhamento aberto por paciente.
 *  - Tratamento: aconselhamento, grupo e medicamentos (adesivo, goma, pastilha, bupropiona, vareniclina); medicamento só
 *    com o nome de quem prescreveu. Data de parada opcional.
 *  - Acompanhamento: fumou nos últimos 7 dias, cigarros por dia e monóxido de carbono expirado (até 6 ppm confirma; acima
 *    disso com "não fumou" fica marcado como discordante e não conta). 4 semanas sem fumar → abstinente; fumar de novo
 *    depois disso é recaída. Encerramento: sem fumar (só abstinente), abandono, transferência ou óbito (com motivo).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
async function hojeDe(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  return r.hoje as string;
}
async function codigo(db: Db, ctx: Ctx) {
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, 'tb_codigo', 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId]);
  return `TB-${String(k.value).padStart(6, '0')}`;
}

// ------------------------------------------------------------------ avaliação e Fagerström (ADR-509)
export const fagerstromSchema = z.object({
  primeiro_cigarro: z.enum(['ate_5min', '6_30min', '31_60min', 'apos_60min']),
  dificil_proibido: z.boolean(), odeia_largar_primeiro: z.boolean(), mais_pela_manha: z.boolean(), fuma_doente: z.boolean(),
}).strict();
/** Teste de Fagerström para dependência de nicotina (0 a 10); a pergunta dos cigarros por dia vem da avaliação. */
export function fagerstrom(r: z.infer<typeof fagerstromSchema>, cigarrosDia: number) {
  const pontos = { ate_5min: 3, '6_30min': 2, '31_60min': 1, apos_60min: 0 }[r.primeiro_cigarro]
    + Number(r.dificil_proibido) + Number(r.odeia_largar_primeiro) + Number(r.mais_pela_manha) + Number(r.fuma_doente)
    + (cigarrosDia <= 10 ? 0 : cigarrosDia <= 20 ? 1 : cigarrosDia <= 30 ? 2 : 3);
  const grau = pontos <= 2 ? 'muito_baixa' : pontos <= 4 ? 'baixa' : pontos === 5 ? 'media' : pontos <= 7 ? 'elevada' : 'muito_elevada';
  return { pontos, grau };
}
const MEDICAMENTOS = ['adesivo', 'goma', 'pastilha', 'bupropiona', 'vareniclina'];
export const avaliacaoSchema = z.object({
  paciente_id: z.string().uuid(), cigarros_dia: z.number().int().min(1).max(100), anos_fumando: z.number().int().min(0).max(90),
  fagerstrom: fagerstromSchema, fase: z.enum(['pre_contemplacao', 'contemplacao', 'preparacao', 'acao', 'manutencao']),
  data_parada: data.optional(),
  tratamento: z.array(z.enum(['aconselhamento', 'grupo', 'adesivo', 'goma', 'pastilha', 'bupropiona', 'vareniclina'])).min(1).max(7),
  prescritor: texto(3, 120).optional(),
}).strict();
export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliacaoSchema>) {
  const trat = [...new Set(b.tratamento)];
  if (trat.some((t) => MEDICAMENTOS.includes(t)) && !b.prescritor) throw new AppError(400, 'PRESCRITOR_OBRIGATORIO', 'Medicamento para parar de fumar: informe quem prescreveu');
  if (trat.includes('bupropiona') && trat.includes('vareniclina')) throw new AppError(400, 'ASSOCIACAO_NAO_INDICADA', 'Use bupropiona ou vareniclina, não as duas juntas');
  const { rows: [p] } = await db.query(`SELECT name FROM patients_data WHERE id = $1`, [b.paciente_id]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows: [ja] } = await db.query(`SELECT code FROM smoking_cessation WHERE patient_id = $1 AND status <> 'encerrado'`, [b.paciente_id]);
  if (ja) throw new AppError(409, 'ACOMPANHAMENTO_ABERTO', `O paciente já está em acompanhamento (${ja.code})`);
  if (b.data_parada) {
    const hoje = await hojeDe(db, ctx);
    const { rows: [d] } = await db.query(`SELECT ($1::date - $2::date)::int AS dias`, [b.data_parada, hoje]);
    if (d.dias < -30 || d.dias > 60) throw new AppError(400, 'DATA_PARADA_FORA', 'A data de parada fica entre 30 dias atrás e 60 dias à frente');
  }
  const f = fagerstrom(b.fagerstrom, b.cigarros_dia);
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO smoking_cessation (tenant_id, code, patient_id, cigs_per_day, years_smoking, ftnd, ftnd_answers, stage, quit_date, treatment, prescriber, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, code, b.paciente_id, b.cigarros_dia, b.anos_fumando, f.pontos, JSON.stringify(b.fagerstrom), b.fase, b.data_parada ?? null, trat,
      trat.some((t) => MEDICAMENTOS.includes(t)) ? b.prescritor : null, nome(ctx)]);
  await audit(db, ctx, { entity: 'smoking_cessation', entityId: r.id, action: 'avaliar_tabagismo', diff: { codigo: code, fagerstrom: f.pontos, fase: b.fase, tratamento: trat } });
  return { id: r.id as string, codigo: code, fagerstrom: f.pontos, dependencia: f.grau,
    macos_ano: Math.round((b.cigarros_dia / 20) * b.anos_fumando * 10) / 10 };
}

// ------------------------------------------------------------------ acompanhamento e abstinência (ADR-510)
export const SEMANAS_ABSTINENCIA = 4;
export const CO_LIMITE = 6;
export const acompanhamentoSchema = z.object({ data: data, fumou_7d: z.boolean(), cigarros_dia: z.number().int().min(1).max(100).optional(),
  co_ppm: z.number().int().min(0).max(100).optional(), obs: texto(3, 300).optional() }).strict();
export async function acompanhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof acompanhamentoSchema>) {
  const { rows: [c] } = await db.query(`SELECT status, abstinent_since::text AS desde, created_at, quit_date::text AS parada FROM smoking_cessation WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw new AppError(404, 'ACOMPANHAMENTO_NAO_ENCONTRADO', 'Acompanhamento não encontrado');
  if (c.status === 'encerrado') throw new AppError(409, 'ACOMPANHAMENTO_ENCERRADO', 'Acompanhamento encerrado');
  if (b.fumou_7d !== (b.cigarros_dia !== undefined)) throw new AppError(400, 'CIGARROS_DIA', b.fumou_7d ? 'Informe quantos cigarros por dia' : 'Sem fumar não há cigarros por dia');
  const hoje = await hojeDe(db, ctx);
  if (b.data > hoje) throw new AppError(400, 'DATA_FUTURA', 'O acompanhamento é registrado depois de feito');
  const { rows: [ult] } = await db.query(`SELECT max(seen_on)::text AS d FROM smoking_followups WHERE case_id = $1`, [id]);
  if (ult.d && b.data <= ult.d) throw new AppError(409, 'FORA_DE_ORDEM', 'Já há acompanhamento nesta data ou depois');
  const discordante = !b.fumou_7d && b.co_ppm !== undefined && b.co_ppm > CO_LIMITE;
  await db.query(`INSERT INTO smoking_followups (tenant_id, case_id, seen_on, smoked_7d, cigs_per_day, co_ppm, co_mismatch, note, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, id, b.data, b.fumou_7d, b.cigarros_dia ?? null, b.co_ppm ?? null, discordante, b.obs ?? null, nome(ctx)]);
  // sequência atual sem fumar (sem CO discordante), do acompanhamento mais recente para trás
  const { rows: seq } = await db.query(`SELECT seen_on::text AS d, smoked_7d AS fumou, co_mismatch AS disc FROM smoking_followups WHERE case_id = $1 ORDER BY seen_on DESC`, [id]);
  let inicio: string | null = null;
  for (const s of seq) { if (s.fumou || s.disc) break; inicio = s.d; }
  // a abstinência conta 7 dias antes da primeira consulta sem fumar da sequência (a pergunta cobre a semana anterior)
  let situacao = c.status as string, recaida = false, dias = 0;
  if (inicio) {
    const { rows: [x] } = await db.query(`SELECT ($1::date - ($2::date - 7))::int AS dias, ($2::date - 7)::text AS desde`, [b.data, inicio]);
    dias = x.dias;
    if (c.status === 'em_tratamento' && dias >= SEMANAS_ABSTINENCIA * 7) {
      situacao = 'abstinente';
      await db.query(`UPDATE smoking_cessation SET status = 'abstinente', abstinent_since = $2 WHERE id = $1`, [id, x.desde]);
    }
  } else if (c.status === 'abstinente') {
    situacao = 'em_tratamento'; recaida = true;
    await db.query(`UPDATE smoking_cessation SET status = 'em_tratamento', abstinent_since = NULL, relapses = relapses + 1 WHERE id = $1`, [id]);
  }
  await audit(db, ctx, { entity: 'smoking_cessation', entityId: id, action: recaida ? 'recaida_tabagismo' : 'acompanhar_tabagismo',
    diff: { data: b.data, fumou: b.fumou_7d, co: b.co_ppm ?? null, discordante, situacao } });
  return { ok: true, situacao, dias_sem_fumar: dias, co_discordante: discordante, recaida };
}

// ------------------------------------------------------------------ encerramento e indicadores (ADR-511)
export const DIAS_SEM_RETORNO = 14;
export const encerrarSchema = z.object({ desfecho: z.enum(['sem_fumar', 'abandono', 'transferido', 'obito']), obs: texto(3, 300).optional() }).strict();
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [c] } = await db.query(`SELECT status FROM smoking_cessation WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw new AppError(404, 'ACOMPANHAMENTO_NAO_ENCONTRADO', 'Acompanhamento não encontrado');
  if (c.status === 'encerrado') throw new AppError(409, 'ACOMPANHAMENTO_ENCERRADO', 'Acompanhamento já encerrado');
  if (b.desfecho === 'sem_fumar' && c.status !== 'abstinente') throw new AppError(409, 'SEM_ABSTINENCIA', `Só encerra como "sem fumar" depois de ${SEMANAS_ABSTINENCIA} semanas de abstinência confirmada`);
  if (b.desfecho !== 'sem_fumar' && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Informe o motivo do encerramento');
  await db.query(`UPDATE smoking_cessation SET status = 'encerrado', outcome = $2, closing_note = $3, closed_by = $4, closed_at = now() WHERE id = $1`,
    [id, b.desfecho, b.obs ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'smoking_cessation', entityId: id, action: 'encerrar_tabagismo', diff: { desfecho: b.desfecho } });
  return { ok: true };
}
export async function tabagismo(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: ativos } = await db.query(
    `SELECT c.id, c.code AS codigo, p.name AS paciente, p.medical_record AS prontuario, c.cigs_per_day AS cigarros_dia, c.ftnd AS fagerstrom, c.stage AS fase,
            c.quit_date::text AS data_parada, c.treatment AS tratamento, c.prescriber AS prescritor, c.status AS situacao, c.abstinent_since::text AS abstinente_desde,
            c.relapses AS recaidas, c.created_at AS inicio,
            f.seen_on::text AS ultimo, f.smoked_7d AS ultimo_fumou, f.co_ppm AS ultimo_co, f.co_mismatch AS ultimo_discordante,
            ($1::date - coalesce(f.seen_on, (c.created_at AT TIME ZONE $3)::date)) > $2 AS sem_retorno
       FROM smoking_cessation c JOIN patients_data p ON p.id = c.patient_id
       LEFT JOIN LATERAL (SELECT * FROM smoking_followups x WHERE x.case_id = c.id ORDER BY x.seen_on DESC LIMIT 1) f ON true
      WHERE c.status <> 'encerrado' ORDER BY c.status = 'abstinente', c.created_at`, [hoje, DIAS_SEM_RETORNO, ctx.timezone]);
  const { rows: [ind] } = await db.query(
    `SELECT count(*)::int AS iniciados_12m,
            count(*) FILTER (WHERE created_at < now() - interval '28 days')::int AS elegiveis,
            count(*) FILTER (WHERE created_at < now() - interval '28 days' AND (status = 'abstinente' OR outcome = 'sem_fumar'))::int AS sem_fumar,
            count(*) FILTER (WHERE outcome = 'abandono')::int AS abandonos
       FROM smoking_cessation WHERE created_at > now() - interval '12 months'`);
  return { ativos, indicadores: { ...ind, taxa_abstinencia: ind.elegiveis ? Math.round((ind.sem_fumar / ind.elegiveis) * 100) : null } };
}
export async function historico(db: Db, id: string) {
  const { rows: acompanhamentos } = await db.query(
    `SELECT seen_on::text AS data, smoked_7d AS fumou, cigs_per_day AS cigarros_dia, co_ppm, co_mismatch AS discordante, note AS obs, recorded_by AS por
       FROM smoking_followups WHERE case_id = $1 ORDER BY seen_on DESC`, [id]);
  return { acompanhamentos };
}
export async function resumo(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'em_tratamento')::int AS em_tratamento, count(*) FILTER (WHERE status = 'abstinente')::int AS abstinentes,
            count(*) FILTER (WHERE ($1::date - coalesce((SELECT max(seen_on) FROM smoking_followups f WHERE f.case_id = c.id), (c.created_at AT TIME ZONE $3)::date)) > $2)::int AS sem_retorno
       FROM smoking_cessation c WHERE status <> 'encerrado'`, [hoje, DIAS_SEM_RETORNO, ctx.timezone]);
  return { ...r, atencao: r.sem_retorno };
}
