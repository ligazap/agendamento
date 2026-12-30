import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { paraCsv } from '../lib/csv.js';
import { audit } from './audit.js';
import { PRECO_VIGENTE_SQL } from './aditivos.js';
import { regras, REGRAS_PADRAO } from './precos.js';

/** Tabela de Valores (ADR-728): tudo o que tem preço, em várias tabelas, com vigência, exceção por unidade, reajuste e planilha. */
export const CATEGORIAS = { consulta: 'Consultas', exame: 'Exames', cirurgia: 'Cirurgias', infusao: 'Infusões', pacote: 'Pacotes', taxa: 'Taxas', diaria: 'Diárias', material: 'Materiais', medicamento: 'Medicamentos',
  honorario: 'Honorários', porte_cirurgico: 'Portes cirúrgicos', porte_anestesico: 'Portes anestésicos', outro: 'Outros' } as const;
const DE_ITEM = ['taxa', 'diaria', 'material', 'medicamento', 'honorario', 'porte_cirurgico', 'porte_anestesico', 'outro'] as const;
const TIPOS = ['procedimento', 'item', 'pacote'] as const;
type Tipo = (typeof TIPOS)[number];
const COL = { procedimento: 'procedure_id', item: 'item_id', pacote: 'package_id' } as const;
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`, r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }), br = (d: string) => d.split('-').reverse().join('/');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine((d) => { const t = Date.parse(`${d}T12:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d); }, 'data inválida');
const valor = z.number().positive().max(9_999_999).multipleOf(0.01), custo = z.number().min(0).max(9_999_999).multipleOf(0.01), uuid = z.string().uuid(), cats = Object.keys(CATEGORIAS) as [string, ...string[]];
const lista = z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(uuid).max(4)).default([]);

export const listaSchema = z.object({ busca: z.string().trim().max(80).optional(), categoria: z.enum(cats).optional(), unidade: uuid.optional(), convenios: lista, dia: dia.optional(),
  alerta: z.enum(['sem_preco', 'vencido', 'abaixo_do_custo', 'convenio_sem_preco']).optional(), inativos: z.enum(['sim', 'nao']).default('nao'), pagina: z.coerce.number().int().min(1).max(1000).default(1) });
export const tabelaSchema = z.object({ nome: z.string().trim().min(2).max(60), descricao: z.string().trim().max(300).optional(), percentual: z.number().min(-100).max(500).multipleOf(0.01).default(0) }).strict();
export const tabelaAlterarSchema = tabelaSchema.partial().extend({ percentual: z.number().min(-100).max(500).multipleOf(0.01).optional(), ativa: z.boolean().optional() }).strict();
export const itemSchema = z.object({ codigo: z.string().trim().min(1).max(40), nome: z.string().trim().min(2).max(200), categoria: z.enum(DE_ITEM), unidade_medida: z.string().trim().max(30).optional(), custo: custo.nullish(), preco: valor.optional() }).strict();
export const itemAlterarSchema = z.object({ codigo: z.string().trim().min(1).max(40).optional(), nome: z.string().trim().min(2).max(200).optional(), unidade_medida: z.string().trim().max(30).nullish(), custo: custo.nullish(), ativo: z.boolean().optional() }).strict();
export const procedimentoSchema = z.object({ custo: custo.nullish(), porte_cirurgico_id: uuid.nullish(), porte_anestesico_id: uuid.nullish(), auxiliares: z.number().int().min(0).max(4).optional() }).strict();
export const precoSchema = z.object({ tipo: z.enum(TIPOS), id: uuid, tabela_id: uuid, unidade_id: uuid.nullish(), valor, desde: dia, ate: dia.nullish() }).strict().refine((b) => !b.ate || b.ate >= b.desde, { message: 'O fim vem depois do início', path: ['ate'] });
export const reajusteSchema = z.object({ tabela_id: uuid, percentual: z.number().min(-90).max(500).multipleOf(0.01).refine((v) => v !== 0, 'informe o percentual'), categorias: z.array(z.enum(cats)).max(cats.length).default([]), unidade_id: uuid.nullish(),
  desde: dia, arredondar: z.enum(['centavo', 'real', 'cinco', 'dez']).default('centavo'), aplicar: z.boolean().default(false), conferencia: z.string().max(80).optional() }).strict();
export const importarSchema = z.object({ tabela_id: uuid, unidade_id: uuid.nullish(), desde: dia, linhas: z.array(z.array(z.string().max(500)).max(40)).min(2).max(5001), arquivo: z.string().trim().max(120).optional(), aplicar: z.boolean().default(false), ignorar_erros: z.boolean().default(false) }).strict();
export const regrasSchema = z.object({ especial_pct: z.number().min(0).max(300).multipleOf(0.01), noite_de: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), noite_ate: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), sabado: z.boolean(), domingo: z.boolean(), feriado: z.boolean(),
  tipos: z.array(z.enum(['consulta', 'exame', 'cirurgia', 'medicacao'])), auxiliares_pct: z.array(z.number().min(0).max(100)).length(4), desconto_max: z.object({ recepcao: z.number().min(0).max(100).optional(), faturamento: z.number().min(0).max(100).optional() }).strict() }).strict();
export const pacienteSchema = z.object({ paciente: z.string().trim().min(3).max(100), tabela_id: uuid.nullable() }).strict();
export const alvoSchema = z.object({ tipo: z.enum(TIPOS), id: uuid });

// ------------------------------------------------------------------ leitura
// tudo o que se cobra, numa lista só
const TUDO = `(SELECT 'procedimento'::text AS tipo, p.id, p.code, p.name, CASE p.appointment_type WHEN 'medicacao' THEN 'infusao' ELSE p.appointment_type::text END AS cat, NULL::text AS unit, g.cost, p.active,
     g.surgical_item_id, g.anesthetic_item_id, coalesce(g.assistants, 0) AS assistants FROM procedures p LEFT JOIN procedure_pricing g ON g.procedure_id = p.id
   UNION ALL SELECT 'item', i.id, i.code, i.name, i.category, i.unit, i.cost, i.active, NULL, NULL, 0 FROM price_items i
   UNION ALL SELECT 'pacote', k.id, k.code, k.name, 'pacote', NULL, NULL, k.active, NULL, NULL, 0 FROM checkup_packages k)`;
const alvo = (a: string) => `CASE WHEN ${a}.tipo = 'procedimento' THEN ${a}.id END, CASE WHEN ${a}.tipo = 'item' THEN ${a}.id END, CASE WHEN ${a}.tipo = 'pacote' THEN ${a}.id END`;
const doAlvo = (a: string, p: string) => `((${a}.tipo = 'procedimento' AND ${p}.procedure_id = ${a}.id) OR (${a}.tipo = 'item' AND ${p}.item_id = ${a}.id) OR (${a}.tipo = 'pacote' AND ${p}.package_id = ${a}.id))`;
const VISAO_TABELA = `SELECT t.id, t.name AS nome, t.description AS descricao, t.is_default AS padrao, t.base_percent::float AS percentual, t.active AS ativa FROM price_tables t`;
const tabelas = async (db: Db, todas = false) => (await db.query(`${VISAO_TABELA} ${todas ? '' : 'WHERE t.active'} ORDER BY t.is_default DESC, t.active DESC, t.name`)).rows as { id: string; nome: string; padrao: boolean; percentual: number; ativa: boolean }[];
const POR_PAGINA = 100;

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const d = q.dia ?? hojeDe(ctx), tabs = await tabelas(db), padrao = tabs.find((t) => t.padrao)!;
  const { rows: convs } = await db.query(`SELECT id, name AS nome FROM insurers WHERE active AND kind = 'convenio' ORDER BY name`);
  const esc = (q.busca ?? '').replace(/[\\%_]/g, '\\$&');
  // os alertas saem da tabela padrão, a que vale quando nenhuma outra se aplica
  const BASE = `WITH base AS MATERIALIZED (SELECT a.*, x.preco::float AS preco, x.origem,
      (a.tipo = 'procedimento' AND EXISTS (SELECT 1 FROM coverage_rules c JOIN insurers i ON i.id = c.insurer_id AND i.active AND i.kind = 'convenio' WHERE c.procedure_id = a.id AND c.covered AND c.negotiated_price IS NULL
          AND NOT EXISTS (SELECT 1 FROM coverage_price_history h WHERE h.insurer_id = c.insurer_id AND h.plan_id IS NOT DISTINCT FROM c.plan_id AND h.procedure_id = c.procedure_id AND h.valid_from <= $1::date))) AS conv_sem
     FROM ${TUDO} a LEFT JOIN LATERAL preco_de(${alvo('a')}, $1::date, $2::uuid, $3::uuid) x ON true
     WHERE (a.active OR $4) AND ($5::text = '' OR a.name ILIKE '%' || $5 || '%' OR a.code ILIKE '%' || $5 || '%')),
    f AS (SELECT b.*, coalesce(b.preco, 0) <= 0 AS sem_preco, coalesce(b.origem = 'vencido', false) AS vencido, coalesce(b.preco > 0 AND b.preco < b.cost, false) AS abaixo FROM base b)`;
  const args = [d, q.unidade ?? null, padrao.id, q.inativos === 'sim', esc];
  const { rows: [r] } = await db.query(`${BASE} SELECT count(*)::int AS total, count(*) FILTER (WHERE active AND sem_preco)::int AS sem_preco, count(*) FILTER (WHERE active AND vencido)::int AS vencido,
     count(*) FILTER (WHERE active AND abaixo)::int AS abaixo_do_custo, count(*) FILTER (WHERE active AND conv_sem)::int AS convenio_sem_preco FROM f`, args);
  const { rows } = await db.query(`${BASE}, pg AS (SELECT f.*, count(*) OVER ()::int AS achados FROM f WHERE ($6::text IS NULL OR cat = $6)
       AND ($7::text IS NULL OR (active AND CASE $7 WHEN 'sem_preco' THEN sem_preco WHEN 'vencido' THEN vencido WHEN 'abaixo_do_custo' THEN abaixo ELSE conv_sem END))
     ORDER BY array_position($8::text[], cat), name, code LIMIT ${POR_PAGINA} OFFSET $9)
    SELECT pg.*, pg.cost::float AS custo,
       (SELECT json_object_agg(t.id, json_build_object('valor', y.preco, 'origem', y.origem, 'desde', y.desde, 'ate', y.ate,
           'proximo', (SELECT json_build_object('valor', n.price, 'desde', n.valid_from) FROM prices n WHERE n.table_id = t.id AND n.cancelled_at IS NULL AND n.valid_from > $1::date AND n.branch_id IS NOT DISTINCT FROM $2::uuid AND ${doAlvo('pg', 'n')} ORDER BY n.valid_from LIMIT 1),
           'excecoes', (SELECT count(DISTINCT n.branch_id) FROM prices n WHERE n.table_id = t.id AND n.cancelled_at IS NULL AND n.branch_id IS NOT NULL AND (n.valid_until IS NULL OR n.valid_until >= $1::date) AND ${doAlvo('pg', 'n')})))
          FROM price_tables t LEFT JOIN LATERAL preco_de(${alvo('pg')}, $1::date, $2::uuid, t.id) y ON true WHERE t.active) AS precos,
       -- a regra pode ser do convênio inteiro ou de cada plano: sai a faixa de preços
       (SELECT json_object_agg(y.insurer_id, json_build_object('coberto', y.coberto, 'valor', y.menor, 'ate', y.maior)) FROM (
          SELECT c.insurer_id, bool_or(c.covered) AS coberto, min(v.p) FILTER (WHERE c.covered) AS menor, max(v.p) FILTER (WHERE c.covered) AS maior
            FROM coverage_rules c CROSS JOIN LATERAL (SELECT coalesce(${PRECO_VIGENTE_SQL('c', '$1::date')}, c.negotiated_price) AS p) v
           WHERE pg.tipo = 'procedimento' AND c.procedure_id = pg.id AND c.insurer_id = ANY($10::uuid[]) GROUP BY c.insurer_id) y) AS convs
      FROM pg ORDER BY array_position($8::text[], cat), name, code`, [...args, q.categoria ?? null, q.alerta ?? null, cats, (q.pagina - 1) * POR_PAGINA, q.convenios]);
  const { rows: uns } = await db.query(`SELECT id, name AS nome FROM branches WHERE active ORDER BY is_main DESC, name`);
  return {
    dia: d, tabelas: tabs, resumo: { total: r.total, sem_preco: r.sem_preco, vencido: r.vencido, abaixo_do_custo: r.abaixo_do_custo, convenio_sem_preco: r.convenio_sem_preco },
    achados: rows[0]?.achados ?? 0, pagina: q.pagina, por_pagina: POR_PAGINA, categorias: CATEGORIAS, unidades: uns.length > 1 ? uns : [], convenios: convs, pode_editar: ['faturamento', 'admin'].includes(ctx.role),
    itens: rows.map((x: any) => ({ tipo: x.tipo as Tipo, id: x.id, codigo: x.code, nome: x.name, categoria: x.cat, unidade_medida: x.unit, custo: x.custo, ativo: x.active, precos: x.precos ?? {}, convenios: x.convs ?? {},
      alertas: [x.sem_preco && 'sem_preco', x.vencido && 'vencido', x.abaixo && 'abaixo_do_custo', x.conv_sem && 'convenio_sem_preco'].filter(Boolean) as string[] })),
  };
}

async function acharAlvo(db: Db, a: z.infer<typeof alvoSchema>) {
  const { rows: [x] } = await db.query(`SELECT a.*, a.cost::float AS custo FROM ${TUDO} a WHERE a.tipo = $1 AND a.id = $2`, [a.tipo, a.id]);
  if (!x) throw notFound('Item da tabela');
  return x;
}
export async function detalhe(db: Db, ctx: Ctx, a: z.infer<typeof alvoSchema>) {
  const x = await acharAlvo(db, a), hoje = hojeDe(ctx);
  const { rows: hist } = await db.query(`SELECT p.id, p.table_id AS tabela_id, t.name AS tabela, b.name AS unidade, p.price::float AS valor, to_char(p.valid_from, 'YYYY-MM-DD') AS desde, to_char(p.valid_until, 'YYYY-MM-DD') AS ate,
       p.created_by AS por, p.created_at AS em, p.cancelled_at AS cancelado_em, p.cancelled_by AS cancelado_por, k.description AS lote
     FROM prices p JOIN price_tables t ON t.id = p.table_id LEFT JOIN branches b ON b.id = p.branch_id LEFT JOIN price_batches k ON k.id = p.batch_id
     WHERE p.${COL[a.tipo]} = $1 ORDER BY t.is_default DESC, t.name, b.name NULLS FIRST, p.valid_from DESC, p.created_at DESC LIMIT 300`, [a.id]);
  // composição da cirurgia pelo porte, em cada tabela: a mesma conta de preco_de
  const composicao = [];
  if (x.surgical_item_id) {
    const cfg = await regras(db);
    const { rows } = await db.query(`SELECT t.name AS tabela, c.preco::float AS cir, n.preco::float AS ane, y.preco::float AS total, y.origem FROM price_tables t
       LEFT JOIN LATERAL preco_de(NULL, $1, NULL, $4::date, NULL, t.id) c ON true LEFT JOIN LATERAL preco_de(NULL, $2::uuid, NULL, $4::date, NULL, t.id) n ON $2::uuid IS NOT NULL
       LEFT JOIN LATERAL preco_de($3, NULL, NULL, $4::date, NULL, t.id) y ON true WHERE t.active ORDER BY t.is_default DESC, t.name`, [x.surgical_item_id, x.anesthetic_item_id, a.id, hoje]);
    for (const l of rows) {
      const aux = l.cir ? cfg.auxiliares_pct.slice(0, x.assistants).map((p) => r2((l.cir * p) / 100)) : [];
      composicao.push({ tabela: l.tabela, usada: l.origem === 'porte', cirurgiao: l.cir, auxiliares: aux, anestesista: x.anesthetic_item_id ? l.ane : 0,
        total: l.cir && (l.ane !== null || !x.anesthetic_item_id) ? r2(l.cir + aux.reduce((s, v) => s + v, 0) + (l.ane ?? 0)) : null, valor_em_vigor: l.total });
    }
  }
  const { rows: portes } = x.cat === 'cirurgia' ? await db.query(`SELECT id, code AS codigo, name AS nome, category AS categoria FROM price_items WHERE category IN ('porte_cirurgico', 'porte_anestesico') AND (active OR id = $1 OR id = $2) ORDER BY category DESC, length(code), code`, [x.surgical_item_id, x.anesthetic_item_id]) : { rows: [] };
  return { tipo: a.tipo, id: a.id, codigo: x.code, nome: x.name, categoria: x.cat, unidade_medida: x.unit, custo: x.custo, ativo: x.active, porte_cirurgico_id: x.surgical_item_id, porte_anestesico_id: x.anesthetic_item_id, auxiliares: x.assistants,
           portes, composicao, historico: hist.map((h: any) => ({ ...h, situacao: h.cancelado_em ? 'substituido' : h.desde > hoje ? 'futuro' : h.ate && h.ate < hoje ? 'vencido' : 'valido' })) };
}

// ------------------------------------------------------------------ tabelas
async function acharTabela(db: Db, id: string, travar = false) {
  const { rows: [t] } = await db.query(`SELECT * FROM price_tables WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [id]);
  if (!t) throw notFound('Tabela de preços');
  if (!t.active && !travar) throw new AppError(409, 'TABELA_INATIVA', `A tabela ${t.name} está desativada`);
  return t;
}
const repetido = (msg: string, codigo: string) => (e: any) => { throw e?.code === '23505' ? new AppError(409, codigo, msg) : e; };
export const listarTabelas = async (db: Db) => ({ tabelas: await tabelas(db, true) });
export async function criarTabela(db: Db, ctx: Ctx, b: z.infer<typeof tabelaSchema>) {
  const { rows: [t] } = await db.query(`INSERT INTO price_tables (tenant_id, name, description, base_percent, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [ctx.tenantId, b.nome, b.descricao || null, b.percentual, ator(ctx)])
    .catch(repetido('Já existe uma tabela com esse nome', 'TABELA_REPETIDA'));
  await audit(db, ctx, { entity: 'price_table', entityId: t.id, action: 'tabela_criada', diff: b });
  return { id: t.id as string, ...(await listarTabelas(db)) };
}
export async function alterarTabela(db: Db, ctx: Ctx, id: string, b: z.infer<typeof tabelaAlterarSchema>) {
  const t = await acharTabela(db, id, true);
  if (t.is_default && (b.ativa === false || b.percentual)) throw new AppError(409, 'TABELA_PADRAO', 'A tabela padrão não se desativa nem tem percentual: as outras partem dela');
  if (b.ativa === false && t.active) {
    const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM patients_data WHERE price_table_id = $1`, [id]);
    if (n.n) throw new AppError(409, 'TABELA_EM_USO', `${n.n} paciente(s) usam esta tabela: tire ou troque a tabela deles antes`);
  }
  await db.query(`UPDATE price_tables SET name = coalesce($2, name), description = CASE WHEN $3 THEN $4 ELSE description END, base_percent = coalesce($5, base_percent), active = coalesce($6, active), updated_by = $7, updated_at = now() WHERE id = $1`,
    [id, b.nome ?? null, b.descricao !== undefined, b.descricao || null, b.percentual ?? null, b.ativa ?? null, ator(ctx)]).catch(repetido('Já existe uma tabela com esse nome', 'TABELA_REPETIDA'));
  await audit(db, ctx, { entity: 'price_table', entityId: id, action: 'tabela_alterada', diff: { de: { nome: t.name, percentual: Number(t.base_percent), ativa: t.active }, para: b } });
  return listarTabelas(db);
}

// ------------------------------------------------------------------ itens e procedimentos
async function codigoLivre(db: Db, codigo: string, categoria: string) {
  if (categoria.startsWith('porte_')) return;
  const { rows: [x] } = await db.query(`SELECT name FROM procedures WHERE lower(code) = lower($1) UNION ALL SELECT name FROM checkup_packages WHERE lower(code) = lower($1) LIMIT 1`, [codigo]);
  if (x) throw new AppError(409, 'CODIGO_REPETIDO', `O código ${codigo} já é de ${x.name}`);
}
export async function criarItem(db: Db, ctx: Ctx, b: z.infer<typeof itemSchema>) {
  await codigoLivre(db, b.codigo, b.categoria);
  const { rows: [i] } = await db.query(`INSERT INTO price_items (tenant_id, code, name, category, unit, cost, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [ctx.tenantId, b.codigo, b.nome, b.categoria, b.unidade_medida || null, b.custo ?? null, ator(ctx)]).catch(repetido(`O código ${b.codigo} já existe na tabela`, 'CODIGO_REPETIDO'));
  await audit(db, ctx, { entity: 'price_item', entityId: i.id, action: 'item_criado', diff: b });
  if (b.preco) await gravar(db, ctx, [{ tipo: 'item', id: i.id, valor: b.preco }], { tabela: (await tabelas(db)).find((t) => t.padrao)!.id, unidade: null, desde: hojeDe(ctx), lote: null });
  return detalhe(db, ctx, { tipo: 'item', id: i.id });
}
export async function alterarItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof itemAlterarSchema>) {
  const { rows: [i] } = await db.query(`SELECT * FROM price_items WHERE id = $1 FOR UPDATE`, [id]);
  if (!i) throw notFound('Item da tabela');
  if (b.codigo && b.codigo.toLowerCase() !== i.code.toLowerCase()) await codigoLivre(db, b.codigo, i.category);
  if (b.ativo === false && i.active && String(i.category).startsWith('porte_')) {
    const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM procedure_pricing WHERE surgical_item_id = $1 OR anesthetic_item_id = $1`, [id]);
    if (n.n) throw new AppError(409, 'PORTE_EM_USO', `${n.n} cirurgia(s) usam este porte`);
  }
  await db.query(`UPDATE price_items SET code = coalesce($2, code), name = coalesce($3, name), unit = CASE WHEN $4 THEN $5 ELSE unit END, cost = CASE WHEN $6 THEN $7::numeric ELSE cost END, active = coalesce($8, active), updated_by = $9, updated_at = now() WHERE id = $1`,
    [id, b.codigo ?? null, b.nome ?? null, b.unidade_medida !== undefined, b.unidade_medida || null, b.custo !== undefined, b.custo ?? null, b.ativo ?? null, ator(ctx)]).catch(repetido(`O código ${b.codigo} já existe na tabela`, 'CODIGO_REPETIDO'));
  await audit(db, ctx, { entity: 'price_item', entityId: id, action: 'item_alterado', diff: { de: { codigo: i.code, nome: i.name, custo: i.cost === null ? null : Number(i.cost), ativo: i.active }, para: b } });
  return detalhe(db, ctx, { tipo: 'item', id });
}
/** Custo do procedimento e, na cirurgia, porte cirúrgico, porte anestésico e número de auxiliares. */
export async function ajustarProcedimento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof procedimentoSchema>) {
  const x = await acharAlvo(db, { tipo: 'procedimento', id });
  const n = { custo: b.custo !== undefined ? b.custo : x.custo, cir: b.porte_cirurgico_id !== undefined ? b.porte_cirurgico_id : x.surgical_item_id, ane: b.porte_anestesico_id !== undefined ? b.porte_anestesico_id : x.anesthetic_item_id, aux: b.auxiliares ?? x.assistants };
  if ((n.cir || n.ane || n.aux) && x.cat !== 'cirurgia') throw new AppError(422, 'SO_CIRURGIA', 'Porte e equipe são só de cirurgia');
  if (!n.cir && (n.ane || n.aux)) throw new AppError(422, 'PORTE_OBRIGATORIO', 'Escolha o porte cirúrgico: o anestésico e os auxiliares somam a ele');
  for (const [pid, cat, rot] of [[n.cir, 'porte_cirurgico', 'Porte cirúrgico'], [n.ane, 'porte_anestesico', 'Porte anestésico']] as const)
    if (pid && !(await db.query(`SELECT 1 FROM price_items WHERE id = $1 AND category = $2`, [pid, cat])).rowCount) throw notFound(rot);
  await db.query(`INSERT INTO procedure_pricing (tenant_id, procedure_id, cost, surgical_item_id, anesthetic_item_id, assistants, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (tenant_id, procedure_id) DO UPDATE SET cost = $3, surgical_item_id = $4, anesthetic_item_id = $5, assistants = $6, updated_by = $7, updated_at = now()`, [ctx.tenantId, id, n.custo ?? null, n.cir ?? null, n.ane ?? null, n.aux, ator(ctx)]);
  await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'custo_e_porte', diff: { de: { custo: x.custo, porte_cirurgico_id: x.surgical_item_id, porte_anestesico_id: x.anesthetic_item_id, auxiliares: x.assistants }, para: b } });
  return detalhe(db, ctx, { tipo: 'procedimento', id });
}

// ------------------------------------------------------------------ preços
type Novo = { tipo: Tipo; id: string; valor: number; unidade?: string | null; ate?: string | null };
/** Grava preços: o que começa no mesmo dia, na mesma tabela e unidade, é substituído; os outros ficam no histórico. */
async function gravar(db: Db, ctx: Ctx, novos: Novo[], o: { tabela: string; unidade: string | null; desde: string; lote: string | null }) {
  const j = JSON.stringify(novos.map((n) => ({ [COL[n.tipo]]: n.id, price: n.valor, branch_id: n.unidade !== undefined ? n.unidade : o.unidade, valid_until: n.ate ?? null })));
  const X = `jsonb_to_recordset($1::jsonb) AS x(procedure_id uuid, item_id uuid, package_id uuid, price numeric, branch_id uuid, valid_until date)`;
  await db.query(`UPDATE prices p SET cancelled_at = now(), cancelled_by = $4 FROM ${X} WHERE p.table_id = $2 AND p.valid_from = $3::date AND p.cancelled_at IS NULL AND p.branch_id IS NOT DISTINCT FROM x.branch_id
     AND p.procedure_id IS NOT DISTINCT FROM x.procedure_id AND p.item_id IS NOT DISTINCT FROM x.item_id AND p.package_id IS NOT DISTINCT FROM x.package_id`, [j, o.tabela, o.desde, ator(ctx)]);
  await db.query(`INSERT INTO prices (tenant_id, table_id, procedure_id, item_id, package_id, branch_id, price, valid_from, valid_until, batch_id, created_by)
     SELECT $2, $3, x.procedure_id, x.item_id, x.package_id, x.branch_id, x.price, $4::date, x.valid_until, $5, $6 FROM ${X}`, [j, ctx.tenantId, o.tabela, o.desde, o.lote, ator(ctx)]);
}
async function conferirUnidade(db: Db, id: string | null | undefined) {
  if (id && !(await db.query(`SELECT 1 FROM branches WHERE id = $1 AND active`, [id])).rowCount) throw notFound('Unidade');
  return id ?? null;
}
/** Preço para trás mudaria o que já foi cobrado e conferido: começa hoje ou depois. */
const naoPassado = (ctx: Ctx, d: string) => { if (d < hojeDe(ctx)) throw new AppError(422, 'VIGENCIA_PASSADA', 'O preço novo começa hoje ou depois: os atendimentos passados mantêm o valor'); };
const trava = (db: Db, ctx: Ctx) => db.query(`SELECT pg_advisory_xact_lock(hashtext('tabela-valores:' || $1))`, [ctx.tenantId]);

export async function definirPreco(db: Db, ctx: Ctx, b: z.infer<typeof precoSchema>) {
  naoPassado(ctx, b.desde); await trava(db, ctx);
  const t = await acharTabela(db, b.tabela_id), x = await acharAlvo(db, b), un = await conferirUnidade(db, b.unidade_id);
  const { rows: [antes] } = await db.query(`SELECT preco::float AS v FROM preco_de(${['procedimento', 'item', 'pacote'].map((k) => (k === b.tipo ? '$1::uuid' : 'NULL')).join(', ')}, $2::date, $3, $4)`, [b.id, b.desde, un, b.tabela_id]);
  await gravar(db, ctx, [{ tipo: b.tipo, id: b.id, valor: b.valor, ate: b.ate }], { tabela: b.tabela_id, unidade: un, desde: b.desde, lote: null });
  await audit(db, ctx, { entity: 'price', entityId: b.id, action: 'preco_definido', diff: { item: x.name, tabela: t.name, unidade_id: un, de: antes?.v ?? null, para: b.valor, desde: b.desde, ate: b.ate ?? null } });
  return detalhe(db, ctx, b);
}
export async function cancelarPreco(db: Db, ctx: Ctx, id: string) {
  const { rows: [p] } = await db.query(`SELECT *, price::float AS v, to_char(valid_from, 'YYYY-MM-DD') AS desde FROM prices WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Preço');
  if (p.cancelled_at) throw new AppError(409, 'PRECO_SUBSTITUIDO', 'Este preço já saiu de vigor');
  if (p.desde < hojeDe(ctx)) throw new AppError(409, 'PRECO_EM_USO', 'Este preço já foi usado: defina o novo valor a partir de hoje');
  await db.query(`UPDATE prices SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  const a = p.procedure_id ? { tipo: 'procedimento' as const, id: p.procedure_id } : p.item_id ? { tipo: 'item' as const, id: p.item_id } : { tipo: 'pacote' as const, id: p.package_id };
  await audit(db, ctx, { entity: 'price', entityId: a.id, action: 'preco_cancelado', diff: { valor: p.v, desde: p.desde } });
  return detalhe(db, ctx, a);
}

// ------------------------------------------------------------------ reajuste em lote
const PASSO = { centavo: 0.01, real: 1, cinco: 5, dez: 10 };
const arredonda = (v: number, m: keyof typeof PASSO) => Math.max(0.01, r2(Math.round(r2(v) / PASSO[m]) * PASSO[m]));
export async function reajustar(db: Db, ctx: Ctx, b: z.infer<typeof reajusteSchema>) {
  naoPassado(ctx, b.desde); await trava(db, ctx);
  const t = await acharTabela(db, b.tabela_id), un = await conferirUnidade(db, b.unidade_id);
  // sem unidade: cada preço próprio da tabela, o geral e as exceções. Com unidade: o que vale nela, gravado como exceção.
  const { rows } = await db.query(
    `SELECT a.tipo, a.id, a.code, a.name, a.cat, u.branch_id, br.name AS unidade, x.preco::float AS atual,
            EXISTS (SELECT 1 FROM prices n WHERE n.table_id = $1 AND n.cancelled_at IS NULL AND n.valid_from > $2::date AND n.branch_id IS NOT DISTINCT FROM u.branch_id AND ${doAlvo('a', 'n')}) AS depois
       FROM ${TUDO} a CROSS JOIN LATERAL (SELECT $3::uuid AS branch_id WHERE $3::uuid IS NOT NULL
              UNION SELECT DISTINCT p.branch_id FROM prices p LEFT JOIN branches pb ON pb.id = p.branch_id WHERE $3::uuid IS NULL AND p.table_id = $1 AND p.cancelled_at IS NULL AND p.valid_from <= $2::date AND (p.branch_id IS NULL OR (pb.active AND (p.valid_until IS NULL OR p.valid_until >= $2::date))) AND ${doAlvo('a', 'p')}) u
       LEFT JOIN branches br ON br.id = u.branch_id JOIN LATERAL preco_de(${alvo('a')}, $2::date, u.branch_id, $1) x ON x.preco > 0 AND (x.origem IN ('proprio', 'vencido') OR ($3::uuid IS NOT NULL AND x.origem = 'padrao'))
      WHERE a.active AND (cardinality($4::text[]) = 0 OR a.cat = ANY($4)) ORDER BY array_position($5::text[], a.cat), a.name, a.code, br.name NULLS FIRST`, [b.tabela_id, b.desde, un, b.categorias, cats]);
  const itens = rows.map((r: any) => ({ tipo: r.tipo as Tipo, id: r.id as string, codigo: r.code, nome: r.name, categoria: r.cat, unidade_id: r.branch_id as string | null, unidade: r.unidade, de: r.atual as number, para: arredonda(r.atual * (1 + b.percentual / 100), b.arredondar), depois: r.depois as boolean }))
    .filter((i) => i.de !== i.para);
  const soma = (k: 'de' | 'para') => r2(itens.reduce((s, i) => s + i[k], 0)), conferencia = `${itens.length}:${soma('de').toFixed(2)}:${soma('para').toFixed(2)}`;
  const out = { itens: itens.slice(0, 300), total: itens.length, soma_de: soma('de'), soma_para: soma('para'), com_preco_futuro: itens.filter((i) => i.depois).length, conferencia };
  if (!b.aplicar) return { simulacao: true, ...out };
  if (!itens.length) throw new AppError(422, 'NADA_A_REAJUSTAR', 'Nenhum preço muda com esse reajuste');
  if (b.conferencia !== conferencia) throw new AppError(409, 'SIMULACAO_MUDOU', 'Os preços mudaram desde a simulação: simule de novo');
  const nomesCat = b.categorias.map((c) => CATEGORIAS[c as keyof typeof CATEGORIAS]).join(', ') || 'tudo';
  const lote = await novoLote(db, ctx, t.id, 'reajuste', `${b.percentual > 0 ? '+' : ''}${String(b.percentual).replace('.', ',')}% em ${t.name} (${nomesCat})`, b.desde, itens.length);
  await gravar(db, ctx, itens.map((i) => ({ tipo: i.tipo, id: i.id, valor: i.para, unidade: i.unidade_id })), { tabela: t.id, unidade: null, desde: b.desde, lote });
  await audit(db, ctx, { entity: 'price_batch', entityId: lote, action: 'reajuste_aplicado', diff: { tabela: t.name, percentual: b.percentual, categorias: b.categorias, unidade_id: un, desde: b.desde, itens: itens.length, de: out.soma_de, para: out.soma_para } });
  return { simulacao: false, lote_id: lote, ...out };
}
async function novoLote(db: Db, ctx: Ctx, tabela: string, tipo: 'reajuste' | 'planilha', descricao: string, desde: string, n: number) {
  return (await db.query(`INSERT INTO price_batches (tenant_id, table_id, kind, description, valid_from, items, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [ctx.tenantId, tabela, tipo, descricao, desde, n, ator(ctx)])).rows[0].id as string;
}
export async function lotes(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`SELECT k.id, t.name AS tabela, k.kind AS tipo, k.description AS descricao, to_char(k.valid_from, 'YYYY-MM-DD') AS desde, k.items AS itens, k.created_by AS por, k.created_at AS em, k.cancelled_at AS cancelado_em, k.cancelled_by AS cancelado_por
     FROM price_batches k JOIN price_tables t ON t.id = k.table_id ORDER BY k.created_at DESC LIMIT 50`);
  return { lotes: rows.map((l: any) => ({ ...l, pode_desfazer: !l.cancelado_em && l.desde >= hojeDe(ctx) })) };
}
/** Desfaz o lote que ainda não passou do primeiro dia: volta o preço anterior. */
export async function desfazerLote(db: Db, ctx: Ctx, id: string) {
  await trava(db, ctx);
  const { rows: [k] } = await db.query(`SELECT *, to_char(valid_from, 'YYYY-MM-DD') AS desde FROM price_batches WHERE id = $1 FOR UPDATE`, [id]);
  if (!k) throw notFound('Lote de preços');
  if (k.cancelled_at) throw new AppError(409, 'LOTE_DESFEITO', 'Este lote já foi desfeito');
  if (k.desde < hojeDe(ctx)) throw new AppError(409, 'PRECO_EM_USO', `Os preços valem desde ${br(k.desde)} e já foram usados: faça outro reajuste`);
  const { rows } = await db.query(`UPDATE prices SET cancelled_at = now(), cancelled_by = $2 WHERE batch_id = $1 AND cancelled_at IS NULL RETURNING procedure_id, item_id, package_id, branch_id`, [id, ator(ctx)]);
  // o preço do mesmo dia que o lote tinha substituído volta
  const { rowCount: voltaram } = await db.query(`INSERT INTO prices (tenant_id, table_id, procedure_id, item_id, package_id, branch_id, price, valid_from, valid_until, created_by)
     SELECT DISTINCT ON (o.procedure_id, o.item_id, o.package_id, o.branch_id) o.tenant_id, o.table_id, o.procedure_id, o.item_id, o.package_id, o.branch_id, o.price, o.valid_from, o.valid_until, $4
       FROM prices o JOIN jsonb_to_recordset($3::jsonb) AS x(procedure_id uuid, item_id uuid, package_id uuid, branch_id uuid)
         ON o.procedure_id IS NOT DISTINCT FROM x.procedure_id AND o.item_id IS NOT DISTINCT FROM x.item_id AND o.package_id IS NOT DISTINCT FROM x.package_id AND o.branch_id IS NOT DISTINCT FROM x.branch_id
      WHERE o.table_id = $1 AND o.valid_from = $2::date AND o.batch_id IS DISTINCT FROM $5::uuid AND o.cancelled_at = (SELECT created_at FROM price_batches WHERE id = $5::uuid)   -- no banco: em JS o horário perde os microssegundos
      ORDER BY o.procedure_id, o.item_id, o.package_id, o.branch_id, o.created_at DESC`, [k.table_id, k.desde, JSON.stringify(rows), ator(ctx), id]);
  await db.query(`UPDATE price_batches SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'price_batch', entityId: id, action: 'lote_desfeito', diff: { descricao: k.description, precos: rows.length, voltaram } });
  return lotes(db, ctx);
}

// ------------------------------------------------------------------ planilha
const chaveCol = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const SINONIMOS: Record<string, string> = { codigo: 'codigo', cod: 'codigo', tuss: 'codigo', codigo_tuss: 'codigo', nome: 'nome', descricao: 'nome', procedimento: 'nome', categoria: 'categoria', tipo: 'categoria', preco: 'preco', valor: 'preco', custo: 'custo',
  unidade_de_medida: 'unidade_medida', unidade_medida: 'unidade_medida', porte: 'porte_cirurgico', porte_cirurgico: 'porte_cirurgico', porte_anestesico: 'porte_anestesico', auxiliares: 'auxiliares', valido_ate: 'valido_ate' };
const dinheiro = (s: string): number | null => { const t = s.replace(/[R$\s\u00a0]/g, ''); if (!t) return null;
  const n = /,\d{1,2}$/.test(t) || /^\d{1,3}(\.\d{3})+$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; return n; };
const dataDe = (s: string): string | null => { if (!s) return null; const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), d = m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{5}$/.test(s) ? new Date(Date.UTC(1899, 11, 30) + Number(s) * 864e5).toISOString().slice(0, 10) : s; return dia.safeParse(d).success ? d : 'x'; };
export async function importar(db: Db, ctx: Ctx, b: z.infer<typeof importarSchema>) {
  naoPassado(ctx, b.desde); await trava(db, ctx);
  const t = await acharTabela(db, b.tabela_id), un = await conferirUnidade(db, b.unidade_id), cab = b.linhas[0].map((c) => SINONIMOS[chaveCol(c)] ?? null);
  if (!cab.includes('codigo') || !cab.includes('preco')) throw new AppError(422, 'CABECALHO_INVALIDO', 'A primeira linha precisa ter as colunas Código e Preço');
  const dup = cab.filter((c, i) => c && cab.indexOf(c) !== i);
  if (dup.length) throw new AppError(422, 'CABECALHO_INVALIDO', `Há mais de uma coluna para ${dup[0]!.replace(/_/g, ' ')}: deixe só uma`);
  const { rows: tudo } = await db.query(`SELECT a.tipo, a.id, a.code, a.name, a.cat, a.unit, a.cost::float AS custo, a.active, a.surgical_item_id, a.anesthetic_item_id, a.assistants, x.preco::float AS preco, x.origem, x.ate FROM ${TUDO} a LEFT JOIN LATERAL preco_de(${alvo('a')}, $1::date, $2::uuid, $3) x ON true`, [b.desde, un, b.tabela_id]);
  const porCod = new Map<string, any>(), portes = new Map<string, any>();
  for (const x of tudo) (x.cat.startsWith('porte_') ? portes : porCod).set(x.cat.startsWith('porte_') ? `${x.cat}|${x.code.toLowerCase()}` : x.code.toLowerCase(), x);
  const catDe = new Map<string, string>(Object.entries(CATEGORIAS).flatMap(([k, n]) => [[k, k], [chaveCol(n), k], [chaveCol(n).replace(/s$/, ''), k]]));
  const vistos = new Map<string, number>(), linhas: any[] = [];
  b.linhas.slice(1).forEach((l, i) => {
    const c: Record<string, string> = {}; cab.forEach((k, j) => { if (k) c[k] = (l[j] ?? '').trim().replace(/^'(?=[=+\-@])/, ''); });
    if (!Object.values(c).some(Boolean)) return;
    const erros: string[] = [], n = i + 2, cat = c.categoria ? catDe.get(chaveCol(c.categoria)) : undefined, cod = (c.codigo ?? '').toLowerCase();
    if (!cod) erros.push('sem código'); if (c.categoria && !cat) erros.push(`categoria "${c.categoria}" não existe`);
    const k = cat?.startsWith('porte_') ? `${cat}|${cod}` : cod;
    if (cod && vistos.has(k)) erros.push(`código repetido na linha ${vistos.get(k)}`); else vistos.set(k, n);
    const x = cat?.startsWith('porte_') ? portes.get(k) : porCod.get(cod), preco = dinheiro(c.preco ?? ''), cst = dinheiro(c.custo ?? ''), ate = dataDe(c.valido_ate ?? '');
    if (preco !== null && !valor.safeParse(r2(preco)).success) erros.push(`preço "${c.preco}" inválido`);
    if (cst !== null && !custo.safeParse(r2(cst)).success) erros.push(`custo "${c.custo}" inválido`);
    if (ate === 'x') erros.push(`data "${c.valido_ate}" inválida`); else if (ate && ate < b.desde && ate !== x?.ate) erros.push('a validade termina antes do início');
    if (!x && cod) {
      if (!cat || !(DE_ITEM as readonly string[]).includes(cat)) erros.push(cat ? 'código não encontrado: procedimento e pacote são cadastrados antes' : 'código não encontrado: para criar, informe a categoria (taxa, diária, material…)');
      else if ((c.nome ?? '').length < 2 || c.nome.length > 200) erros.push('item novo precisa de nome'); else if (c.codigo.length > 40) erros.push('código com mais de 40 caracteres');
      if (preco === null) erros.push('item novo sem preço');
    }
    const p = (col: string, tp: string) => { const v = c[col]; if (!v) return undefined; const q = portes.get(`${tp}|${v.toLowerCase()}`); if (!q) erros.push(`porte "${v}" não está na tabela`); return q?.id as string | undefined; };
    const cir = p('porte_cirurgico', 'porte_cirurgico'), ane = p('porte_anestesico', 'porte_anestesico'), aux = c.auxiliares ? Number(c.auxiliares) : undefined;
    if (aux !== undefined && !(Number.isInteger(aux) && aux >= 0 && aux <= 4)) erros.push('auxiliares: de 0 a 4');
    if ((cir || ane || aux) && x?.cat !== 'cirurgia') erros.push('porte e auxiliares são só de cirurgia'); else if ((ane || aux) && !cir && !x?.surgical_item_id) erros.push('informe o porte cirúrgico');
    const pr = preco === null ? null : r2(preco), mudaPreco: boolean = pr !== null && !(x && x.preco === pr && ['proprio', 'vencido'].includes(x.origem) && (ate ?? null) === (x.ate ?? null)), mudaCusto = cst !== null && x?.custo !== r2(cst) && x?.tipo !== 'pacote';
    if (mudaPreco && ate && ate !== 'x' && ate < b.desde && ate === x?.ate) erros.push('a validade termina antes do início');
    const mudaPorte = !!x && ((cir && cir !== x.surgical_item_id) || (ane && ane !== x.anesthetic_item_id) || (aux !== undefined && aux !== x.assistants));
    linhas.push({ linha: n, codigo: c.codigo, nome: x?.name ?? c.nome ?? '', categoria: x?.cat ?? cat, situacao: erros.length ? 'erro' : !x ? 'novo' : mudaPreco || mudaCusto || mudaPorte ? 'muda' : 'igual', erros, de: x?.preco ?? null, para: pr,
      _: { x, preco: mudaPreco ? pr : null, custo: mudaCusto ? r2(cst!) : undefined, ate, cir, ane, aux, porte: mudaPorte, unidade: c.unidade_medida || null } });
  });
  const conta = (s: string) => linhas.filter((l) => l.situacao === s).length, resumo = { novos: conta('novo'), mudam: conta('muda'), iguais: conta('igual'), erros: conta('erro') };
  const out = { resumo, colunas_ignoradas: b.linhas[0].filter((c, i) => c.trim() && !cab[i]), linhas: [...linhas.filter((l) => l.situacao === 'erro'), ...linhas.filter((l) => l.situacao !== 'erro' && l.situacao !== 'igual')].slice(0, 300).map(({ _, ...l }) => l) };
  if (!b.aplicar) return { simulacao: true, ...out };
  if (resumo.erros && !b.ignorar_erros) throw new AppError(422, 'PLANILHA_COM_ERROS', `${resumo.erros} linha(s) com erro: corrija ou importe só as certas`);
  const boas = linhas.filter((l) => l.situacao === 'novo' || l.situacao === 'muda');
  if (!boas.length) throw new AppError(422, 'NADA_A_IMPORTAR', 'Nenhuma linha muda a tabela');
  const novos = boas.filter((l) => l.situacao === 'novo');
  if (novos.length) {
    const { rows } = await db.query(`INSERT INTO price_items (tenant_id, code, name, category, unit, cost, created_by) SELECT $1, x.code, x.name, x.category, x.unit, x.cost, $3 FROM jsonb_to_recordset($2::jsonb) AS x(code text, name text, category text, unit text, cost numeric) RETURNING id, lower(code) AS c, category`,
      [ctx.tenantId, JSON.stringify(novos.map((l) => ({ code: l.codigo, name: l.nome, category: l.categoria, unit: l._.unidade?.slice(0, 30) ?? null, cost: l._.custo ?? null }))), ator(ctx)]);
    const m = new Map(rows.map((r: any) => [`${r.category}|${r.c}`, r.id])); for (const l of novos) l._.x = { tipo: 'item', id: m.get(`${l.categoria}|${l.codigo.toLowerCase()}`) };
  }
  for (const l of boas.filter((l) => l.situacao === 'muda' && (l._.custo !== undefined || l._.porte))) {
    if (l._.x.tipo === 'item') await db.query(`UPDATE price_items SET cost = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [l._.x.id, l._.custo, ator(ctx)]);
    else await db.query(`INSERT INTO procedure_pricing (tenant_id, procedure_id, cost, surgical_item_id, anesthetic_item_id, assistants, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id, procedure_id) DO UPDATE SET cost = $3, surgical_item_id = $4, anesthetic_item_id = $5, assistants = $6, updated_by = $7, updated_at = now()`,
      [ctx.tenantId, l._.x.id, l._.custo ?? l._.x.custo ?? null, l._.cir ?? l._.x.surgical_item_id ?? null, l._.ane ?? l._.x.anesthetic_item_id ?? null, l._.aux ?? l._.x.assistants, ator(ctx)]);
  }
  const comPreco = boas.filter((l) => l._.preco !== null), lote = await novoLote(db, ctx, t.id, 'planilha', `Planilha ${b.arquivo ?? ''} em ${t.name}`.replace('  ', ' '), b.desde, boas.length);
  if (comPreco.length) await gravar(db, ctx, comPreco.map((l) => ({ tipo: l._.x.tipo, id: l._.x.id, valor: l._.preco, ate: l._.ate })), { tabela: t.id, unidade: un, desde: b.desde, lote });
  await audit(db, ctx, { entity: 'price_batch', entityId: lote, action: 'planilha_importada', diff: { tabela: t.name, arquivo: b.arquivo ?? null, unidade_id: un, desde: b.desde, ...resumo } });
  return { simulacao: false, lote_id: lote, ...out };
}
export const csvSchema = z.object({ tabela_id: uuid, unidade: uuid.optional() });
/** A mesma planilha que a importação lê: exportar, mudar os preços e importar de volta. */
export async function planilha(db: Db, ctx: Ctx, q: z.infer<typeof csvSchema>) {
  const t = await acharTabela(db, q.tabela_id);
  const { rows } = await db.query(`SELECT a.code, a.name, a.cat, a.unit, a.cost::float AS custo, x.preco::float AS preco, x.origem, to_char(x.ate, 'DD/MM/YYYY') AS ate, c.code AS cir, n.code AS ane, CASE WHEN a.surgical_item_id IS NOT NULL THEN a.assistants END AS aux
     FROM ${TUDO} a LEFT JOIN LATERAL preco_de(${alvo('a')}, $1::date, $2::uuid, $3) x ON true LEFT JOIN price_items c ON c.id = a.surgical_item_id LEFT JOIN price_items n ON n.id = a.anesthetic_item_id
     WHERE a.active ORDER BY array_position($4::text[], a.cat), a.name, a.code`, [hojeDe(ctx), q.unidade ?? null, q.tabela_id, cats]);
  // preço calculado (porte ou percentual) sai em branco: importado de volta, viraria preço próprio
  const csv = paraCsv<any>([['Código', (r) => r.code, 'texto'], ['Nome', (r) => r.name, 'texto'], ['Categoria', (r) => CATEGORIAS[r.cat as keyof typeof CATEGORIAS]], ['Unidade de medida', (r) => r.unit, 'texto'], ['Preço', (r) => (['proprio', 'vencido'].includes(r.origem) ? r.preco : null)], ['Preço calculado', (r) => (['padrao', 'porte'].includes(r.origem) ? r.preco : null)],
    ['Custo', (r) => r.custo], ['Porte cirúrgico', (r) => r.cir, 'texto'], ['Porte anestésico', (r) => r.ane, 'texto'], ['Auxiliares', (r) => r.aux], ['Válido até', (r) => r.ate, 'texto']], rows);
  return { nome: `tabela-de-valores-${chaveCol(t.name)}-${hojeDe(ctx)}.csv`, csv, total: rows.length };
}

// ------------------------------------------------------------------ regras e pacientes
export async function verRegras(db: Db, ctx: Ctx) { const r = await regras(db); return { ...r, padrao: REGRAS_PADRAO, meu_desconto_max: ctx.role === 'admin' ? null : r.desconto_max[ctx.role] ?? null }; }
export async function salvarRegras(db: Db, ctx: Ctx, b: z.infer<typeof regrasSchema>) {
  const de = await regras(db);
  await db.query(`INSERT INTO price_settings (tenant_id, special_pct, night_start, night_end, saturday, sunday, holidays, special_types, assist_pcts, discount_max, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (tenant_id) DO UPDATE SET special_pct = $2, night_start = $3, night_end = $4, saturday = $5, sunday = $6, holidays = $7, special_types = $8, assist_pcts = $9, discount_max = $10, updated_by = $11, updated_at = now()`,
    [ctx.tenantId, b.especial_pct, b.noite_de, b.noite_ate, b.sabado, b.domingo, b.feriado, b.tipos, b.auxiliares_pct, JSON.stringify(b.desconto_max), ator(ctx)]);
  await audit(db, ctx, { entity: 'price_settings', entityId: ctx.tenantId, action: 'regras_de_preco', diff: { de, para: b } });
  return verRegras(db, ctx);
}
export async function pacientes(db: Db) {
  const { rows } = await db.query(`SELECT p.id, p.name AS nome, p.medical_record AS prontuario, t.name AS tabela, t.id AS tabela_id FROM patients_data d JOIN price_tables t ON t.id = d.price_table_id JOIN patients p ON p.id = d.id ORDER BY t.name, p.name LIMIT 500`);
  return { pacientes: rows };
}
export async function tabelaDoPaciente(db: Db, ctx: Ctx, b: z.infer<typeof pacienteSchema>) {
  const dig = b.paciente.replace(/\D/g, '');
  const { rows } = await db.query(`SELECT p.id, p.name, p.medical_record, (SELECT t.name FROM patients_data d JOIN price_tables t ON t.id = d.price_table_id WHERE d.id = p.id) AS antes FROM patients p
     WHERE lower(p.medical_record) = lower($1) OR ($2 <> '' AND p.cpf = $2) OR lower(p.name) = lower($1) LIMIT 3`, [b.paciente, dig.length === 11 ? dig : '']);
  if (!rows.length) throw notFound('Paciente');
  if (rows.length > 1) throw new AppError(422, 'PACIENTE_AMBIGUO', 'Há mais de um paciente com esse nome: use o CPF ou o prontuário');
  const t = b.tabela_id ? await acharTabela(db, b.tabela_id) : null;
  if (t?.is_default) b = { ...b, tabela_id: null };
  await db.query(`UPDATE patients_data SET price_table_id = $2 WHERE id = $1`, [rows[0].id, b.tabela_id]);
  await audit(db, ctx, { entity: 'patient', entityId: rows[0].id, action: 'tabela_de_precos', diff: { de: rows[0].antes ?? null, para: b.tabela_id ? t.name : null } });
  return pacientes(db);
}
