/**
 * Nota técnica do exame para o laudo (ADR-666).
 *  - O técnico/estagiário anexa a um exame realizado uma ocorrência da aquisição: limitação técnica, incidência extra,
 *    contraste (agente e volume), intercorrência ou outro. Acompanha o exame e aparece ao radiologista no laudo.
 *  - Registro imutável e auditado; não substitui "exame interrompido" (ADR-270), que cancela/remarca.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS = {
  limitacao_tecnica: 'Limitação técnica', incidencia_extra: 'Incidência extra',
  contraste: 'Contraste', intercorrencia: 'Intercorrência', outro: 'Outro',
} as const;

export const notaSchema = z.object({
  categoria: z.enum(Object.keys(CATEGORIAS) as [keyof typeof CATEGORIAS, ...(keyof typeof CATEGORIAS)[]]),
  nota: z.string().trim().min(3).max(1000),
  contraste: z.string().trim().min(1).max(80).optional(),
  contraste_volume_ml: z.number().positive().max(1000).optional(),
}).strict();

const view = (n: any) => ({
  id: n.id as string, categoria: n.category as string, categoria_nome: CATEGORIAS[n.category as keyof typeof CATEGORIAS],
  nota: n.note as string, contraste: n.contrast_agent as string | null, contraste_volume_ml: n.contrast_volume_ml != null ? Number(n.contrast_volume_ml) : null,
  por: n.created_by as string, em: n.created_at as Date,
});

export async function listar(db: Db, appointmentId: string) {
  const { rows } = await db.query(`SELECT * FROM exam_technical_notes WHERE appointment_id = $1 ORDER BY created_at`, [appointmentId]);
  return rows.map(view);
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof notaSchema>) {
  const { rows: [a] } = await db.query(`SELECT id, patient_id, status FROM appointments WHERE id = $1`, [appointmentId]);
  if (!a) throw notFound('Exame');
  if (a.status !== 'realizado') throw new AppError(422, 'EXAME_NAO_REALIZADO', 'A nota técnica é de um exame já realizado');
  const { rows: [n] } = await db.query(
    `INSERT INTO exam_technical_notes (tenant_id, appointment_id, patient_id, category, note, contrast_agent, contrast_volume_ml, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, appointmentId, a.patient_id, b.categoria, b.nota, b.contraste ?? null, b.contraste_volume_ml ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_technical_note', entityId: n.id, action: 'registro', diff: { exame: appointmentId, categoria: b.categoria } });
  return view(n);
}
