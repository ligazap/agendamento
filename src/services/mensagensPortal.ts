/**
 * Mensagens pelo portal do paciente (ADR-704).
 *  - O paciente escreve a dúvida no portal, com o assunto; cai numa fila da equipe com prazo (padrão: 1 dia útil), responsável e
 *    respostas prontas. A resposta fica no portal; o WhatsApp só avisa que ela chegou, sem o assunto nem o texto.
 *  - Não serve para urgência: o paciente confirma isso antes de enviar, e o texto com sinal de alarme mostra na hora o que fazer
 *    e sobe para o topo da fila, marcado. O sistema não interpreta o caso: só procura palavras.
 *  - A mensagem enviada não muda nem some. Conversa encerrada não reabre: o paciente começa outra.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { feriadosNacionais } from './bloqueios.js';
import { enqueue } from './outbox.js';
import { garantirLink } from './portalLink.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ASSUNTOS = { agendamento: 'Consulta ou exame marcado', preparo: 'Preparo de exame', resultado: 'Resultado ou laudo', medicacao: 'Receita ou medicação', financeiro: 'Pagamento ou convênio',
  documentos: 'Documentos', outro: 'Outro assunto' } as const;
export const PERFIS = { recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento' } as const;
export const MAX_ABERTAS = 3, MAX_DIA = 10;
const PADRAO = { ativo: true, dias_uteis: 1, perfis: ['recepcao'] as string[] };
const chaves = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const uuid = z.string().uuid();
// o navegador manda a quebra de linha como \r\n
const corpo = (min = 1) => z.string().transform((s) => s.replace(/\r\n?/g, '\n').trim()).pipe(z.string().min(min).max(2000));

export const novaSchema = z.object({ assunto: z.enum(chaves(ASSUNTOS)), texto: corpo(5), ciente: z.literal('sim') });
export const continuarSchema = z.object({ texto: corpo(1), ciente: z.literal('sim') });
export const listaSchema = z.object({ situacao: z.enum(['aguardando', 'respondida', 'encerrada', 'todas']).default('aguardando'), minhas: z.enum(['sim', 'nao']).default('nao'), assunto: z.enum(chaves(ASSUNTOS)).optional() });
export const responderSchema = z.object({ texto: corpo(1), encerrar: z.boolean().default(false), ultima_vista: uuid }).strict();
export const atribuirSchema = z.object({ usuario_id: uuid.nullable() }).strict();
export const configSchema = z.object({ ativo: z.boolean(), dias_uteis: z.number().int().min(1).max(10), perfis: z.array(z.enum(chaves(PERFIS))).min(1).max(3) }).strict();
export const modeloSchema = z.object({ titulo: z.string().trim().min(2).max(80), assunto: z.enum(chaves(ASSUNTOS)).nullable().optional(), texto: corpo(5) }).strict();

// ---------------------------------------------------------------- regras

const ALARMES = ['dor no peito', 'falta de ar', 'dificuldade (para|de|pra) respirar', 'nao consigo respirar', 'desmai', 'convuls', 'sangramento', 'sangrando', 'vomitando sangue', 'perda de forca', 'boca torta', 'fala enrolada',
  'febre', 'calafrio', 'suicid', 'me matar', 'tirar (a )?minha vida', 'overdose', 'garganta fechando', 'inconsciente'];
const RE_ALARME = new RegExp(`\\b(${ALARMES.join('|')})`);
/** Só procura palavras: "sem febre" também marca, porque errar para mais é o lado seguro. */
export const temAlarme = (t: string) => RE_ALARME.test(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' '));

export async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM portal_message_settings`);
  return c ? { ativo: c.enabled as boolean, dias_uteis: c.business_days as number, perfis: c.roles as string[] } : { ...PADRAO };
}
type Config = Awaited<ReturnType<typeof config>>;

/** A mesma hora, `dias` dias úteis adiante: sem sábado, domingo, feriado nacional ou feriado local. */
export async function prazo(db: Db, tz: string, dias: number, agora = new Date()): Promise<Date> {
  const { rows } = await db.query(`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d, recurring FROM tenant_holidays WHERE active`);
  const fixos = new Set(rows.filter((r: any) => !r.recurring).map((r: any) => r.d as string)), anuais = new Set(rows.filter((r: any) => r.recurring).map((r: any) => (r.d as string).slice(5)));
  const util = (d: string) => { const s = new Date(`${d}T12:00:00Z`).getUTCDay();
    return s !== 0 && s !== 6 && !fixos.has(d) && !anuais.has(d.slice(5)) && !feriadosNacionais(Number(d.slice(0, 4))).some((f) => f.tipo === 'nacional' && f.data === d); };
  const [dia, hora] = agora.toLocaleString('sv-SE', { timeZone: tz }).split(' ');
  let d = dia, faltam = dias;
  for (let i = 0; faltam > 0 && i < 60; i++) { d = new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10); if (util(d)) faltam--; }
  const { rows: [r] } = await db.query(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS em`, [d, hora, tz]);
  return r.em as Date;
}

// ---------------------------------------------------------------- paciente (portal)

const conversaView = (t: any) => ({ id: t.id as string, assunto: ASSUNTOS[t.topic as keyof typeof ASSUNTOS], situacao: t.status as 'aguardando' | 'respondida' | 'encerrada', alarme: t.alarm as boolean, prazo: t.due_at as Date | null, ultima_em: t.last_message_at as Date });
const msgView = (m: any) => ({ id: m.id as string, autor: m.author as 'paciente' | 'equipe', nome: m.author_name as string, texto: m.body as string, em: m.created_at as Date });
const mensagens = async (db: Db, id: string) => (await db.query(`SELECT * FROM portal_messages WHERE thread_id = $1 ORDER BY created_at, id`, [id])).rows.map(msgView);

/** O resumo do painel do portal, numa subconsulta ($1 = paciente). */
export const PORTAL_SQL = `(SELECT json_build_object('ativo', coalesce((SELECT enabled FROM portal_message_settings), true), 'total', count(*)::int, 'abertas', count(*) FILTER (WHERE t.status <> 'encerrada')::int,
    'novas', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM portal_messages m WHERE m.thread_id = t.id AND m.author = 'equipe' AND m.created_at > coalesce(t.patient_read_at, '-infinity')))::int)
   FROM portal_threads t WHERE t.patient_id = $1) AS mensagens`;

export async function doPaciente(db: Db, pacienteId: string) {
  const c = await config(db);
  const { rows } = await db.query(`SELECT t.*, EXISTS (SELECT 1 FROM portal_messages m WHERE m.thread_id = t.id AND m.author = 'equipe' AND m.created_at > coalesce(t.patient_read_at, '-infinity')) AS nova
      FROM portal_threads t WHERE t.patient_id = $1 ORDER BY t.last_message_at DESC LIMIT 50`, [pacienteId]);
  return { ...c, conversas: rows.map((t: any) => ({ ...conversaView(t), nova: t.nova as boolean })), pode_abrir: c.ativo && rows.filter((t: any) => t.status !== 'encerrada').length < MAX_ABERTAS };
}
async function minha(db: Db, pacienteId: string, id: string, trava = false) {
  if (!uuid.safeParse(id).success) throw notFound('Conversa');
  const { rows: [t] } = await db.query(`SELECT * FROM portal_threads WHERE id = $1 AND patient_id = $2 ${trava ? 'FOR UPDATE' : ''}`, [id, pacienteId]);
  if (!t) throw notFound('Conversa');
  return t;
}
export async function abrirDoPaciente(db: Db, pacienteId: string, id: string) {
  const t = await minha(db, pacienteId, id), m = await mensagens(db, id), c = await config(db);
  await db.query(`UPDATE portal_threads SET patient_read_at = clock_timestamp() WHERE id = $1`, [id]);
  return { ...conversaView(t), mensagens: m, pode_escrever: c.ativo && t.status !== 'encerrada' };
}
async function podeEscrever(db: Db, pacienteId: string) {
  // um por vez: dois envios ao mesmo tempo não passam juntos do limite
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal_msg:' || $1::text))`, [pacienteId]);
  const c = await config(db);
  if (!c.ativo) throw new AppError(422, 'MENSAGENS_DESLIGADAS', 'O hospital não recebe mensagens pelo portal no momento');
  const { rows: [n] } = await db.query(`SELECT count(DISTINCT t.id) FILTER (WHERE t.status <> 'encerrada')::int AS abertas, count(m.id) FILTER (WHERE m.author = 'paciente' AND m.created_at > now() - interval '24 hours')::int AS hoje
      FROM portal_threads t JOIN portal_messages m ON m.thread_id = t.id WHERE t.patient_id = $1`, [pacienteId]);
  if (n.hoje >= MAX_DIA) throw new AppError(429, 'MUITAS_MENSAGENS', `O limite é de ${MAX_DIA} mensagens por dia`);
  return { c, abertas: n.abertas as number };
}
const gravar = (db: Db, ctx: Ctx, conversa: string, autor: 'paciente' | 'equipe', texto: string) =>
  db.query(`INSERT INTO portal_messages (tenant_id, thread_id, author, author_name, body) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, conversa, autor, ctx.actorName, texto]);

export async function nova(db: Db, ctx: Ctx, pacienteId: string, b: z.infer<typeof novaSchema>) {
  const { c, abertas } = await podeEscrever(db, pacienteId);
  if (abertas >= MAX_ABERTAS) throw new AppError(422, 'MUITAS_CONVERSAS', `Você já tem ${MAX_ABERTAS} conversas abertas: continue numa delas`);
  const alarme = temAlarme(b.texto), ate = await prazo(db, ctx.timezone, c.dias_uteis);
  const { rows: [t] } = await db.query(`INSERT INTO portal_threads (tenant_id, patient_id, topic, alarm, due_at, patient_read_at) VALUES ($1,$2,$3,$4,$5,now()) RETURNING id`, [ctx.tenantId, pacienteId, b.assunto, alarme, ate]);
  await gravar(db, ctx, t.id, 'paciente', b.texto);
  await audit(db, ctx, { entity: 'portal_thread', entityId: t.id, action: 'mensagem_paciente', newStatus: 'aguardando', diff: { assunto: b.assunto, alarme, nova: true } });
  return { id: t.id as string, alarme };
}
export async function continuar(db: Db, ctx: Ctx, pacienteId: string, id: string, b: z.infer<typeof continuarSchema>) {
  const { c } = await podeEscrever(db, pacienteId), t = await minha(db, pacienteId, id, true);
  if (t.status === 'encerrada') throw new AppError(409, 'CONVERSA_ENCERRADA', 'Esta conversa foi encerrada: comece outra');
  const alarme = temAlarme(b.texto);
  await gravar(db, ctx, id, 'paciente', b.texto);
  // quem já esperava não perde a vez: o prazo só recomeça depois de uma resposta
  await db.query(`UPDATE portal_threads SET status = 'aguardando', due_at = coalesce(due_at, $2), alarm = alarm OR $3, last_message_at = now(), patient_read_at = clock_timestamp() WHERE id = $1`, [id, t.due_at ? null : await prazo(db, ctx.timezone, c.dias_uteis), alarme]);
  await audit(db, ctx, { entity: 'portal_thread', entityId: id, action: 'mensagem_paciente', oldStatus: t.status, newStatus: 'aguardando', diff: { alarme } });
  return { id, alarme };
}

// ---------------------------------------------------------------- equipe

async function daEquipe(db: Db, ctx: Ctx): Promise<Config> {
  const c = await config(db);
  if (ctx.role !== 'admin' && !c.perfis.includes(ctx.role)) throw new AppError(403, 'PERFIL_NAO_RESPONDE', 'O seu perfil não responde às mensagens do portal: o administrador ajusta isso nesta tela');
  return c;
}
const SQL = `SELECT t.*, p.name AS paciente, p.medical_record AS prontuario, u.n AS mensagens, u.body AS ultima, u.author AS ultima_de
  FROM portal_threads t JOIN patients p ON p.id = t.patient_id
  CROSS JOIN LATERAL (SELECT m.body, m.author, count(*) OVER ()::int AS n FROM portal_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) u`;
const view = (t: any) => ({ ...conversaView(t), paciente: { id: t.patient_id as string, nome: t.paciente as string, prontuario: t.prontuario as string }, atrasada: t.status === 'aguardando' && new Date(t.due_at) < new Date(),
  responsavel: t.assigned_id ? { id: t.assigned_id as string, nome: t.assigned_name as string } : null, criada_em: t.created_at as Date, mensagens: t.mensagens as number, ultima: String(t.ultima).slice(0, 160), ultima_de: t.ultima_de as string,
  encerrada: t.closed_at ? { em: t.closed_at as Date, por: t.closed_by as string } : null });

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const c = await daEquipe(db, ctx);
  const { rows } = await db.query(`${SQL} WHERE ($1 = 'todas' OR t.status = $1) AND ($2::uuid IS NULL OR t.assigned_id = $2) AND ($3::text IS NULL OR t.topic = $3)
      ORDER BY (t.status = 'aguardando') DESC, (t.alarm AND t.status = 'aguardando') DESC, t.due_at NULLS LAST, t.last_message_at DESC LIMIT 200`,
    [q.situacao, q.minhas === 'sim' ? (ctx.actorType === 'user' ? ctx.actorId : '00000000-0000-0000-0000-000000000000') : null, q.assunto ?? null]);
  const { rows: [r] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'aguardando')::int AS aguardando, count(*) FILTER (WHERE status = 'aguardando' AND due_at < now())::int AS atrasadas,
      count(*) FILTER (WHERE status = 'aguardando' AND alarm)::int AS alarme, count(*) FILTER (WHERE status = 'respondida')::int AS respondidas,
      (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.r - x.p) / 3600)::numeric, 1)::float FROM (
         SELECT min(m.created_at) FILTER (WHERE m.author = 'paciente') AS p, min(m.created_at) FILTER (WHERE m.author = 'equipe') AS r FROM portal_messages m JOIN portal_threads h ON h.id = m.thread_id
          WHERE h.created_at > now() - interval '30 days' GROUP BY m.thread_id) x WHERE x.r IS NOT NULL) AS mediana_h
      FROM portal_threads`);
  const { rows: resp } = await db.query(`SELECT id, name AS nome, role AS perfil FROM users WHERE active AND (role::text = 'admin' OR role::text = ANY($1)) ORDER BY name LIMIT 200`, [c.perfis]);
  return { config: c, assuntos: ASSUNTOS, perfis: PERFIS, resumo: r, itens: rows.map(view), responsaveis: resp, modelos: await modelos(db), eu: ctx.actorType === 'user' ? ctx.actorId : null };
}
async function travar(db: Db, id: string) {
  const { rows: [t] } = await db.query(`SELECT * FROM portal_threads WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Conversa');
  if (t.status === 'encerrada') throw new AppError(409, 'CONVERSA_ENCERRADA', 'Esta conversa já foi encerrada');
  return t;
}
async function carregar(db: Db, id: string) {
  const { rows: [t] } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!t) throw notFound('Conversa');
  return { ...view(t), lida_em: t.patient_read_at as Date | null, historico: await mensagens(db, id) };
}
export async function ver(db: Db, ctx: Ctx, id: string) { await daEquipe(db, ctx); return carregar(db, id); }

export async function responder(db: Db, ctx: Ctx, id: string, b: z.infer<typeof responderSchema>) {
  await daEquipe(db, ctx);
  const t = await travar(db, id);
  const { rows: [u] } = await db.query(`SELECT id FROM portal_messages WHERE thread_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [id]);
  if (u.id !== b.ultima_vista) throw new AppError(409, 'CONVERSA_MUDOU', 'Chegou outra mensagem, ou um colega respondeu: leia antes de enviar');
  await gravar(db, ctx, id, 'equipe', b.texto);
  const status = b.encerrar ? 'encerrada' : 'respondida', usuario = ctx.actorType === 'user';
  await db.query(`UPDATE portal_threads SET status = $2, due_at = NULL, alarm = false, last_message_at = now(), assigned_id = coalesce(assigned_id, $3), assigned_name = coalesce(assigned_name, $4),
      closed_at = CASE WHEN $5 THEN now() END, closed_by = CASE WHEN $5 THEN $6 END WHERE id = $1`, [id, status, usuario ? ctx.actorId : null, usuario ? ctx.actorName : null, b.encerrar, ator(ctx)]);
  await audit(db, ctx, { entity: 'portal_thread', entityId: id, action: 'resposta', oldStatus: t.status, newStatus: status });
  const { rows: [p] } = await db.query(`SELECT name, phone_whatsapp, medical_record FROM patients WHERE id = $1`, [t.patient_id]);
  const link = await garantirLink(db, ctx, t.patient_id, undefined, { origem: 'mensagem' });
  const avisado = !!p.phone_whatsapp && !!link?.link;
  if (avisado) await enqueue(db, ctx.tenantId, 'portal.message_replied', { conversa_id: id, telefone: p.phone_whatsapp, paciente: { nome: p.name, telefone: p.phone_whatsapp, prontuario: p.medical_record }, portal_url: link!.link,
    mensagem_whatsapp: `💬 *${ctx.tenantName}*\nOlá, ${String(p.name).split(' ')[0]}! A equipe respondeu a sua mensagem. Leia no portal do paciente:\n${link!.link}` });
  return { ...await carregar(db, id), avisado };
}
export async function encerrar(db: Db, ctx: Ctx, id: string) {
  await daEquipe(db, ctx);
  const t = await travar(db, id);
  if (t.status === 'aguardando') throw new AppError(422, 'SEM_RESPOSTA', 'O paciente aguarda resposta: responda antes de encerrar');
  await db.query(`UPDATE portal_threads SET status = 'encerrada', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'portal_thread', entityId: id, action: 'encerramento', oldStatus: t.status, newStatus: 'encerrada' });
  return carregar(db, id);
}
export async function atribuir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof atribuirSchema>) {
  const c = await daEquipe(db, ctx), t = await travar(db, id);
  let nome: string | null = null;
  if (b.usuario_id) {
    const { rows: [u] } = await db.query(`SELECT name FROM users WHERE id = $1 AND active AND (role::text = 'admin' OR role::text = ANY($2))`, [b.usuario_id, c.perfis]);
    if (!u) throw new AppError(422, 'RESPONSAVEL_INVALIDO', 'Escolha um usuário ativo que responda às mensagens');
    nome = u.name;
  }
  await db.query(`UPDATE portal_threads SET assigned_id = $2, assigned_name = $3 WHERE id = $1`, [id, b.usuario_id, nome]);
  await audit(db, ctx, { entity: 'portal_thread', entityId: id, action: 'responsavel', diff: { de: t.assigned_name, para: nome } });
  return carregar(db, id);
}

export async function definirConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const antes = await config(db), perfis = [...new Set(b.perfis)];
  await db.query(`INSERT INTO portal_message_settings (tenant_id, enabled, business_days, roles, updated_by) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (tenant_id) DO UPDATE SET enabled = excluded.enabled, business_days = excluded.business_days, roles = excluded.roles, updated_by = excluded.updated_by, updated_at = now()`, [ctx.tenantId, b.ativo, b.dias_uteis, perfis, ator(ctx)]);
  await audit(db, ctx, { entity: 'portal_message_settings', entityId: ctx.tenantId, action: 'configuracao', diff: { antes, depois: { ...b, perfis } } });
  return config(db);
}
const modelos = async (db: Db) => (await db.query(`SELECT id, title AS titulo, topic AS assunto, body AS texto FROM portal_reply_templates WHERE active ORDER BY lower(title)`)).rows as { id: string; titulo: string; assunto: string | null; texto: string }[];
const repetido = (e: any) => { if (e?.code === '23505') throw new AppError(409, 'MODELO_REPETIDO', 'Já existe uma resposta pronta com esse título'); throw e; };
export async function salvarModelo(db: Db, ctx: Ctx, id: string | null, b: z.infer<typeof modeloSchema>) {
  await daEquipe(db, ctx);
  const v = [b.titulo, b.assunto ?? null, b.texto, ator(ctx)];
  const { rows: [m] } = await (id ? db.query(`UPDATE portal_reply_templates SET title = $1, topic = $2, body = $3, updated_by = $4, updated_at = now() WHERE id = $5 AND active RETURNING id`, [...v, id])
    : db.query(`INSERT INTO portal_reply_templates (title, topic, body, updated_by, tenant_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [...v, ctx.tenantId])).catch(repetido);
  if (!m) throw notFound('Resposta pronta');
  await audit(db, ctx, { entity: 'portal_reply_template', entityId: m.id, action: id ? 'alteracao' : 'inclusao', diff: { titulo: b.titulo } });
  return { modelos: await modelos(db) };
}
export async function retirarModelo(db: Db, ctx: Ctx, id: string) {
  await daEquipe(db, ctx);
  const { rowCount } = await db.query(`UPDATE portal_reply_templates SET active = false, updated_by = $2, updated_at = now() WHERE id = $1 AND active`, [id, ator(ctx)]);
  if (!rowCount) throw notFound('Resposta pronta');
  await audit(db, ctx, { entity: 'portal_reply_template', entityId: id, action: 'exclusao' });
  return { modelos: await modelos(db) };
}
