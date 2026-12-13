/**
 * Regra de retorno (ADR-159): prazo de retorno por convênio (ou particular) e especialidade.
 *  - A consulta marcada como retorno dentro do prazo de uma consulta realizada (que não foi, ela mesma, um retorno sem
 *    cobrança) não é cobrada: valor previsto zero, situação financeira isenta, ligada à consulta de origem. Um retorno
 *    sem cobrança por consulta de origem; com "mesmo profissional", só com quem atendeu.
 *  - Fora do prazo, o retorno é cobrado normalmente, com o aviso.
 *  - Regra específica da especialidade vale antes da regra geral do convênio. Sem regra, nada muda.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const regraSchema = z.object({
  convenio_id: z.string().uuid().nullable().default(null),       // null = particular
  especialidade_id: z.string().uuid().nullable().default(null),  // null = todas
  dias: z.number().int().min(1).max(90),
  mesmo_profissional: z.boolean().default(false),
}).strict();

const view = (r: any) => ({ id: r.id as string, convenio: r.insurer_id ? { id: r.insurer_id as string, nome: r.convenio as string } : null,
  especialidade: r.specialty_id ? { id: r.specialty_id as string, nome: r.especialidade as string } : null, dias: r.days as number,
  mesmo_profissional: r.same_professional as boolean, ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT r.*, i.name AS convenio, s.name AS especialidade FROM return_rules r LEFT JOIN insurers i ON i.id = r.insurer_id LEFT JOIN specialties s ON s.id = r.specialty_id`;

export async function lista(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${SQL} WHERE r.active OR r.deactivated_at > now() - interval '90 days' ORDER BY r.active DESC, i.name NULLS FIRST, s.name NULLS FIRST`);
  const { rows: ret } = await db.query(
    `SELECT a.protocol, a.start_at, a.status::text AS status, p.name AS paciente, p.medical_record, o.protocol AS origem, o.start_at AS origem_inicio, pf.name AS profissional
       FROM appointments a JOIN appointments o ON o.id = a.return_of JOIN patients p ON p.id = a.patient_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.return_of IS NOT NULL AND a.created_at > now() - interval '30 days' ORDER BY a.created_at DESC LIMIT 50`);
  const { rows: [k] } = await db.query(
    `SELECT count(*)::int AS n, coalesce(sum(f.amount_expected), 0)::numeric AS valor
       FROM appointments a LEFT JOIN financial_records f ON f.appointment_id = a.return_of
      WHERE a.return_of IS NOT NULL AND a.created_at > now() - interval '30 days' AND a.status NOT IN ('cancelado','reagendado')`);
  void ctx;
  return { regras: rows.map(view), retornos: ret.map((r: any) => ({ protocolo: r.protocol as string, inicio: r.start_at as Date, status: r.status as string,
    paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, profissional: r.profissional as string | null,
    origem: { protocolo: r.origem as string, inicio: r.origem_inicio as Date } })),
    contagem: { ativas: rows.filter((r: any) => r.active).length, retornos_30_dias: k.n, valor_das_consultas_de_origem: Number(k.valor) } };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  if (b.convenio_id) {
    const { rows: [i] } = await db.query(`SELECT kind FROM insurers WHERE id = $1`, [b.convenio_id]);
    if (!i) throw notFound('Convênio');
  }
  if (b.especialidade_id && !(await db.query(`SELECT 1 FROM specialties WHERE id = $1`, [b.especialidade_id])).rowCount) throw notFound('Especialidade');
  const { rows: [r] } = await db.query(
    `INSERT INTO return_rules (tenant_id, insurer_id, specialty_id, days, same_professional, created_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.convenio_id, b.especialidade_id, b.dias, b.mesmo_profissional, ator(ctx)]);
  if (!r) throw new AppError(409, 'REGRA_EXISTENTE', 'Já há uma regra ativa para este convênio e especialidade: desative-a antes');
  await audit(db, ctx, { entity: 'return_rule', entityId: r.id, action: 'criacao', diff: b });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [r.id]);
  return view(x);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM return_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de retorno');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'A regra já foi desativada');
  await db.query(`UPDATE return_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'return_rule', entityId: id, action: 'desativacao' });
  const { rows: [x] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  return view(x);
}

export type Retorno = { regra: { id: string; dias: number; mesmo_profissional: boolean };
  origem: { id: string; protocolo: string; inicio: Date; profissional_id: string | null } | null; ate: string | null };

/**
 * Avalia o retorno do paciente numa data: a regra que vale (convênio da cobrança, ou particular, e especialidade) e a
 * consulta de origem dentro do prazo, ainda sem retorno sem cobrança. Sem regra, null.
 */
export async function avaliar(db: Db, ctx: Ctx, a: { patientId: string; insurerId: string | null; specialtyId: string | null;
  professionalId?: string | null; start: Date; ignoreId?: string | null }): Promise<Retorno | null> {
  const { rows: [regra] } = await db.query(
    `SELECT id, days, same_professional FROM return_rules
      WHERE active AND insurer_id IS NOT DISTINCT FROM $1 AND (specialty_id = $2 OR specialty_id IS NULL)
      ORDER BY specialty_id NULLS LAST LIMIT 1`, [a.insurerId, a.specialtyId]);
  if (!regra) return null;
  const { rows: [o] } = await db.query(
    `SELECT o.id, o.protocol, o.start_at, o.professional_id FROM appointments o
      WHERE o.patient_id = $1 AND o.type = 'consulta' AND o.status = 'realizado' AND o.return_of IS NULL
        AND o.specialty_id IS NOT DISTINCT FROM $2 AND o.start_at < $3
        AND (o.start_at AT TIME ZONE $7)::date >= ($3::timestamptz AT TIME ZONE $7)::date - $4::int
        AND (NOT $5 OR o.professional_id IS NOT DISTINCT FROM $6)
        AND NOT EXISTS (SELECT 1 FROM appointments r WHERE r.return_of = o.id AND r.status NOT IN ('cancelado','reagendado') AND r.id IS DISTINCT FROM $8)
      ORDER BY o.start_at DESC LIMIT 1`,
    [a.patientId, a.specialtyId, a.start, regra.days, regra.same_professional, a.professionalId ?? null, ctx.timezone, a.ignoreId ?? null]);
  const ate = o ? new Date(Date.parse(new Date(o.start_at).toLocaleDateString('sv-SE', { timeZone: ctx.timezone }) + 'T12:00:00Z') + regra.days * 86_400_000)
    .toISOString().slice(0, 10) : null;
  return { regra: { id: regra.id, dias: regra.days, mesmo_profissional: regra.same_professional },
    origem: o ? { id: o.id, protocolo: o.protocol, inicio: o.start_at, profissional_id: o.professional_id } : null, ate };
}
