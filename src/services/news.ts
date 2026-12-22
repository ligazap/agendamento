/**
 * Escore de alerta precoce NEWS2 (ADR-325), escala 1 de SpO2.
 *  - A equipe registra FR, SpO2, oxigênio suplementar, temperatura, PAS, FC e consciência (A ou C/V/P/U). O serviço
 *    calcula os pontos de cada parâmetro e o total, o risco e a próxima aferição:
 *      0 → 12 h; 1–4 → 4 h (baixo); um parâmetro com 3 → 1 h (baixo-médio, avaliação médica); 5–6 → 1 h (médio,
 *      avaliação urgente); ≥ 7 → 15 min (alto, avaliação de emergência / time de resposta rápida).
 *    Só inserção; o banco confere o risco alto e o prazo.
 *  - Painel: o último escore de cada paciente em 24 horas, as aferições atrasadas e os de risco médio ou alto.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const RESPOSTA: Record<string, { nome: string; minutos: number; conduta: string }> = {
  baixo: { nome: 'baixo', minutos: 240, conduta: 'Monitorização a cada 4 horas; enfermeiro avalia' },
  baixo_medio: { nome: 'baixo-médio', minutos: 60, conduta: 'Parâmetro isolado com 3 pontos: avaliação médica' },
  medio: { nome: 'médio', minutos: 60, conduta: 'Avaliação médica urgente; monitorização de hora em hora' },
  alto: { nome: 'alto', minutos: 15, conduta: 'Avaliação de emergência: acione o time de resposta rápida (código amarelo)' },
};

export const afericaoSchema = z.object({ paciente_id: z.string().uuid(), fr: z.number().int().min(0).max(80), spo2: z.number().int().min(50).max(100), oxigenio: z.boolean(),
  temperatura: z.number().min(25).max(45), pas: z.number().int().min(30).max(300), fc: z.number().int().min(10).max(250), consciencia: z.enum(['A', 'C', 'V', 'P', 'U']) }).strict();

export function pontuar(b: Omit<z.infer<typeof afericaoSchema>, 'paciente_id'>) {
  const p = {
    fr: b.fr <= 8 ? 3 : b.fr <= 11 ? 1 : b.fr <= 20 ? 0 : b.fr <= 24 ? 2 : 3,
    spo2: b.spo2 <= 91 ? 3 : b.spo2 <= 93 ? 2 : b.spo2 <= 95 ? 1 : 0,
    oxigenio: b.oxigenio ? 2 : 0,
    temperatura: b.temperatura <= 35 ? 3 : b.temperatura <= 36 ? 1 : b.temperatura <= 38 ? 0 : b.temperatura <= 39 ? 1 : 2,
    pas: b.pas <= 90 ? 3 : b.pas <= 100 ? 2 : b.pas <= 110 ? 1 : b.pas <= 219 ? 0 : 3,
    fc: b.fc <= 40 ? 3 : b.fc <= 50 ? 1 : b.fc <= 90 ? 0 : b.fc <= 110 ? 1 : b.fc <= 130 ? 2 : 3,
    consciencia: b.consciencia === 'A' ? 0 : 3,
  };
  const total = Object.values(p).reduce((s, x) => s + x, 0);
  const risco = total >= 7 ? 'alto' : total >= 5 ? 'medio' : Object.values(p).includes(3) ? 'baixo_medio' : 'baixo';
  const minutos = total === 0 ? 720 : RESPOSTA[risco].minutos;
  return { pontos: p, total, risco, minutos };
}

export async function aferir(db: Db, ctx: Ctx, b: z.infer<typeof afericaoSchema>) {
  const { rows: [pac] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!pac) throw notFound('Paciente');
  const { paciente_id, ...v } = b;
  const s = pontuar(v);
  const { rows: [r] } = await db.query(
    `INSERT INTO news_scores (tenant_id, patient_id, resp_rate, spo2, on_oxygen, temperature, systolic_bp, heart_rate, consciousness, score, risk, next_due_at, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + make_interval(mins => $12), $13) RETURNING id, next_due_at`,
    [ctx.tenantId, paciente_id, v.fr, v.spo2, v.oxigenio, v.temperatura, v.pas, v.fc, v.consciencia, s.total, s.risco, s.minutos, ator(ctx)]);
  await audit(db, ctx, { entity: 'news_score', entityId: r.id, action: `risco_${s.risco}`, diff: { ...b, escore: s.total } });
  return { id: r.id as string, paciente_id, escore: s.total, pontos: s.pontos, risco: s.risco, risco_nome: RESPOSTA[s.risco].nome, conduta: total0(s.total) ?? RESPOSTA[s.risco].conduta,
    proxima_afericao: r.next_due_at };
}
const total0 = (t: number) => (t === 0 ? 'Monitorização a cada 12 horas' : null);

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (n.patient_id) n.*, p.name AS paciente, n.next_due_at < now() AS atrasada
       FROM news_scores n JOIN patients p ON p.id = n.patient_id WHERE n.recorded_at >= now() - interval '24 hours'
      ORDER BY n.patient_id, n.recorded_at DESC LIMIT 300`);
  const ordem = { alto: 0, medio: 1, baixo_medio: 2, baixo: 3 } as Record<string, number>;
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, escore: r.score, risco: r.risk, risco_nome: RESPOSTA[r.risk].nome,
    conduta: total0(r.score) ?? RESPOSTA[r.risk].conduta, em: r.recorded_at, proxima_afericao: r.next_due_at, atrasada: r.atrasada,
    sinais: { fr: r.resp_rate, spo2: r.spo2, oxigenio: r.on_oxygen, temperatura: Number(r.temperature), pas: r.systolic_bp, fc: r.heart_rate, consciencia: r.consciousness } }))
    .sort((a, b) => ordem[a.risco] - ordem[b.risco] || Number(b.atrasada) - Number(a.atrasada));
  return { resumo: { pacientes: itens.length, alto: itens.filter((i) => i.risco === 'alto').length, medio: itens.filter((i) => i.risco === 'medio').length,
    atrasadas: itens.filter((i) => i.atrasada).length }, itens };
}
