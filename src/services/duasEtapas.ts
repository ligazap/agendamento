/**
 * Login em duas etapas (ADR-695): depois da senha, o código do aplicativo autenticador do celular.
 *  - Cada pessoa liga a sua em Minha conta; o hospital pode exigir dos administradores ou de todos. Exigida e não cadastrada,
 *    a sessão só alcança o cadastro (como na troca da senha provisória).
 *  - 8 códigos de recuperação, de um uso cada, para quando o celular se perde. O admin também pode zerar a segunda etapa de alguém.
 *  - Um código não vale duas vezes. 5 tentativas por login e 10 erradas em 15 minutos por pessoa.
 *  - O login pelo provedor do hospital (SSO) e as chaves de API não passam por aqui.
 */
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { sha256, verifyPassword } from '../lib/password.js';
import { conferir, linkAutenticador, novoSegredo } from '../lib/totp.js';
import { audit } from './audit.js';

const codigo6 = z.string().transform((s) => s.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'o código tem 6 números'));
export const iniciarSchema = z.object({ senha: z.string().min(1).max(200) }).strict();
export const confirmarSchema = z.object({ codigo: codigo6 }).strict();
export const comSenhaSchema = z.object({ senha: z.string().min(1).max(200), codigo: codigo6 }).strict();
export const politicaSchema = z.object({ exigir: z.enum(['ninguem', 'admin', 'todos']) }).strict();

const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', QTD = 8;
export const normalizarRecuperacao = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const novoCodigo = () => Array.from({ length: 10 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join('');

type Eu = { email: string; password_hash: string; mfa_enabled_at: Date | null; segredo: string | null; mfa_last_step: string | null; via_sso: boolean };
async function eu(db: Db, ctx: Ctx, travar = false): Promise<Eu> {
  if (ctx.actorType !== 'user') throw new AppError(400, 'SOMENTE_USUARIOS', 'Chaves de API não têm login em duas etapas');
  const { rows: [u] } = await db.query(`SELECT email, password_hash, mfa_enabled_at, private.pii_dec(mfa_secret_enc) AS segredo, mfa_last_step,
      coalesce((SELECT via_sso FROM user_sessions s WHERE s.id = $2), false) AS via_sso FROM users WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [ctx.actorId, ctx.sessionId]);
  return u;
}
/** Tentativas com a sessão aberta (memória do processo): impede descobrir a senha ou o código por uma sessão esquecida. */
const erros = new Map<string, number[]>();
function limitar(id: string) {
  if ((erros.get(id) ?? []).filter((t) => Date.now() - t < 15 * 60_000).length >= 10)
    throw new AppError(429, 'MUITAS_TENTATIVAS', 'Muitas tentativas erradas. Aguarde 15 minutos.');
}
const errou = (id: string) => { erros.set(id, [...(erros.get(id) ?? []).filter((t) => Date.now() - t < 15 * 60_000), Date.now()]); if (erros.size > 5000) erros.clear(); };
/** Reconfirma a senha de quem está com a sessão aberta. Quem entrou pelo provedor pode não ter senha: a sessão basta. */
export async function exigirSenha(db: Db, ctx: Ctx, senha: string) {
  const u = await eu(db, ctx, true);
  limitar(ctx.actorId);
  if (!u.via_sso && !(await verifyPassword(senha, u.password_hash))) { errou(ctx.actorId); throw new AppError(422, 'SENHA_ATUAL_INCORRETA', 'Senha incorreta'); }
  return u;
}
async function exigirCodigo(db: Db, ctx: Ctx, u: Eu, codigo: string) {
  limitar(ctx.actorId);
  const passo = u.segredo ? conferir(u.segredo, codigo, u.mfa_last_step ? Number(u.mfa_last_step) : null) : null;
  if (passo === null) { errou(ctx.actorId); throw new AppError(422, 'CODIGO_INCORRETO', 'Código incorreto ou já usado. Espere o próximo e tente de novo'); }
  await db.query(`UPDATE users SET mfa_last_step = $2 WHERE id = $1`, [ctx.actorId, passo]);
}
/** Senha e, se a pessoa tem a segunda etapa, o código: antes de uma ação sensível, como baixar a cópia de segurança. */
export async function reconfirmar(db: Db, ctx: Ctx, senha: string, codigo?: string) {
  const u = await exigirSenha(db, ctx, senha);
  if (!u.mfa_enabled_at) return;
  if (!codigo) throw new AppError(422, 'CODIGO_NECESSARIO', 'Informe também o código do aplicativo autenticador');
  await exigirCodigo(db, ctx, u, codigo);
}

export async function politica(db: Db) {
  const { rows: [p] } = await db.query(`SELECT mfa_required, updated_by, updated_at FROM login_policies`);
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS total, count(mfa_enabled_at)::int AS ativas, count(*) FILTER (WHERE role IN ('admin','suporte'))::int AS admins,
      count(mfa_enabled_at) FILTER (WHERE role IN ('admin','suporte'))::int AS admins_ativas FROM users WHERE active`);
  return { exigir: (p?.mfa_required ?? 'ninguem') as string, alterado_por: (p?.updated_by ?? null) as string | null, alterado_em: (p?.updated_at ?? null) as Date | null,
           usuarios: { total: n.total as number, com_duas_etapas: n.ativas as number, administradores: n.admins as number, administradores_com: n.admins_ativas as number } };
}
export async function salvarPolitica(db: Db, ctx: Ctx, b: z.infer<typeof politicaSchema>) {
  const antes = await politica(db);
  if (b.exigir !== 'ninguem' && ctx.actorType === 'user' && !(await eu(db, ctx)).mfa_enabled_at)
    throw new AppError(409, 'ATIVE_A_SUA_PRIMEIRO', 'Ative primeiro as duas etapas na sua conta (Minha conta → Login em duas etapas)');
  await db.query(`INSERT INTO login_policies (tenant_id, mfa_required, updated_by) VALUES ($1,$2,$3)
    ON CONFLICT (tenant_id) DO UPDATE SET mfa_required = $2, updated_by = $3, updated_at = now()`, [ctx.tenantId, b.exigir, ctx.actorName]);
  await audit(db, ctx, { entity: 'login_policy', entityId: ctx.tenantId, action: 'duas_etapas_exigencia', oldStatus: antes.exigir, newStatus: b.exigir });
  return politica(db);
}

export async function situacao(db: Db, ctx: Ctx) {
  const u = await eu(db, ctx);
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS n FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [ctx.actorId]);
  return { ativa: !!u.mfa_enabled_at, desde: u.mfa_enabled_at, codigos_restantes: u.mfa_enabled_at ? r.n as number : 0, obrigatoria: await obrigatoria(db, ctx), pelo_provedor: u.via_sso };
}
async function obrigatoria(db: Db, ctx: Ctx) {
  const { rows: [p] } = await db.query(`SELECT mfa_required AS e FROM login_policies`);
  return p?.e === 'todos' || (p?.e === 'admin' && ['admin', 'suporte'].includes(ctx.role));
}

export async function iniciar(db: Db, ctx: Ctx, b: z.infer<typeof iniciarSchema>) {
  const u = await exigirSenha(db, ctx, b.senha);
  if (u.mfa_enabled_at) throw new AppError(409, 'JA_ATIVA', 'As duas etapas já estão ativas. Para trocar de celular, desative e ative de novo');
  const segredo = novoSegredo();
  await db.query(`UPDATE users SET mfa_secret_enc = private.pii_enc($2), mfa_last_step = NULL WHERE id = $1`, [ctx.actorId, segredo]);
  return { segredo, qr: await QRCode.toString(linkAutenticador(segredo, u.email), { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) };
}
async function gerarCodigos(db: Db, ctx: Ctx) {
  await db.query(`UPDATE user_recovery_codes SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [ctx.actorId]);
  const codigos = Array.from({ length: QTD }, novoCodigo);
  await db.query(`INSERT INTO user_recovery_codes (tenant_id, user_id, code_hash) SELECT $1, $2, unnest($3::text[])`, [ctx.tenantId, ctx.actorId, codigos.map(sha256)]);
  return codigos.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}
export async function confirmar(db: Db, ctx: Ctx, b: z.infer<typeof confirmarSchema>) {
  const u = await eu(db, ctx, true);
  if (u.mfa_enabled_at) throw new AppError(409, 'JA_ATIVA', 'As duas etapas já estão ativas');
  if (!u.segredo) throw new AppError(409, 'NAO_INICIADA', 'Comece o cadastro de novo');
  await exigirCodigo(db, ctx, u, b.codigo);
  await db.query(`UPDATE users SET mfa_enabled_at = now() WHERE id = $1`, [ctx.actorId]);
  // sessões abertas só com a senha, em outros computadores, deixam de valer
  await db.query(`UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`, [ctx.actorId, ctx.sessionId]);
  await audit(db, ctx, { entity: 'user', entityId: ctx.actorId, action: 'duas_etapas_ativada' });
  return { ativa: true, codigos: await gerarCodigos(db, ctx) };
}
export async function novosCodigos(db: Db, ctx: Ctx, b: z.infer<typeof comSenhaSchema>) {
  const u = await exigirSenha(db, ctx, b.senha);
  if (!u.mfa_enabled_at) throw new AppError(409, 'NAO_ATIVA', 'As duas etapas não estão ativas');
  await exigirCodigo(db, ctx, u, b.codigo);
  await audit(db, ctx, { entity: 'user', entityId: ctx.actorId, action: 'duas_etapas_codigos_novos' });
  return { codigos: await gerarCodigos(db, ctx) };
}
async function apagar(db: Db, id: string) {
  await db.query(`UPDATE users SET mfa_secret_enc = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL WHERE id = $1`, [id]);
  await db.query(`UPDATE user_recovery_codes SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [id]);
}
export async function desativar(db: Db, ctx: Ctx, b: z.infer<typeof comSenhaSchema>) {
  const u = await exigirSenha(db, ctx, b.senha);
  if (!u.mfa_enabled_at) throw new AppError(409, 'NAO_ATIVA', 'As duas etapas não estão ativas');
  await exigirCodigo(db, ctx, u, b.codigo);
  await apagar(db, ctx.actorId);
  await audit(db, ctx, { entity: 'user', entityId: ctx.actorId, action: 'duas_etapas_desativada' });
  return situacao(db, ctx);
}
/** O admin zera a segunda etapa de quem perdeu o celular e os códigos. As sessões abertas caem. */
export async function zerar(db: Db, ctx: Ctx, id: string, motivo: string) {
  const { rows: [u] } = await db.query(`SELECT email, mfa_enabled_at FROM users WHERE id = $1 FOR UPDATE`, [id]);
  if (!u) throw new AppError(404, 'USUARIO_NAO_ENCONTRADO', 'Usuário não encontrado');
  if (id === ctx.actorId) throw new AppError(422, 'USE_MINHA_CONTA', 'A sua é desativada em Minha conta, com a senha e o código');
  if (!u.mfa_enabled_at) throw new AppError(409, 'NAO_ATIVA', 'Este usuário não usa as duas etapas');
  await apagar(db, id);
  await db.query(`UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
  await audit(db, ctx, { entity: 'user', entityId: id, action: 'duas_etapas_zerada', reason: motivo });
  return { ok: true };
}
