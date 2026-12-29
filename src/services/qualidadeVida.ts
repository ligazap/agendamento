/**
 * Qualidade de vida do paciente (ADR-711).
 *  - Questionário próprio do Croft (os conhecidos, como os da EORTC, pedem licença): 8 perguntas sobre a última semana, em
 *    4 temas, e uma nota geral de 0 a 10. Não é instrumento validado: serve para comparar o paciente com ele mesmo ao longo
 *    do tratamento, não para comparar pacientes nem para decidir conduta sozinho.
 *  - Cada tema e a nota geral viram 0 a 100 (maior é melhor); o total é a média dos cinco.
 *  - Piora: o total cai 15 pontos ou mais, ou um tema cai 25 ou mais, em relação à resposta anterior; ou o total fica abaixo
 *    de 40. A resposta com piora vai para a revisão da equipe, uma vez.
 *  - Portal: para quem está em tratamento (quimioterapia ou radioterapia nos últimos 180 dias ou marcada) ou já respondeu
 *    com a equipe; uma vez a cada 7 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { QUEDA_TOTAL: 15, QUEDA_TEMA: 25, PISO: 40, PORTAL_DIAS: 7, TRATAMENTO_DIAS: 180 } as const;
export const TEMAS = { corpo: 'Corpo', dia_a_dia: 'Dia a dia', emocoes: 'Emoções', convivio: 'Convívio', geral: 'Nota geral' } as const;
type Tema = keyof typeof TEMAS;
export const OPCOES = ['Nada', 'Um pouco', 'Mais ou menos', 'Bastante', 'Muito'] as const;
/** `bom`: quanto maior a resposta, melhor; nas outras, maior é pior. */
export const PERGUNTAS = [
  { id: 'energia', tema: 'corpo', texto: 'Tive energia para o meu dia', bom: true },
  { id: 'dor', tema: 'corpo', texto: 'Dor, enjoo ou outro mal-estar me atrapalhou', bom: false },
  { id: 'tarefas', tema: 'dia_a_dia', texto: 'Consegui fazer as minhas tarefas em casa ou no trabalho', bom: true },
  { id: 'cuidado', tema: 'dia_a_dia', texto: 'Precisei de ajuda para tomar banho, me vestir ou comer', bom: false },
  { id: 'tristeza', tema: 'emocoes', texto: 'Senti tristeza, medo ou preocupação', bom: false },
  { id: 'prazer', tema: 'emocoes', texto: 'Aproveitei coisas de que gosto', bom: true },
  { id: 'apoio', tema: 'convivio', texto: 'Senti apoio da família, dos amigos ou de outras pessoas', bom: true },
  { id: 'peso', tema: 'convivio', texto: 'O tratamento pesou na família, no trabalho ou no dinheiro', bom: false },
] as const satisfies readonly { id: string; tema: Tema; texto: string; bom: boolean }[];

const escala = z.number().int().min(0).max(4);
const respostas = z.object({ energia: escala, dor: escala, tarefas: escala, cuidado: escala, tristeza: escala, prazer: escala, apoio: escala, peso: escala, geral: z.number().int().min(0).max(10) }).strict();
type Respostas = z.infer<typeof respostas>;
const observacao = z.string().trim().min(2).max(1000).optional();
export const portalSchema = z.object({ respostas, observacao }).strict();
export const equipeSchema = z.object({ prontuario: z.string().trim().min(1).max(40), respostas, observacao }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const revisarSchema = z.object({ conduta: z.string().trim().min(3).max(1000) }).strict();

export function pontuar(r: Respostas) {
  const temas = {} as Record<Tema, number>;
  for (const t of ['corpo', 'dia_a_dia', 'emocoes', 'convivio'] as const) {
    const ps = PERGUNTAS.filter((p) => p.tema === t).map((p) => (p.bom ? r[p.id] : 4 - r[p.id]) * 25);
    temas[t] = Math.round(ps.reduce((a, b) => a + b, 0) / ps.length);
  }
  temas.geral = r.geral * 10;
  return { total: Math.round(Object.values(temas).reduce((a, b) => a + b, 0) / 5), temas };
}
export function piora(agora: ReturnType<typeof pontuar>, antes: ReturnType<typeof pontuar> | null) {
  const m: string[] = [];
  if (antes && antes.total - agora.total >= REGRAS.QUEDA_TOTAL) m.push(`Caiu de ${antes.total} para ${agora.total}`);
  if (antes) for (const t of Object.keys(TEMAS) as Tema[]) if (antes.temas[t] - agora.temas[t] >= REGRAS.QUEDA_TEMA) m.push(`${TEMAS[t]}: de ${antes.temas[t]} para ${agora.temas[t]}`);
  if (agora.total < REGRAS.PISO) m.push(`Total baixo (${agora.total} de 100)`);
  return m;
}

const SQL = `SELECT q.*, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone FROM quality_of_life_answers q JOIN patients p ON p.id = q.patient_id`;
const view = (q: any) => ({ id: q.id as string, codigo: q.code as string, em: q.answered_at as Date, canal: q.channel as 'portal' | 'equipe', registrado_por: q.recorded_by as string,
  paciente: { nome: q.paciente as string, prontuario: q.medical_record as string, telefone: q.telefone as string | null },
  total: q.score as number, anterior: q.previous_score as number | null, temas: q.domains as Record<Tema, number>, ciclo: q.cycle_number as number | null, observacao: q.note as string | null,
  respostas: PERGUNTAS.map((p) => ({ texto: p.texto, resposta: OPCOES[(q.answers as any)[p.id]] })), nota_geral: (q.answers as Respostas).geral,
  piora: q.worsened as boolean, motivos: q.reasons as string[], revisao: q.reviewed_at ? { em: q.reviewed_at as Date, por: q.reviewed_by as string, conduta: q.review_note as string } : null });

export async function fila(db: Db) {
  const { rows } = await db.query(`${SQL} WHERE q.worsened AND q.reviewed_at IS NULL ORDER BY q.answered_at LIMIT 200`);
  const { rows: ult } = await db.query(`${SQL} WHERE q.answered_at > now() - interval '30 days' ORDER BY q.answered_at DESC LIMIT 100`);
  const { rows: [c] } = await db.query(`SELECT count(*)::int AS n, count(DISTINCT patient_id)::int AS pacientes, count(*) FILTER (WHERE worsened)::int AS piora, count(*) FILTER (WHERE channel = 'portal')::int AS portal
      FROM quality_of_life_answers WHERE answered_at > now() - interval '30 days'`);
  return { revisar: rows.map(view), recentes: ult.map(view), temas: TEMAS, regras: REGRAS, resumo: { a_revisar: rows.length, respostas_30d: c.n as number, pacientes_30d: c.pacientes as number, piora_30d: c.piora as number, portal_30d: c.portal as number } };
}
/** O que o consultório precisa para aplicar o questionário. */
export const formulario = () => ({ perguntas: PERGUNTAS.map((p) => ({ id: p.id, tema: TEMAS[p.tema], texto: p.texto })), opcoes: OPCOES });

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]);
  if (!p) throw notFound('Paciente');
  const { rows } = await db.query(`${SQL} WHERE q.patient_id = $1 ORDER BY q.answered_at DESC LIMIT 60`, [p.id]), l = rows.map(view), t = [...l].reverse();
  const serie = (nome: string, v: (x: ReturnType<typeof view>) => number) => ({ ficha: '', campo: nome, unidade: '', min: 0, max: 100, coluna: 'Ciclo ou código', pontos: t.map((x) => ({ em: x.em, valor: v(x), codigo: x.ciclo ? `Ciclo ${x.ciclo}` : x.codigo })) });
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, respostas: l, temas: TEMAS,
    series: t.length > 1 ? [serie('Total', (x) => x.total), ...(Object.keys(TEMAS) as Tema[]).map((k) => serie(TEMAS[k], (x) => x.temas[k]))] : [] };
}

async function gravar(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof portalSchema>, canal: 'portal' | 'equipe') {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('qdv:' || $1::text))`, [patientId]);
  const { rows: [ant] } = await db.query(`SELECT score, domains, answered_at, form_version FROM quality_of_life_answers WHERE patient_id = $1 ORDER BY answered_at DESC LIMIT 1`, [patientId]);
  if (canal === 'portal' && ant && Date.now() - +ant.answered_at < REGRAS.PORTAL_DIAS * 864e5) throw new AppError(422, 'JA_RESPONDEU', 'Você já respondeu nesta semana. Obrigado!');
  const p = pontuar(b.respostas), motivos = piora(p, ant ? { total: ant.score, temas: ant.domains } : null);
  // o ciclo é o da última infusão feita, para ler a curva junto com o tratamento
  const { rows: [ci] } = await db.query(`SELECT id, cycle_number FROM appointments WHERE patient_id = $1 AND type = 'medicacao' AND status IN ('realizado', 'em_atendimento') AND start_at <= now() AND start_at > now() - interval '60 days' ORDER BY start_at DESC LIMIT 1`, [patientId]);
  const ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `qdv_${ano}`]);
  const { rows: [r] } = await db.query(
    `INSERT INTO quality_of_life_answers (tenant_id, code, patient_id, channel, answers, note, score, domains, previous_score, worsened, reasons, appointment_id, cycle_number, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, `QDV-${ano}-${String(n.value).padStart(6, '0')}`, patientId, canal, JSON.stringify(b.respostas), b.observacao ?? null, p.total, JSON.stringify(p.temas), ant?.score ?? null, motivos.length > 0, motivos,
     ci?.id ?? null, ci?.cycle_number ?? null, canal === 'portal' ? `${ctx.actorName} (portal do paciente)` : ator(ctx)]);
  await audit(db, ctx, { entity: 'quality_of_life', entityId: r.id, action: 'resposta', newStatus: motivos.length ? 'com_piora' : 'sem_piora', diff: { canal, total: p.total } });
  const { rows: [x] } = await db.query(`${SQL} WHERE q.id = $1`, [r.id]);
  return view(x);
}
export async function responderEquipe(db: Db, ctx: Ctx, b: z.infer<typeof equipeSchema>) {
  const { prontuario, ...resto } = b;
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE upper(medical_record) = upper($1)`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return gravar(db, ctx, p.id, resto, 'equipe');
}
export async function responderPortal(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof portalSchema>) {
  if (!(await situacaoPortal(db, patientId)).oferece) throw new AppError(404, 'NAO_OFERECIDO', 'O questionário é para quem está em tratamento. Fale com a equipe.');
  return gravar(db, ctx, patientId, b, 'portal');
}
export async function revisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revisarSchema>) {
  const { rows: [q] } = await db.query(`SELECT worsened, reviewed_at FROM quality_of_life_answers WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw notFound('Resposta');
  if (!q.worsened) throw new AppError(422, 'SEM_PIORA', 'Esta resposta não teve piora: não precisa de revisão');
  if (q.reviewed_at) throw new AppError(409, 'JA_REVISADA', 'Esta resposta já foi revisada');
  await db.query(`UPDATE quality_of_life_answers SET reviewed_at = now(), reviewed_by = $2, review_note = $3 WHERE id = $1`, [id, ator(ctx), b.conduta]);
  await audit(db, ctx, { entity: 'quality_of_life', entityId: id, action: 'revisao', oldStatus: 'com_piora', newStatus: 'revisada' });
  const { rows: [x] } = await db.query(`${SQL} WHERE q.id = $1`, [id]);
  return view(x);
}

// ---------------------------------------------------------------- portal
/** $1 = paciente. Entra na consulta única do painel do portal. */
export const PORTAL_SQL = `(SELECT json_build_object('ultima', (SELECT max(answered_at) FROM quality_of_life_answers WHERE patient_id = $1),
    'tratamento', EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = $1 AND (a.type = 'medicacao' OR a.radiotherapy_course_id IS NOT NULL)
       AND ((a.status IN ('realizado', 'em_atendimento') AND a.start_at > now() - interval '${REGRAS.TRATAMENTO_DIAS} days') OR (a.status IN ('agendado', 'confirmado') AND a.end_at > now()))))) AS qualidade_vida`;
export function portalDe(x: { ultima: string | null; tratamento: boolean }) {
  const libera = x.ultima ? new Date(+new Date(x.ultima) + REGRAS.PORTAL_DIAS * 864e5) : null;
  return { oferece: x.tratamento || !!x.ultima, ultima: x.ultima ? new Date(x.ultima) : null, libera, pode: (x.tratamento || !!x.ultima) && (!libera || libera <= new Date()) };
}
export async function situacaoPortal(db: Db, patientId: string) {
  const { rows: [x] } = await db.query(`SELECT ${PORTAL_SQL}`, [patientId]);
  return portalDe(x.qualidade_vida);
}
