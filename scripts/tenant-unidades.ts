/**
 * Limite de unidades do contrato de um hospital (ADR-727). Sem número, só mostra a situação.
 * Uso: OWNER_DATABASE_URL=postgres://... npm run tenant:unidades -- <slug> [limite]
 */
import pg from 'pg';

const [slug, lim] = process.argv.slice(2), url = process.env.OWNER_DATABASE_URL, max = lim === undefined ? null : Number(lim);
if (!slug || !url || (max !== null && (!Number.isInteger(max) || max < 1 || max > 200))) {
  console.error('Uso: OWNER_DATABASE_URL=postgres://... npm run tenant:unidades -- <slug> [limite de 1 a 200]');
  process.exit(1);
}
const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  await db.query('BEGIN');
  const t = (await db.query('SELECT id, name, licenses FROM tenants WHERE slug = $1 FOR UPDATE', [slug])).rows[0];
  if (!t) throw new Error(`Hospital "${slug}" não encontrado`);
  await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [t.id]);
  const ativas = (await db.query('SELECT count(*)::int AS n FROM branches WHERE tenant_id = $1 AND active', [t.id])).rows[0].n as number;
  if (max !== null) {
    if (max < ativas) throw new Error(`${t.name} tem ${ativas} unidades ativas. Desative antes de reduzir o limite para ${max}.`);
    await db.query(`UPDATE tenants SET licenses = licenses || jsonb_build_object('max_unidades', $2::int) WHERE id = $1`, [t.id, max]);
  }
  await db.query('COMMIT');
  console.log(`${t.name}: ${ativas} unidade(s) ativa(s), limite de ${max ?? t.licenses?.max_unidades ?? 1}.`);
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error((e as Error).message);
  process.exitCode = 1;
} finally { await db.end(); }
