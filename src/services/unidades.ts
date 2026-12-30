/**
 * Unidades da mesma conta (ADR-727): várias unidades com paciente e prontuário únicos.
 *  - O agendamento é da unidade da sala. A unidade escolhida na tela chega no cabeçalho x-unidade e vira um filtro da
 *    transação (set_branch_scope); as consultas usam in_branch()/room_in_branch(). Sem escolha, vale tudo o que a pessoa pode ver.
 *  - Quem tem unidades marcadas só marca, muda e cancela nelas (gatilho em appointments); sem marca, em todas. O admin, sempre em todas.
 *  - Quantas unidades ativas o hospital pode ter está em tenants.licenses.max_unidades (contrato; o app não altera). Sem o campo: uma.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { diaIso } from './atestados.js';
import { audit } from './audit.js';

const uuid = z.string().uuid();
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const vazioNulo = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), s.nullable().optional());
const campos = {
  nome: z.string().trim().min(2).max(80),
  sigla: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, 'use de 2 a 8 letras ou números, sem espaço'),
  cnpj: vazioNulo(z.string().transform((v) => v.toUpperCase().replace(/[^0-9A-Z]/g, '')).refine(cnpjValido, 'CNPJ inválido')),
  cnes: vazioNulo(z.string().trim().regex(/^\d{7}$/, 'o CNES tem 7 números')),
  endereco: vazioNulo(z.string().trim().min(5).max(300)),
  telefone: vazioNulo(z.string().trim().min(8).max(40)),
  horario: vazioNulo(z.string().trim().min(3).max(200)),
};
export const criarSchema = z.object({ ...campos, copiar_de: uuid.nullish(), copiar_leitos: z.boolean().default(false) }).strict();
export const alterarSchema = z.object({ ...campos, nome: campos.nome.optional(), sigla: campos.sigla.optional(), ativa: z.boolean().optional() }).strict();
export const acessoSchema = z.object({ unidades: z.array(uuid).max(200) }).strict();

export const TIPOS_SALA = { consultorio: 'Consultório', sala_exame: 'Sala de exame', sala_cirurgica: 'Sala cirúrgica', infusao: 'Sala de infusão', rpa: 'Recuperação pós-anestésica', laboratorio: 'Laboratório' } as const;
export const TIPOS_LEITO = { enfermaria: 'Enfermaria', apartamento: 'Apartamento', uti: 'UTI' } as const;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const andar = vazioNulo(z.string().trim().min(1).max(40));
export const itemSchema = z.discriminatedUnion('tipo_item', [
  z.object({ tipo_item: z.literal('sala'), nome: z.string().trim().min(2).max(80), tipo: z.enum(chaves(TIPOS_SALA)), andar }).strict(),
  z.object({ tipo_item: z.literal('leito'), nome: z.string().trim().min(1).max(40), tipo: z.enum(chaves(TIPOS_LEITO)), ala: vazioNulo(z.string().trim().min(1).max(60)) }).strict(),
  z.object({ tipo_item: z.literal('equipamento'), nome: z.string().trim().min(2).max(80), modalidade: z.string().trim().min(1).max(60), sala_id: uuid }).strict(),
  z.object({ tipo_item: z.literal('poltrona'), nome: z.string().trim().min(1).max(40), tipo: z.enum(['poltrona', 'leito']), sala_id: uuid }).strict(),
]);
export const alterarItemSchema = z.object({ tipo_item: z.enum(['sala', 'leito', 'equipamento', 'poltrona']), ativo: z.boolean().optional(), nome: z.string().trim().min(1).max(80).optional(), andar }).strict();

/** CNPJ numérico ou alfanumérico (a partir de 2026): os dois dígitos verificadores valem para os dois. */
export function cnpjValido(v: string) {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(v) || /^(.)\1+$/.test(v)) return false;
  const dv = (n: number) => { let s = 0, p = 2; for (let i = n - 1; i >= 0; i--) { s += (v.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(v[12]) && dv(13) === Number(v[13]);
}

const view = (b: any) => ({ id: b.id as string, nome: b.name as string, sigla: b.short_code as string, principal: b.is_main as boolean, ativa: b.active as boolean,
  cnpj: b.cnpj as string | null, cnes: b.cnes as string | null, endereco: b.address as string | null, telefone: b.phone as string | null, horario: b.hours as string | null });

/** As unidades que a pessoa pode escolher (para o seletor do topo) e as que o filtro atual mostra. */
export async function daSessao(db: Db) {
  const { rows } = await db.query(
    `SELECT id, name AS nome, short_code AS sigla, is_main AS principal, in_branch(id) AS vendo FROM branches
      WHERE active AND (coalesce(current_setting('app.branch_allowed', true), '') = '' OR id::text = ANY (string_to_array(current_setting('app.branch_allowed', true), ',')))
      ORDER BY is_main DESC, name`);
  const vendo = rows.filter((r: any) => r.vendo);
  return { unidades: rows.map(({ vendo: _v, ...u }: any) => u), unidade_atual: rows.length > 1 && vendo.length === 1 ? vendo[0].id as string : null };
}

/** O canal automático lista as unidades para o paciente escolher; vazio quando há uma só. */
export async function paraPaciente(db: Db) {
  const { rows } = await db.query(`SELECT * FROM branches WHERE active ORDER BY is_main DESC, name`);
  return rows.length > 1 ? rows.map((b: any) => ({ id: b.id as string, nome: b.name as string, sigla: b.short_code as string, endereco: b.address as string | null, telefone: b.phone as string | null, horario: b.hours as string | null })) : [];
}

const limiteDe = (ctx: Ctx) => { const n = Number((ctx.licenses as Record<string, unknown>)?.max_unidades); return Number.isInteger(n) && n > 0 ? n : 1; };

export async function listar(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT b.*, (SELECT count(*)::int FROM rooms r WHERE r.branch_id = b.id AND r.active) AS salas, (SELECT count(*)::int FROM beds r WHERE r.branch_id = b.id AND r.active) AS leitos,
            (SELECT count(*)::int FROM appointments a WHERE a.branch_id = b.id AND a.tenant_id = b.tenant_id AND (a.start_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date
                AND a.status NOT IN ('cancelado', 'reagendado')) AS hoje
       FROM branches b ORDER BY b.active DESC, b.is_main DESC, b.name LIMIT 200`, [ctx.timezone]);
  const admin = ctx.role === 'admin' || ctx.role === 'suporte';
  const pessoas = admin ? (await db.query(
    `SELECT u.id, u.name AS nome, u.role::text AS papel,
            coalesce((SELECT json_agg(ub.branch_id) FROM user_branches ub WHERE ub.user_id = u.id AND ub.active), '[]') AS unidades
       FROM users u WHERE u.active ORDER BY u.name LIMIT 500`)).rows : undefined;
  return { unidades: rows.map((b: any) => ({ ...view(b), salas: b.salas as number, leitos: b.leitos as number, atendimentos_hoje: b.hoje as number })),
    ativas: rows.filter((b: any) => b.active).length, limite: limiteDe(ctx), pessoas, tipos_sala: TIPOS_SALA, tipos_leito: TIPOS_LEITO };
}

async function obter(db: Db, id: string, travar = false) {
  const { rows: [b] } = await db.query(`SELECT * FROM branches WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [id]);
  if (!b) throw notFound('Unidade');
  return b;
}
async function exigirLimite(db: Db, ctx: Ctx) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('unidades:' || $1))`, [ctx.tenantId]);
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM branches WHERE active`);
  const lim = limiteDe(ctx);
  if (n.n >= lim) throw new AppError(402, 'LIMITE_DE_UNIDADES', `O contrato deste hospital inclui ${lim} unidade${lim === 1 ? '' : 's'} ativa${lim === 1 ? '' : 's'}. Para incluir outra, amplie o contrato.`);
}
async function repetida(db: Db, id: string | null, nome: string, sigla: string) {
  const { rows: [r] } = await db.query(`SELECT short_code = $3 AS s FROM branches WHERE ($1::uuid IS NULL OR id <> $1) AND (lower(btrim(name)) = lower($2) OR short_code = $3) LIMIT 1`, [id, nome, sigla]);
  if (r) throw new AppError(409, 'UNIDADE_REPETIDA', r.s ? `Já existe uma unidade com a sigla ${sigla}` : `Já existe uma unidade chamada ${nome}`);
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  await exigirLimite(db, ctx); await repetida(db, null, b.nome, b.sigla);
  const { rows: [n] } = await db.query(
    `INSERT INTO branches (tenant_id, name, short_code, cnpj, cnes, address, phone, hours, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, b.nome, b.sigla, b.cnpj ?? null, b.cnes ?? null, b.endereco ?? null, b.telefone ?? null, b.horario ?? null, ator(ctx)]);
  const copiado = b.copiar_de ? await copiar(db, ctx, (await obter(db, b.copiar_de)).id, n.id, b.sigla, b.copiar_leitos) : null;
  await audit(db, ctx, { entity: 'branch', entityId: n.id, action: 'unidade_criada', newStatus: 'ativa', reason: b.nome, diff: { sigla: b.sigla, copiado } });
  return { id: n.id as string, copiado };
}

/** Copia salas, equipamentos e poltronas (e leitos) com a sigla no nome. A grade fica de fora: o mesmo médico não atende em dois lugares no mesmo horário. */
async function copiar(db: Db, ctx: Ctx, de: string, para: string, sigla: string, comLeitos: boolean) {
  const { rows: [r] } = await db.query(
    `WITH s AS MATERIALIZED (SELECT id, gen_random_uuid() AS novo, name, kind, floor FROM rooms WHERE branch_id = $2 AND active),
      i AS (INSERT INTO rooms (id, tenant_id, branch_id, name, kind, floor) SELECT novo, $1, $3, regexp_replace(name, ' \\([A-Z0-9]{2,8}\\)$', '') || ' (' || $4 || ')', kind, floor FROM s RETURNING id)
     SELECT (SELECT count(*)::int FROM i) AS n, coalesce((SELECT json_object_agg(id, novo) FROM s), '{}') AS mapa`, [ctx.tenantId, de, para, sigla]);
  const mapa = JSON.stringify(r.mapa);
  const eq = await db.query(
    `INSERT INTO equipments (tenant_id, room_id, name, modality, max_weight_kg, requires_daily_qc)
     SELECT $1, ($2::jsonb->>e.room_id::text)::uuid, regexp_replace(e.name, ' \\([A-Z0-9]{2,8}\\)$', '') || ' (' || $3 || ')', e.modality, e.max_weight_kg, e.requires_daily_qc
       FROM equipments e WHERE e.active AND $2::jsonb ? e.room_id::text`, [ctx.tenantId, mapa, sigla]);
  const ch = await db.query(`INSERT INTO chairs (tenant_id, room_id, code, kind) SELECT $1, ($2::jsonb->>c.room_id::text)::uuid, c.code, c.kind FROM chairs c WHERE c.active AND $2::jsonb ? c.room_id::text`, [ctx.tenantId, mapa]);
  const lt = comLeitos ? await db.query(
    `INSERT INTO beds (tenant_id, branch_id, code, kind, unit) SELECT $1, $3, $4 || '-' || code, kind, CASE WHEN nullif(btrim(unit), '') IS NOT NULL THEN btrim(unit) || ' (' || $4 || ')' END
       FROM beds WHERE branch_id = $2 AND active`, [ctx.tenantId, de, para, sigla]) : null;
  return { salas: r.n as number, equipamentos: eq.rowCount ?? 0, poltronas: ch.rowCount ?? 0, leitos: lt?.rowCount ?? 0 };
}

const FUTUROS = `a.status IN ('agendado', 'confirmado', 'em_atendimento') AND a.end_at > now()`;
export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const a = await obter(db, id, true);
  if (b.nome || b.sigla) await repetida(db, id, b.nome ?? a.name, b.sigla ?? a.short_code);
  if (b.ativa === true && !a.active) await exigirLimite(db, ctx);
  if (b.ativa === false && a.active) {
    if (a.is_main) throw new AppError(422, 'UNIDADE_PRINCIPAL', 'A unidade principal não pode ser desativada');
    const { rows: [f] } = await db.query(
      `SELECT (SELECT count(*)::int FROM appointments a WHERE a.branch_id = $1 AND ${FUTUROS}) AS ags,
              (SELECT count(*)::int FROM bed_reservations br JOIN beds l ON l.id = br.bed_id WHERE l.branch_id = $1 AND br.status = 'ocupado') AS internados,
              (SELECT count(*)::int FROM (SELECT ub.user_id FROM user_branches ub JOIN users u ON u.id = ub.user_id AND u.active AND u.role NOT IN ('admin', 'suporte')
                 WHERE ub.active GROUP BY ub.user_id HAVING bool_and(ub.branch_id = $1)) x) AS so_nela`, [id]);
    // o estoque e o caixa dela também precisam estar encerrados (ADR-729)
    const { rows: [e] } = await db.query(
      `SELECT (SELECT count(DISTINCT inventory_item_id)::int FROM inventory_lots WHERE branch_id = $1 AND quantity > 0) AS itens,
              (SELECT count(*)::int FROM stock_transfers WHERE status IN ('solicitada', 'enviada') AND $1 IN (from_branch_id, to_branch_id)) AS transferencias,
              (SELECT count(*)::int FROM purchase_orders WHERE branch_id = $1 AND status IN ('solicitado', 'aprovado', 'enviado', 'recebido_parcial')) AS compras,
              (SELECT count(*)::int FROM inventory_counts WHERE branch_id = $1 AND status = 'aberta') AS contagens,
              (SELECT count(*)::int FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id WHERE r.branch_id = $1 AND s.status = 'aberto') AS turnos`, [id]);
    const falta = [e.itens && `${e.itens} item(ns) com saldo no estoque`, e.transferencias && `${e.transferencias} transferência(s) de estoque em andamento`, e.compras && `${e.compras} pedido(s) de compra em aberto`,
      e.contagens && `${e.contagens} contagem(ns) aberta(s)`, e.turnos && `${e.turnos} caixa(s) aberto(s)`].filter(Boolean);
    if (falta.length) throw new AppError(409, 'UNIDADE_EM_USO', `A unidade ainda tem ${falta.join(', ')}: transfira ou encerre antes de desativar`);
    if (f.ags || f.internados) throw new AppError(409, 'UNIDADE_EM_USO', `A unidade ainda tem ${[f.ags && `${f.ags} agendamento(s)`, f.internados && `${f.internados} paciente(s) internado(s)`].filter(Boolean).join(' e ')}: remarque ou transfira antes de desativar`);
    if (f.so_nela) throw new AppError(409, 'UNIDADE_EM_USO', `${f.so_nela} pessoa(s) só têm acesso a esta unidade: troque o acesso delas antes de desativar`);
  }
  const col = { nome: 'name', sigla: 'short_code', cnpj: 'cnpj', cnes: 'cnes', endereco: 'address', telefone: 'phone', horario: 'hours', ativa: 'active' } as const;
  const muda = (Object.keys(col) as (keyof typeof col)[]).filter((k) => b[k] !== undefined && b[k] !== a[col[k]]);
  if (muda.length) {
    await db.query(`UPDATE branches SET ${muda.map((k, i) => `${col[k]} = $${i + 3}`).join(', ')}, updated_by = $2, updated_at = now() WHERE id = $1`, [id, ator(ctx), ...muda.map((k) => b[k])]);
    await audit(db, ctx, { entity: 'branch', entityId: id, action: 'unidade_alterada', oldStatus: a.active ? 'ativa' : 'inativa', newStatus: (b.ativa ?? a.active) ? 'ativa' : 'inativa',
      diff: Object.fromEntries(muda.map((k) => [k, { de: a[col[k]], para: b[k] }])) });
  }
  return view(await obter(db, id));
}

// ------------------------------------------------------------------ salas, leitos, equipamentos e poltronas

const modalidades = async (db: Db) => (await db.query(`SELECT exam_modality AS m FROM procedures WHERE active AND exam_modality IS NOT NULL UNION SELECT modality FROM equipments WHERE active ORDER BY 1`)).rows.map((r: any) => r.m as string);
export async function estrutura(db: Db, id: string) {
  const u = await obter(db, id);
  const { rows: salas } = await db.query(
    `SELECT r.id, r.name AS nome, r.kind::text AS tipo, r.floor AS andar, r.active AS ativo,
            coalesce((SELECT json_agg(json_build_object('id', e.id, 'nome', e.name, 'modalidade', e.modality, 'ativo', e.active) ORDER BY e.name) FROM equipments e WHERE e.room_id = r.id), '[]') AS equipamentos,
            coalesce((SELECT json_agg(json_build_object('id', c.id, 'nome', c.code, 'tipo', c.kind, 'ativo', c.active) ORDER BY c.code) FROM chairs c WHERE c.room_id = r.id), '[]') AS poltronas
       FROM rooms r WHERE r.branch_id = $1 ORDER BY r.active DESC, r.name LIMIT 500`, [id]);
  const { rows: leitos } = await db.query(`SELECT id, code AS nome, kind::text AS tipo, unit AS ala, active AS ativo FROM beds WHERE branch_id = $1 ORDER BY active DESC, unit NULLS LAST, code LIMIT 1000`, [id]);
  return { unidade: view(u), salas, leitos, modalidades: await modalidades(db) };
}

const TAB = { sala: 'rooms', leito: 'beds', equipamento: 'equipments', poltrona: 'chairs' } as const;
const NOME = { sala: 'name', leito: 'code', equipamento: 'name', poltrona: 'code' } as const;
/** O nome de sala e o código de leito não se repetem entre unidades: as outras telas mostram só o nome. */
async function nomeLivre(db: Db, tipo: keyof typeof TAB, nome: string, id: string | null, sala: string | null, sigla: string) {
  const { rows: [r] } = await db.query(
    `SELECT 1 FROM ${TAB[tipo]} WHERE lower(btrim(${NOME[tipo]})) = lower($1) AND ($2::uuid IS NULL OR id <> $2) ${tipo === 'poltrona' ? 'AND room_id = $3::uuid' : 'AND $3::uuid IS NULL'} ${tipo === 'leito' || tipo === 'poltrona' ? '' : 'AND active'} LIMIT 1`,
    [nome, id, tipo === 'poltrona' ? sala : null]);
  if (r) throw new AppError(409, 'NOME_REPETIDO', `Já existe ${tipo === 'sala' ? 'uma sala' : tipo === 'poltrona' ? 'uma poltrona nesta sala' : `um ${tipo}`} com o nome ${nome}${tipo === 'poltrona' ? '' : `. Use, por exemplo, ${nome} (${sigla})`}`);
}
export async function criarItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof itemSchema>) {
  const u = await obter(db, id);
  if (!u.active) throw new AppError(409, 'UNIDADE_INATIVA', 'Reative a unidade antes de cadastrar');
  if ('sala_id' in b) { const { rows: [s] } = await db.query(`SELECT branch_id, active FROM rooms WHERE id = $1`, [b.sala_id]); if (!s || s.branch_id !== id || !s.active) throw notFound('Sala nesta unidade'); }
  // a vaga do exame casa a modalidade do procedimento com a do equipamento: só vale uma que já existe no cadastro
  if (b.tipo_item === 'equipamento' && !(await modalidades(db)).includes(b.modalidade)) throw new AppError(422, 'MODALIDADE_DESCONHECIDA', 'Escolha uma modalidade usada pelos exames cadastrados');
  await nomeLivre(db, b.tipo_item, b.nome, null, 'sala_id' in b ? b.sala_id : null, u.short_code);
  const { rows: [n] } = b.tipo_item === 'sala' ? await db.query(`INSERT INTO rooms (tenant_id, branch_id, name, kind, floor) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, id, b.nome, b.tipo, b.andar ?? null])
    : b.tipo_item === 'leito' ? await db.query(`INSERT INTO beds (tenant_id, branch_id, code, kind, unit) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, id, b.nome, b.tipo, b.ala ?? null])
    : b.tipo_item === 'equipamento' ? await db.query(`INSERT INTO equipments (tenant_id, room_id, name, modality) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.sala_id, b.nome, b.modalidade])
    : await db.query(`INSERT INTO chairs (tenant_id, room_id, code, kind) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.sala_id, b.nome, b.tipo]);
  await audit(db, ctx, { entity: 'branch', entityId: id, action: 'estrutura_incluida', reason: b.nome, diff: { item: b.tipo_item, id: n.id } });
  return estrutura(db, id);
}
export async function alterarItem(db: Db, ctx: Ctx, id: string, itemId: string, b: z.infer<typeof alterarItemSchema>) {
  const u = await obter(db, id), t = b.tipo_item, porSala = t === 'equipamento' || t === 'poltrona';
  const { rows: [x] } = await db.query(`SELECT x.*, ${porSala ? 'r.branch_id' : 'x.branch_id'} AS un FROM ${TAB[t]} x ${porSala ? 'JOIN rooms r ON r.id = x.room_id' : ''} WHERE x.id = $1 FOR UPDATE OF x`, [itemId]);
  if (!x || x.un !== id) throw notFound('Item nesta unidade');
  if (b.nome || (b.ativo && !x.active)) await nomeLivre(db, t, b.nome ?? x[NOME[t]], itemId, x.room_id ?? null, u.short_code);
  if (b.ativo === false && x.active) {
    if (t === 'leito') {
      const { rowCount } = await db.query(`SELECT 1 FROM bed_reservations WHERE bed_id = $1 AND status <> 'liberado' AND upper(period) > now() LIMIT 1`, [itemId]);
      if (rowCount) throw new AppError(409, 'ITEM_EM_USO', 'O leito tem paciente ou reserva: libere antes de desativar');
    } else {
      const c = { sala: 'room_id', equipamento: 'equipment_id', poltrona: 'chair_id' }[t];
      const { rows: [f] } = await db.query(`SELECT count(*)::int AS n FROM appointments a WHERE a.${c} = $1 AND ${FUTUROS}`, [itemId]);
      if (f.n) throw new AppError(409, 'ITEM_EM_USO', `Há ${f.n} agendamento(s) por vir: remarque antes de desativar`);
      if (t !== 'poltrona' && (await db.query(`SELECT 1 FROM schedule_templates WHERE ${c} = $1 AND active AND coalesce(valid_until, 'infinity') >= $2::date LIMIT 1`, [itemId, diaIso(new Date(), ctx.timezone)])).rowCount)
        throw new AppError(409, 'ITEM_EM_USO', 'Há grade de horários em vigor: encerre a grade antes de desativar');
    }
  }
  const anda = t === 'sala' && b.andar !== undefined;
  await db.query(`UPDATE ${TAB[t]} SET active = coalesce($2, active), ${NOME[t]} = coalesce($3, ${NOME[t]})${anda ? ', floor = $4' : ''} WHERE id = $1`, [itemId, b.ativo ?? null, b.nome ?? null, ...(anda ? [b.andar] : [])]);
  await audit(db, ctx, { entity: 'branch', entityId: id, action: 'estrutura_alterada', oldStatus: x.active ? 'ativo' : 'inativo', newStatus: (b.ativo ?? x.active) ? 'ativo' : 'inativo',
    diff: { item: t, id: itemId, nome: { de: x[NOME[t]], para: b.nome ?? x[NOME[t]] } } });
  return estrutura(db, id);
}

// ------------------------------------------------------------------ quem acessa

export async function definirAcesso(db: Db, ctx: Ctx, userId: string, b: z.infer<typeof acessoSchema>) {
  const { rows: [u] } = await db.query(`SELECT id, name, role::text AS role, (SELECT coalesce(json_agg(ub.branch_id ORDER BY ub.branch_id), '[]') FROM user_branches ub WHERE ub.user_id = users.id AND ub.active) AS antes FROM users WHERE id = $1`, [userId]);
  if (!u) throw notFound('Usuário');
  const ids = [...new Set(b.unidades)].sort();
  if (ids.length && ['admin', 'suporte'].includes(u.role)) throw new AppError(422, 'ADMIN_VE_TUDO', 'O administrador acessa todas as unidades');
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM branches WHERE id = ANY($1::uuid[]) AND active`, [ids]);
  if (n.n !== ids.length) throw notFound('Unidade');
  await db.query(`UPDATE user_branches SET active = false, updated_by = $3, updated_at = now() WHERE user_id = $1 AND active AND NOT (branch_id = ANY($2::uuid[]))`, [userId, ids, ator(ctx)]);
  await db.query(`INSERT INTO user_branches (tenant_id, user_id, branch_id, updated_by) SELECT $1, $2, x, $4 FROM unnest($3::uuid[]) x
     ON CONFLICT (tenant_id, user_id, branch_id) DO UPDATE SET active = true, updated_by = $4, updated_at = now() WHERE NOT user_branches.active`, [ctx.tenantId, userId, ids, ator(ctx)]);
  if (JSON.stringify(u.antes) !== JSON.stringify(ids))
    await audit(db, ctx, { entity: 'user', entityId: userId, action: 'unidades_do_usuario', reason: u.name, diff: { de: u.antes, para: ids } });
  return listar(db, ctx);
}

/**
 * A unidade de uma operação de estoque ou caixa (ADR-729): a informada, a que está na tela ou a única da pessoa.
 * Com mais de uma possível, pede a escolha: o saldo de uma unidade nunca é mexido por engano.
 */
export async function unidadeDaOperacao(db: Db, informada?: string | null): Promise<{ id: string; nome: string; sigla: string }> {
  const { rows } = await db.query(`SELECT id, name AS nome, short_code AS sigla, in_branch(id) AS vendo, branch_allowed(id) AS pode FROM branches WHERE active ORDER BY is_main DESC, name`);
  if (informada) {
    const u = rows.find((x: any) => x.id === informada);
    if (!u) throw notFound('Unidade');
    if (!u.pode) throw new AppError(403, 'UNIDADE_SEM_ACESSO', `O seu acesso não inclui a unidade ${u.nome}`);
    return u;
  }
  const v = rows.filter((x: any) => x.vendo);
  if (v.length !== 1) throw new AppError(422, 'ESCOLHA_A_UNIDADE', `Escolha a unidade (${v.map((x: any) => x.nome).join(', ')}) no topo da tela ou no formulário`);
  return v[0];
}
/** Nome da unidade, só quando o hospital tem mais de uma. $coluna: a coluna com o id da unidade. */
export const UNIDADE_SQL = (coluna: string, tenant: string) => `CASE WHEN tem_unidades(${tenant}) THEN (SELECT nome_un.name FROM branches nome_un WHERE nome_un.id = ${coluna}) END`;

/** Rotinas do hospital inteiro dentro do pedido de uma pessoa (ex.: o óbito cancela a agenda futura em todas as unidades). */
export const todasAsUnidades = (db: Db) => db.query(`SELECT set_config('app.branch_allowed', '', true), set_config('app.branch_scope', '', true)`);
