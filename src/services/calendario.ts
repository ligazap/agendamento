/**
 * Calendário do profissional (ADR-156): link privado iCal (RFC 5545) com a agenda de um profissional, para assinar no
 * Google Agenda, no Outlook ou no celular. Sem nome de paciente nem dado clínico: só o tipo e o procedimento, a sala, o
 * protocolo, as sessões em grupo e os bloqueios. O token aparece uma vez; só o hash fica no banco. O link é revogável.
 */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

export const feedSchema = z.object({ profissional_id: z.string().uuid(), rotulo: z.string().trim().min(3).max(80) }).strict();

const view = (f: any, base?: string, token?: string) => ({
  id: f.id as string, profissional: { id: f.professional_id as string, nome: f.profissional as string }, rotulo: f.label as string,
  ativo: !f.revoked_at, criado: { em: f.created_at as Date, por: f.created_by as string },
  ultimo_acesso: f.last_access_at as Date | null, acessos: f.access_count as number,
  revogado: f.revoked_at ? { em: f.revoked_at as Date, por: f.revoked_by as string } : null,
  ...(token ? { url: `${base}/cal/${token}.ics` } : {}),
});
const SEL = `SELECT f.*, p.name AS profissional FROM calendar_feeds f JOIN professionals p ON p.id = f.professional_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SEL} ORDER BY f.revoked_at IS NOT NULL, f.created_at DESC LIMIT 200`);
  return { links: rows.map((f: any) => view(f)), contagem: { ativos: rows.filter((f: any) => !f.revoked_at).length } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof feedSchema>, base: string) {
  const { rows: [p] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!p) throw notFound('Profissional');
  if (!p.active) throw new AppError(422, 'PROFISSIONAL_INATIVO', 'O profissional está inativo');
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM calendar_feeds WHERE professional_id = $1 AND revoked_at IS NULL`, [b.profissional_id]);
  if (n >= 3) throw new AppError(409, 'LIMITE_DE_LINKS', 'O profissional já tem 3 links ativos: revogue um antes');
  const token = randomBytes(24).toString('base64url');
  const { rows: [f] } = await db.query(
    `INSERT INTO calendar_feeds (tenant_id, professional_id, label, token_hash, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.profissional_id, b.rotulo, sha(token), ator(ctx)]);
  await audit(db, ctx, { entity: 'calendar_feed', entityId: f.id, action: 'criacao', diff: { profissional_id: b.profissional_id, rotulo: b.rotulo } });
  const { rows: [r] } = await db.query(`${SEL} WHERE f.id = $1`, [f.id]);
  return view(r, base, token);
}

export async function revogar(db: Db, ctx: Ctx, id: string) {
  const { rows: [f] } = await db.query(`SELECT revoked_at FROM calendar_feeds WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Link de calendário');
  if (f.revoked_at) throw new AppError(409, 'LINK_REVOGADO', 'O link já foi revogado');
  await db.query(`UPDATE calendar_feeds SET revoked_at = now(), revoked_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'calendar_feed', entityId: id, action: 'revogacao' });
  const { rows: [r] } = await db.query(`${SEL} WHERE f.id = $1`, [id]);
  return view(r);
}

/** Localiza o link pelo token (fora do contexto do hospital: a função SECURITY DEFINER só devolve os ids). */
export async function localizar(db: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM calendar_feed_lookup($1)`, [sha(token)]);
  return (r ?? null) as { feed_id: string; tenant_id: string; professional_id: string } | null;
}

// ------------------------------------------------------------------ iCal
const icsEsc = (s: unknown) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsData = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Dobra as linhas em 75 octetos (RFC 5545 §3.1). */
function dobrar(linha: string) {
  const out: string[] = []; let atual = '', bytes = 0;
  for (const ch of linha) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) { out.push(atual); atual = ''; bytes = 0; }
    atual += ch; bytes += n;
  }
  out.push(atual);
  return out.join('\r\n ');
}
const TIPOS: Record<string, string> = { consulta: 'Consulta', exame: 'Exame', medicacao: 'Medicação', cirurgia: 'Cirurgia', procedimento: 'Procedimento' };

export async function ics(db: Db, feedId: string, tenantId: string) {
  const { rows: [f] } = await db.query(
    `UPDATE calendar_feeds SET last_access_at = now(), access_count = access_count + 1 WHERE id = $1 AND revoked_at IS NULL
     RETURNING professional_id, (SELECT name FROM professionals WHERE id = professional_id) AS profissional`, [feedId]);
  if (!f) return null;
  const { rows: [t] } = await db.query(`SELECT name, timezone FROM tenants WHERE id = $1`, [tenantId]);
  const { rows: aps } = await db.query(
    `SELECT a.id, a.protocol, a.type::text AS tipo, a.status::text AS status, a.start_at, a.end_at, (a.encaixe_reason IS NOT NULL) AS is_encaixe, pr.name AS procedimento,
            r.name || CASE WHEN tem_unidades(a.tenant_id) THEN (SELECT ', ' || un.name || coalesce(' (' || un.address || ')', '') FROM branches un WHERE un.id = a.branch_id) ELSE '' END AS sala
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN rooms r ON r.id = a.room_id
      WHERE a.professional_id = $1 AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
        AND a.start_at >= now() - interval '14 days' AND a.start_at < now() + interval '90 days' ORDER BY a.start_at LIMIT 3000`, [f.professional_id]);
  const { rows: grupos } = await db.query(
    `SELECT g.id, g.code, g.title, g.start_at, g.end_at, g.status, g.block_id, r.name AS sala,
            (SELECT count(*)::int FROM group_enrollments e WHERE e.session_id = g.id AND e.status IN ('inscrito','presente')) AS inscritos
       FROM group_sessions g LEFT JOIN rooms r ON r.id = g.room_id
      WHERE g.professional_id = $1 AND g.status <> 'cancelada' AND g.start_at >= now() - interval '14 days' AND g.start_at < now() + interval '90 days'`, [f.professional_id]);
  const { rows: blocos } = await db.query(
    `SELECT b.id, lower(b.period) AS ini, upper(b.period) AS fim FROM schedule_blocks b
      WHERE b.professional_id = $1 AND b.period && tstzrange(now() - interval '14 days', now() + interval '90 days')
        AND NOT EXISTS (SELECT 1 FROM group_sessions g WHERE g.block_id = b.id) LIMIT 1000`, [f.professional_id]);
  const agora = icsData(new Date());
  const ev = (uid: string, ini: Date, fim: Date, resumo: string, local: string | null, desc: string, extra: string[] = []) => [
    'BEGIN:VEVENT', `UID:${uid}@ligasystem`, `DTSTAMP:${agora}`, `DTSTART:${icsData(ini)}`, `DTEND:${icsData(fim)}`,
    `SUMMARY:${icsEsc(resumo)}`, ...(local ? [`LOCATION:${icsEsc(local)}`] : []), `DESCRIPTION:${icsEsc(desc)}`, ...extra, 'END:VEVENT'];
  const linhas = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Croft//Agenda do profissional//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEsc(`${f.profissional} · ${t.name}`)}`, `X-WR-TIMEZONE:${t.timezone}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    ...aps.flatMap((a: any) => ev(`ap-${a.id}`, a.start_at, a.end_at, `${TIPOS[a.tipo] ?? a.tipo}${a.is_encaixe ? ' (encaixe)' : ''}: ${a.procedimento}`, a.sala,
      `Protocolo ${a.protocol} · ${a.status}`, a.status === 'confirmado' || a.status === 'realizado' ? ['STATUS:CONFIRMED'] : ['STATUS:TENTATIVE'])),
    ...grupos.map((g: any) => ev(`gs-${g.id}`, g.start_at, g.end_at, `Grupo: ${g.title}`, g.sala, `${g.code} · ${g.inscritos} inscrito(s)`, ['STATUS:CONFIRMED'])).flat(),
    ...blocos.map((b: any) => ev(`bl-${b.id}`, b.ini, b.fim, 'Agenda bloqueada', null, 'Horário bloqueado na agenda', ['TRANSP:OPAQUE'])).flat(),
    'END:VCALENDAR',
  ];
  return linhas.map(dobrar).join('\r\n') + '\r\n';
}
