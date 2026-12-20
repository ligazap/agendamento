/**
 * Controle de qualidade diário do equipamento (ADR-260).
 *  - O admin marca os equipamentos que pedem o teste diário (equipments.requires_daily_qc).
 *  - A equipe registra o teste do dia (aprovado ou reprovado; reprovado exige a observação). Vale o último teste do dia;
 *    depois do conserto, um novo teste aprovado libera. Só inserção.
 *  - Check-in de exame em equipamento marcado: 422 QC_PENDENTE sem teste no dia; 422 QC_REPROVADO com o último reprovado.
 *  - Reprovado no dia: a busca não oferece o equipamento nesse dia e a marcação recusa (409 EQUIPAMENTO_REPROVADO_QC).
 *  - Painel do dia: os equipamentos marcados, o último teste e os exames.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const exigeSchema = z.object({ exige_qc: z.boolean() }).strict();
export const testeSchema = z.object({
  resultado: z.enum(['aprovado', 'reprovado']), observacao: z.string().trim().min(3).max(500).optional(),
}).strict().refine((b) => b.resultado === 'aprovado' || !!b.observacao, { message: 'Reprovado exige a observação', path: ['observacao'] });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Último teste do equipamento `eq` na data `d`. */
const ULTIMO = (eq: string, d: string) => `(SELECT q.result FROM equipment_qc_tests q WHERE q.equipment_id = ${eq} AND q.test_date = ${d} ORDER BY q.recorded_at DESC LIMIT 1)`;

/** Condição da busca (filtroBusca): c.equipment_id, c.start_at, $4 fuso. */
export const CONDICAO_BUSCA = `(c.equipment_id IS NOT NULL AND ${ULTIMO('c.equipment_id', '(c.start_at AT TIME ZONE $4::text)::date')} = 'reprovado'
   AND EXISTS (SELECT 1 FROM equipments ex WHERE ex.id = c.equipment_id AND ex.requires_daily_qc))`;

export async function verificar(db: Db, ctx: Ctx, a: { equipmentId: string | null; start: Date }) {
  if (!a.equipmentId) return;
  const { rows: [r] } = await db.query(
    `SELECT e.name FROM equipments e WHERE e.id = $1 AND e.requires_daily_qc AND ${ULTIMO('e.id', '($2::timestamptz AT TIME ZONE $3::text)::date')} = 'reprovado'`,
    [a.equipmentId, a.start, ctx.timezone]);
  if (r) throw new AppError(409, 'EQUIPAMENTO_REPROVADO_QC', `${r.name} foi reprovado no controle de qualidade deste dia: escolha outro dia ou equipamento`);
}

export async function exigirNoCheckin(db: Db, tz: string, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT e.name, ${ULTIMO('e.id', '(now() AT TIME ZONE $2::text)::date')} AS ultimo
       FROM appointments a JOIN equipments e ON e.id = a.equipment_id AND e.requires_daily_qc WHERE a.id = $1`, [appointmentId, tz]);
  if (!r || r.ultimo === 'aprovado') return;
  if (!r.ultimo) throw new AppError(422, 'QC_PENDENTE', `${r.name}: registre o controle de qualidade de hoje antes do primeiro exame`);
  throw new AppError(422, 'QC_REPROVADO', `${r.name} foi reprovado no controle de qualidade de hoje: o exame só depois de um novo teste aprovado`);
}

export async function equipamentos(db: Db) {
  const { rows } = await db.query(
    `SELECT e.id, e.name, e.modality, e.requires_daily_qc, r.name AS sala FROM equipments e LEFT JOIN rooms r ON r.id = e.room_id WHERE e.active ORDER BY e.name LIMIT 200`);
  return { itens: rows.map((e: any) => ({ id: e.id, nome: e.name, modalidade: e.modality, sala: e.sala, exige_qc: e.requires_daily_qc })) };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exigeSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, name, requires_daily_qc FROM equipments WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Equipamento');
  if (e.requires_daily_qc !== b.exige_qc) {
    await db.query(`UPDATE equipments SET requires_daily_qc = $2 WHERE id = $1`, [id, b.exige_qc]);
    await audit(db, ctx, { entity: 'equipment', entityId: id, action: 'exige_qc', diff: { de: e.requires_daily_qc, para: b.exige_qc } });
  }
  return { id, nome: e.name, exige_qc: b.exige_qc };
}

export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof testeSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, name, requires_daily_qc FROM equipments WHERE id = $1`, [id]);
  if (!e) throw notFound('Equipamento');
  if (!e.requires_daily_qc) throw new AppError(422, 'QC_NAO_EXIGIDO', `${e.name} não está marcado para o controle de qualidade diário`);
  const { rows: [q] } = await db.query(
    `INSERT INTO equipment_qc_tests (tenant_id, equipment_id, test_date, result, notes, recorded_by)
     VALUES ($1,$2,(now() AT TIME ZONE $3::text)::date,$4,$5,$6) RETURNING id, test_date::text AS dia`,
    [ctx.tenantId, id, ctx.timezone, b.resultado, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'equipment_qc_test', entityId: q.id, action: 'registro', diff: { equipamento_id: id, ...b } });
  return { id: q.id as string, equipamento_id: id, data: q.dia as string, ...b };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT e.id, e.name, e.modality, r.name AS sala,
            (SELECT jsonb_build_object('resultado', t.result, 'observacao', t.notes, 'por', t.recorded_by, 'em', t.recorded_at)
               FROM equipment_qc_tests t WHERE t.equipment_id = e.id AND t.test_date = $1::date ORDER BY t.recorded_at DESC LIMIT 1) AS ultimo,
            (SELECT count(*) FROM equipment_qc_tests t WHERE t.equipment_id = e.id AND t.test_date = $1::date)::int AS testes,
            (SELECT count(*) FROM appointments a WHERE a.equipment_id = e.id AND (a.start_at AT TIME ZONE $2)::date = $1::date
                AND a.status IN ('agendado','confirmado','em_atendimento','realizado'))::int AS exames
       FROM equipments e LEFT JOIN rooms r ON r.id = e.room_id WHERE e.active AND e.requires_daily_qc ORDER BY e.name LIMIT 200`, [dia, ctx.timezone]);
  const itens = rows.map((e: any) => ({ id: e.id, nome: e.name, modalidade: e.modality, sala: e.sala, ultimo: e.ultimo, testes: e.testes, exames: e.exames }));
  return { data: dia, resumo: { equipamentos: itens.length, sem_teste: itens.filter((i) => !i.ultimo).length,
    reprovados: itens.filter((i) => i.ultimo?.resultado === 'reprovado').length }, itens };
}
