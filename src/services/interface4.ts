// Leva 4 de melhorias de interface (ADR-370 a ADR-379): relato de problema, minha atividade, meus acessos,
// calendário de ocupação do mês e busca de atendimento por protocolo.
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

// ------------------------------------------------------------------ ADR-370: relato de problema
export const relatoSchema = z.object({
  tela: z.string().regex(/^[a-z0-9_-]{1,60}$/, 'tela inválida'),
  descricao: z.string().trim().min(10, 'descreva o problema em ao menos 10 caracteres').max(2000),
  navegador: z.string().max(300).optional(),
  versao: z.string().max(60).optional(),
  erros: z.array(z.string().max(300)).max(10).default([]),
}).strict();
export const resolverRelatoSchema = z.object({ nota: z.string().trim().min(3, 'escreva uma nota de ao menos 3 caracteres').max(500) }).strict();
export const listaRelatosSchema = z.object({ situacao: z.enum(['abertos', 'resolvidos', 'todos']).default('abertos') });

export async function relatar(db: Db, ctx: Ctx, b: z.infer<typeof relatoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO interface_reports (tenant_id, screen, description, browser, app_version, console_errors, reported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, reported_at`,
    [ctx.tenantId, b.tela, b.descricao, b.navegador ?? null, b.versao ?? null, JSON.stringify(b.erros), `${ctx.actorName} (${ctx.role})`]);
  await audit(db, ctx, { entity: 'interface_report', entityId: r.id, action: 'relatar_problema', diff: { tela: b.tela } });
  return { id: r.id as string, registrado_em: r.reported_at as Date };
}

/** Os meus relatos e a resposta do administrador (ADR-689): pelo autor registrado na auditoria, não pelo nome. */
export async function meusRelatos(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT r.id, r.screen, r.description, r.reported_at, r.status, r.resolved_at, r.resolution_note FROM interface_reports r
      WHERE EXISTS (SELECT 1 FROM audit_logs l WHERE l.entity = 'interface_report' AND l.entity_id = r.id::text AND l.action = 'relatar_problema' AND l.actor_id = $1)
      ORDER BY r.reported_at DESC LIMIT 50`, [ctx.actorId]);
  return { relatos: rows.map((r) => ({ id: r.id as string, tela: r.screen as string, descricao: r.description as string, em: r.reported_at as Date, situacao: r.status as string,
    resposta: r.resolved_at ? { em: r.resolved_at as Date, nota: r.resolution_note as string } : null })) };
}

export async function relatos(db: Db, q: z.infer<typeof listaRelatosSchema>) {
  const filtro = { abertos: `status = 'aberto'`, resolvidos: `status = 'resolvido'`, todos: 'true' }[q.situacao];
  const { rows } = await db.query(`SELECT * FROM interface_reports WHERE ${filtro} ORDER BY status, reported_at DESC LIMIT 300`);
  const { rows: [c] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'aberto')::int AS abertos,
      count(*) FILTER (WHERE status = 'resolvido' AND resolved_at > now() - interval '30 days')::int AS resolvidos_30 FROM interface_reports`);
  return {
    contagem: c,
    relatos: rows.map((r) => ({
      id: r.id as string, tela: r.screen as string, descricao: r.description as string, navegador: r.browser as string | null,
      versao: r.app_version as string | null, erros: r.console_errors as string[], por: r.reported_by as string, em: r.reported_at as Date,
      situacao: r.status as string,
      resolucao: r.resolved_at ? { por: r.resolved_by as string, em: r.resolved_at as Date, nota: r.resolution_note as string } : null,
    })),
  };
}

export async function resolverRelato(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolverRelatoSchema>) {
  const { rows: [r] } = await db.query(`SELECT status FROM interface_reports WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw new AppError(404, 'RELATO_NAO_ENCONTRADO', 'Relato não encontrado');
  if (r.status === 'resolvido') throw new AppError(409, 'RELATO_RESOLVIDO', 'Este relato já foi resolvido');
  await db.query(`UPDATE interface_reports SET status = 'resolvido', resolved_by = $2, resolved_at = now(), resolution_note = $3 WHERE id = $1`,
    [id, `${ctx.actorName} (${ctx.role})`, b.nota]);
  await audit(db, ctx, { entity: 'interface_report', entityId: id, action: 'resolver_relato', oldStatus: 'aberto', newStatus: 'resolvido', reason: b.nota });
  return { id, situacao: 'resolvido' };
}

// ------------------------------------------------------------------ ADR-371: minha atividade (o que eu fiz no sistema)
export async function minhaAtividade(db: Db, ctx: Ctx) {
  // só os meus registros da auditoria; sem o diff (pode conter dado clínico) — o que, quando e em qual registro
  const { rows } = await db.query(
    `SELECT entity, entity_id, action, old_status, new_status, created_at FROM audit_logs
      WHERE actor_type = $1 AND actor_id = $2 AND created_at > now() - interval '30 days' ORDER BY created_at DESC, id DESC LIMIT 100`,
    [ctx.actorType, ctx.actorId]);
  return {
    atividades: rows.map((r) => ({ registro: r.entity as string, id: r.entity_id as string, acao: r.action as string,
      de: r.old_status as string | null, para: r.new_status as string | null, em: r.created_at as Date })),
  };
}

// ------------------------------------------------------------------ ADR-372: meus acessos (sessões abertas)
const navegador = (ua: string | null) => {
  if (!ua) return 'Navegador desconhecido';
  const n = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const so = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'sistema desconhecido';
  return `${n} no ${so}`;
};
// IP pela metade: o bastante para reconhecer a rede, sem expor o endereço inteiro na tela
const ipParcial = (ip: string | null) => (!ip ? null : ip.includes(':') ? ip.split(':').slice(0, 3).join(':') + ':…' : ip.split('.').slice(0, 2).join('.') + '.…');

export async function meusAcessos(db: Db, ctx: Ctx) {
  if (ctx.actorType !== 'user') return { acessos: [], aviso: 'Chaves de API não têm sessões; entre com e-mail e senha para ver os acessos.' };
  const { rows } = await db.query(
    `SELECT id, created_at, last_seen_at, expires_at, ip, user_agent FROM user_sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC LIMIT 50`, [ctx.actorId]);
  return {
    acessos: rows.map((r) => ({ id: r.id as string, atual: r.id === ctx.sessionId, navegador: navegador(r.user_agent), ip: ipParcial(r.ip),
      desde: r.created_at as Date, ultimo_uso: r.last_seen_at as Date, expira_em: r.expires_at as Date })),
  };
}

export async function encerrarAcesso(db: Db, ctx: Ctx, id: string) {
  if (ctx.actorType !== 'user') throw new AppError(400, 'SEM_SESSAO', 'Chaves de API não têm sessões');
  if (id === ctx.sessionId) throw new AppError(409, 'SESSAO_ATUAL', 'Para encerrar este acesso, use Sair');
  const { rowCount } = await db.query(
    `UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, [id, ctx.actorId]);
  if (!rowCount) throw new AppError(404, 'SESSAO_NAO_ENCONTRADA', 'Acesso não encontrado ou já encerrado');
  await audit(db, ctx, { entity: 'user_session', entityId: id, action: 'encerrar_acesso' });
  return { id, encerrado: true };
}

// ------------------------------------------------------------------ ADR-374: calendário de ocupação do mês
export const ocupacaoSchema = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês no formato AAAA-MM'), tipo: z.string().max(30).optional() });
export async function ocupacao(db: Db, ctx: Ctx, q: z.infer<typeof ocupacaoSchema>) {
  const { rows } = await db.query(
    `SELECT d::date::text AS data,
            count(a.id) FILTER (WHERE a.status::text IN ('agendado','confirmado','em_atendimento'))::int AS ativos,
            count(a.id) FILTER (WHERE a.status::text = 'realizado')::int AS realizados,
            count(a.id) FILTER (WHERE a.status::text = 'faltou')::int AS faltas,
            count(a.id) FILTER (WHERE a.status::text = 'cancelado')::int AS cancelados
       FROM generate_series(($2 || '-01')::date, ($2 || '-01')::date + interval '1 month' - interval '1 day', interval '1 day') d
       LEFT JOIN appointments a ON (a.start_at AT TIME ZONE $1)::date = d::date AND ($3::text IS NULL OR a.type::text = $3)
      GROUP BY d ORDER BY d`, [ctx.timezone, q.mes, q.tipo || null]);
  const dias = rows.map((r) => ({ data: r.data as string, ativos: r.ativos as number, realizados: r.realizados as number,
    faltas: r.faltas as number, cancelados: r.cancelados as number, total: (r.ativos as number) + (r.realizados as number) }));
  return { mes: q.mes, pico: Math.max(0, ...dias.map((d) => d.total)), dias };
}

// ------------------------------------------------------------------ ADR-379: atendimento pelo protocolo (busca geral e etiqueta)
export async function porProtocolo(db: Db, protocolo: string) {
  const p = protocolo.trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,40}$/.test(p)) throw new AppError(400, 'PROTOCOLO_INVALIDO', 'Protocolo inválido');
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status::text AS status, a.type::text AS tipo, a.start_at, a.patient_id, pt.name AS paciente, pt.medical_record AS prontuario, pr.name AS servico
       FROM appointments a JOIN patients pt ON pt.id = a.patient_id LEFT JOIN procedures pr ON pr.id = a.procedure_id
      WHERE upper(a.protocol) = $1`, [p]);
  if (!a) throw new AppError(404, 'AGENDAMENTO_NAO_ENCONTRADO', 'Nenhum atendimento com este protocolo');
  return { id: a.id as string, protocolo: a.protocol as string, status: a.status as string, tipo: a.tipo as string, inicio: a.start_at as Date,
    paciente: a.paciente as string, paciente_id: a.patient_id as string, prontuario: a.prontuario as string | null, servico: a.servico as string | null };
}

// ================================================================== leva 5 (ADR-380 a ADR-389)
// ADR-382: mapa de calor da agenda — dia da semana × hora, nos últimos N dias (fuso do hospital)
export const mapaCalorSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90), tipo: z.string().max(30).optional() });
export async function mapaCalor(db: Db, ctx: Ctx, q: z.infer<typeof mapaCalorSchema>) {
  const { rows } = await db.query(
    `SELECT extract(isodow FROM a.start_at AT TIME ZONE $1)::int AS dia, extract(hour FROM a.start_at AT TIME ZONE $1)::int AS hora,
            count(*) FILTER (WHERE a.status::text NOT IN ('cancelado','reagendado'))::int AS total,
            count(*) FILTER (WHERE a.status::text = 'faltou')::int AS faltas
       FROM appointments a
      WHERE a.start_at >= now() - make_interval(days => $2) AND a.start_at < now() + interval '1 day'
        AND ($3::text IS NULL OR a.type::text = $3)
      GROUP BY 1, 2`, [ctx.timezone, q.dias, q.tipo || null]);
  const celulas = rows.map((r) => ({ dia: r.dia as number, hora: r.hora as number, total: r.total as number, faltas: r.faltas as number }))
    .filter((c) => c.total > 0);
  const pico = celulas.reduce((m, c) => (c.total > m.total ? c : m), { dia: 0, hora: 0, total: 0, faltas: 0 });
  return { dias: q.dias, total: celulas.reduce((a, c) => a + c.total, 0), pico: pico.total ? pico : null, celulas };
}

// ADR-384: status do sistema (admin) — banco, versão, integrações e pendências técnicas; nada de paciente
const INICIO = Date.now();
export async function statusSistema(db: Db) {
  const t0 = performance.now();
  await db.query('SELECT 1');
  const latencia = Math.round((performance.now() - t0) * 10) / 10;
  const { rows: [o] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE status = 'falha' AND created_at > now() - interval '24 hours')::int AS falhas_24h,
            count(*) FILTER (WHERE status = 'enviado' AND sent_at > now() - interval '24 hours')::int AS enviados_24h,
            max(sent_at) AS ultimo_envio,
            min(created_at) FILTER (WHERE status = 'pendente') AS pendente_mais_antigo
       FROM webhook_outbox`);
  const { rows: [r] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'aberto')::int AS relatos FROM interface_reports`);
  const { rows: [s] } = await db.query(`SELECT count(*)::int AS sessoes FROM user_sessions WHERE revoked_at IS NULL AND expires_at > now() AND last_seen_at > now() - interval '30 minutes'`);
  const atrasoMin = o.pendente_mais_antigo ? Math.round((Date.now() - new Date(o.pendente_mais_antigo).getTime()) / 60000) : 0;
  const alertas: string[] = [];
  if (latencia > 200) alertas.push(`Banco respondendo devagar (${latencia} ms)`);
  if (o.falhas_24h > 0) alertas.push(`${o.falhas_24h} evento(s) para integrações falharam em 24 h`);
  if (atrasoMin > 30) alertas.push(`Há evento pendente há ${atrasoMin} min`);
  if (r.relatos > 0) alertas.push(`${r.relatos} relato(s) de problema em aberto`);
  return {
    situacao: alertas.length ? 'atencao' : 'ok', alertas,
    versao: (process.env.RENDER_GIT_COMMIT ?? process.env.APP_VERSION ?? 'local').slice(0, 12),
    no_ar_desde: new Date(INICIO), banco_ms: latencia,
    integracoes: { pendentes: o.pendentes as number, falhas_24h: o.falhas_24h as number, enviados_24h: o.enviados_24h as number,
      ultimo_envio: o.ultimo_envio as Date | null, pendente_ha_min: atrasoMin },
    relatos_abertos: r.relatos as number, usuarios_ativos_30min: s.sessoes as number,
  };
}
