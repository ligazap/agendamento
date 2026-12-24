/**
 * Utilidades: energia, água e gás (ADR-506 a ADR-508; resumo em ADR-512).
 *  - medidores de energia, água e gás (admin); leitura acumulada sempre depois da anterior e nunca menor
 *    (salvo troca de medidor); consumo do intervalo e por dia; média diária dos 90 dias anteriores (mínimo 3 leituras) e
 *    desvio acima de 30%, com justificativa; meta mensal opcional contra o consumo do mês.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const codigoSchema = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9-]{2,16}$/, 'código de 2 a 16 letras, números ou hífen'));
async function hojeDe(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  return r.hoje as string;
}

// ------------------------------------------------------------------ utilidades: medidores (ADR-506)
export const UNIDADE = { energia: 'kWh', agua: 'm³', gas: 'm³' } as const;
export const medidorSchema = z.object({ codigo: codigoSchema, tipo: z.enum(['energia', 'agua', 'gas']), local: texto(2, 80),
  meta_mensal: z.number().positive().max(1e9).optional() }).strict();
export async function cadastrarMedidor(db: Db, ctx: Ctx, b: z.infer<typeof medidorSchema>) {
  const { rows: [ja] } = await db.query(`SELECT 1 FROM utility_meters WHERE code = $1`, [b.codigo]);
  if (ja) throw new AppError(409, 'MEDIDOR_EXISTENTE', `Já existe o medidor ${b.codigo}`);
  const { rows: [r] } = await db.query(`INSERT INTO utility_meters (tenant_id, code, kind, location, monthly_target, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.codigo, b.tipo, b.local, b.meta_mensal ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'utility_meter', entityId: r.id, action: 'cadastrar_medidor', diff: b });
  return { id: r.id as string };
}
export const metaSchema = z.object({ meta_mensal: z.number().positive().max(1e9).nullable() }).strict();
export async function definirMeta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof metaSchema>) {
  const { rows: [m] } = await db.query(`SELECT monthly_target::float AS meta FROM utility_meters WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw new AppError(404, 'MEDIDOR_NAO_ENCONTRADO', 'Medidor não encontrado');
  await db.query(`UPDATE utility_meters SET monthly_target = $2 WHERE id = $1`, [id, b.meta_mensal]);
  await audit(db, ctx, { entity: 'utility_meter', entityId: id, action: 'definir_meta', diff: { antes: m.meta, depois: b.meta_mensal } });
  return { ok: true };
}

// ------------------------------------------------------------------ utilidades: leitura e consumo (ADR-507)
export const LIMITE_DESVIO = 1.3;
export const MIN_LEITURAS_MEDIA = 3;
export const leituraSchema = z.object({ data: data, valor: z.number().min(0).max(1e11), troca_medidor: z.boolean().default(false) }).strict();
export async function registrarLeitura(db: Db, ctx: Ctx, id: string, b: z.infer<typeof leituraSchema>) {
  const { rows: [m] } = await db.query(`SELECT id, code, kind, active FROM utility_meters WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw new AppError(404, 'MEDIDOR_NAO_ENCONTRADO', 'Medidor não encontrado');
  if (!m.active) throw new AppError(409, 'MEDIDOR_INATIVO', 'Medidor desativado');
  const hoje = await hojeDe(db, ctx);
  if (b.data > hoje) throw new AppError(400, 'DATA_FUTURA', 'A leitura é registrada depois de feita');
  const { rows: [ant] } = await db.query(`SELECT read_on::text AS dia, value::float AS valor FROM utility_readings WHERE meter_id = $1 ORDER BY read_on DESC LIMIT 1`, [id]);
  if (ant && b.data <= ant.dia) throw new AppError(409, 'LEITURA_FORA_DE_ORDEM', `A última leitura é de ${ant.dia.split('-').reverse().join('/')}: registre só leituras posteriores`);
  if (ant && !b.troca_medidor && b.valor < ant.valor)
    throw new AppError(409, 'LEITURA_MENOR', `O valor (${b.valor}) é menor que a leitura anterior (${ant.valor}). Se o medidor foi trocado, marque a troca`);
  let consumo: number | null = null, diario: number | null = null, media: number | null = null, desvio = false;
  if (ant && !b.troca_medidor) {
    const { rows: [d] } = await db.query(`SELECT ($1::date - $2::date)::int AS dias`, [b.data, ant.dia]);
    consumo = Math.round((b.valor - ant.valor) * 1000) / 1000;
    diario = Math.round((consumo / d.dias) * 1000) / 1000;
    const { rows: [base] } = await db.query(
      `SELECT count(*)::int AS n, avg(daily)::float AS media FROM utility_readings WHERE meter_id = $1 AND daily IS NOT NULL AND read_on >= $2::date - 90`, [id, b.data]);
    if (base.n >= MIN_LEITURAS_MEDIA) {
      media = Math.round(base.media * 1000) / 1000;
      desvio = diario > media * LIMITE_DESVIO;
    }
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO utility_readings (tenant_id, meter_id, read_on, value, meter_reset, consumption, daily, baseline, deviation, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, b.data, b.valor, b.troca_medidor, consumo, diario, media, desvio, nome(ctx)]);
  await audit(db, ctx, { entity: 'utility_meter', entityId: id, action: 'registrar_leitura', diff: { data: b.data, valor: b.valor, consumo, desvio, troca: b.troca_medidor } });
  return { id: r.id as string, consumo, por_dia: diario, media_diaria: media, desvio,
    acima_pct: desvio && media ? Math.round((diario! / media - 1) * 100) : null };
}

// ------------------------------------------------------------------ utilidades: desvio, justificativa e meta (ADR-508)
export const justificativaSchema = z.object({ justificativa: texto(5, 300) }).strict();
export async function justificar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof justificativaSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE utility_readings SET justification = $2, justified_by = $3, justified_at = now() WHERE id = $1 AND deviation AND justification IS NULL RETURNING meter_id`,
    [id, b.justificativa, nome(ctx)]);
  if (!r) throw new AppError(409, 'SEM_DESVIO_PENDENTE', 'Leitura sem desvio ou já justificada');
  await audit(db, ctx, { entity: 'utility_meter', entityId: r.meter_id, action: 'justificar_desvio', reason: b.justificativa });
  return { ok: true };
}
export async function utilidades(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: medidores } = await db.query(
    `SELECT m.id, m.code AS codigo, m.kind AS tipo, m.location AS local, m.monthly_target::float AS meta_mensal,
            u.read_on::text AS ultima_leitura, u.value::float AS ultimo_valor, u.daily::float AS por_dia, u.baseline::float AS media_diaria,
            ($1::date - u.read_on) AS dias_sem_leitura,
            coalesce((SELECT sum(consumption) FROM utility_readings x WHERE x.meter_id = m.id AND date_trunc('month', x.read_on) = date_trunc('month', $1::date)), 0)::float AS consumo_mes,
            coalesce((SELECT json_agg(json_build_object('id', x.id, 'data', x.read_on::text, 'por_dia', x.daily::float, 'media', x.baseline::float) ORDER BY x.read_on)
               FROM utility_readings x WHERE x.meter_id = m.id AND x.deviation AND x.justification IS NULL), '[]') AS desvios
       FROM utility_meters m
       LEFT JOIN LATERAL (SELECT * FROM utility_readings r WHERE r.meter_id = m.id ORDER BY r.read_on DESC LIMIT 1) u ON true
      WHERE m.active ORDER BY m.kind, m.code`, [hoje]);
  return { medidores: medidores.map((m) => ({ ...m, unidade: UNIDADE[m.tipo as keyof typeof UNIDADE],
    meta_estourada: m.meta_mensal != null && m.consumo_mes > m.meta_mensal })) };
}
export async function historicoMedidor(db: Db, id: string) {
  const { rows: leituras } = await db.query(
    `SELECT id, read_on::text AS data, value::float AS valor, meter_reset AS troca, consumption::float AS consumo, daily::float AS por_dia,
            baseline::float AS media, deviation AS desvio, justification AS justificativa, recorded_by AS por
       FROM utility_readings WHERE meter_id = $1 ORDER BY read_on DESC LIMIT 24`, [id]);
  return { leituras };
}

// ------------------------------------------------------------------ resumo e contador (ADR-512)
export const DIAS_SEM_LEITURA = 35;
export async function resumo(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM utility_meters WHERE active) AS medidores,
            (SELECT count(*)::int FROM utility_readings WHERE deviation AND justification IS NULL) AS desvios_pendentes,
            (SELECT count(*)::int FROM utility_meters m WHERE m.active AND NOT EXISTS (SELECT 1 FROM utility_readings r WHERE r.meter_id = m.id AND r.read_on > $1::date - $2::int)) AS medidores_sem_leitura`,
    [hoje, DIAS_SEM_LEITURA]);
  return { ...r, atencao: r.desvios_pendentes + r.medidores_sem_leitura };
}
