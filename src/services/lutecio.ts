/**
 * Terapia com lutécio-177 (ADR-312).
 *  - A medicina nuclear registra cada ciclo de Lu-177 PSMA ou Lu-177 DOTATATE administrado: data (não futura),
 *    atividade (GBq) e os exames pré-ciclo colhidos nos 14 dias antes.
 *  - Critérios: plaquetas ≥ 75 mil, neutrófilos ≥ 1.500, hemoglobina ≥ 8 g/dL e filtração renal ≥ 30 (PSMA) ou
 *    ≥ 40 mL/min (DOTATATE); fora → 422 CRITERIO_NAO_ATENDIDO com os itens. Intervalo mínimo de 6 (PSMA) ou 8 semanas
 *    (DOTATATE) desde o ciclo anterior (422 INTERVALO_MINIMO); no máximo 6 (PSMA) ou 4 ciclos (DOTATATE)
 *    (422 CICLOS_ESGOTADOS). O banco confere os limites.
 *  - Só o último ciclo pode ser cancelado (registro errado), com o motivo na auditoria.
 *  - Painel: pacientes em tratamento com os ciclos feitos e a data a partir da qual o próximo é possível.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const AGENTES: Record<string, { nome: string; intervalo_dias: number; max_ciclos: number; tfg_min: number }> = {
  psma: { nome: 'Lu-177 PSMA', intervalo_dias: 42, max_ciclos: 6, tfg_min: 30 },
  dotatate: { nome: 'Lu-177 DOTATATE', intervalo_dias: 56, max_ciclos: 4, tfg_min: 40 } };
export const LABS = { plaquetas_mil: 75, neutrofilos_mil: 1.5, hemoglobina: 8 };

export const cicloSchema = z.object({ paciente_id: z.string().uuid(), agente: z.enum(['psma', 'dotatate']), data, atividade_gbq: z.number().min(1).max(10),
  plaquetas_mil: z.number().min(0).max(2000), neutrofilos_mil: z.number().min(0).max(100), hemoglobina: z.number().min(0).max(25), tfg: z.number().min(0).max(200),
  exames_em: data }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const mais = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const br = (n: number) => n.toLocaleString('pt-BR');

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof cicloSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'Registre o ciclo administrado: a data não pode ser futura');
  if (b.exames_em > b.data || b.exames_em < mais(b.data, -14)) throw new AppError(422, 'EXAMES_FORA_DO_PRAZO', 'Os exames pré-ciclo devem ser dos 14 dias antes da dose');
  const a = AGENTES[b.agente];
  const falhas: string[] = [];
  if (b.plaquetas_mil < LABS.plaquetas_mil) falhas.push(`plaquetas ${br(b.plaquetas_mil)} mil (mínimo ${LABS.plaquetas_mil} mil)`);
  if (b.neutrofilos_mil < LABS.neutrofilos_mil) falhas.push(`neutrófilos ${br(b.neutrofilos_mil * 1000)} (mínimo 1.500)`);
  if (b.hemoglobina < LABS.hemoglobina) falhas.push(`hemoglobina ${br(b.hemoglobina)} g/dL (mínimo ${LABS.hemoglobina})`);
  if (b.tfg < a.tfg_min) falhas.push(`filtração renal ${br(b.tfg)} mL/min (mínimo ${a.tfg_min})`);
  if (falhas.length) throw new AppError(422, 'CRITERIO_NAO_ATENDIDO', `Ciclo contraindicado: ${falhas.join('; ')}`, { falhas });
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('lu177:' || $1))`, [b.paciente_id]);
  const { rows: [u] } = await db.query(
    `SELECT count(*)::int AS n, max(administered_on)::text AS ultimo FROM lu177_cycles WHERE patient_id = $1 AND agent = $2 AND active`, [b.paciente_id, b.agente]);
  if (u.n >= a.max_ciclos) throw new AppError(422, 'CICLOS_ESGOTADOS', `${a.nome}: os ${a.max_ciclos} ciclos já foram feitos`);
  if (u.ultimo && b.data < mais(u.ultimo, a.intervalo_dias))
    throw new AppError(422, 'INTERVALO_MINIMO', `${a.nome}: o próximo ciclo só a partir de ${mais(u.ultimo, a.intervalo_dias).split('-').reverse().join('/')} (${a.intervalo_dias / 7} semanas)`);
  const { rows: [c] } = await db.query(
    `INSERT INTO lu177_cycles (tenant_id, patient_id, agent, cycle_no, administered_on, activity_gbq, platelets_k, neutrophils_k, hemoglobin, egfr, labs_on, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.agente, u.n + 1, b.data, b.atividade_gbq, b.plaquetas_mil, b.neutrofilos_mil, b.hemoglobina, b.tfg, b.exames_em, ator(ctx)]);
  await audit(db, ctx, { entity: 'lu177_cycle', entityId: c.id, action: 'registro', diff: { ...b, ciclo: u.n + 1 } });
  return { id: c.id as string, ...b, ciclo: u.n + 1, max_ciclos: a.max_ciclos, proximo_a_partir_de: u.n + 1 < a.max_ciclos ? mais(b.data, a.intervalo_dias) : null };
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, active, patient_id, agent, cycle_no FROM lu177_cycles WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Ciclo');
  if (!c.active) return { id, ativo: false, ja_cancelado: true };
  const { rows: [m] } = await db.query(`SELECT max(cycle_no) AS m FROM lu177_cycles WHERE patient_id = $1 AND agent = $2 AND active`, [c.patient_id, c.agent]);
  if (Number(m.m) !== c.cycle_no) throw new AppError(422, 'NAO_E_O_ULTIMO', 'Só o último ciclo pode ser cancelado');
  await db.query(`UPDATE lu177_cycles SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'lu177_cycle', entityId: id, action: 'cancelamento', reason: b.motivo });
  return { id, ativo: false };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT c.patient_id, c.agent, p.name AS paciente, count(*)::int AS ciclos, max(c.administered_on)::text AS ultimo,
            jsonb_agg(jsonb_build_object('id', c.id, 'ciclo', c.cycle_no, 'data', c.administered_on, 'gbq', c.activity_gbq, 'plaquetas', c.platelets_k, 'tfg', c.egfr) ORDER BY c.cycle_no) AS lista
       FROM lu177_cycles c JOIN patients p ON p.id = c.patient_id WHERE c.active
      GROUP BY c.patient_id, c.agent, p.name ORDER BY max(c.administered_on) DESC LIMIT 300`);
  const dia = hoje(ctx);
  const itens = rows.map((r: any) => {
    const a = AGENTES[r.agent];
    const prox = r.ciclos < a.max_ciclos ? mais(r.ultimo, a.intervalo_dias) : null;
    return { paciente_id: r.patient_id, paciente: r.paciente, agente: r.agent, agente_nome: a.nome, ciclos: r.ciclos, max_ciclos: a.max_ciclos, ultimo: r.ultimo,
      proximo_a_partir_de: prox, situacao: !prox ? 'concluido' : prox <= dia ? 'apto_por_intervalo' : 'em_intervalo',
      lista: (r.lista as any[]).map((x) => ({ ...x, gbq: Number(x.gbq), plaquetas: Number(x.plaquetas), tfg: Number(x.tfg) })) };
  });
  return { agentes: Object.entries(AGENTES).map(([id, a]) => ({ id, ...a })), laboratorio: LABS,
    resumo: { pacientes: itens.length, em_intervalo: itens.filter((i) => i.situacao === 'em_intervalo').length, concluidos: itens.filter((i) => i.situacao === 'concluido').length }, itens };
}
