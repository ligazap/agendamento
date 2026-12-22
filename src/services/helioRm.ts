/**
 * Hélio da ressonância (ADR-293).
 *  - O admin define o limite por magneto (equipamento de ressonância): nível mínimo de hélio (%) e a pressão máxima
 *    (psi, opcional); um ativo por equipamento; trocar = desativar e criar outro.
 *  - A equipe registra a leitura: nível (%), pressão, compressor ligado (desligado exige a observação). Só inserção.
 *  - Alerta: nível abaixo do mínimo, pressão acima do máximo ou compressor desligado; leitura atrasada depois de 7 dias.
 *  - Painel: por magneto, a última leitura, os alertas, o consumo (pontos percentuais por 30 dias no período) e as leituras.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const limiteSchema = z.object({ equipamento_id: z.string().uuid(), nivel_minimo: z.number().gt(0).lt(100), pressao_maxima: z.number().positive().max(999).optional() }).strict();
export const leituraSchema = z.object({ nivel: z.number().min(0).max(100), pressao: z.number().min(0).max(999).optional(), compressor_ok: z.boolean(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.compressor_ok || !!b.observacao, { message: 'compressor desligado: descreva na observação', path: ['observacao'] });
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90) }).strict();

async function magneto(db: Db, id: string) {
  const { rows: [e] } = await db.query(`SELECT id, name, modality, active FROM equipments WHERE id = $1`, [id]);
  if (!e) throw notFound('Equipamento');
  if (e.modality !== 'ressonancia') throw new AppError(422, 'NAO_E_RESSONANCIA', 'O hélio é controlado nos equipamentos de ressonância');
  return e;
}

export async function criarLimite(db: Db, ctx: Ctx, b: z.infer<typeof limiteSchema>) {
  await magneto(db, b.equipamento_id);
  const { rows: [dup] } = await db.query(`SELECT id FROM mri_helium_limits WHERE active AND equipment_id = $1`, [b.equipamento_id]);
  if (dup) throw new AppError(409, 'LIMITE_EXISTENTE', 'O magneto já tem limite ativo: desative-o antes', { id: dup.id });
  const { rows: [l] } = await db.query(`INSERT INTO mri_helium_limits (tenant_id, equipment_id, min_level_pct, max_pressure_psi, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.equipamento_id, b.nivel_minimo, b.pressao_maxima ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'mri_helium_limit', entityId: l.id, action: 'criacao', diff: b });
  return { id: l.id as string, ...b, ativo: true };
}

export async function desativarLimite(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`SELECT id, active FROM mri_helium_limits WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Limite');
  if (!l.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE mri_helium_limits SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'mri_helium_limit', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

const br = (n: number) => n.toLocaleString('pt-BR');
const alertas = (r: { nivel: number; pressao: number | null; compressor_ok: boolean }, l?: { min: number; max: number | null }) => [
  ...(l && r.nivel < l.min ? [`nível ${br(r.nivel)}% abaixo do mínimo de ${br(l.min)}%`] : []),
  ...(l && l.max !== null && r.pressao !== null && r.pressao > l.max ? [`pressão ${br(r.pressao)} psi acima de ${br(l.max)} psi`] : []),
  ...(!r.compressor_ok ? ['compressor desligado'] : [])];

async function limite(db: Db, equipmentId: string) {
  const { rows: [l] } = await db.query(`SELECT id, min_level_pct::float AS min, max_pressure_psi::float AS max FROM mri_helium_limits WHERE active AND equipment_id = $1`, [equipmentId]);
  return l as { id: string; min: number; max: number | null } | undefined;
}

export async function registrar(db: Db, ctx: Ctx, equipmentId: string, b: z.infer<typeof leituraSchema>) {
  const e = await magneto(db, equipmentId);
  if (!e.active) throw new AppError(422, 'EQUIPAMENTO_INATIVO', 'Equipamento desativado');
  const { rows: [r] } = await db.query(
    `INSERT INTO mri_helium_readings (tenant_id, equipment_id, level_pct, pressure_psi, compressor_ok, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, equipmentId, b.nivel, b.pressao ?? null, b.compressor_ok, b.observacao ?? null, ator(ctx)]);
  const al = alertas({ nivel: b.nivel, pressao: b.pressao ?? null, compressor_ok: b.compressor_ok }, await limite(db, equipmentId));
  await audit(db, ctx, { entity: 'mri_helium_reading', entityId: r.id, action: 'registro', diff: { equipamento: equipmentId, ...b, alertas: al } });
  return { id: r.id as string, equipamento_id: equipmentId, ...b, alertas: al };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: es } = await db.query(`SELECT id, name FROM equipments WHERE active AND modality = 'ressonancia' ORDER BY name`);
  const itens = [];
  for (const e of es) {
    const l = await limite(db, e.id);
    const { rows: ls } = await db.query(
      `SELECT id, level_pct::float AS nivel, pressure_psi::float AS pressao, compressor_ok, notes, recorded_at, recorded_by, extract(epoch FROM now() - recorded_at) / 86400 AS idade
         FROM mri_helium_readings WHERE equipment_id = $1 AND recorded_at >= now() - make_interval(days => $2::int) ORDER BY recorded_at DESC LIMIT 400`, [e.id, q.dias]);
    const ult = ls[0];
    const prim = ls[ls.length - 1];
    const span = ult && prim ? (new Date(ult.recorded_at).getTime() - new Date(prim.recorded_at).getTime()) / 86400000 : 0;
    const al = ult ? alertas(ult, l) : [];
    if (!ult || Number(ult.idade) > 7) al.push(ult ? 'leitura atrasada (mais de 7 dias)' : 'sem leitura no período');
    itens.push({ id: e.id, nome: e.name, limite: l ? { id: l.id, nivel_minimo: l.min, pressao_maxima: l.max } : null,
      ultima: ult ? { nivel: ult.nivel, pressao: ult.pressao, compressor_ok: ult.compressor_ok, em: ult.recorded_at, por: ult.recorded_by } : null,
      alertas: al, consumo_30d: span >= 1 ? Math.round(((prim.nivel - ult.nivel) / span) * 30 * 10) / 10 : null,
      leituras: ls.slice(0, 30).map((r: any) => ({ id: r.id, nivel: r.nivel, pressao: r.pressao, compressor_ok: r.compressor_ok, observacao: r.notes, em: r.recorded_at, por: r.recorded_by })) });
  }
  return { dias: q.dias, resumo: { magnetos: itens.length, com_alerta: itens.filter((i) => i.alertas.length).length }, itens };
}
