/**
 * PMOC: plano de manutenção, operação e controle da climatização (ADR-340), conforme a Lei 13.589/2018 e a RE 9/2003.
 *  - Aparelhos (admin): código (único entre os ativos), local, tipo, capacidade (BTU/h) e se serve área crítica (centro
 *    cirúrgico, UTI, isolamento); só desativados.
 *  - Serviços (equipe): limpeza de filtro (30 dias na área crítica, 90 nas demais), preventiva (180 dias), análise do ar
 *    (180 dias; CO2 até 1.000 ppm e fungos até 750 UFC/m³) e corretiva (com a descrição). A análise fora do limite é
 *    não conforme e exige a observação (o banco confere). Só inserção.
 *  - Painel: cada aparelho ativo com o vencimento de cada rotina (em dia, a vencer em 7 dias, vencida ou nunca feita)
 *    e a última análise não conforme.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const LIMITE_CO2 = 1000;
export const LIMITE_FUNGOS = 750;
export const ROTINAS: Record<string, { nome: string; dias: (critica: boolean) => number }> = {
  limpeza_filtro: { nome: 'Limpeza do filtro', dias: (c) => (c ? 30 : 90) }, preventiva: { nome: 'Preventiva', dias: () => 180 }, analise_ar: { nome: 'Análise do ar', dias: () => 180 },
};

export const aparelhoSchema = z.object({ codigo: z.string().trim().min(2).max(30), local: z.string().trim().min(2).max(120), tipo: z.enum(['split', 'central', 'fan_coil', 'self', 'janela']),
  capacidade_btu: z.number().int().min(5000).max(2000000), area_critica: z.boolean() }).strict();
export const desativarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const servicoSchema = z.object({ tipo: z.enum(['limpeza_filtro', 'preventiva', 'analise_ar', 'corretiva']), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tecnico: z.string().trim().min(3).max(120), co2_ppm: z.number().int().min(200).max(10000).optional(), fungos_ufc: z.number().int().min(0).max(100000).optional(),
  observacao: z.string().trim().min(3).max(500).optional() }).strict();

export async function cadastrar(db: Db, ctx: Ctx, b: z.infer<typeof aparelhoSchema>) {
  const { rows: [d] } = await db.query(`SELECT id FROM hvac_units WHERE active AND upper(btrim(code)) = upper(btrim($1))`, [b.codigo]);
  if (d) throw new AppError(409, 'CODIGO_EXISTE', 'Já existe um aparelho ativo com esse código', { id: d.id });
  const { rows: [r] } = await db.query(`INSERT INTO hvac_units (tenant_id, code, location, kind, capacity_btu, critical_area, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.codigo.toUpperCase(), b.local, b.tipo, b.capacidade_btu, b.area_critica, ator(ctx)]);
  await audit(db, ctx, { entity: 'hvac_unit', entityId: r.id, action: 'cadastro', diff: b });
  return { id: r.id as string, ...b };
}

export async function desativar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desativarSchema>) {
  const { rows: [u] } = await db.query(`SELECT id, active FROM hvac_units WHERE id = $1 FOR UPDATE`, [id]);
  if (!u) throw notFound('Aparelho');
  if (!u.active) throw new AppError(409, 'APARELHO_INATIVO', 'O aparelho já foi desativado');
  await db.query(`UPDATE hvac_units SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'hvac_unit', entityId: id, action: 'desativacao', reason: b.motivo });
  return { id, ativo: false };
}

export async function servico(db: Db, ctx: Ctx, id: string, b: z.infer<typeof servicoSchema>) {
  const { rows: [u] } = await db.query(`SELECT id, active FROM hvac_units WHERE id = $1`, [id]);
  if (!u) throw notFound('Aparelho');
  if (!u.active) throw new AppError(422, 'APARELHO_INATIVO', 'Aparelho desativado');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const analise = b.tipo === 'analise_ar';
  if (analise !== (b.co2_ppm != null && b.fungos_ufc != null) || (!analise && (b.co2_ppm != null || b.fungos_ufc != null)))
    throw new AppError(400, 'VALIDACAO', 'CO2 e fungos são informados só (e sempre) na análise do ar');
  const conforme = analise ? b.co2_ppm! <= LIMITE_CO2 && b.fungos_ufc! <= LIMITE_FUNGOS : true;
  if (!conforme && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', `Ar fora do padrão (CO2 até ${LIMITE_CO2} ppm, fungos até ${LIMITE_FUNGOS} UFC/m³): descreva a ação corretiva`);
  if (b.tipo === 'corretiva' && !b.observacao) throw new AppError(400, 'VALIDACAO', 'Descreva o defeito e o reparo');
  const { rows: [r] } = await db.query(
    `INSERT INTO hvac_services (tenant_id, unit_id, kind, done_on, technician, co2_ppm, fungi_ufc, conforming, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, b.tipo, dia, b.tecnico, b.co2_ppm ?? null, b.fungos_ufc ?? null, conforme, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'hvac_service', entityId: r.id, action: conforme ? b.tipo : `${b.tipo}_nao_conforme`, diff: { aparelho: id, ...b } });
  return { id: r.id as string, aparelho_id: id, ...b, data: dia, conforme };
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows } = await db.query(
    `SELECT u.*, coalesce((SELECT json_object_agg(k.kind, k.ultimo) FROM (SELECT kind, max(done_on)::text AS ultimo FROM hvac_services s WHERE s.unit_id = u.id GROUP BY kind) k), '{}') AS ultimos,
            (SELECT row_to_json(x) FROM (SELECT done_on::text AS data, co2_ppm, fungi_ufc, conforming FROM hvac_services s WHERE s.unit_id = u.id AND s.kind = 'analise_ar' ORDER BY done_on DESC, recorded_at DESC LIMIT 1) x) AS analise
       FROM hvac_units u WHERE u.active ORDER BY u.code LIMIT 1000`);
  const itens = rows.map((u: any) => {
    const rotinas = Object.entries(ROTINAS).map(([k, r]) => {
      const ult = u.ultimos[k] ?? null; const prox = ult ? somaDias(ult, r.dias(u.critical_area)) : null;
      return { id: k, nome: r.nome, ultima: ult, proxima: prox, situacao: !ult ? 'nunca' : prox! < h ? 'vencida' : prox! <= somaDias(h, 7) ? 'a_vencer' : 'em_dia' };
    });
    return { id: u.id, codigo: u.code, local: u.location, tipo: u.kind, capacidade_btu: u.capacity_btu, area_critica: u.critical_area, rotinas, ultima_analise: u.analise,
      pendente: rotinas.some((r) => r.situacao === 'vencida' || r.situacao === 'nunca') || u.analise?.conforming === false };
  });
  return { limites: { co2_ppm: LIMITE_CO2, fungos_ufc: LIMITE_FUNGOS }, resumo: { aparelhos: itens.length, pendentes: itens.filter((i) => i.pendente).length,
    rotinas_vencidas: itens.reduce((a, i) => a + i.rotinas.filter((r) => r.situacao === 'vencida' || r.situacao === 'nunca').length, 0),
    ar_nao_conforme: itens.filter((i) => i.ultima_analise?.conforming === false).length }, itens };
}
