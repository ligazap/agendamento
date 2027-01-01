/**
 * Prevenção de trombose no paciente internado (ADR-735).
 *  - Até 24 horas da entrada, a equipe avalia o risco: escala de Padua (paciente clínico) ou de Caprini (cirúrgico). Os pontos da idade saem do cadastro.
 *  - Na mesma avaliação entra o risco de sangramento. A decisão é do médico: remédio, meia ou compressor, os dois, já anticoagulado ou nenhuma.
 *  - Risco sem prevenção, ou remédio com risco de sangramento, exige o motivo.
 *  - A lista aponta quem está sem avaliação, quem tem remédio decidido e não prescrito, e quem precisa de nova avaliação: a cada 3 dias,
 *    depois de uma cirurgia ou quando as plaquetas caem com o remédio em uso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { idadeHoje } from './dia.js';
import { INTERNADOS, ULTIMO_EXAME, exigirMedico, internado, medicos } from './internados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { AVALIAR_H: 24, REAVALIAR_H: 72, PRESCREVER_H: 4, PLAQUETAS: 50000, INR: 1.5 } as const;
type Fator = { nome: string; pontos: number };
export const PADUA: Record<string, Fator> = {
  cancer: { nome: 'Câncer ativo ou tratamento nos últimos 6 meses', pontos: 3 }, tev_previo: { nome: 'Trombose ou embolia anterior', pontos: 3 }, mobilidade: { nome: 'Acamado ou só vai ao banheiro, por 3 dias ou mais', pontos: 3 }, trombofilia: { nome: 'Trombofilia conhecida', pontos: 3 },
  trauma_cirurgia: { nome: 'Trauma ou cirurgia no último mês', pontos: 2 }, coracao_pulmao: { nome: 'Insuficiência cardíaca ou respiratória', pontos: 1 }, infarto_avc: { nome: 'Infarto ou AVC agudo', pontos: 1 },
  infeccao_reumato: { nome: 'Infecção aguda ou doença reumatológica', pontos: 1 }, obesidade: { nome: 'IMC de 30 ou mais', pontos: 1 }, hormonio: { nome: 'Tratamento hormonal em uso', pontos: 1 },
};
export const CAPRINI: Record<string, Fator> = {
  cirurgia_menor: { nome: 'Cirurgia pequena', pontos: 1 }, imc25: { nome: 'IMC acima de 25', pontos: 1 }, edema: { nome: 'Pernas inchadas', pontos: 1 }, varizes: { nome: 'Varizes', pontos: 1 }, gestacao: { nome: 'Gestação ou pós-parto', pontos: 1 },
  aborto: { nome: 'Abortos de repetição ou natimorto sem causa', pontos: 1 }, hormonio: { nome: 'Anticoncepcional ou reposição hormonal', pontos: 1 }, sepse: { nome: 'Sepse no último mês', pontos: 1 }, pulmao: { nome: 'Doença pulmonar grave ou pneumonia no último mês', pontos: 1 },
  dpoc: { nome: 'DPOC', pontos: 1 }, infarto: { nome: 'Infarto agudo', pontos: 1 }, ic: { nome: 'Insuficiência cardíaca no último mês', pontos: 1 }, dii: { nome: 'Doença inflamatória intestinal', pontos: 1 }, repouso: { nome: 'Em repouso no leito', pontos: 1 },
  cirurgia_maior: { nome: 'Cirurgia de mais de 45 minutos, aberta ou por vídeo', pontos: 2 }, cancer: { nome: 'Câncer atual ou anterior', pontos: 2 }, acamado: { nome: 'Acamado há mais de 72 horas', pontos: 2 }, gesso: { nome: 'Perna imobilizada', pontos: 2 }, cateter: { nome: 'Cateter venoso central', pontos: 2 },
  tev_previo: { nome: 'Trombose ou embolia anterior', pontos: 3 }, tev_familia: { nome: 'Trombose na família', pontos: 3 }, trombofilia: { nome: 'Trombofilia conhecida', pontos: 3 }, hit: { nome: 'Plaquetopenia induzida por heparina', pontos: 3 },
  avc: { nome: 'AVC no último mês', pontos: 5 }, artroplastia: { nome: 'Prótese de quadril ou joelho', pontos: 5 }, fratura: { nome: 'Fratura de quadril, pelve ou perna no último mês', pontos: 5 }, medular: { nome: 'Lesão medular no último mês', pontos: 5 }, politrauma: { nome: 'Politrauma no último mês', pontos: 5 },
};
export const SANGRAMENTO = { ativo: 'Sangramento ativo', plaquetas: 'Plaquetas abaixo de 50 mil', coagulacao: 'INR acima de 1,5 ou doença da coagulação', ulcera: 'Úlcera gastroduodenal ativa', recente: 'Sangramento importante nos últimos 3 meses',
  sistema_nervoso: 'Cirurgia ou lesão recente no cérebro, na medula ou no olho', puncao: 'Punção lombar ou peridural nas últimas 12 horas ou prevista', hit: 'Plaquetopenia induzida por heparina' } as const;
export const DECISOES = { farmacologica: 'Remédio', mecanica: 'Meia ou compressor', combinada: 'Remédio e compressor', ja_anticoagulado: 'Já usa anticoagulante em dose plena', nenhuma: 'Nenhuma' } as const;
export const RISCOS = { baixo: 'baixo', moderado: 'moderado', alto: 'alto' } as const;
const ESCALAS = { padua: PADUA, caprini: CAPRINI } as const;
const unicos = (l: string[]) => new Set(l).size === l.length;
export const avaliarSchema = z.object({ paciente_id: z.string().uuid(), escala: z.enum(['padua', 'caprini']), fatores: z.array(z.string().max(30)).max(40).refine(unicos, 'item repetido'),
  sangramento: z.array(z.enum(Object.keys(SANGRAMENTO) as [keyof typeof SANGRAMENTO, ...(keyof typeof SANGRAMENTO)[]])).max(8).refine(unicos, 'item repetido'),
  decisao: z.enum(Object.keys(DECISOES) as [keyof typeof DECISOES, ...(keyof typeof DECISOES)[]]), motivo: z.string().trim().min(5).max(500).optional(), medico_id: z.string().uuid() }).strict()
  .superRefine((b, c) => { b.fatores.forEach((f, i) => { if (!Object.hasOwn(ESCALAS[b.escala], f)) c.addIssue({ code: 'custom', message: 'Fator fora da escala', path: ['fatores', i] }); }); });

export const pontosIdade = (escala: 'padua' | 'caprini', idade: number | null) => (idade == null ? 0 : escala === 'padua' ? (idade >= 70 ? 1 : 0) : idade >= 75 ? 3 : idade >= 61 ? 2 : idade >= 41 ? 1 : 0);
export function classificar(escala: 'padua' | 'caprini', fatores: string[], idade: number | null) {
  const pontos = fatores.reduce((s, f) => s + ESCALAS[escala][f].pontos, 0) + pontosIdade(escala, idade);
  return { pontos, risco: (escala === 'padua' ? (pontos >= 4 ? 'alto' : 'baixo') : pontos >= 5 ? 'alto' : pontos >= 3 ? 'moderado' : 'baixo') as keyof typeof RISCOS };
}
/** Anticoagulante com prescrição de horário valendo. */
const REMEDIO = `(SELECT string_agg(o.drug || ' ' || o.dose, ', ' ORDER BY o.created_at) FROM med_orders o WHERE o.patient_id = i.patient_id AND o.active AND o.ends_at > now() AND o.drug ~* '(heparin|enoxaparin|dalteparin|nadroparin|fondaparinux|rivaroxaban|apixaban|dabigatran|edoxaban|varfarin)')`;
const CIRURGIA = `(SELECT max(coalesce(c.finished_at, c.end_at)) FROM appointments c WHERE c.patient_id = i.patient_id AND c.type = 'cirurgia' AND c.status = 'realizado' AND coalesce(c.finished_at, c.end_at) > now() - interval '30 days')`;
/** Cada internado com a última avaliação desta internação, a situação e o prazo. */
export const SITUACAO = `SELECT y.*, CASE WHEN y.av_id IS NULL THEN 'sem_avaliacao' WHEN y.caiu OR y.operou OR y.av_em < now() - interval '${REGRAS.REAVALIAR_H} hours' THEN 'reavaliar' WHEN y.decision IN ('farmacologica', 'combinada', 'ja_anticoagulado') AND y.remedio IS NULL THEN 'sem_prescricao' ELSE 'em_dia' END AS situacao,
    CASE WHEN y.av_id IS NULL THEN y.desde + interval '${REGRAS.AVALIAR_H} hours' WHEN y.caiu THEN (y.plaq->>'em')::timestamptz + interval '${REGRAS.PRESCREVER_H} hours' WHEN y.operou THEN y.cirurgia_em + interval '${REGRAS.AVALIAR_H} hours'
      WHEN y.decision IN ('farmacologica', 'combinada', 'ja_anticoagulado') AND y.remedio IS NULL AND y.av_em >= now() - interval '${REGRAS.REAVALIAR_H} hours' THEN y.av_em + interval '${REGRAS.PRESCREVER_H} hours' ELSE y.av_em + interval '${REGRAS.REAVALIAR_H} hours' END AS prazo
  FROM (SELECT x.*, coalesce((x.plaq->>'valor')::numeric < ${REGRAS.PLAQUETAS} AND (x.plaq->>'em')::timestamptz > x.av_em AND (x.decision IN ('farmacologica', 'combinada', 'ja_anticoagulado') OR x.remedio IS NOT NULL), false) AS caiu, coalesce(x.cirurgia_em > x.av_em, false) AS operou
    FROM (SELECT i.*, v.id AS av_id, v.scale, v.factors, v.score, v.risk, v.bleeding, v.decision, v.reason, v.professional_id AS av_medico, v.created_by AS av_por, v.created_at AS av_em, ${REMEDIO} AS remedio, ${CIRURGIA} AS cirurgia_em, ${ULTIMO_EXAME('i.patient_id', 'PLAQ', 7)} AS plaq
      FROM (${INTERNADOS}) i LEFT JOIN LATERAL (SELECT * FROM vte_assessments t WHERE t.patient_id = i.patient_id AND t.created_at >= i.desde ORDER BY t.created_at DESC LIMIT 1) v ON true) x) y`;
export type Situacao = 'sem_avaliacao' | 'sem_prescricao' | 'reavaliar' | 'em_dia';
export const SITUACOES: Record<Situacao, string> = { sem_avaliacao: 'Sem avaliação', sem_prescricao: 'Remédio não prescrito', reavaliar: 'Avaliar de novo', em_dia: 'Em dia' };

const nomes = (r: any) => (r.factors as string[]).map((f) => ESCALAS[r.scale as 'padua' | 'caprini'][f]?.nome ?? f);
const avaliacao = (r: any) => (r.av_id ? { id: r.av_id as string, escala: r.scale as 'padua' | 'caprini', fatores: r.factors as string[], fatores_nomes: nomes(r), pontos: r.score as number, risco: r.risk as keyof typeof RISCOS, sangramento: r.bleeding as (keyof typeof SANGRAMENTO)[],
  sangramento_nomes: (r.bleeding as (keyof typeof SANGRAMENTO)[]).map((s) => SANGRAMENTO[s]), decisao: r.decision as keyof typeof DECISOES, decisao_nome: DECISOES[r.decision as keyof typeof DECISOES], motivo: r.reason as string | null, medico: r.medico as string, por: r.av_por as string, em: r.av_em as Date } : null);
const COMPLETA = `SELECT s.*, p.name, p.medical_record, p.birth_date::text AS nascimento, m.name AS medico, ${ULTIMO_EXAME('s.patient_id', 'INR', 7)} AS inr, ${ULTIMO_EXAME('s.patient_id', 'CREAT', 7)} AS creat,
    EXISTS (SELECT 1 FROM vascular_devices d WHERE d.patient_id = s.patient_id AND d.status = 'ativo') AS cateter, (SELECT t.factors FROM vte_assessments t WHERE t.patient_id = s.patient_id AND t.created_at < s.desde AND t.scale = 'padua' ORDER BY t.created_at DESC LIMIT 1) AS antes
  FROM (${SITUACAO}) s JOIN patients p ON p.id = s.patient_id LEFT JOIN professionals m ON m.id = s.av_medico`;
function view(r: any, ctx: Ctx) {
  const idade = r.nascimento ? idadeHoje(r.nascimento, ctx.timezone) : null, v = (x: any) => (x ? { valor: Number(x.valor), em: x.em as string } : null), plaq = v(r.plaq), inr = v(r.inr), a = avaliacao(r);
  const motivo = r.situacao !== 'reavaliar' ? null : r.caiu ? `plaquetas em ${plaq!.valor.toLocaleString('pt-BR')} depois da avaliação` : r.operou ? 'operou depois da avaliação' : 'avaliação com mais de 3 dias';
  // o que o sistema já sabe entra marcado na tela; a equipe confere
  const herda = (['tev_previo', 'trombofilia', 'cancer'] as const).filter((f) => r.antes?.includes(f)), cir = !!r.cirurgia_em;
  return { paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string, idade }, leito: r.leito as string, unidade: r.unidade as string | null, desde: r.desde as Date, situacao: r.situacao as Situacao, situacao_nome: SITUACOES[r.situacao as Situacao], motivo_reavaliar: motivo,
    prazo: r.prazo as Date, atrasada: r.situacao !== 'em_dia' && +new Date(r.prazo) < Date.now(), remedio: r.remedio as string | null, avaliacao: a, exames: { plaquetas: plaq, inr, creatinina: v(r.creat) },
    sugestao: { escala: a?.escala ?? (cir ? 'caprini' as const : 'padua' as const), padua: [...new Set([...(a?.escala === 'padua' ? a.fatores : herda), ...(cir ? ['trauma_cirurgia'] : [])])], caprini: [...new Set([...(a?.escala === 'caprini' ? a.fatores : herda), ...(r.cateter ? ['cateter'] : [])])],
      sangramento: [plaq && plaq.valor < REGRAS.PLAQUETAS ? 'plaquetas' as const : null, inr && inr.valor > REGRAS.INR ? 'coagulacao' as const : null].filter((x) => x !== null), pontos_idade: { padua: pontosIdade('padua', idade), caprini: pontosIdade('caprini', idade) } } };
}
export type Item = ReturnType<typeof view>;
const PESO: Record<Situacao, number> = { sem_prescricao: 0, sem_avaliacao: 1, reavaliar: 2, em_dia: 3 };

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${COMPLETA} ORDER BY s.prazo LIMIT 500`), l = rows.map((r) => view(r, ctx));
  l.sort((x, y) => Number(y.atrasada) - Number(x.atrasada) || PESO[x.situacao] - PESO[y.situacao] || +new Date(x.prazo) - +new Date(y.prazo));
  const n = (s: Situacao) => l.filter((x) => x.situacao === s).length, risco = l.filter((x) => x.avaliacao && x.avaliacao.risco !== 'baixo');
  // indicador: primeira avaliação de cada internação dos últimos 30 dias, no prazo de 24 horas
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS internacoes, count(*) FILTER (WHERE q.primeira <= q.entrada + interval '${REGRAS.AVALIAR_H} hours')::int AS no_prazo FROM (
      SELECT x.entrada, (SELECT min(v.created_at) FROM vte_assessments v WHERE v.patient_id = a.patient_id AND v.created_at >= x.entrada - interval '4 hours') AS primeira
        FROM (SELECT l.entity_id, min(l.created_at) AS entrada FROM audit_logs l WHERE l.entity = 'bed_reservation' AND l.action = 'internacao' GROUP BY l.entity_id) x JOIN bed_reservations br ON br.id::text = x.entity_id JOIN beds b ON b.id = br.bed_id JOIN appointments a ON a.id = br.appointment_id
       WHERE in_branch(b.branch_id) AND x.entrada BETWEEN now() - interval '30 days' AND now() - interval '${REGRAS.AVALIAR_H} hours') q`);
  return { internados: l, resumo: { internados: l.length, sem_avaliacao: n('sem_avaliacao'), sem_prescricao: n('sem_prescricao'), reavaliar: n('reavaliar'), atrasadas: l.filter((x) => x.atrasada).length, em_risco: risco.length, sem_prevencao: risco.filter((x) => x.avaliacao!.decisao === 'nenhuma').length },
    indicador: { ...(t as { internacoes: number; no_prazo: number }), pct: t.internacoes ? Math.round((t.no_prazo / t.internacoes) * 100) : null }, medicos: await medicos(db), formulario: { padua: PADUA, caprini: CAPRINI, sangramento: SANGRAMENTO, decisoes: DECISOES }, regras: REGRAS };
}
export async function situacaoDe(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [r] } = await db.query(`${COMPLETA} WHERE s.patient_id = $1`, [patientId]);
  return r ? view(r, ctx) : null;
}
export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliarSchema>) {
  const i = await internado(db, b.paciente_id), atual = (await situacaoDe(db, ctx, b.paciente_id))!; await exigirMedico(db, b.medico_id);
  const { pontos, risco } = classificar(b.escala, b.fatores, atual.paciente.idade), sangra = [...new Set([...b.sangramento, ...atual.sugestao.sangramento])], remedio = ['farmacologica', 'combinada'].includes(b.decisao);
  if (!b.motivo && risco !== 'baixo' && b.decisao === 'nenhuma') throw new AppError(422, 'MOTIVO_OBRIGATORIO', `Risco ${risco} sem prevenção: explique o motivo`);
  if (!b.motivo && risco === 'alto' && b.decisao === 'mecanica' && !sangra.length) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Risco alto e sem risco de sangramento: explique por que não usar o remédio');
  if (!b.motivo && remedio && sangra.length) throw new AppError(422, 'MOTIVO_OBRIGATORIO', `Há risco de sangramento (${sangra.map((s) => SANGRAMENTO[s].toLowerCase()).join(', ')}): explique por que usar o remédio`);
  const { rows: [r] } = await db.query(`INSERT INTO vte_assessments (tenant_id, patient_id, reservation_id, scale, factors, score, risk, bleeding, decision, reason, professional_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, b.paciente_id, i.reservation_id, b.escala, b.fatores, pontos, risco, sangra, b.decisao, b.motivo ?? null, b.medico_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'vte_assessment', entityId: r.id, action: 'avaliacao', newStatus: b.decisao, diff: { paciente: b.paciente_id, escala: b.escala, pontos, risco } });
  return (await situacaoDe(db, ctx, b.paciente_id))!;
}
/** Meu dia: internados com algo a fazer; o destaque é o que passou do prazo. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE k.prazo < now())::int AS extra FROM (${SITUACAO}) k WHERE k.situacao <> 'em_dia'`;
