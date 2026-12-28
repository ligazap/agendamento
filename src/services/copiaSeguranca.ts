/**
 * Cópia de segurança (ADR-696). O plano gratuito do banco não dá backup para baixar.
 *  - O servidor entrega as linhas do hospital em partes; o navegador do admin comprime, cifra com uma senha que só ele sabe e
 *    salva o arquivo (public/copia.js). Nem o arquivo nem a senha ficam no sistema.
 *  - Só o administrador, com o login de pessoa, reconfirmando a senha (e o código, se usa duas etapas). Suporte e chave de API não.
 *  - CPF, telefone e os outros campos cifrados com a chave do banco saem abertos DENTRO do arquivo cifrado: sem isso, perder o banco
 *    (e a chave junto) tornaria a cópia inútil. Senhas, segredos e sessões não saem.
 *  - Tabelas que apontam para outras vão primeiro: o app não apaga linhas, então tudo o que elas citam ainda estará lá depois.
 *  - A RLS limita tudo ao hospital. Abrir e restaurar: scripts/copia.mjs.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { reconfirmar } from './duasEtapas.js';

export const DIAS_AVISO = 7, DIAS_ALERTA = 30;
const MAX_BYTES = 2_500_000, MAX_MS = 4000, MAX_TABELAS = 12, VALE_HORAS = 3;
/** Sessões, tentativas de login e controle de repetição: sem valor numa restauração. */
const FORA = ['user_sessions', 'portal_sessions', 'idempotency_keys', 'sso_logins', 'login_challenges', 'backup_runs'];
/** Segredos que não saem; o script de restauração sabe o que pôr no lugar. */
export const OMITIDAS: Record<string, string[]> = { users: ['password_hash', 'mfa_secret_enc', 'mfa_enabled_at', 'mfa_last_step'], user_recovery_codes: ['*'],
  webhook_subscriptions: ['secret'], tenant_sso: ['client_secret_enc'] };

export const iniciarSchema = z.object({ senha: z.string().min(1).max(200), codigo: z.string().regex(/^\d{6}$/).optional() }).strict();
export const parteSchema = z.object({ tabela: z.number().int().min(0).max(5000), depois: z.array(z.string().max(500)).max(6).nullable() }).strict();
export const concluirSchema = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive().max(20e9), linhas: z.number().int().min(0).max(1e9) }).strict();
export const conferidaSchema = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();

type Tabela = { nome: string; chave: { col: string; tipo: string }[]; cifradas: string[]; binaria: boolean };
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
function soAdmin(ctx: Ctx) {
  if (ctx.role !== 'admin' || ctx.actorType !== 'user')
    throw new AppError(403, 'SOMENTE_ADMINISTRADOR', 'A cópia de segurança é gerada só pelo administrador, com o próprio login (e-mail e senha)');
}

/** As tabelas do hospital, na ordem da cópia (quem aponta vem antes de quem é apontado). A ordem é estável entre as partes. */
async function tabelas(db: Db): Promise<Tabela[]> {
  const { rows } = await db.query(
    `SELECT c.relname AS nome,
            (SELECT json_agg(json_build_object('col', a.attname, 'tipo', format_type(a.atttypid, a.atttypmod)) ORDER BY array_position(i.indkey::int2[], a.attnum))
               FROM pg_index i JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = c.oid AND i.indisprimary) AS chave,
            (SELECT json_agg(a.attname ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.atttypid = 'bytea'::regtype AND NOT a.attisdropped) AS bytea,
            (SELECT json_agg(DISTINCT f.relname) FROM pg_constraint k JOIN pg_class f ON f.oid = k.confrelid WHERE k.conrelid = c.oid AND k.contype = 'f' AND f.oid <> c.oid) AS aponta
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition AND c.relrowsecurity AND has_table_privilege(c.oid, 'SELECT')
        AND c.relname <> ALL($1) ORDER BY c.relname`, [[...FORA, ...Object.keys(OMITIDAS).filter((t) => OMITIDAS[t][0] === '*')]]);
  const m = new Map(rows.map((r: any) => [r.nome as string, r])), visto = new Map<string, 1 | 2>(), pais: string[] = [];
  const visitar = (n: string) => { if (visto.has(n)) return; visto.set(n, 1); for (const p of m.get(n)!.aponta ?? []) if (m.has(p)) visitar(p); visto.set(n, 2); pais.push(n); };
  for (const n of m.keys()) visitar(n);
  return pais.reverse().map((n) => { const r = m.get(n)!, by = (r.bytea ?? []) as string[];
    if (!r.chave) throw new Error(`tabela sem chave primária: ${n}`);
    return { nome: n, chave: r.chave, cifradas: by.filter((c) => c.endsWith('_enc') && !(OMITIDAS[n] ?? []).includes(c)), binaria: by.some((c) => !c.endsWith('_enc')) }; });
}

export async function listar(db: Db) {
  const { rows } = await db.query(`SELECT * FROM backup_runs ORDER BY created_at DESC LIMIT 30`);
  const ok = rows.filter((r: any) => r.status === 'concluida'), ult = ok[0] ?? null;
  return { ultima: ult ? { em: ult.finished_at as Date, dias: Math.floor((Date.now() - +ult.finished_at) / 864e5), testada: !!ult.verified_at } : null, aviso_dias: DIAS_AVISO,
    copias: rows.map((r: any) => ({ id: r.id as string, em: r.created_at as Date, por: r.created_by as string, concluida: r.status === 'concluida', linhas: r.total_rows === null ? null : Number(r.total_rows),
      bytes: r.bytes === null ? null : Number(r.bytes), sha256: r.file_sha256 as string | null, testada_em: r.verified_at as Date | null, testada_por: r.verified_by as string | null })) };
}

export async function iniciar(db: Db, ctx: Ctx, b: z.infer<typeof iniciarSchema>) {
  soAdmin(ctx);
  await reconfirmar(db, ctx, b.senha, b.codigo);
  const t = await tabelas(db), contagem: Record<string, number> = {};
  for (let i = 0; i < t.length; i += 120)
    for (const r of (await db.query(t.slice(i, i + 120).map((x) => `SELECT '${x.nome}' AS t, count(*)::int AS n FROM public.${q(x.nome)}`).join(' UNION ALL '))).rows) contagem[r.t] = r.n;
  const { rows: [r] } = await db.query(`INSERT INTO backup_runs (tenant_id, actor_id, created_by, tables) VALUES ($1,$2,$3,$4) RETURNING id, created_at`, [ctx.tenantId, ctx.actorId, ctx.actorName, t.length]);
  await audit(db, ctx, { entity: 'backup', entityId: r.id, action: 'copia_iniciada' });
  return { id: r.id as string, em: r.created_at as Date, tabelas: t.length, linhas: Object.values(contagem).reduce((a, n) => a + n, 0), omitidas: OMITIDAS };
}
async function emCurso(db: Db, ctx: Ctx, id: string, travar = false) {
  soAdmin(ctx);
  const { rows: [r] } = await db.query(`SELECT *, created_at < now() - make_interval(hours => ${VALE_HORAS}) AS vencida FROM backup_runs WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [id]);
  if (!r) throw notFound('Cópia de segurança');
  if (r.actor_id !== ctx.actorId) throw new AppError(403, 'COPIA_DE_OUTRA_PESSOA', 'Esta cópia foi iniciada por outra pessoa');
  if (r.status !== 'gerando' || r.vencida) throw new AppError(409, 'COPIA_ENCERRADA', 'Esta cópia já terminou ou venceu: comece outra');
  return r;
}

/** Uma parte: linhas `tabela<TAB>json`, de quantas tabelas couberem. `proximo` nulo = acabou. */
export async function parte(db: Db, ctx: Ctx, id: string, b: z.infer<typeof parteSchema>) {
  await emCurso(db, ctx, id);
  const t = await tabelas(db), t0 = Date.now(), linhas: string[] = [], n: Record<string, number> = {};
  let bytes = 0, i = b.tabela, depois = b.depois;
  for (let lidas = 0; i < t.length && bytes < MAX_BYTES && Date.now() - t0 < MAX_MS && lidas < MAX_TABELAS;) {
    // tabelas inteiras e vazias: várias numa consulta só
    if (!depois) {
      const { rows: [v] } = await db.query(`SELECT ${t.slice(i, i + 80).map((x, k) => `EXISTS (SELECT 1 FROM public.${q(x.nome)}) AS c${k}`).join(', ')}`);
      let pula = 0; while (pula < 80 && i + pula < t.length && !v[`c${pula}`]) pula++;
      i += pula; lidas++;
      if (pula === 80) continue;
      if (i >= t.length) break;
    }
    const x = t[i], cols = x.chave.map((k) => `t.${q(k.col)}`), om = OMITIDAS[x.nome] ?? [], limite = x.binaria ? 2 : 1000;
    if (depois && depois.length !== cols.length) throw new AppError(400, 'POSICAO_INVALIDA', 'Posição da cópia inválida');
    const extra = x.cifradas.length ? ` || jsonb_build_object(${x.cifradas.map((c) => `'${c}', private.pii_dec(t.${q(c)})`).join(', ')})` : '';
    const { rows } = await db.query(
      `SELECT ((to_jsonb(t)${om.length ? ` - $${(depois?.length ?? 0) + 1}::text[]` : ''})${extra})::text AS j, ARRAY[${cols.map((c) => `${c}::text`).join(', ')}] AS k FROM public.${q(x.nome)} t
        ${depois ? `WHERE (${cols.join(', ')}) > (${x.chave.map((k, m) => `$${m + 1}::${k.tipo}`).join(', ')})` : ''} ORDER BY ${cols.join(', ')} LIMIT ${limite}`,
      [...(depois ?? []), ...(om.length ? [om] : [])]);
    for (const r of rows) { linhas.push(`${x.nome}\t${r.j}`); bytes += r.j.length; }
    n[x.nome] = (n[x.nome] ?? 0) + rows.length;
    if (rows.length === limite) depois = rows[rows.length - 1].k; else { depois = null; i++; }
  }
  return { proximo: i < t.length ? { tabela: i, depois } : null, n, texto: linhas.join('\n') };
}

export async function concluir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof concluirSchema>) {
  await emCurso(db, ctx, id, true);
  await db.query(`UPDATE backup_runs SET status = 'concluida', finished_at = now(), total_rows = $2, bytes = $3, file_sha256 = $4 WHERE id = $1`, [id, b.linhas, b.bytes, b.sha256]);
  await audit(db, ctx, { entity: 'backup', entityId: id, action: 'copia_concluida', diff: b });
  return listar(db);
}
/** O admin abriu o arquivo de novo e ele está inteiro: marca a cópia como testada (achada pelo hash do arquivo). */
export async function conferida(db: Db, ctx: Ctx, b: z.infer<typeof conferidaSchema>) {
  soAdmin(ctx);
  const { rows: [r] } = await db.query(`UPDATE backup_runs SET verified_at = now(), verified_by = $2 WHERE file_sha256 = $1 RETURNING id`, [b.sha256, ctx.actorName]);
  if (r) await audit(db, ctx, { entity: 'backup', entityId: r.id, action: 'copia_testada' });
  return { registrada: !!r, ...await listar(db) };
}
