/**
 * Link do portal do paciente (ADR-090, 672 e 679): criar, renovar e mostrar de novo.
 *  - No banco fica só o hash do token. Para mostrar o link outra vez, a URL leva esse hash cifrado (AES-256-GCM, chave derivada de
 *    SLOT_TOKEN_SECRET): quem lê o banco não monta o link, e o link que o paciente já guardou continua valendo.
 *  - Trocar SLOT_TOKEN_SECRET invalida as URLs cifradas; o próximo aviso ou a tela do agendamento mostra a nova.
 *  - `base_url` guarda o endereço público para os lembretes, que nascem no banco (ADR-680).
 *  - Link revogado pela equipe ou bloqueado por 5 datas erradas não é recriado sozinho: a recepção decide.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { config } from '../config.js';
import { audit } from './audit.js';
import * as obito from './registroObito.js';

export const LINK_DIAS = 365;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const chave = createHmac('sha256', config.slotTokenSecret).update('portal-link-v1').digest();

/** Endereço público quando não há requisição (o evento do WhatsApp nasce na transação do agendamento). */
export const urlPublica = () =>
  (process.env.PUBLIC_BASE_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, '');

function cifrar(hash: string) {
  const iv = createHmac('sha256', chave).update(hash).digest().subarray(0, 12);   // o mesmo link sai sempre igual
  const c = createCipheriv('aes-256-gcm', chave, iv);
  return Buffer.concat([iv, c.update(Buffer.from(hash, 'hex')), c.final(), c.getAuthTag()]).toString('base64url');
}

/** Do token da URL ao hash guardado: 32 caracteres (o original) ou 80 (o cifrado); null se não for nenhum dos dois. */
export function hashDoToken(token: string): string | null {
  if (/^[A-Za-z0-9_-]{32}$/.test(token)) return sha(token);
  if (!/^[A-Za-z0-9_-]{80}$/.test(token)) return null;
  try {
    const b = Buffer.from(token, 'base64url');
    const d = createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12));
    d.setAuthTag(b.subarray(44));
    return Buffer.concat([d.update(b.subarray(12, 44)), d.final()]).toString('hex');
  } catch { return null; }
}

export type SituacaoPortal = 'ativo' | 'sem_link' | 'vencido' | 'revogado' | 'bloqueado';
/** O link mais recente do paciente, sem alterar nada. */
export async function linkDoPaciente(db: Db, patientId: string, baseUrl = urlPublica()): Promise<{ situacao: SituacaoPortal; link: string | null }> {
  const { rows: [l] } = await db.query(
    `SELECT token_hash, revoked_at, blocked_at, expires_at < now() AS vencido FROM portal_links WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1`, [patientId]);
  const situacao: SituacaoPortal = !l ? 'sem_link' : l.revoked_at ? 'revogado' : l.blocked_at ? 'bloqueado' : l.vencido ? 'vencido' : 'ativo';
  return { situacao, link: situacao === 'ativo' ? `${baseUrl}/portal/l/${cifrar(l.token_hash)}` : null };
}

type Garantido = { ja_ativo: boolean; link: string | null; vence_em?: Date; bloqueado?: 'obito' | 'sem_nascimento' | 'revogado' | 'bloqueado' };
/**
 * Garante o link do paciente sem trocar o que ele já usa: renova a validade (mesmo vencida) ou cria um. Nunca derruba o agendamento:
 * sem data de nascimento, com óbito ou com o acesso retirado, só informa. `recriar`: o próprio paciente pediu (ADR-345).
 */
export async function garantirLink(db: Db, ctx: Ctx, patientId: string, baseUrl = urlPublica(), o: { origem?: string; recriar?: boolean } = {}): Promise<Garantido | null> {
  const { rows: [p] } = await db.query(`SELECT id, birth_date, medical_record FROM patients WHERE id = $1`, [patientId]);
  if (!p) return null;
  if (await obito.ativo(db, p.id)) return { ja_ativo: false, link: null, bloqueado: 'obito' };
  if (!p.birth_date) return { ja_ativo: false, link: null, bloqueado: 'sem_nascimento' };
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('portal:' || $1::text))`, [p.id]);
  const atual = await linkDoPaciente(db, p.id, baseUrl);
  if (atual.situacao === 'ativo' || atual.situacao === 'vencido') {
    const { rows: [r] } = await db.query(
      `UPDATE portal_links SET expires_at = now() + make_interval(days => $2), base_url = $3 WHERE patient_id = $1 AND revoked_at IS NULL AND blocked_at IS NULL RETURNING token_hash, expires_at`,
      [p.id, LINK_DIAS, urlPublica()]);
    return { ja_ativo: true, link: `${baseUrl}/portal/l/${cifrar(r.token_hash)}`, vence_em: r.expires_at };
  }
  if (atual.situacao !== 'sem_link' && !o.recriar) return { ja_ativo: false, link: null, bloqueado: atual.situacao };
  const origem = o.origem ?? 'agendamento', token = randomBytes(24).toString('base64url');
  const { rows: [l] } = await db.query(
    `INSERT INTO portal_links (tenant_id, patient_id, token_hash, expires_at, created_by, base_url) VALUES ($1,$2,$3, now() + make_interval(days => $4), $5, $6) RETURNING id, expires_at`,
    [ctx.tenantId, p.id, sha(token), LINK_DIAS, `${ctx.actorName} (${ctx.role}): ${origem}`, urlPublica()]);
  await audit(db, ctx, { entity: 'portal_link', entityId: l.id, action: 'inclusao', diff: { prontuario: p.medical_record, origem } });
  return { ja_ativo: false, link: `${baseUrl}/portal/l/${token}`, vence_em: l.expires_at };
}

/** O mesmo, a partir do agendamento. */
export async function garantirLinkDoAgendamento(db: Db, ctx: Ctx, appointmentId: string, baseUrl = urlPublica(), origem = 'agendamento') {
  const { rows: [a] } = await db.query(`SELECT patient_id FROM appointments WHERE id = $1`, [appointmentId]);
  return a ? garantirLink(db, ctx, a.patient_id, baseUrl, { origem }) : null;
}
