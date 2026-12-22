/**
 * Acompanhante na sala de ressonância (ADR-297).
 *  - Quem entra na sala do magneto com o paciente (zona IV) responde à triagem de segurança: marcapasso ou
 *    neuroestimulador, implante metálico, fragmento metálico no corpo, gestação; e confirma que retirou objetos
 *    metálicos, cartões e eletrônicos (sem isso → 422 RETIRE_OBJETOS, nada é gravado).
 *  - Qualquer risco → impedido de entrar (fica fora da sala); sem risco → liberado. Só inserção; vários acompanhantes
 *    por exame (uma triagem nova para cada pessoa).
 *  - Só no exame de ressonância (422 NAO_E_RESSONANCIA) marcado ou em atendimento.
 *  - Painel do dia: os exames de ressonância com os acompanhantes triados e o resultado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const triagemSchema = z.object({ nome: z.string().trim().min(3).max(120), parentesco: z.string().trim().min(2).max(40).optional(),
  marcapasso: z.boolean(), implante: z.boolean(), fragmento_metalico: z.boolean(), gestacao: z.boolean(), retirou_objetos: z.boolean() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

const RISCOS: [keyof z.infer<typeof triagemSchema>, string][] = [['marcapasso', 'marcapasso ou neuroestimulador'], ['implante', 'implante metálico'],
  ['fragmento_metalico', 'fragmento metálico'], ['gestacao', 'gestação']];

export async function triar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof triagemSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.status::text AS status, pr.exam_modality AS modalidade FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.modalidade !== 'ressonancia') throw new AppError(422, 'NAO_E_RESSONANCIA', 'A triagem do acompanhante é da ressonância');
  if (!['agendado', 'confirmado', 'em_atendimento'].includes(a.status)) throw new AppError(409, 'AGENDAMENTO_INVALIDO', `Agendamento ${a.status}`);
  if (!b.retirou_objetos) throw new AppError(422, 'RETIRE_OBJETOS', 'O acompanhante precisa retirar objetos metálicos, cartões e eletrônicos antes da triagem');
  const riscos = RISCOS.filter(([k]) => b[k]).map(([, n]) => n);
  const resultado = riscos.length ? 'impedido' : 'liberado';
  const { rows: [t] } = await db.query(
    `INSERT INTO mri_companion_screenings (tenant_id, appointment_id, name, relationship, pacemaker, implant, metal_fragments, pregnancy, objects_removed, result, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`,
    [ctx.tenantId, appointmentId, b.nome, b.parentesco ?? null, b.marcapasso, b.implante, b.fragmento_metalico, b.gestacao, resultado, ator(ctx)]);
  await audit(db, ctx, { entity: 'mri_companion_screening', entityId: t.id, action: 'triagem', diff: { agendamento: appointmentId, resultado, riscos } });
  return { id: t.id as string, agendamento_id: appointmentId, nome: b.nome, resultado, riscos };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.name, 'parentesco', s.relationship, 'resultado', s.result, 'marcapasso', s.pacemaker,
              'implante', s.implant, 'fragmento_metalico', s.metal_fragments, 'gestacao', s.pregnancy, 'em', s.recorded_at, 'por', s.recorded_by) ORDER BY s.recorded_at)
              FROM mri_companion_screenings s WHERE s.appointment_id = a.id), '[]') AS acomp
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = 'ressonancia' JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado') AND (a.start_at AT TIME ZONE $1)::date = $2::date ORDER BY a.start_at LIMIT 300`, [ctx.timezone, dia]);
  const itens = rows.map((r: any) => ({ id: r.id, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    acompanhantes: r.acomp.map((s: any) => ({ ...s, riscos: RISCOS.filter(([k]) => s[k]).map(([, n]) => n) })) }));
  const todos = itens.flatMap((i) => i.acompanhantes);
  return { dia, resumo: { exames: itens.length, triados: todos.length, impedidos: todos.filter((s: any) => s.resultado === 'impedido').length }, itens };
}
