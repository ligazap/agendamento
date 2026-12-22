/**
 * Densidade mamária e o aviso ao paciente (ADR-289).
 *  - Na mamografia realizada, a equipe registra a densidade (BI-RADS a, b, c, d); uma por exame; só inserção.
 *  - Mamas densas (c ou d) pedem o aviso ao paciente (a sensibilidade da mamografia é menor; discutir exame
 *    complementar com o médico): canal (portal, WhatsApp, impresso, presencial) e a observação; um por exame.
 *  - Painel do período: a distribuição das densidades, o percentual de densas e os avisos pendentes (com os dias desde o exame).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS: Record<string, string> = { a: 'A (adiposa)', b: 'B (fibroglandular esparsa)', c: 'C (heterogeneamente densa)', d: 'D (extremamente densa)' };
export const densa = (c: string) => c === 'c' || c === 'd';

export const densidadeSchema = z.object({ categoria: z.enum(['a', 'b', 'c', 'd']) }).strict();
export const avisoSchema = z.object({ canal: z.enum(['portal', 'whatsapp', 'impresso', 'presencial']), observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(730).default(90) }).strict();

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof densidadeSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.status::text AS status, pr.exam_modality AS modalidade FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.modalidade !== 'mamografia') throw new AppError(422, 'NAO_E_MAMOGRAFIA', 'A densidade é registrada na mamografia');
  if (a.status !== 'realizado') throw new AppError(422, 'EXAME_NAO_REALIZADO', `Agendamento ${a.status}: registre a densidade na mamografia realizada`);
  const { rows: [dup] } = await db.query(`SELECT id FROM breast_density_records WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'DENSIDADE_JA_REGISTRADA', 'Esta mamografia já tem a densidade', { id: dup.id });
  const { rows: [r] } = await db.query(`INSERT INTO breast_density_records (tenant_id, appointment_id, category, recorded_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, appointmentId, b.categoria, ator(ctx)]);
  await audit(db, ctx, { entity: 'breast_density_record', entityId: r.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: r.id as string, agendamento_id: appointmentId, ...b, densa: densa(b.categoria), aviso_pendente: densa(b.categoria) };
}

export async function avisar(db: Db, ctx: Ctx, recordId: string, b: z.infer<typeof avisoSchema>) {
  const { rows: [r] } = await db.query(`SELECT id, category FROM breast_density_records WHERE id = $1 FOR UPDATE`, [recordId]);
  if (!r) throw notFound('Densidade');
  if (!densa(r.category)) throw new AppError(422, 'AVISO_DISPENSADO', 'Mama não densa (a ou b): o aviso não se aplica');
  const { rows: [dup] } = await db.query(`SELECT id FROM breast_density_notices WHERE record_id = $1`, [recordId]);
  if (dup) throw new AppError(409, 'AVISO_JA_REGISTRADO', 'O aviso já foi registrado', { id: dup.id });
  const { rows: [n] } = await db.query(`INSERT INTO breast_density_notices (tenant_id, record_id, channel, notes, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, recordId, b.canal, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'breast_density_notice', entityId: n.id, action: 'registro', diff: { densidade: recordId, ...b } });
  return { id: n.id as string, densidade_id: recordId, ...b };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const { rows } = await db.query(
    `SELECT d.id, d.appointment_id, d.category, d.recorded_at, a.start_at, p.name, p.medical_record, n.channel, n.recorded_at AS avisado_em, n.recorded_by AS avisado_por,
            (now() AT TIME ZONE $1)::date - (d.recorded_at AT TIME ZONE $1)::date AS dias
       FROM breast_density_records d JOIN appointments a ON a.id = d.appointment_id JOIN patients p ON p.id = a.patient_id
       LEFT JOIN breast_density_notices n ON n.record_id = d.id
      WHERE d.recorded_at >= now() - make_interval(days => $2::int) ORDER BY d.recorded_at DESC LIMIT 2000`, [ctx.timezone, q.dias]);
  const itens = rows.map((r: any) => ({ id: r.id, agendamento_id: r.appointment_id, inicio: r.start_at, paciente: { nome: r.name, prontuario: r.medical_record },
    categoria: r.category, categoria_nome: CATEGORIAS[r.category], densa: densa(r.category), dias: Number(r.dias),
    aviso: r.channel ? { canal: r.channel, em: r.avisado_em, por: r.avisado_por } : null }));
  const densas = itens.filter((i) => i.densa);
  return { dias: q.dias,
    resumo: { exames: itens.length, densas: densas.length, percentual_densas: itens.length ? Math.round((1000 * densas.length) / itens.length) / 10 : null,
      avisos_pendentes: densas.filter((i) => !i.aviso).length },
    distribuicao: Object.keys(CATEGORIAS).map((c) => ({ categoria: c, nome: CATEGORIAS[c], exames: itens.filter((i) => i.categoria === c).length })),
    pendentes: densas.filter((i) => !i.aviso), itens: itens.slice(0, 300) };
}
