/**
 * Engajamento da equipe (ADR-440 a ADR-449).
 *  - Banco de ideias: qualquer pessoa da equipe propõe; a equipe vota (um voto por pessoa, não na própria ideia);
 *    o admin avalia (em avaliação → aprovada ou recusada, sempre com parecer) e registra a implantação com o resultado.
 *  - Mural de reconhecimento: elogio a um colega com o valor que ele demonstrou; aplauso (um por pessoa); o admin oculta
 *    com motivo (moderação), sem apagar.
 *  - Pesquisa de clima anônima: o admin abre a pesquisa (período e grupo mínimo). Cada pessoa responde uma vez: a
 *    participação guarda só um HMAC (pesquisa + pessoa, com o segredo do servidor) e nenhum horário; a resposta não tem
 *    quem respondeu, só o dia. Resultado (eNPS, médias, comentários) só com o grupo mínimo de respostas; por setor, só os
 *    setores que alcançam o mínimo. Resposta não é auditada uma a uma, para não quebrar o anonimato.
 */
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { config } from '../config.js';
import { audit } from './audit.js';

const quem = (ctx: Ctx) => `${ctx.actorType}:${ctx.actorId}`;
const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
export const AFIRMACOES = [
  'Tenho os recursos necessários para fazer bem o meu trabalho.',
  'Sinto que o meu trabalho é reconhecido.',
  'A comunicação com a minha liderança é clara.',
  'Me sinto seguro(a) para relatar erros e incidentes.',
  'A carga de trabalho no meu setor é adequada.',
] as const;
export const PERGUNTA_ENPS = 'De 0 a 10, quanto você recomendaria este hospital como lugar para trabalhar?';

// ------------------------------------------------------------------ banco de ideias (ADR-440 a ADR-442)
export const ideiaSchema = z.object({
  titulo: texto(5, 120), descricao: texto(20, 3000), setor: texto(2, 80),
  categoria: z.enum(['seguranca_paciente', 'experiencia_paciente', 'eficiencia', 'custos', 'bem_estar', 'outro']),
}).strict();
export async function proporIdeia(db: Db, ctx: Ctx, b: z.infer<typeof ideiaSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_ideas (tenant_id, title, description, sector, category, author_id, author) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.titulo, b.descricao, b.setor, b.categoria, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_idea', entityId: r.id, action: 'propor_ideia', diff: { categoria: b.categoria } });
  return { id: r.id as string };
}
export const listaIdeiasSchema = z.object({ situacao: z.enum(['abertas', 'aprovadas', 'implantadas', 'recusadas', 'minhas', 'todas']).default('abertas'), ordem: z.enum(['votos', 'recentes']).default('votos') });
export async function ideias(db: Db, ctx: Ctx, q: z.infer<typeof listaIdeiasSchema>) {
  const filtro = { abertas: `i.status IN ('nova','em_avaliacao')`, aprovadas: `i.status = 'aprovada'`, implantadas: `i.status = 'implantada'`, recusadas: `i.status = 'recusada'`,
    minhas: `i.author_id = $1`, todas: 'true' }[q.situacao];
  const { rows } = await db.query(
    `SELECT i.id, i.title AS titulo, i.description AS descricao, i.sector AS setor, i.category AS categoria, i.author AS autor, i.author_id = $1 AS minha, i.created_at AS em,
            i.status AS situacao, i.review_note AS parecer, i.reviewed_by AS avaliada_por, i.reviewed_at AS avaliada_em, i.result_note AS resultado, i.implemented_at AS implantada_em,
            (SELECT count(*)::int FROM staff_idea_votes v WHERE v.idea_id = i.id) AS votos,
            EXISTS (SELECT 1 FROM staff_idea_votes v WHERE v.idea_id = i.id AND v.voter_id = $1) AS votei
       FROM staff_ideas i WHERE ${filtro}
      ORDER BY ${q.ordem === 'votos' ? 'votos DESC, i.created_at DESC' : 'i.created_at DESC'} LIMIT 200`, [quem(ctx)]);
  return { ideias: rows };
}
export async function votar(db: Db, ctx: Ctx, id: string) {
  const { rows: [i] } = await db.query(`SELECT author_id, status FROM staff_ideas WHERE id = $1`, [id]);
  if (!i) throw new AppError(404, 'IDEIA_NAO_ENCONTRADA', 'Ideia não encontrada');
  if (i.author_id === quem(ctx)) throw new AppError(409, 'PROPRIA_IDEIA', 'Não dá para votar na própria ideia');
  if (!['nova', 'em_avaliacao'].includes(i.status)) throw new AppError(409, 'VOTACAO_ENCERRADA', 'A ideia já foi avaliada');
  const { rowCount } = await db.query(`INSERT INTO staff_idea_votes (tenant_id, idea_id, voter_id) VALUES ($1,$2,$3) ON CONFLICT (idea_id, voter_id) DO NOTHING`, [ctx.tenantId, id, quem(ctx)]);
  if (!rowCount) throw new AppError(409, 'VOTO_JA_REGISTRADO', 'Você já votou nesta ideia');
  return { ok: true };
}
export const avaliacaoSchema = z.object({ situacao: z.enum(['em_avaliacao', 'aprovada', 'recusada', 'implantada']), nota: texto(5, 1000).optional() }).strict();
const TRANSICOES: Record<string, string[]> = { nova: ['em_avaliacao', 'aprovada', 'recusada'], em_avaliacao: ['aprovada', 'recusada'], aprovada: ['implantada', 'recusada'] };
export async function avaliarIdeia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliacaoSchema>) {
  const { rows: [i] } = await db.query(`SELECT status FROM staff_ideas WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw new AppError(404, 'IDEIA_NAO_ENCONTRADA', 'Ideia não encontrada');
  if (!(TRANSICOES[i.status] ?? []).includes(b.situacao)) throw new AppError(409, 'TRANSICAO_INVALIDA', `Uma ideia "${i.status}" não pode passar para "${b.situacao}"`);
  if (b.situacao !== 'em_avaliacao' && !b.nota) throw new AppError(400, 'NOTA_OBRIGATORIA', b.situacao === 'implantada' ? 'Descreva o resultado da implantação' : 'Escreva o parecer para quem propôs');
  if (b.situacao === 'implantada')
    await db.query(`UPDATE staff_ideas SET status = 'implantada', result_note = $2, implemented_at = now() WHERE id = $1`, [id, b.nota]);
  else if (b.situacao === 'em_avaliacao') await db.query(`UPDATE staff_ideas SET status = 'em_avaliacao' WHERE id = $1`, [id]);
  else await db.query(`UPDATE staff_ideas SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`, [id, b.situacao, b.nota, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_idea', entityId: id, action: 'avaliar_ideia', oldStatus: i.status, newStatus: b.situacao });
  return { ok: true };
}

// ------------------------------------------------------------------ reconhecimento (ADR-443, ADR-444)
export const elogioSchema = z.object({
  para: texto(3, 120), setor: texto(2, 80), valor: z.enum(['cuidado', 'trabalho_em_equipe', 'seguranca', 'inovacao', 'acolhimento', 'dedicacao']), mensagem: texto(10, 500),
}).strict();
export async function reconhecer(db: Db, ctx: Ctx, b: z.infer<typeof elogioSchema>) {
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM staff_recognitions WHERE from_id = $1 AND created_at > now() - interval '1 day'`, [quem(ctx)]);
  if (n >= 10) throw new AppError(429, 'MUITOS_ELOGIOS', 'Limite de 10 reconhecimentos por dia');
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_recognitions (tenant_id, to_name, to_sector, value, message, from_id, from_name) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.para, b.setor, b.valor, b.mensagem, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_recognition', entityId: r.id, action: 'reconhecer_colega', diff: { valor: b.valor } });
  return { id: r.id as string };
}
export async function mural(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT r.id, r.to_name AS para, r.to_sector AS setor, r.value AS valor, r.message AS mensagem, r.from_name AS de, r.from_id = $1 AS meu, r.created_at AS em,
            r.hidden AS oculto, r.hidden_reason AS motivo_ocultar,
            (SELECT count(*)::int FROM staff_recognition_claps c WHERE c.recognition_id = r.id) AS aplausos,
            EXISTS (SELECT 1 FROM staff_recognition_claps c WHERE c.recognition_id = r.id AND c.clapper_id = $1) AS aplaudi
       FROM staff_recognitions r WHERE (NOT r.hidden OR $2) AND r.created_at > now() - interval '90 days' ORDER BY r.created_at DESC LIMIT 100`, [quem(ctx), ctx.role === 'admin']);
  const { rows: destaques } = await db.query(
    `SELECT to_name AS nome, count(*)::int AS reconhecimentos FROM staff_recognitions WHERE NOT hidden AND created_at > now() - interval '30 days'
      GROUP BY lower(to_name), to_name ORDER BY 2 DESC, 1 LIMIT 5`);
  return { reconhecimentos: rows, destaques_30_dias: destaques };
}
export async function aplaudir(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT from_id, hidden FROM staff_recognitions WHERE id = $1`, [id]);
  if (!r || r.hidden) throw new AppError(404, 'RECONHECIMENTO_NAO_ENCONTRADO', 'Reconhecimento não encontrado');
  if (r.from_id === quem(ctx)) throw new AppError(409, 'PROPRIO_RECONHECIMENTO', 'Você escreveu este reconhecimento');
  const { rowCount } = await db.query(`INSERT INTO staff_recognition_claps (tenant_id, recognition_id, clapper_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, id, quem(ctx)]);
  if (!rowCount) throw new AppError(409, 'APLAUSO_JA_REGISTRADO', 'Você já aplaudiu');
  return { ok: true };
}
export const ocultarSchema = z.object({ motivo: texto(5, 300) }).strict();
export async function ocultar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ocultarSchema>) {
  const { rows: [r] } = await db.query(`UPDATE staff_recognitions SET hidden = true, hidden_reason = $2, hidden_by = $3 WHERE id = $1 AND NOT hidden RETURNING id`, [id, b.motivo, nome(ctx)]);
  if (!r) throw new AppError(409, 'JA_OCULTO', 'Não encontrado ou já oculto');
  await audit(db, ctx, { entity: 'staff_recognition', entityId: id, action: 'ocultar_reconhecimento', reason: b.motivo });
  return { ok: true };
}

// ------------------------------------------------------------------ pesquisa de clima (ADR-445 a ADR-448)
export const pesquisaSchema = z.object({ titulo: texto(5, 120), abre: data, fecha: data, grupo_minimo: z.number().int().min(3).max(20).default(5) }).strict();
const hoje = async (db: Db, ctx: Ctx) => (await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [ctx.timezone])).rows[0].d as string;
export async function criarPesquisa(db: Db, ctx: Ctx, b: z.infer<typeof pesquisaSchema>) {
  if (b.fecha < b.abre) throw new AppError(400, 'PERIODO_INVALIDO', 'O fechamento precisa ser no dia da abertura ou depois');
  if (Date.parse(b.fecha) - Date.parse(b.abre) > 60 * 86400_000) throw new AppError(400, 'PERIODO_LONGO', 'Uma pesquisa fica aberta por até 61 dias');
  if (b.fecha < await hoje(db, ctx)) throw new AppError(400, 'PERIODO_NO_PASSADO', 'O período já passou');
  const { rows: [sob] } = await db.query(
    `SELECT title FROM climate_surveys WHERE closed_early_at IS NULL AND daterange(opens_on, closes_on, '[]') && daterange($1::date, $2::date, '[]')`, [b.abre, b.fecha]);
  if (sob) throw new AppError(409, 'PESQUISA_SOBREPOSTA', `Já há uma pesquisa nesse período ("${sob.title}")`);
  const { rows: [r] } = await db.query(
    `INSERT INTO climate_surveys (tenant_id, title, opens_on, closes_on, min_group, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.titulo, b.abre, b.fecha, b.grupo_minimo, nome(ctx)]);
  await audit(db, ctx, { entity: 'climate_survey', entityId: r.id, action: 'criar_pesquisa_clima', diff: b });
  return { id: r.id as string };
}
const hashParticipacao = (pesquisa: string, ctx: Ctx) => createHmac('sha256', config.slotTokenSecret).update(`clima:${ctx.tenantId}:${pesquisa}:${quem(ctx)}`).digest('hex');
export async function pesquisas(db: Db, ctx: Ctx) {
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT s.id, s.title AS titulo, s.opens_on::text AS abre, s.closes_on::text AS fecha, s.min_group AS grupo_minimo, s.closed_early_at AS encerrada_antes,
            (SELECT count(*)::int FROM climate_participants p WHERE p.survey_id = s.id) AS respostas
       FROM climate_surveys s ORDER BY s.opens_on DESC LIMIT 20`);
  const lista = [];
  for (const s of rows) {
    const aberta = !s.encerrada_antes && s.abre <= h && h <= s.fecha;
    const { rows: [p] } = await db.query(`SELECT 1 FROM climate_participants WHERE survey_id = $1 AND participant_hash = $2`, [s.id, hashParticipacao(s.id, ctx)]);
    lista.push({ ...s, situacao: aberta ? 'aberta' : s.abre > h && !s.encerrada_antes ? 'agendada' : 'encerrada', respondi: !!p });
  }
  return { pesquisas: lista, pergunta_enps: PERGUNTA_ENPS, afirmacoes: AFIRMACOES };
}
export const respostaSchema = z.object({
  setor: texto(2, 80).optional(), enps: z.number().int().min(0).max(10), notas: z.array(z.number().int().min(1).max(5)).length(5), comentario: texto(3, 1000).optional(),
}).strict();
export async function responder(db: Db, ctx: Ctx, id: string, b: z.infer<typeof respostaSchema>) {
  const { rows: [s] } = await db.query(`SELECT opens_on::text AS abre, closes_on::text AS fecha, closed_early_at FROM climate_surveys WHERE id = $1`, [id]);
  if (!s) throw new AppError(404, 'PESQUISA_NAO_ENCONTRADA', 'Pesquisa não encontrada');
  const h = await hoje(db, ctx);
  if (s.closed_early_at || h < s.abre || h > s.fecha) throw new AppError(409, 'PESQUISA_FECHADA', 'A pesquisa não está aberta');
  const { rowCount } = await db.query(`INSERT INTO climate_participants (tenant_id, survey_id, participant_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, id, hashParticipacao(id, ctx)]);
  if (!rowCount) throw new AppError(409, 'JA_RESPONDEU', 'Você já respondeu esta pesquisa');
  await db.query(
    `INSERT INTO climate_answers (tenant_id, survey_id, sector, enps, q1, q2, q3, q4, q5, comment, answered_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.tenantId, id, b.setor ?? null, b.enps, ...b.notas, b.comentario ?? null, h]);
  return { ok: true };
}
export async function encerrarPesquisa(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`UPDATE climate_surveys SET closed_early_at = now() WHERE id = $1 AND closed_early_at IS NULL RETURNING id`, [id]);
  if (!r) throw new AppError(409, 'PESQUISA_ENCERRADA', 'Pesquisa não encontrada ou já encerrada');
  await audit(db, ctx, { entity: 'climate_survey', entityId: id, action: 'encerrar_pesquisa_clima' });
  return { ok: true };
}
const indicadores = (linhas: any[]) => {
  const n = linhas.length;
  const prom = linhas.filter((l) => l.enps >= 9).length, detr = linhas.filter((l) => l.enps <= 6).length;
  const media = (k: string) => Math.round((linhas.reduce((s, l) => s + l[k], 0) / n) * 10) / 10;
  return { respostas: n, enps: Math.round(((prom - detr) / n) * 100), promotores: prom, neutros: n - prom - detr, detratores: detr, medias: ['q1', 'q2', 'q3', 'q4', 'q5'].map(media) };
};
export async function resultado(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT title AS titulo, min_group AS grupo_minimo FROM climate_surveys WHERE id = $1`, [id]);
  if (!s) throw new AppError(404, 'PESQUISA_NAO_ENCONTRADA', 'Pesquisa não encontrada');
  const { rows } = await db.query(`SELECT sector, enps, q1, q2, q3, q4, q5, comment FROM climate_answers WHERE survey_id = $1`, [id]);
  await audit(db, ctx, { entity: 'climate_survey', entityId: id, action: 'ver_resultado_clima' });
  if (rows.length < s.grupo_minimo) return { ...s, liberado: false, respostas: rows.length, aviso: `O resultado aparece com ${s.grupo_minimo} respostas ou mais, para proteger o anonimato.` };
  const grupos = new Map<string, any[]>();
  for (const r of rows) if (r.sector) { const k = r.sector.trim().toLowerCase(); grupos.set(k, [...(grupos.get(k) ?? []), r]); }
  const setores = [...grupos.values()].filter((g) => g.length >= s.grupo_minimo).map((g) => ({ setor: g[0].sector, ...indicadores(g) }));
  const comentarios = rows.map((r) => r.comment).filter(Boolean).sort(() => Math.random() - 0.5);
  return { ...s, liberado: true, geral: indicadores(rows), setores, setores_ocultos: [...grupos.values()].filter((g) => g.length < s.grupo_minimo).length,
    comentarios, afirmacoes: AFIRMACOES };
}

// ------------------------------------------------------------------ resumo (ADR-449)
export async function resumo(db: Db, ctx: Ctx) {
  const { pesquisas: ps } = await pesquisas(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE status IN ('nova','em_avaliacao'))::int AS ideias_abertas,
            count(*) FILTER (WHERE status = 'nova')::int AS ideias_novas,
            count(*) FILTER (WHERE status = 'implantada' AND implemented_at > now() - interval '90 days')::int AS implantadas_90_dias,
            (SELECT count(*)::int FROM staff_recognitions WHERE NOT hidden AND created_at > now() - interval '7 days') AS reconhecimentos_7_dias
       FROM staff_ideas`);
  const pendente = ps.filter((p) => p.situacao === 'aberta' && !p.respondi).length;
  return { ...r, pesquisa_para_responder: pendente, atencao: pendente + (ctx.role === 'admin' ? r.ideias_novas : 0) };
}
