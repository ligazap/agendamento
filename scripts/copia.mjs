#!/usr/bin/env node
/**
 * Abre ou restaura a cópia de segurança do Croft (ADR-696). A senha da cópia vem de CROFT_COPIA_SENHA.
 *   node scripts/copia.mjs testar    copia.croft
 *   node scripts/copia.mjs abrir     copia.croft pasta/          → um arquivo .jsonl por tabela
 *   node scripts/copia.mjs restaurar copia.croft postgres://...  → num banco com as migrations e SEM este hospital
 * Restaurar usa session_replication_role=replica (gatilhos e chaves estrangeiras desligados na carga): precisa de um usuário com essa
 * permissão (superusuário; no Supabase, o postgres). Tudo numa transação: ou entra inteiro, ou nada.
 * Senhas não saem na cópia: todos trocam a senha, e o script imprime uma provisória para cada administrador ativo.
 */
import { openAsBlob } from 'node:fs';
import { appendFile, mkdir, readdir } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { ler, testar } from '../public/copia.js';

const [acao, arquivo, destino] = process.argv.slice(2), senha = process.env.CROFT_COPIA_SENHA;
const sair = (m) => { console.error(m); process.exit(1); };
if (!['testar', 'abrir', 'restaurar'].includes(acao) || !arquivo || (acao !== 'testar' && !destino)) sair('Uso: node scripts/copia.mjs testar|abrir|restaurar arquivo.croft [pasta | postgres://...]');
if (!senha) sair('Defina a senha da cópia na variável CROFT_COPIA_SENHA.');
const q = (s) => `"${s.replace(/"/g, '""')}"`;
const separar = (texto) => { const t = new Map(); for (const l of texto.split('\n')) if (l) { const i = l.indexOf('\t'), k = l.slice(0, i); if (!/^[a-z0-9_]+$/.test(k)) throw new Error('Nome de tabela inválido na cópia'); (t.get(k) ?? t.set(k, []).get(k)).push(l.slice(i + 1)); } return t; };

try {
  const blob = await openAsBlob(arquivo);
  const t = await testar(blob, senha);   // confere tudo antes de gravar qualquer coisa
  console.log(`Cópia de ${t.info.em}: ${t.linhas} linhas em ${t.tabelas} tabelas, íntegra.`);
  if (acao === 'abrir') {
    await mkdir(destino, { recursive: true });
    if ((await readdir(destino)).length) throw new Error(`A pasta ${destino} não está vazia.`);
    await ler(blob, senha, async (texto) => { for (const [k, l] of separar(texto)) await appendFile(path.join(destino, `${k}.jsonl`), l.join('\n') + '\n', { mode: 0o600 }); });
    console.log(`Aberta em ${destino}. Os arquivos têm dados de pacientes SEM cifra: apague quando terminar.`);
  }
  if (acao === 'restaurar') await restaurar(blob, t);
} catch (e) { sair(e.message); }

async function restaurar(blob, t) {
  const { default: pg } = await import('pg');
  const db = new pg.Client({ connectionString: destino, ...(process.env.DATABASE_SSL === 'require' ? { ssl: { rejectUnauthorized: false } } : {}) });
  await db.connect();
  try {
    await db.query('BEGIN');
    if ((await db.query('SELECT 1 FROM tenants WHERE id = $1', [t.resumo.hospital_id])).rowCount) throw new Error('Este hospital já existe no banco de destino. Restaure num banco novo, só com as migrations.');
    await db.query('SET LOCAL session_replication_role = replica');
    const { rows: cols } = await db.query(`SELECT c.table_name AS t, json_agg(json_build_object('c', c.column_name, 'b', c.data_type = 'bytea', 'n', c.is_nullable = 'NO' AND c.column_default IS NULL) ORDER BY c.ordinal_position) AS c
      FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.is_generated = 'NEVER' AND b.table_type = 'BASE TABLE' GROUP BY 1`);
    const existe = new Set((await db.query(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public'`)).rows.map((r) => r.c));
    const mapa = new Map(cols.map((r) => [r.t, r.c])), sql = new Map();
    const comando = (k, chaves) => {
      const c = mapa.get(k), om = new Set(t.resumo.omitidas[k] ?? []), nomes = new Set(c.map((x) => x.c)), enc = new Set(c.filter((x) => x.b && x.c.endsWith('_enc') && !om.has(x.c)).map((x) => x.c));
      const sobra = [...chaves].filter((x) => !existe.has(`${k}.${x}`));
      if (sobra.length) throw new Error(`O banco de destino não tem ${k}.${sobra.join(', ')}: aplique as migrations da versão da cópia ou de uma mais nova.`);
      const vai = c.filter((x) => (om.has(x.c) ? x.n : chaves.has(x.c)));   // coluna criada depois da cópia fica com o valor padrão
      const valor = (x) => {
        if (om.has(x.c)) return x.b ? `private.pii_enc('refazer-apos-restaurar')` : k === 'users' ? `'restaurado-sem-senha'` : `encode(extensions.gen_random_bytes(32), 'hex')`;
        if (enc.has(x.c)) return `private.pii_enc(l.r->>'${x.c}')`;
        const e = x.c.replace(/_hash$/, '_enc');
        return x.c.endsWith('_hash') && nomes.has(e) && enc.has(e) ? `private.pii_hash(l.r->>'${e}')` : `p.${q(x.c)}`;   // o hash depende da chave do banco novo
      };
      return `INSERT INTO public.${q(k)} (${vai.map((x) => q(x.c)).join(', ')}) SELECT ${vai.map(valor).join(', ')}
        FROM jsonb_array_elements($1::jsonb) AS l(r), LATERAL jsonb_populate_record(NULL::public.${q(k)}, l.r - $2::text[]) AS p`;
    };
    const feitas = {};
    await ler(blob, senha, async (texto) => {
      for (const [k, l] of separar(texto)) {
        if (!mapa.has(k)) throw new Error(`O banco de destino não tem a tabela ${k}: aplique as migrations da mesma versão da cópia ou de uma mais nova.`);
        if (!sql.has(k)) sql.set(k, comando(k, new Set(Object.keys(JSON.parse(l[0])))));
        const enc = mapa.get(k).filter((x) => x.b && x.c.endsWith('_enc')).map((x) => x.c);
        try { feitas[k] = (feitas[k] ?? 0) + (await db.query(sql.get(k), [`[${l.join(',')}]`, enc])).rowCount; } catch (e) { throw new Error(`Tabela ${k}: ${e.message}`); }
      }
    });
    for (const [k, n] of Object.entries(t.resumo.tabelas)) if (n && feitas[k] !== n) throw new Error(`Tabela ${k}: entraram ${feitas[k] ?? 0} de ${n} linhas.`);
    // sem senha: todos trocam; webhooks ficam desligados, para o banco restaurado não avisar ninguém antes da conferência
    await db.query(`UPDATE users SET must_change_password = true WHERE tenant_id = $1`, [t.resumo.hospital_id]);
    await db.query(`UPDATE webhook_subscriptions SET active = false WHERE tenant_id = $1`, [t.resumo.hospital_id]);
    for (const { s, tb, c } of (await db.query(`SELECT pg_get_serial_sequence(format('public.%I', table_name), column_name) AS s, table_name AS tb, column_name AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND column_default LIKE 'nextval%'`)).rows) if (s) await db.query(`SELECT setval('${s}', greatest((SELECT coalesce(max(${q(c)}), 0) FROM public.${q(tb)}), 1))`);
    const orfas = await orfaos(db);
    if (orfas.length) console.warn(`Atenção: ${orfas.length} ligação(ões) sem o registro de destino (alteradas durante a cópia): ${orfas.slice(0, 10).join('; ')}`);
    const adm = (await db.query(`SELECT id, email FROM users WHERE tenant_id = $1 AND role = 'admin' AND active ORDER BY email`, [t.resumo.hospital_id])).rows, senhas = [];
    for (const a of adm) {
      const s = `R${crypto.randomBytes(9).toString('hex')}7`, sal = crypto.randomBytes(16), h = crypto.scryptSync(s, sal, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [a.id, ['scrypt', 16384, 8, 1, sal.toString('base64'), h.toString('base64')].join('$')]); senhas.push(`${a.email}  ${s}`);
    }
    await db.query('COMMIT');
    console.log(`Restaurado: ${Object.values(feitas).reduce((a, n) => a + n, 0)} linhas em ${Object.keys(feitas).length} tabelas.\nSenhas provisórias dos administradores (troca no primeiro acesso):\n${senhas.join('\n')}`);
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; } finally { await db.end(); }
}
/** Chaves estrangeiras sem destino, conferidas uma a uma (a carga foi com elas desligadas). */
async function orfaos(db) {
  const { rows } = await db.query(`SELECT k.conname, k.conrelid::regclass::text AS de, k.confrelid::regclass::text AS para,
      (SELECT array_agg(a.attname::text ORDER BY x.o) FROM unnest(k.conkey) WITH ORDINALITY x(n, o) JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.n) AS c1,
      (SELECT array_agg(a.attname::text ORDER BY x.o) FROM unnest(k.confkey) WITH ORDINALITY x(n, o) JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = x.n) AS c2
    FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE k.contype = 'f' AND n.nspname = 'public'`), ruins = [];
  for (let i = 0; i < rows.length; i += 60) {
    const parte = rows.slice(i, i + 60);
    const { rows: r } = await db.query(parte.map((f, j) => `SELECT ${j} AS j WHERE EXISTS (SELECT 1 FROM ${f.de} a WHERE ${f.c1.map((c) => `a.${q(c)} IS NOT NULL`).join(' AND ')}
      AND NOT EXISTS (SELECT 1 FROM ${f.para} b WHERE ${f.c1.map((c, m) => `b.${q(f.c2[m])} = a.${q(c)}`).join(' AND ')}))`).join(' UNION ALL '));
    for (const x of r) ruins.push(`${parte[x.j].de} → ${parte[x.j].para}`);
  }
  return ruins;
}
