/**
 * Dose pediátrica em medicina nuclear (ADR-310).
 *  - Cálculo pelo cartão de dosagem pediátrica da EANM: atividade = atividade de base × múltiplo da classe (A, B ou C)
 *    na faixa de peso (3 a 68 kg; abaixo de 3 kg usa 3 kg), nunca abaixo da atividade mínima do radiofármaco. Acima de
 *    68 kg vale a dose de adulto (422 USE_DOSE_ADULTO). A tabela segue o cartão de 2016 e deve ser revista pelo médico
 *    nuclear do serviço.
 *  - A prescrição registra o paciente (menor de 18 anos), o peso, a calculada e a prescrita; mais de 10% de diferença
 *    exige a justificativa (o banco confere). Só inserção.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const PESOS = [3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 56, 60, 64, 68];
export const MULTIPLOS: Record<'A' | 'B' | 'C', number[]> = {
  A: [1, 1.12, 1.47, 1.71, 1.88, 2.06, 2.21, 2.35, 2.53, 2.71, 2.88, 3.06, 3.18, 3.35, 3.47, 3.65, 3.77, 3.88, 4.00, 4.18, 4.29, 4.41, 4.53, 4.65, 4.77, 4.88, 5.00, 5.24, 5.47, 5.65],
  B: [1, 1.14, 1.71, 2.14, 2.71, 3.14, 3.57, 4.00, 4.43, 4.86, 5.29, 5.71, 6.14, 6.43, 6.86, 7.29, 7.72, 8.00, 8.43, 8.86, 9.14, 9.57, 10.00, 10.29, 10.71, 11.29, 12.00, 12.71, 13.43, 14.00],
  C: [1, 1.33, 2.00, 3.00, 3.67, 4.67, 5.67, 6.33, 7.33, 8.33, 9.33, 10.00, 11.00, 12.00, 13.00, 14.00, 15.00, 16.00, 17.00, 17.67, 18.67, 19.67, 20.67, 21.33, 22.33, 23.33, 24.67, 26.00, 27.33, 28.67] };
export const AGENTES: Record<string, { nome: string; classe: 'A' | 'B' | 'C'; base: number; minimo: number }> = {
  fdg: { nome: 'F-18 FDG (PET corpo inteiro)', classe: 'B', base: 14, minimo: 26 },
  mdp: { nome: 'Tc-99m MDP (cintilografia óssea)', classe: 'B', base: 35, minimo: 40 },
  dmsa: { nome: 'Tc-99m DMSA', classe: 'B', base: 6.8, minimo: 18.5 },
  mag3: { nome: 'Tc-99m MAG3', classe: 'A', base: 11.9, minimo: 15 },
  maa: { nome: 'Tc-99m MAA', classe: 'B', base: 5.6, minimo: 10 },
  pertecnetato: { nome: 'Tc-99m pertecnetato (tireoide)', classe: 'B', base: 5.6, minimo: 10 },
  mibg_i123: { nome: 'I-123 MIBG', classe: 'B', base: 28, minimo: 37 },
  dotatate_ga68: { nome: 'Ga-68 DOTA-peptídeo', classe: 'B', base: 12.8, minimo: 14 } };
const agente = z.enum(['fdg', 'mdp', 'dmsa', 'mag3', 'maa', 'pertecnetato', 'mibg_i123', 'dotatate_ga68']);

export const calculoSchema = z.object({ agente, peso_kg: z.coerce.number().min(1).max(200) }).strict();
export const prescricaoSchema = z.object({ paciente_id: z.string().uuid(), agente, peso_kg: z.number().min(1).max(200), prescrita_mbq: z.number().positive().max(1e4),
  justificativa: z.string().trim().min(3).max(300).optional() }).strict();

export function calcular(q: z.infer<typeof calculoSchema>) {
  if (q.peso_kg > 68) throw new AppError(422, 'USE_DOSE_ADULTO', 'Acima de 68 kg vale a dose de adulto');
  const a = AGENTES[q.agente];
  const i = PESOS.reduce((k, p, j) => (Math.max(3, q.peso_kg) >= p ? j : k), 0);
  const bruto = Math.round(a.base * MULTIPLOS[a.classe][i] * 10) / 10;
  const mbq = Math.max(bruto, a.minimo);
  return { agente: q.agente, agente_nome: a.nome, classe: a.classe, base_mbq: a.base, peso_kg: q.peso_kg, faixa_kg: PESOS[i], multiplo: MULTIPLOS[a.classe][i],
    calculada_mbq: mbq, minimo_aplicado: mbq > bruto, minimo_mbq: a.minimo };
}

export async function prescrever(db: Db, ctx: Ctx, b: z.infer<typeof prescricaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date::text AS nasc FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  if (!p.nasc) throw new AppError(422, 'SEM_NASCIMENTO', 'Cadastre a data de nascimento do paciente');
  const [y, m, d] = p.nasc.split('-').map(Number); const [hy, hm, hd] = hoje.split('-').map(Number);
  const idade = hy - y - (hm < m || (hm === m && hd < d) ? 1 : 0);
  if (idade >= 18) throw new AppError(422, 'NAO_PEDIATRICO', `Paciente com ${idade} anos: use a dose de adulto`);
  const c = calcular({ agente: b.agente, peso_kg: b.peso_kg });
  const dif = Math.abs(b.prescrita_mbq - c.calculada_mbq) / c.calculada_mbq;
  if (dif > 0.1 && !b.justificativa) throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA', `Prescrita ${b.prescrita_mbq.toLocaleString('pt-BR')} MBq difere mais de 10% da calculada (${c.calculada_mbq.toLocaleString('pt-BR')} MBq): justifique`);
  const { rows: [r] } = await db.query(
    `INSERT INTO pediatric_dose_prescriptions (tenant_id, patient_id, agent, weight_kg, calculated_mbq, prescribed_mbq, justification, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.agente, b.peso_kg, c.calculada_mbq, b.prescrita_mbq, dif > 0.1 ? b.justificativa : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'pediatric_dose_prescription', entityId: r.id, action: 'prescricao', reason: dif > 0.1 ? b.justificativa : undefined, diff: { ...b, calculada_mbq: c.calculada_mbq } });
  return { id: r.id as string, ...b, idade, calculo: c, diferenca_pct: Math.round(dif * 1000) / 10 };
}

export async function listar(db: Db) {
  const { rows } = await db.query(
    `SELECT d.*, p.name AS paciente FROM pediatric_dose_prescriptions d JOIN patients p ON p.id = d.patient_id ORDER BY d.recorded_at DESC LIMIT 200`);
  return { agentes: Object.entries(AGENTES).map(([id, a]) => ({ id, ...a })),
    itens: rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, agente: r.agent, agente_nome: AGENTES[r.agent].nome, peso_kg: Number(r.weight_kg),
      calculada_mbq: Number(r.calculated_mbq), prescrita_mbq: Number(r.prescribed_mbq), justificativa: r.justification, em: r.recorded_at, por: r.recorded_by })) };
}
