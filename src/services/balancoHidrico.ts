/**
 * Balanço hídrico (ADR-323).
 *  - A equipe lança entradas (oral, venosa, enteral, hemoderivado) e saídas (diurese, dreno, vômito, evacuação), em mL,
 *    com o horário da medida (não futuro, até 48 horas antes). "Outra" serve aos dois. Só inserção.
 *  - Balanço do período de 24 horas que começa às 7h (plantão): entradas, saídas, o saldo e a diurese, com alertas
 *    (saldo acima de +1.500 mL ou abaixo de −1.500 mL; diurese abaixo de 400 mL no período fechado).
 *  - Painel: os pacientes com lançamentos no período e o saldo de cada um.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const ENTRADAS = { oral: 'Oral', venosa: 'Venosa', enteral: 'Enteral', hemoderivado: 'Hemoderivado', outra: 'Outra' };
export const SAIDAS = { diurese: 'Diurese', dreno: 'Dreno', vomito: 'Vômito', evacuacao: 'Evacuação', outra: 'Outra' };
export const LIMITE_SALDO = 1500;
export const DIURESE_MIN = 400;
export const INICIO_HORA = 7;

export const lancamentoSchema = z.object({ paciente_id: z.string().uuid(), tipo: z.enum(['entrada', 'saida']),
  categoria: z.enum(['oral', 'venosa', 'enteral', 'hemoderivado', 'diurese', 'dreno', 'vomito', 'evacuacao', 'outra']), volume_ml: z.number().int().min(1).max(5000),
  medido_em: z.string().datetime({ offset: true }).optional() }).strict();
export const periodoSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), paciente_id: z.string().uuid().optional() }).strict();

const hojeLocal = (ctx: Ctx) => { const d = new Date(); const h = Number(d.toLocaleString('en-US', { timeZone: ctx.timezone, hour: '2-digit', hour12: false }));
  const ymd = d.toLocaleDateString('sv-SE', { timeZone: ctx.timezone }); return h < INICIO_HORA ? new Date(new Date(`${ymd}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10) : ymd; };

export async function lancar(db: Db, ctx: Ctx, b: z.infer<typeof lancamentoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const ok = b.tipo === 'entrada' ? b.categoria in ENTRADAS : b.categoria in SAIDAS;
  if (!ok) throw new AppError(400, 'VALIDACAO', `Categoria ${b.categoria} não é de ${b.tipo}`);
  const em = b.medido_em ? new Date(b.medido_em) : new Date();
  if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário da medida não pode ser futuro');
  if (em.getTime() < Date.now() - 48 * 3600000) throw new AppError(422, 'LANCAMENTO_ANTIGO', 'Lançamento de mais de 48 horas: registre a observação no prontuário');
  const { rows: [r] } = await db.query(
    `INSERT INTO fluid_balance_entries (tenant_id, patient_id, direction, category, volume_ml, measured_at, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.tipo, b.categoria, b.volume_ml, em.toISOString(), ator(ctx)]);
  await audit(db, ctx, { entity: 'fluid_balance_entry', entityId: r.id, action: b.tipo, diff: b });
  return { id: r.id as string, ...b, medido_em: em.toISOString() };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const dia = q.data ?? hojeLocal(ctx);
  const { rows: [jan] } = await db.query(
    `SELECT (($1::date + make_interval(hours => $3)) AT TIME ZONE $2) AS ini, (($1::date + 1 + make_interval(hours => $3)) AT TIME ZONE $2) AS fim,
            (($1::date + 1 + make_interval(hours => $3)) AT TIME ZONE $2) <= now() AS fechado`, [dia, ctx.timezone, INICIO_HORA]);
  const { rows } = await db.query(
    `SELECT e.patient_id, p.name, e.direction, e.category, sum(e.volume_ml)::int AS ml, count(*)::int AS n
       FROM fluid_balance_entries e JOIN patients p ON p.id = e.patient_id
      WHERE e.measured_at >= $1 AND e.measured_at < $2 AND ($3::uuid IS NULL OR e.patient_id = $3) GROUP BY 1, 2, 3, 4 ORDER BY 2`, [jan.ini, jan.fim, q.paciente_id ?? null]);
  const por = new Map<string, any>();
  for (const r of rows) {
    const x = por.get(r.patient_id) ?? { paciente_id: r.patient_id, paciente: r.name, entradas: 0, saidas: 0, diurese: 0, detalhe: {} as Record<string, number> };
    if (r.direction === 'entrada') x.entradas += r.ml; else x.saidas += r.ml;
    if (r.category === 'diurese') x.diurese += r.ml;
    x.detalhe[`${r.direction}:${r.category}`] = r.ml;
    por.set(r.patient_id, x);
  }
  const itens = [...por.values()].map((x) => {
    const saldo = x.entradas - x.saidas;
    const alertas = [saldo > LIMITE_SALDO && `saldo positivo de ${saldo} mL`, saldo < -LIMITE_SALDO && `saldo negativo de ${saldo} mL`,
      jan.fechado && x.diurese < DIURESE_MIN && `diurese de ${x.diurese} mL no período (abaixo de ${DIURESE_MIN})`].filter(Boolean);
    return { ...x, saldo, alertas };
  });
  let lancamentos: any[] = [];
  if (q.paciente_id) {
    const { rows: l } = await db.query(`SELECT id, direction, category, volume_ml, measured_at, recorded_by FROM fluid_balance_entries WHERE patient_id = $1 AND measured_at >= $2 AND measured_at < $3
      ORDER BY measured_at`, [q.paciente_id, jan.ini, jan.fim]);
    lancamentos = l.map((e: any) => ({ id: e.id, tipo: e.direction, categoria: e.category, volume_ml: e.volume_ml, medido_em: e.measured_at, por: e.recorded_by }));
  }
  return { data: dia, inicio: jan.ini, fim: jan.fim, fechado: jan.fechado, entradas: ENTRADAS, saidas: SAIDAS, itens, lancamentos };
}
