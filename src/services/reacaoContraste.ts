/**
 * Reação ao contraste no exame (ADR-288).
 *  - A equipe registra a reação do exame em atendimento ou realizado: contraste (iodado, gadolínio, outro),
 *    gravidade (leve, moderada, grave), sintomas, tratamento (obrigatório na moderada e na grave), desfecho (alta,
 *    observação prolongada, transferência) e o médico. Uma por exame; só inserção.
 *  - A reação vira alergia a contraste ativa no prontuário (se ainda não houver): a próxima marcação com contraste
 *    cai na regra da alergia (ADR-228) e pede a pré-medicação.
 *  - Painel do período: reações por gravidade e contraste, a taxa por mil exames com contraste (a baixa do contraste
 *    no exame realizado) e a lista.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CONTRASTES: Record<string, string> = { iodado: 'Contraste iodado', gadolinio: 'Gadolínio', outro: 'Outro contraste' };
export const DESFECHOS: Record<string, string> = { alta: 'Alta', observacao_prolongada: 'Observação prolongada', transferencia: 'Transferência' };

export const reacaoSchema = z.object({
  contraste: z.enum(['iodado', 'gadolinio', 'outro']), gravidade: z.enum(['leve', 'moderada', 'grave']),
  sintomas: z.string().trim().min(5).max(300), tratamento: z.string().trim().min(3).max(300).optional(),
  desfecho: z.enum(['alta', 'observacao_prolongada', 'transferencia']), medico: z.string().trim().min(3).max(120),
}).strict().refine((b) => b.gravidade === 'leve' || !!b.tratamento, { message: 'moderada ou grave: informe o tratamento', path: ['tratamento'] });
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(730).default(90) }).strict();

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof reacaoSchema>) {
  const { rows: [a] } = await db.query(`SELECT status::text AS status, patient_id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (!['em_atendimento', 'realizado'].includes(a.status)) throw new AppError(422, 'EXAME_NAO_ATENDIDO', `Agendamento ${a.status}: a reação é do exame em atendimento ou realizado`);
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_reactions WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'REACAO_JA_REGISTRADA', 'Este exame já tem a reação registrada', { id: dup.id });
  const substancia = CONTRASTES[b.contraste];
  const { rows: [ja] } = await db.query(
    `SELECT id FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' AND category = 'contraste' AND lower(substance) = lower($2)`, [a.patient_id, substancia]);
  let alergia = ja?.id as string | undefined;
  if (!alergia) {
    const { rows: [n] } = await db.query(
      `INSERT INTO patient_allergies (tenant_id, patient_id, substance, category, reaction, severity, recorded_by) VALUES ($1,$2,$3,'contraste',$4,$5,$6) RETURNING id`,
      [ctx.tenantId, a.patient_id, substancia, b.sintomas, b.gravidade, ator(ctx)]);
    alergia = n.id;
    await audit(db, ctx, { entity: 'patient_allergy', entityId: n.id, action: 'criacao', reason: 'reação ao contraste no exame', diff: { substancia, gravidade: b.gravidade } });
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO contrast_reactions (tenant_id, appointment_id, contrast, severity, symptoms, treatment, outcome, physician, allergy_id, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, appointmentId, b.contraste, b.gravidade, b.sintomas, b.tratamento ?? null, b.desfecho, b.medico, alergia, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_reaction', entityId: r.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: r.id as string, agendamento_id: appointmentId, ...b, alergia_id: alergia, alergia_criada: !ja };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT r.*, a.start_at, pr.name AS exame, p.name, p.medical_record FROM contrast_reactions r JOIN appointments a ON a.id = r.appointment_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id
      WHERE r.recorded_at >= now() - make_interval(days => $1::int) ORDER BY r.recorded_at DESC LIMIT 500`, [q.dias]);
  const { rows: [e] } = await db.query(
    `SELECT count(DISTINCT m.appointment_id)::int AS n FROM inventory_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
      WHERE i.category = 'contraste' AND m.type = 'baixa' AND m.appointment_id IS NOT NULL AND m.created_at >= now() - make_interval(days => $1::int)`, [q.dias]);
  const cont = (k: string, v: string) => rows.filter((r: any) => r[k] === v).length;
  return { dias: q.dias,
    resumo: { reacoes: rows.length, leves: cont('severity', 'leve'), moderadas: cont('severity', 'moderada'), graves: cont('severity', 'grave'),
      exames_com_contraste: e.n, por_mil: e.n ? Math.round((10000 * rows.length) / e.n) / 10 : null },
    por_contraste: Object.keys(CONTRASTES).map((c) => ({ contraste: c, nome: CONTRASTES[c], reacoes: cont('contrast', c) })).filter((x) => x.reacoes),
    itens: rows.map((r: any) => ({ id: r.id, agendamento_id: r.appointment_id, exame: r.exame, inicio: r.start_at, paciente: { nome: r.name, prontuario: r.medical_record },
      contraste: r.contrast, contraste_nome: CONTRASTES[r.contrast], gravidade: r.severity, sintomas: r.symptoms, tratamento: r.treatment,
      desfecho: r.outcome, desfecho_nome: DESFECHOS[r.outcome], medico: r.physician, em: r.recorded_at, por: r.recorded_by })) };
}
