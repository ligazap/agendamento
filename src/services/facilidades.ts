/**
 * Facilidades da equipe (ADR-450 a ADR-459).
 *  - Estacionamento: vagas (equipe, PCD, idoso, gestante, ambulância, carga, diretoria) e autorização de veículo da
 *    equipe (placa única ativa, vaga fixa opcional e exclusiva, validade de até 1 ano); a portaria consulta a placa.
 *  - Armários: um titular por armário e um armário por pessoa; devolução confere a chave; sem a chave o armário fica
 *    bloqueado até o admin registrar a troca do segredo.
 *  - Crachás: CRA-NNNNNN com validade; perda ou roubo bloqueia; 2ª via aponta o crachá anterior; devolução no
 *    desligamento; a portaria consulta o código (válido, vencido, bloqueado ou devolvido).
 *  - Resumo e contador.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const codigo = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9-]{1,10}$/, 'código de 1 a 10 letras, números ou hífen'));
const placaSchema = z.string().trim().toUpperCase().transform((s) => s.replace(/[-\s]/g, '')).pipe(z.string().regex(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/, 'placa inválida'));
const hoje = async (db: Db, ctx: Ctx) => (await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [ctx.timezone])).rows[0].d as string;
const AVISO_DIAS = 30;

// ------------------------------------------------------------------ estacionamento (ADR-450 a ADR-452)
export const vagaSchema = z.object({ codigo, tipo: z.enum(['equipe', 'pcd', 'idoso', 'gestante', 'ambulancia', 'carga', 'diretoria']) }).strict();
export async function criarVaga(db: Db, ctx: Ctx, b: z.infer<typeof vagaSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO parking_spots (tenant_id, code, kind, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, code) DO NOTHING RETURNING id`, [ctx.tenantId, b.codigo, b.tipo, nome(ctx)]);
  if (!r) throw new AppError(409, 'VAGA_EXISTENTE', `A vaga ${b.codigo} já existe`);
  await audit(db, ctx, { entity: 'parking_spot', entityId: r.id, action: 'criar_vaga', diff: b });
  return { id: r.id as string };
}
export async function vagas(db: Db) {
  const { rows } = await db.query(
    `SELECT s.id, s.code AS codigo, s.kind AS tipo, s.active AS ativa, p.person AS titular, p.plate AS placa
       FROM parking_spots s LEFT JOIN parking_permits p ON p.spot_id = s.id AND p.status = 'ativa' ORDER BY s.code`);
  return { vagas: rows };
}
export const permissaoSchema = z.object({ placa: placaSchema, pessoa: texto(3, 120), setor: texto(2, 80), veiculo: texto(2, 80).optional(), vaga_id: z.string().uuid().optional(), validade: data }).strict();
export async function autorizarVeiculo(db: Db, ctx: Ctx, b: z.infer<typeof permissaoSchema>) {
  const h = await hoje(db, ctx);
  if (b.validade < h) throw new AppError(400, 'VALIDADE_NO_PASSADO', 'A validade já passou');
  if (Date.parse(b.validade) - Date.parse(h) > 366 * 86400_000) throw new AppError(400, 'VALIDADE_LONGA', 'A autorização vale por até 1 ano; renove depois');
  const { rows: [dup] } = await db.query(`SELECT person FROM parking_permits WHERE plate = $1 AND status = 'ativa'`, [b.placa]);
  if (dup) throw new AppError(409, 'PLACA_AUTORIZADA', `A placa ${b.placa} já está autorizada (${dup.person}); revogue antes`);
  if (b.vaga_id) {
    const { rows: [v] } = await db.query(`SELECT s.active, s.kind, p.person FROM parking_spots s LEFT JOIN parking_permits p ON p.spot_id = s.id AND p.status = 'ativa' WHERE s.id = $1`, [b.vaga_id]);
    if (!v || !v.active) throw new AppError(404, 'VAGA_NAO_ENCONTRADA', 'Vaga não encontrada');
    if (!['equipe', 'diretoria'].includes(v.kind)) throw new AppError(409, 'VAGA_RESERVADA', 'Vaga PCD, idoso, gestante, ambulância ou carga não é fixa de ninguém');
    if (v.person) throw new AppError(409, 'VAGA_OCUPADA', `A vaga já é fixa de ${v.person}`);
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO parking_permits (tenant_id, plate, person, sector, vehicle, spot_id, valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.placa, b.pessoa, b.setor, b.veiculo ?? null, b.vaga_id ?? null, b.validade, nome(ctx)]);
  await audit(db, ctx, { entity: 'parking_permit', entityId: r.id, action: 'autorizar_veiculo', diff: { placa: b.placa, validade: b.validade } });
  return { id: r.id as string, placa: b.placa };
}
export const revogarSchema = z.object({ motivo: texto(3, 300) }).strict();
export async function revogarPermissao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof revogarSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE parking_permits SET status = 'revogada', revoked_by = $2, revoked_at = now(), revoke_reason = $3 WHERE id = $1 AND status = 'ativa' RETURNING plate`, [id, nome(ctx), b.motivo]);
  if (!r) throw new AppError(409, 'AUTORIZACAO_INATIVA', 'Autorização não encontrada ou já revogada');
  await audit(db, ctx, { entity: 'parking_permit', entityId: id, action: 'revogar_veiculo', reason: b.motivo });
  return { ok: true };
}
export async function permissoes(db: Db, ctx: Ctx) {
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT p.id, p.plate AS placa, p.person AS pessoa, p.sector AS setor, p.vehicle AS veiculo, s.code AS vaga, p.valid_until::text AS validade,
            (p.valid_until - $1::date) AS dias
       FROM parking_permits p LEFT JOIN parking_spots s ON s.id = p.spot_id WHERE p.status = 'ativa' ORDER BY p.valid_until, p.plate`, [h]);
  return { permissoes: rows.map((p) => ({ ...p, situacao: p.dias < 0 ? 'vencida' : p.dias <= AVISO_DIAS ? 'a_vencer' : 'em_dia' })) };
}
export async function consultarPlaca(db: Db, ctx: Ctx, placaBruta: string) {
  const placa = placaSchema.parse(placaBruta);
  const h = await hoje(db, ctx);
  const { rows: [p] } = await db.query(
    `SELECT p.person AS pessoa, p.sector AS setor, p.vehicle AS veiculo, s.code AS vaga, p.valid_until::text AS validade
       FROM parking_permits p LEFT JOIN parking_spots s ON s.id = p.spot_id WHERE p.plate = $1 AND p.status = 'ativa'`, [placa]);
  await audit(db, ctx, { entity: 'parking_permit', entityId: placa, action: 'consultar_placa', diff: { placa, achou: !!p } });
  if (!p) return { placa, autorizado: false, motivo: 'Placa sem autorização ativa' };
  if (p.validade < h) return { placa, autorizado: false, motivo: `Autorização vencida em ${p.validade.split('-').reverse().join('/')}`, ...p };
  return { placa, autorizado: true, ...p };
}

// ------------------------------------------------------------------ armários (ADR-453 a ADR-455)
export const armarioSchema = z.object({ codigo, local: texto(2, 80) }).strict();
export async function criarArmario(db: Db, ctx: Ctx, b: z.infer<typeof armarioSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO lockers (tenant_id, code, location, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, code) DO NOTHING RETURNING id`, [ctx.tenantId, b.codigo, b.local, nome(ctx)]);
  if (!r) throw new AppError(409, 'ARMARIO_EXISTENTE', `O armário ${b.codigo} já existe`);
  await audit(db, ctx, { entity: 'locker', entityId: r.id, action: 'criar_armario', diff: b });
  return { id: r.id as string };
}
export const listaArmariosSchema = z.object({ busca: z.string().trim().max(80).optional(), situacao: z.enum(['todos', 'livres', 'ocupados', 'bloqueados']).default('todos') });
export async function armarios(db: Db, q: z.infer<typeof listaArmariosSchema>) {
  const busca = q.busca && q.busca.length >= 2 ? `%${q.busca.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const { rows } = await db.query(
    `SELECT l.id, l.code AS codigo, l.location AS local, l.blocked AS bloqueado, l.block_reason AS motivo, a.id AS atribuicao_id, a.person AS titular, a.sector AS setor, a.assigned_at AS desde
       FROM lockers l LEFT JOIN locker_assignments a ON a.locker_id = l.id AND a.returned_at IS NULL
      WHERE ($1::text IS NULL OR l.code ILIKE $1 OR l.location ILIKE $1 OR a.person ILIKE $1)
      ORDER BY l.location, length(l.code), l.code`, [busca]);
  const lista = rows.map((l) => ({ ...l, situacao: l.bloqueado ? 'bloqueado' : l.titular ? 'ocupado' : 'livre' }));
  const filtro = { todos: () => true, livres: (l: any) => l.situacao === 'livre', ocupados: (l: any) => l.situacao === 'ocupado', bloqueados: (l: any) => l.situacao === 'bloqueado' }[q.situacao];
  return { armarios: lista.filter(filtro), livres: lista.filter((l) => l.situacao === 'livre').length, total: lista.length };
}
export const atribuirSchema = z.object({ pessoa: texto(3, 120), setor: texto(2, 80) }).strict();
export async function atribuirArmario(db: Db, ctx: Ctx, id: string, b: z.infer<typeof atribuirSchema>) {
  const { rows: [l] } = await db.query(`SELECT code, blocked FROM lockers WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw new AppError(404, 'ARMARIO_NAO_ENCONTRADO', 'Armário não encontrado');
  if (l.blocked) throw new AppError(409, 'ARMARIO_BLOQUEADO', 'Armário bloqueado: troque o segredo antes');
  const { rows: [oc] } = await db.query(`SELECT person FROM locker_assignments WHERE locker_id = $1 AND returned_at IS NULL`, [id]);
  if (oc) throw new AppError(409, 'ARMARIO_OCUPADO', `O armário já é de ${oc.person}`);
  const { rows: [tem] } = await db.query(`SELECT l.code FROM locker_assignments a JOIN lockers l ON l.id = a.locker_id WHERE lower(a.person) = lower($1) AND a.returned_at IS NULL`, [b.pessoa]);
  if (tem) throw new AppError(409, 'PESSOA_COM_ARMARIO', `${b.pessoa} já tem o armário ${tem.code}`);
  const { rows: [r] } = await db.query(
    `INSERT INTO locker_assignments (tenant_id, locker_id, person, sector, assigned_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.tenantId, id, b.pessoa, b.setor, nome(ctx)]);
  await audit(db, ctx, { entity: 'locker', entityId: id, action: 'atribuir_armario', diff: { armario: l.code } });
  return { id: r.id as string };
}
export const devolverSchema = z.object({ chave_devolvida: z.boolean(), obs: texto(0, 300).optional() }).strict();
export async function devolverArmario(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolverSchema>) {
  const { rows: [a] } = await db.query(`SELECT id FROM locker_assignments WHERE locker_id = $1 AND returned_at IS NULL FOR UPDATE`, [id]);
  if (!a) throw new AppError(409, 'ARMARIO_LIVRE', 'O armário não está atribuído');
  await db.query(`UPDATE locker_assignments SET returned_at = now(), returned_reg_by = $2, key_returned = $3, return_note = $4 WHERE id = $1`,
    [a.id, nome(ctx), b.chave_devolvida, b.obs || null]);
  if (!b.chave_devolvida) await db.query(`UPDATE lockers SET blocked = true, block_reason = 'chave não devolvida', updated_by = $2 WHERE id = $1`, [id, nome(ctx)]);
  await audit(db, ctx, { entity: 'locker', entityId: id, action: 'devolver_armario', diff: { chave_devolvida: b.chave_devolvida } });
  return { ok: true, bloqueado: !b.chave_devolvida };
}
export const desbloquearSchema = z.object({ obs: texto(5, 300) }).strict();
export async function desbloquearArmario(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desbloquearSchema>) {
  const { rows: [r] } = await db.query(`UPDATE lockers SET blocked = false, block_reason = NULL, updated_by = $2 WHERE id = $1 AND blocked RETURNING id`, [id, nome(ctx)]);
  if (!r) throw new AppError(409, 'ARMARIO_NAO_BLOQUEADO', 'O armário não está bloqueado');
  await audit(db, ctx, { entity: 'locker', entityId: id, action: 'desbloquear_armario', reason: b.obs });
  return { ok: true };
}
export async function historicoArmario(db: Db, id: string) {
  const { rows } = await db.query(
    `SELECT person AS pessoa, sector AS setor, assigned_at AS de, returned_at AS ate, key_returned AS chave_devolvida, return_note AS obs
       FROM locker_assignments WHERE locker_id = $1 ORDER BY assigned_at DESC LIMIT 30`, [id]);
  return { historico: rows };
}

// ------------------------------------------------------------------ crachás (ADR-456 a ADR-458)
export const crachaSchema = z.object({ pessoa: texto(3, 120), setor: texto(2, 80), funcao: texto(2, 80), validade: data }).strict();
async function proximoCodigo(db: Db, ctx: Ctx) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1 || ':cracha'))`, [ctx.tenantId]);
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int + 1 AS n FROM staff_badges`);
  return `CRA-${String(n).padStart(6, '0')}`;
}
async function emitir(db: Db, ctx: Ctx, b: z.infer<typeof crachaSchema>, anterior: string | null) {
  const h = await hoje(db, ctx);
  if (b.validade <= h) throw new AppError(400, 'VALIDADE_NO_PASSADO', 'A validade precisa ser futura');
  if (Date.parse(b.validade) - Date.parse(h) > 5 * 366 * 86400_000) throw new AppError(400, 'VALIDADE_LONGA', 'Crachá vale por até 5 anos');
  const { rows: [ja] } = await db.query(`SELECT code FROM staff_badges WHERE lower(person) = lower($1) AND status = 'ativo'`, [b.pessoa]);
  if (ja) throw new AppError(409, 'CRACHA_ATIVO', `${b.pessoa} já tem o crachá ativo ${ja.code}`);
  const code = await proximoCodigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_badges (tenant_id, code, person, sector, job_title, valid_until, replaces_id, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, code, b.pessoa, b.setor, b.funcao, b.validade, anterior, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_badge', entityId: r.id, action: anterior ? 'emitir_segunda_via' : 'emitir_cracha', diff: { codigo: code, substitui: anterior } });
  return { id: r.id as string, codigo: code };
}
export const emitirCracha = (db: Db, ctx: Ctx, b: z.infer<typeof crachaSchema>) => emitir(db, ctx, b, null);
export const statusCrachaSchema = z.object({ situacao: z.enum(['bloqueado', 'devolvido']), motivo: z.enum(['perda', 'roubo', 'dano', 'desligamento', 'troca_de_funcao', 'outro']), obs: texto(0, 300).optional(),
  segunda_via: z.boolean().default(false) }).strict();
export async function mudarCracha(db: Db, ctx: Ctx, id: string, b: z.infer<typeof statusCrachaSchema>) {
  const { rows: [c] } = await db.query(`SELECT code, person, sector, job_title, valid_until::text AS validade, status FROM staff_badges WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw new AppError(404, 'CRACHA_NAO_ENCONTRADO', 'Crachá não encontrado');
  if (c.status !== 'ativo') throw new AppError(409, 'CRACHA_INATIVO', `O crachá já está ${c.status}`);
  if (b.segunda_via && b.situacao !== 'bloqueado') throw new AppError(400, 'SEGUNDA_VIA_SO_COM_BLOQUEIO', 'A 2ª via é emitida ao bloquear o crachá perdido, roubado ou danificado');
  if (b.situacao === 'bloqueado' && !['perda', 'roubo', 'dano', 'outro'].includes(b.motivo)) throw new AppError(400, 'MOTIVO_INVALIDO', 'Bloqueio é por perda, roubo, dano ou outro motivo');
  await db.query(`UPDATE staff_badges SET status = $2, status_reason = $3, changed_by = $4, changed_at = now() WHERE id = $1`,
    [id, b.situacao, b.obs ? `${b.motivo}: ${b.obs}` : b.motivo, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_badge', entityId: id, action: b.situacao === 'bloqueado' ? 'bloquear_cracha' : 'devolver_cracha', oldStatus: 'ativo', newStatus: b.situacao, reason: b.motivo });
  if (!b.segunda_via) return { ok: true };
  const h = await hoje(db, ctx);
  const nova = await emitir(db, ctx, { pessoa: c.person, setor: c.sector, funcao: c.job_title, validade: c.validade > h ? c.validade : new Date(Date.parse(h) + 365 * 86400_000).toISOString().slice(0, 10) }, id);
  return { ok: true, segunda_via: nova };
}
export const listaCrachasSchema = z.object({ busca: z.string().trim().max(80).optional(), situacao: z.enum(['ativos', 'todos']).default('ativos') });
export async function crachas(db: Db, ctx: Ctx, q: z.infer<typeof listaCrachasSchema>) {
  const busca = q.busca && q.busca.length >= 2 ? `%${q.busca.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT b.id, b.code AS codigo, b.person AS pessoa, b.sector AS setor, b.job_title AS funcao, b.valid_until::text AS validade, b.status AS situacao, b.status_reason AS motivo,
            b.issued_at AS emitido_em, o.code AS substitui, (b.valid_until - $3::date) AS dias
       FROM staff_badges b LEFT JOIN staff_badges o ON o.id = b.replaces_id
      WHERE ($1 = 'todos' OR b.status = 'ativo') AND ($2::text IS NULL OR b.code ILIKE $2 OR b.person ILIKE $2 OR b.sector ILIKE $2)
      ORDER BY b.issued_at DESC LIMIT 300`, [q.situacao, busca, h]);
  return { crachas: rows.map((c) => ({ ...c, vencido: c.situacao === 'ativo' && c.dias < 0, a_vencer: c.situacao === 'ativo' && c.dias >= 0 && c.dias <= AVISO_DIAS })) };
}
export async function consultarCracha(db: Db, ctx: Ctx, codigoBruto: string) {
  const code = codigoBruto.trim().toUpperCase();
  if (!/^CRA-[0-9]{6}$/.test(code)) throw new AppError(400, 'CODIGO_INVALIDO', 'Código no formato CRA-000000');
  const h = await hoje(db, ctx);
  const { rows: [c] } = await db.query(`SELECT person AS pessoa, sector AS setor, job_title AS funcao, valid_until::text AS validade, status AS situacao, status_reason AS motivo FROM staff_badges WHERE code = $1`, [code]);
  await audit(db, ctx, { entity: 'staff_badge', entityId: code, action: 'consultar_cracha', diff: { codigo: code, achou: !!c } });
  if (!c) return { codigo: code, valido: false, motivo: 'Crachá não encontrado' };
  if (c.situacao !== 'ativo') return { codigo: code, valido: false, ...c, motivo: `Crachá ${c.situacao} (${c.motivo})` };
  if (c.validade < h) return { codigo: code, valido: false, ...c, motivo: 'Crachá vencido' };
  return { codigo: code, valido: true, ...c, motivo: null };
}

// ------------------------------------------------------------------ resumo (ADR-459)
export async function resumo(db: Db, ctx: Ctx) {
  const h = await hoje(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM parking_permits WHERE status = 'ativa') AS veiculos_autorizados,
            (SELECT count(*)::int FROM parking_permits WHERE status = 'ativa' AND valid_until < $1::date) AS autorizacoes_vencidas,
            (SELECT count(*)::int FROM parking_permits WHERE status = 'ativa' AND valid_until BETWEEN $1::date AND $1::date + ${AVISO_DIAS}) AS autorizacoes_a_vencer,
            (SELECT count(*)::int FROM lockers l WHERE NOT l.blocked AND NOT EXISTS (SELECT 1 FROM locker_assignments a WHERE a.locker_id = l.id AND a.returned_at IS NULL)) AS armarios_livres,
            (SELECT count(*)::int FROM lockers WHERE blocked) AS armarios_bloqueados,
            (SELECT count(*)::int FROM staff_badges WHERE status = 'ativo') AS crachas_ativos,
            (SELECT count(*)::int FROM staff_badges WHERE status = 'ativo' AND valid_until < $1::date) AS crachas_vencidos,
            (SELECT count(*)::int FROM staff_badges WHERE status = 'ativo' AND valid_until BETWEEN $1::date AND $1::date + ${AVISO_DIAS}) AS crachas_a_vencer`, [h]);
  return { ...r, atencao: r.autorizacoes_vencidas + r.armarios_bloqueados + r.crachas_vencidos };
}
