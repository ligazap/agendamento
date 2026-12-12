/**
 * Farmacovigilância (ADR-111): notificação de suspeita de reação adversa a medicamento (RAM), quimioterápicos inclusive.
 *  - Qualquer pessoa da equipe notifica: o remédio (classe, lote, fabricante, dose, via), quando a reação começou, o que
 *    aconteceu, o grau CTCAE (1 a 5), os critérios de gravidade da OMS (óbito, risco de vida, hospitalização,
 *    incapacidade, anomalia congênita, clinicamente relevante), se era esperada (bula), a conduta e o desfecho.
 *  - A farmácia avalia a causalidade pelo algoritmo de Naranjo (10 perguntas: definida ≥ 9, provável 5 a 8, possível 1
 *    a 4, duvidosa ≤ 0). Com causalidade definida ou provável, pode registrar a alergia no prontuário.
 *  - Depois, anota o protocolo do envio ao VigiMed (Anvisa) ou descarta com motivo (não é RAM, duplicada).
 *    Prazo interno para enviar: 3 dias para a grave, 30 para as demais. Notificada, só o desfecho muda.
 *  - Exportação CSV no formato dos campos do VigiMed, com as iniciais do paciente (sem nome nem documento).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { celula } from '../lib/csv.js';
import { audit } from './audit.js';
import { alergiasQueCasam, registrarAlergia } from './prontuario.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const k = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const PRAZO_DIAS = { grave: 3, nao_grave: 30 } as const;
export const CLASSES = { medicamento: 'Medicamento', quimioterapico: 'Quimioterápico', imunobiologico: 'Imunobiológico', contraste: 'Contraste', outro: 'Outro' } as const;
export const CRITERIOS = { obito: 'Óbito', risco_vida: 'Risco de vida', hospitalizacao: 'Hospitalização ou prolongamento', incapacidade: 'Incapacidade',
  anomalia_congenita: 'Anomalia congênita', clinicamente_relevante: 'Clinicamente relevante' } as const;
export const CONDUTAS = { nenhuma: 'Nenhuma', dose_reduzida: 'Dose reduzida', interrompido: 'Interrompido e retomado', suspenso: 'Suspenso', nao_se_aplica: 'Não se aplica' } as const;
export const DESFECHOS = { recuperado: 'Recuperado', recuperando: 'Em recuperação', nao_recuperado: 'Não recuperado', recuperado_com_sequela: 'Recuperado com sequela',
  obito: 'Óbito', desconhecido: 'Desconhecido' } as const;
/** Algoritmo de Naranjo: pergunta e pontos para sim, não e não sei. */
export const NARANJO = [
  ['Há relatos conclusivos anteriores sobre esta reação?', 1, 0, 0],
  ['A reação apareceu depois que o remédio foi administrado?', 2, -1, 0],
  ['A reação melhorou quando o remédio foi suspenso ou um antagonista foi dado?', 1, 0, 0],
  ['A reação voltou quando o remédio foi dado de novo?', 2, -1, 0],
  ['Há outras causas (além do remédio) que poderiam explicar a reação?', -1, 2, 0],
  ['A reação apareceu com placebo?', -1, 1, 0],
  ['O remédio foi detectado no sangue (ou outro fluido) em concentração tóxica?', 1, 0, 0],
  ['A reação piorou com dose maior ou melhorou com dose menor?', 1, 0, 0],
  ['O paciente já teve reação parecida ao mesmo remédio (ou semelhante) antes?', 1, 0, 0],
  ['A reação foi confirmada por evidência objetiva?', 1, 0, 0],
] as const;
export type Resposta = 'sim' | 'nao' | 'nao_sei';
export function naranjo(respostas: Resposta[]) {
  const score = respostas.reduce((s, r, i) => s + (r === 'sim' ? NARANJO[i][1] : r === 'nao' ? NARANJO[i][2] : NARANJO[i][3]), 0);
  const causalidade = score >= 9 ? 'definida' : score >= 5 ? 'provavel' : score >= 1 ? 'possivel' : 'duvidosa';
  return { score, causalidade } as const;
}

export const notificarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  atendimento: z.string().trim().min(3).max(40).optional(),
  medicamento: z.string().trim().min(2).max(120),
  classe: z.enum(k(CLASSES)),
  lote: z.string().trim().min(1).max(40).optional(),
  fabricante: z.string().trim().min(2).max(120).optional(),
  dose: z.string().trim().min(1).max(60).optional(),
  via: z.string().trim().min(2).max(40).optional(),
  indicacao: z.string().trim().min(2).max(120).optional(),
  inicio_uso: dia.optional(),
  inicio_reacao: dia,
  descricao: z.string().trim().min(10).max(2000),
  ctcae: z.number().int().min(1).max(5).optional(),
  criterios: z.array(z.enum(k(CRITERIOS))).max(6).default([]),
  esperada: z.boolean().nullable().optional(),
  conduta: z.enum(k(CONDUTAS)),
  desfecho: z.enum(k(DESFECHOS)).default('desconhecido'),
  notificador_id: z.string().uuid().optional(),
}).strict();
export const avaliarSchema = z.object({
  farmaceutico_id: z.string().uuid(),
  respostas: z.array(z.enum(['sim', 'nao', 'nao_sei'])).length(10),
  nota: z.string().trim().min(3).max(2000).optional(),
  alergia: z.object({ gravidade: z.enum(['leve', 'moderada', 'grave', 'anafilaxia']) }).strict().optional(),
}).strict();
export const enviarSchema = z.object({ protocolo: z.string().trim().min(3).max(60) }).strict();
export const descartarSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const desfechoSchema = z.object({ desfecho: z.enum(k(DESFECHOS)), criterios: z.array(z.enum(k(CRITERIOS))).max(6).optional() }).strict();
export const listaSchema = z.object({
  situacao: z.enum(['pendentes', 'aberta', 'avaliada', 'notificada', 'descartada', 'todas']).default('pendentes'),
  busca: z.string().trim().max(60).optional(),
});
export const anoSchema = z.object({ ano: z.coerce.number().int().min(2000).max(2100).optional() });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `ram_${ano}`]);
  return `RAM-${ano}-${String(c.value).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- consultar

const R_SQL = `
  SELECT r.*, p.name AS paciente, p.medical_record, p.birth_date, a.protocol AS atendimento, n.name AS notificador, f.name AS farmaceutico
    FROM adverse_drug_reactions r JOIN patients p ON p.id = r.patient_id LEFT JOIN appointments a ON a.id = r.appointment_id
    LEFT JOIN professionals n ON n.id = r.reporter_id LEFT JOIN professionals f ON f.id = r.pharmacist_id`;

const iniciais = (nome: string) => nome.split(/\s+/).filter(Boolean).map((p) => p[0].toUpperCase()).join('');

function view(r: any, alertas: string[] = []) {
  const grave = (r.serious_criteria as string[]).length > 0;
  const prazo = new Date(new Date(r.reported_at).getTime() + (grave ? PRAZO_DIAS.grave : PRAZO_DIAS.nao_grave) * 86_400_000);
  return {
    id: r.id as string, codigo: r.code as string, situacao: r.status as 'aberta' | 'avaliada' | 'notificada' | 'descartada',
    paciente: { id: r.patient_id as string, nome: r.paciente as string, prontuario: r.medical_record as string, iniciais: iniciais(r.paciente) },
    atendimento: r.atendimento as string | null,
    medicamento: r.drug as string, classe: r.drug_class as keyof typeof CLASSES, lote: r.batch as string | null, fabricante: r.manufacturer as string | null,
    dose: r.dose as string | null, via: r.route as string | null, indicacao: r.indication as string | null,
    inicio_uso: r.drug_started_on as string | null, inicio_reacao: r.onset_on as string, descricao: r.description as string,
    ctcae: r.ctcae_grade as number | null, criterios: r.serious_criteria as string[], grave, esperada: r.expected as boolean | null,
    conduta: r.action_taken as keyof typeof CONDUTAS, desfecho: r.outcome as keyof typeof DESFECHOS,
    desfecho_atualizado: r.outcome_updated_at ? { por: r.outcome_updated_by as string, em: r.outcome_updated_at as Date } : null,
    notificacao: { por: r.reported_by as string, em: r.reported_at as Date, profissional: r.notificador as string | null },
    prazo_envio: prazo, atrasada: ['aberta', 'avaliada'].includes(r.status) && prazo < new Date(),
    avaliacao: r.assessed_at ? {
      farmaceutico: r.farmaceutico as string, respostas: r.naranjo_answers as Resposta[], naranjo: r.naranjo_score as number,
      causalidade: r.causality as string, nota: r.assessment_note as string | null, por: r.assessed_by as string, em: r.assessed_at as Date,
      alergia_registrada: !!r.allergy_id,
    } : null,
    envio: r.notified_at ? { protocolo: r.vigimed_protocol as string, por: r.notified_by as string, em: r.notified_at as Date } : null,
    descarte: r.discard_reason as string | null,
    alertas,
  };
}
export type Notificacao = ReturnType<typeof view>;

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${R_SQL} WHERE r.id = $1`, [id]);
  if (!r) throw notFound('Notificação');
  const alertas: string[] = [];
  const alg = await alergiasQueCasam(db, r.patient_id, [r.drug]);
  for (const a of alg) alertas.push(`Alergia já registrada no prontuário: ${a.substancia} (${a.gravidade})`);
  const { rows: ant } = await db.query(
    `SELECT code FROM adverse_drug_reactions WHERE patient_id = $1 AND id <> $2 AND status <> 'descartada' AND lower(drug) = lower($3) ORDER BY reported_at`,
    [r.patient_id, id, r.drug]);
  if (ant.length) alertas.push(`Outra notificação do mesmo remédio para o paciente: ${ant.map((x: any) => x.code).join(', ')}`);
  return view(r, alertas);
}

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const sit = q.situacao === 'pendentes' ? ['aberta', 'avaliada'] : q.situacao === 'todas' ? ['aberta', 'avaliada', 'notificada', 'descartada'] : [q.situacao];
  const { rows } = await db.query(
    `${R_SQL} WHERE r.status = ANY($1) AND ($2::text IS NULL OR upper(p.medical_record) = upper($2) OR upper(r.code) = upper($2) OR r.drug ILIKE '%' || $2 || '%')
      ORDER BY (cardinality(r.serious_criteria) > 0) DESC, r.reported_at ${q.situacao === 'pendentes' ? 'ASC' : 'DESC'} LIMIT 300`,
    [sit, q.busca || null]);
  const lista = rows.map((r: any) => view(r));
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'aberta')::int AS abertas, count(*) FILTER (WHERE status = 'avaliada')::int AS avaliadas,
            count(*) FILTER (WHERE status IN ('aberta','avaliada') AND cardinality(serious_criteria) > 0)::int AS graves_pendentes
       FROM adverse_drug_reactions`);
  return { notificacoes: lista, contagem: { ...c, atrasadas: lista.filter((n) => n.atrasada).length } };
}

export async function indicadores(db: Db, ctx: Ctx, q: z.infer<typeof anoSchema>) {
  const ano = q.ano ?? Number(hojeDe(ctx).slice(0, 4));
  const { rows: [t] } = await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE cardinality(serious_criteria) > 0)::int AS graves,
            count(*) FILTER (WHERE drug_class = 'quimioterapico')::int AS quimioterapicos,
            count(*) FILTER (WHERE status = 'notificada')::int AS notificadas,
            count(*) FILTER (WHERE status = 'notificada' AND notified_at <= reported_at
                              + make_interval(days => CASE WHEN cardinality(serious_criteria) > 0 THEN $2::int ELSE $3::int END))::int AS no_prazo,
            count(*) FILTER (WHERE causality = 'definida')::int AS definida, count(*) FILTER (WHERE causality = 'provavel')::int AS provavel,
            count(*) FILTER (WHERE causality = 'possivel')::int AS possivel, count(*) FILTER (WHERE causality = 'duvidosa')::int AS duvidosa
       FROM adverse_drug_reactions WHERE status <> 'descartada' AND extract(year FROM onset_on) = $1`, [ano, PRAZO_DIAS.grave, PRAZO_DIAS.nao_grave]);
  const { rows: top } = await db.query(
    `SELECT min(drug) AS medicamento, count(*)::int AS n FROM adverse_drug_reactions WHERE status <> 'descartada' AND extract(year FROM onset_on) = $1
      GROUP BY lower(drug) ORDER BY n DESC, 1 LIMIT 5`, [ano]);
  return {
    ano, total: t.total as number, graves: t.graves as number, quimioterapicos: t.quimioterapicos as number, notificadas: t.notificadas as number,
    envio_no_prazo_pct: t.notificadas ? Math.round((100 * t.no_prazo) / t.notificadas) : null,
    causalidade: { definida: t.definida as number, provavel: t.provavel as number, possivel: t.possivel as number, duvidosa: t.duvidosa as number },
    medicamentos: top.map((x: any) => ({ medicamento: x.medicamento as string, notificacoes: x.n as number })),
  };
}

// ---------------------------------------------------------------- registrar

export async function notificar(db: Db, ctx: Ctx, b: z.infer<typeof notificarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  let apptId: string | null = null;
  if (b.atendimento) {
    const { rows: [a] } = await db.query(`SELECT id, patient_id FROM appointments WHERE protocol = upper($1)`, [b.atendimento]);
    if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
    if (a.patient_id !== p.id) throw new AppError(422, 'ATENDIMENTO_DE_OUTRO_PACIENTE', 'O atendimento é de outro paciente');
    apptId = a.id;
  }
  const hoje = hojeDe(ctx);
  if (b.inicio_reacao > hoje) throw new AppError(422, 'DATA_FUTURA', 'A reação não pode começar no futuro');
  if (b.inicio_uso && b.inicio_uso > b.inicio_reacao) throw new AppError(422, 'DATAS_INVERTIDAS', 'O uso do remédio começa antes da reação');
  const criterios = [...new Set(b.criterios)];
  if (b.desfecho === 'obito' && !criterios.includes('obito')) criterios.push('obito');
  if (b.ctcae === 5 && b.desfecho !== 'obito') throw new AppError(422, 'CTCAE_5', 'Grau 5 do CTCAE é óbito: registre o desfecho');
  if (b.notificador_id) {
    const { rows: [n] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.notificador_id]);
    if (!n?.active) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'Profissional notificador inválido');
  }
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO adverse_drug_reactions (tenant_id, code, patient_id, appointment_id, drug, drug_class, batch, manufacturer, dose, route, indication,
       drug_started_on, onset_on, description, ctcae_grade, serious_criteria, expected, action_taken, outcome, reporter_id, reported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
    [ctx.tenantId, code, p.id, apptId, b.medicamento, b.classe, b.lote ?? null, b.fabricante ?? null, b.dose ?? null, b.via ?? null, b.indicacao ?? null,
     b.inicio_uso ?? null, b.inicio_reacao, b.descricao, b.ctcae ?? null, criterios, b.esperada ?? null, b.conduta, b.desfecho, b.notificador_id ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'adverse_drug_reaction', entityId: r.id, action: 'notificacao', newStatus: 'aberta',
    diff: { codigo: code, medicamento: b.medicamento, classe: b.classe, grave: criterios.length > 0 } });
  return ver(db, r.id);
}

async function daFicha(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM adverse_drug_reactions WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Notificação');
  return r;
}

export async function avaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliarSchema>) {
  const r = await daFicha(db, id);
  if (!['aberta', 'avaliada'].includes(r.status)) throw new AppError(409, 'NOTIFICACAO_FECHADA', 'A notificação já foi enviada ou descartada');
  const { rows: [f] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.farmaceutico_id]);
  if (!f?.active || f.kind !== 'farmaceutico') throw new AppError(422, 'FARMACEUTICO_INVALIDO', 'A avaliação de causalidade é de um farmacêutico ativo');
  const n = naranjo(b.respostas);
  let alergiaId: string | null = r.allergy_id;
  if (b.alergia && !alergiaId) {
    if (!['definida', 'provavel'].includes(n.causalidade))
      throw new AppError(422, 'CAUSALIDADE_FRACA', 'Só registre a alergia com causalidade definida ou provável');
    const { rows: [p] } = await db.query(`SELECT medical_record FROM patients WHERE id = $1`, [r.patient_id]);
    const { rows: [ja] } = await db.query(`SELECT id FROM patient_allergies WHERE patient_id = $1 AND lower(substance) = lower($2) AND status = 'ativa'`, [r.patient_id, r.drug]);
    alergiaId = ja?.id ?? (await registrarAlergia(db, ctx, {
      prontuario: p.medical_record, substancia: r.drug, categoria: r.drug_class === 'contraste' ? 'contraste' : 'medicamento',
      reacao: `${r.description.slice(0, 460)} (${r.code})`, gravidade: b.alergia.gravidade,
    })).id;
  }
  await db.query(
    `UPDATE adverse_drug_reactions SET status = 'avaliada', naranjo_answers = $2, naranjo_score = $3, causality = $4, pharmacist_id = $5, assessment_note = $6,
       assessed_at = now(), assessed_by = $7, allergy_id = $8 WHERE id = $1`,
    [id, b.respostas, n.score, n.causalidade, b.farmaceutico_id, b.nota ?? null, ator(ctx), alergiaId]);
  await audit(db, ctx, { entity: 'adverse_drug_reaction', entityId: id, action: 'avaliacao', oldStatus: r.status, newStatus: 'avaliada',
    diff: { naranjo: n.score, causalidade: n.causalidade, alergia: !!alergiaId && alergiaId !== r.allergy_id } });
  return ver(db, id);
}

export async function enviar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof enviarSchema>) {
  const r = await daFicha(db, id);
  if (r.status === 'aberta') throw new AppError(422, 'SEM_AVALIACAO', 'Avalie a causalidade antes de registrar o envio ao VigiMed');
  if (r.status !== 'avaliada') throw new AppError(409, 'NOTIFICACAO_FECHADA', 'A notificação já foi enviada ou descartada');
  await db.query(`UPDATE adverse_drug_reactions SET status = 'notificada', vigimed_protocol = $2, notified_at = now(), notified_by = $3 WHERE id = $1`,
    [id, b.protocolo, ator(ctx)]);
  await audit(db, ctx, { entity: 'adverse_drug_reaction', entityId: id, action: 'envio', oldStatus: 'avaliada', newStatus: 'notificada', diff: { protocolo: b.protocolo } });
  return ver(db, id);
}

export async function descartar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof descartarSchema>) {
  const r = await daFicha(db, id);
  if (!['aberta', 'avaliada'].includes(r.status)) throw new AppError(409, 'NOTIFICACAO_FECHADA', 'A notificação já foi enviada ou descartada');
  await db.query(`UPDATE adverse_drug_reactions SET status = 'descartada', discard_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'adverse_drug_reaction', entityId: id, action: 'descarte', oldStatus: r.status, newStatus: 'descartada', reason: b.motivo });
  return ver(db, id);
}

/** O desfecho segue o paciente: atualizável até depois do envio (o VigiMed aceita seguimento). */
export async function atualizarDesfecho(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desfechoSchema>) {
  const r = await daFicha(db, id);
  if (r.status === 'descartada') throw new AppError(409, 'NOTIFICACAO_FECHADA', 'A notificação foi descartada');
  const criterios = [...new Set([...(r.serious_criteria as string[]), ...(b.criterios ?? [])])];
  if (b.desfecho === 'obito' && !criterios.includes('obito')) criterios.push('obito');
  if (r.outcome === 'obito' && b.desfecho !== 'obito') throw new AppError(422, 'OBITO', 'O óbito não pode ser trocado por outro desfecho');
  await db.query(`UPDATE adverse_drug_reactions SET outcome = $2, serious_criteria = $3, outcome_updated_at = now(), outcome_updated_by = $4 WHERE id = $1`,
    [id, b.desfecho, criterios, ator(ctx)]);
  await audit(db, ctx, { entity: 'adverse_drug_reaction', entityId: id, action: 'desfecho', diff: { de: r.outcome, para: b.desfecho, criterios } });
  return ver(db, id);
}

// ---------------------------------------------------------------- exportação (VigiMed)

export async function exportar(db: Db, ctx: Ctx, q: z.infer<typeof anoSchema>) {
  const ano = q.ano ?? Number(hojeDe(ctx).slice(0, 4));
  const { rows } = await db.query(`${R_SQL} WHERE r.status IN ('avaliada','notificada') AND extract(year FROM r.onset_on) = $1 ORDER BY r.onset_on, r.code`, [ano]);
  const cols = ['codigo', 'iniciais', 'nascimento', 'medicamento', 'classe', 'lote', 'fabricante', 'dose', 'via', 'indicacao', 'inicio_uso', 'inicio_reacao',
    'descricao', 'ctcae', 'grave', 'criterios', 'esperada', 'conduta', 'desfecho', 'naranjo', 'causalidade', 'protocolo_vigimed'];
  const linhas = [cols.join(';')];
  for (const r of rows) {
    const n = view(r);
    const reg: Record<string, unknown> = {
      codigo: n.codigo, iniciais: n.paciente.iniciais, nascimento: r.birth_date, medicamento: n.medicamento, classe: CLASSES[n.classe], lote: n.lote,
      fabricante: n.fabricante, dose: n.dose, via: n.via, indicacao: n.indicacao, inicio_uso: n.inicio_uso, inicio_reacao: n.inicio_reacao,
      descricao: n.descricao, ctcae: n.ctcae, grave: n.grave ? 'sim' : 'nao', criterios: n.criterios.join('+'),
      esperada: n.esperada === null ? 'nao_sei' : n.esperada ? 'sim' : 'nao', conduta: CONDUTAS[n.conduta], desfecho: DESFECHOS[n.desfecho],
      naranjo: n.avaliacao?.naranjo, causalidade: n.avaliacao?.causalidade, protocolo_vigimed: n.envio?.protocolo,
    };
    linhas.push(cols.map((c) => celula(reg[c])).join(';'));
  }
  await audit(db, ctx, { entity: 'relatorio', entityId: 'farmacovigilancia', action: 'exportacao', diff: { ano, linhas: rows.length } });
  return { nome: `ligasystem-farmacovigilancia-${ano}.csv`, csv: '﻿' + linhas.join('\r\n') + '\r\n', linhas: rows.length };
}
