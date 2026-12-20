/**
 * Extravasamento do contraste (ADR-257).
 *  - No exame com contraste (em atendimento ou realizado), a equipe registra o extravasamento: volume, local, gravidade
 *    e as medidas (compressa fria, elevação, avaliação médica, cirurgia plástica). O grave exige a avaliação médica.
 *    Um por exame, só inserção. O retorno da enfermagem vence em 24 h.
 *  - Retornos (telefone, presencial, WhatsApp): evolução melhora, estável ou piora; na piora, a resposta pede a avaliação médica.
 *  - Lista: pendentes de retorno e atrasados.
 *  - Na marcação de outro exame com contraste: aviso do extravasamento anterior.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const TIPO = `(CASE WHEN pr.exam_modality = 'ressonancia' THEN 'gadolinio' ELSE 'iodado' END)`;
export const MEDIDAS: Record<string, string> = {
  compressa_fria: 'Compressa fria', elevacao: 'Elevação do membro', avaliacao_medica: 'Avaliação médica', cirurgia_plastica: 'Cirurgia plástica',
};

export const registroSchema = z.object({
  volume_ml: z.number().min(1).max(300), local: z.string().trim().min(3).max(120), gravidade: z.enum(['leve', 'moderada', 'grave']),
  medidas: z.array(z.enum(['compressa_fria', 'elevacao', 'avaliacao_medica', 'cirurgia_plastica'])).min(1).max(4),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const retornoSchema = z.object({
  evolucao: z.enum(['melhora', 'estavel', 'piora']), canal: z.enum(['telefone', 'presencial', 'whatsapp']),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'todos']).default('pendentes') });

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof registroSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const { rows: [e] } = await db.query(
    `SELECT a.patient_id, a.status::text AS status, pp.requires_contrast, ${TIPO} AS tipo,
            (SELECT x.id FROM contrast_extravasations x WHERE x.appointment_id = a.id) AS existente
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id WHERE a.id = $1`, [appointmentId]);
  if (!e) throw notFound('Agendamento');
  if (!e.requires_contrast) throw new AppError(422, 'EXTRAVASAMENTO_SEM_CONTRASTE', 'Este exame não usa contraste');
  if (!['em_atendimento', 'realizado'].includes(e.status)) throw new AppError(422, 'EXTRAVASAMENTO_FORA_DO_EXAME', 'O extravasamento é registrado no exame (em atendimento ou realizado)');
  if (e.existente) throw new AppError(409, 'EXTRAVASAMENTO_JA_REGISTRADO', 'O extravasamento deste exame já foi registrado', { id: e.existente });
  const medidas = [...new Set(b.medidas)];
  if (b.gravidade === 'grave' && !medidas.includes('avaliacao_medica'))
    throw new AppError(422, 'EXTRAVASAMENTO_GRAVE_SEM_AVALIACAO', 'Extravasamento grave exige a avaliação médica');
  const { rows: [x] } = await db.query(
    `INSERT INTO contrast_extravasations (tenant_id, appointment_id, patient_id, contrast, volume_ml, site, severity, measures, notes, follow_up_due, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + interval '24 hours', $10) RETURNING id, follow_up_due`,
    [ctx.tenantId, appointmentId, e.patient_id, e.tipo, b.volume_ml, b.local, b.gravidade, medidas, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_extravasation', entityId: x.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  return { id: x.id as string, agendamento_id: appointmentId, contraste: e.tipo, ...b, medidas, retorno_ate: x.follow_up_due };
}

export async function retorno(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retornoSchema>) {
  const { rows: [x] } = await db.query(`SELECT id FROM contrast_extravasations WHERE id = $1 FOR UPDATE`, [id]);
  if (!x) throw notFound('Extravasamento');
  const { rows: [f] } = await db.query(
    `INSERT INTO extravasation_followups (tenant_id, extravasation_id, outcome, channel, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.evolucao, b.canal, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'extravasation_followup', entityId: f.id, action: 'registro', diff: { extravasamento_id: id, ...b } });
  return { id: f.id as string, extravasamento_id: id, ...b,
    alerta: b.evolucao === 'piora' ? 'Piora do extravasamento: encaminhe à avaliação médica no mesmo dia.' : null };
}

export async function lista(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `SELECT x.*, a.protocol, a.start_at, p.name, p.medical_record, pr.name AS exame,
            coalesce((SELECT jsonb_agg(jsonb_build_object('evolucao', f.outcome, 'canal', f.channel, 'observacao', f.notes, 'por', f.recorded_by, 'em', f.recorded_at)
                      ORDER BY f.recorded_at) FROM extravasation_followups f WHERE f.extravasation_id = x.id), '[]') AS retornos
       FROM contrast_extravasations x JOIN appointments a ON a.id = x.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN patients p ON p.id = x.patient_id
      WHERE $1 = 'todos' OR NOT EXISTS (SELECT 1 FROM extravasation_followups f WHERE f.extravasation_id = x.id)
      ORDER BY x.follow_up_due LIMIT 300`, [q.situacao]);
  const agora = Date.now();
  const itens = rows.map((r: any) => {
    const pendente = r.retornos.length === 0;
    return { id: r.id, agendamento_id: r.appointment_id, protocolo: r.protocol, exame: r.exame, inicio: r.start_at, contraste: r.contrast,
      paciente: { nome: r.name, prontuario: r.medical_record }, volume_ml: Number(r.volume_ml), local: r.site, gravidade: r.severity,
      medidas: r.measures, observacao: r.notes, registrado: { em: r.recorded_at, por: r.recorded_by }, retorno_ate: r.follow_up_due,
      retornos: r.retornos, pendente, atrasado: pendente && new Date(r.follow_up_due).getTime() < agora };
  });
  return { resumo: { total: itens.length, pendentes: itens.filter((i) => i.pendente).length, atrasados: itens.filter((i) => i.atrasado).length }, itens };
}

/** Na marcação (depois do INSERT): aviso do extravasamento anterior, no exame com contraste. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; preparoId: string | null }) {
  if (!a.preparoId) return null;
  const { rows: [r] } = await db.query(
    `SELECT x.severity, (x.recorded_at AT TIME ZONE $3)::date::text AS dia FROM preparos pp
       JOIN contrast_extravasations x ON x.patient_id = $1 AND x.appointment_id <> $2
      WHERE pp.id = $4 AND pp.requires_contrast ORDER BY x.recorded_at DESC LIMIT 1`, [a.patientId, a.appointmentId, ctx.timezone, a.preparoId]);
  if (!r) return null;
  return `Extravasamento de contraste em ${r.dia.split('-').reverse().join('/')} (${r.severity}): escolha bem o acesso venoso e acompanhe a injeção.`;
}
