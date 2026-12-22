/**
 * Autorizações CNEN (ADR-315).
 *  - O admin cadastra as autorizações e licenças do serviço: autorização de operação, registro do supervisor de
 *    proteção radiológica, registro da instalação e licença sanitária, com o número, o titular, a emissão (não futura)
 *    e a validade. Uma ativa por tipo e número; só desativada.
 *  - Renovação: o novo documento (validade depois da anterior) substitui o atual, que é desativado, com o vínculo.
 *  - Situação: em dia, a vencer (90 dias) ou vencida; a autorização de operação e o supervisor são obrigatórios
 *    (o painel aponta o que falta).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const AVISO_DIAS = 90;
export const TIPOS: Record<string, string> = { autorizacao_operacao: 'Autorização de operação (CNEN)', supervisor_protecao: 'Supervisor de proteção radiológica (CNEN)',
  registro_instalacao: 'Registro da instalação', licenca_sanitaria: 'Licença sanitária' };
export const OBRIGATORIOS = ['autorizacao_operacao', 'supervisor_protecao'];

export const licencaSchema = z.object({ tipo: z.enum(['autorizacao_operacao', 'supervisor_protecao', 'registro_instalacao', 'licenca_sanitaria']), numero: z.string().trim().min(2).max(60),
  titular: z.string().trim().min(3).max(120), emitida_em: data, validade: data }).strict();
export const renovacaoSchema = z.object({ numero: z.string().trim().min(2).max(60), emitida_em: data, validade: data }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const datas = (ctx: Ctx, emitida: string, validade: string) => {
  if (emitida > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A emissão não pode ser futura');
  if (validade <= emitida) throw new AppError(400, 'VALIDACAO', 'A validade deve ser depois da emissão');
};

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof licencaSchema>) {
  datas(ctx, b.emitida_em, b.validade);
  const { rows: [dup] } = await db.query(`SELECT id FROM cnen_licenses WHERE active AND kind = $1 AND upper(btrim(number)) = upper(btrim($2))`, [b.tipo, b.numero]);
  if (dup) throw new AppError(409, 'DOCUMENTO_EXISTENTE', 'Já existe um documento ativo deste tipo com este número', { id: dup.id });
  const { rows: [l] } = await db.query(
    `INSERT INTO cnen_licenses (tenant_id, kind, number, holder, issued_on, valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.tipo, b.numero, b.titular, b.emitida_em, b.validade, ator(ctx)]);
  await audit(db, ctx, { entity: 'cnen_license', entityId: l.id, action: 'criacao', diff: b });
  return { id: l.id as string, ...b, ativo: true };
}

export async function renovar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof renovacaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, active, kind, holder, valid_until::text AS validade FROM cnen_licenses WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Documento');
  if (!a.active) throw new AppError(422, 'DOCUMENTO_INATIVO', 'Documento já substituído ou desativado');
  datas(ctx, b.emitida_em, b.validade);
  if (b.validade <= a.validade) throw new AppError(422, 'VALIDADE_ANTERIOR', 'A renovação deve valer além do documento atual');
  await db.query(`UPDATE cnen_licenses SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  const { rows: [n] } = await db.query(
    `INSERT INTO cnen_licenses (tenant_id, kind, number, holder, issued_on, valid_until, renews_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, a.kind, b.numero, a.holder, b.emitida_em, b.validade, id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cnen_license', entityId: n.id, action: 'renovacao', diff: { anterior: id, ...b } });
  return { id: n.id as string, renova: id, tipo: a.kind, ...b };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(`SELECT id, active FROM cnen_licenses WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Documento');
  if (!a.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE cnen_licenses SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cnen_license', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT l.*, l.issued_on::text AS emitida, l.valid_until::text AS validade, l.valid_until - (now() AT TIME ZONE $1)::date AS resta
       FROM cnen_licenses l WHERE l.active ORDER BY l.valid_until LIMIT 200`, [ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, tipo: r.kind, tipo_nome: TIPOS[r.kind], numero: r.number, titular: r.holder, emitida_em: r.emitida, validade: r.validade,
    dias_restantes: Number(r.resta), renova: r.renews_id, situacao: Number(r.resta) < 0 ? 'vencida' : Number(r.resta) <= AVISO_DIAS ? 'a_vencer' : 'em_dia' }));
  const faltando = OBRIGATORIOS.filter((t) => !itens.some((i) => i.tipo === t && i.situacao !== 'vencida')).map((t) => ({ tipo: t, tipo_nome: TIPOS[t] }));
  const cont = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { aviso_dias: AVISO_DIAS, tipos: Object.entries(TIPOS).map(([id, nome]) => ({ id, nome })),
    resumo: { documentos: itens.length, em_dia: cont('em_dia'), a_vencer: cont('a_vencer'), vencidas: cont('vencida'), faltando: faltando.length }, faltando, itens };
}
