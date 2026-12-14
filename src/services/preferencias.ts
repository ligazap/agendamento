/**
 * Preferências de agendamento do paciente (ADR-152).
 *  - Dias da semana, turno e profissional preferidos, um registro por paciente, com observação.
 *  - A busca de horários (recepção e bot) marca cada horário como preferido ou não e põe os preferidos
 *    primeiro, sem esconder os demais; a remarcação em lote propõe primeiro um horário preferido; o pedido de
 *    lista de espera do bot sem turno informado usa o turno preferido.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TURNOS = { manha: 'Manhã', tarde: 'Tarde', qualquer: 'Qualquer turno' } as const;
export const DIAS = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export const prefSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  dias_semana: z.array(z.number().int().min(1).max(6)).max(6).default([]),
  turno: z.enum(['manha', 'tarde', 'qualquer']).default('qualquer'),
  profissional_id: z.string().uuid().nullish(),
  observacoes: z.string().trim().max(300).optional(),
}).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export type Pref = { dias: number[]; turno: 'manha' | 'tarde' | 'qualquer'; profissional_id: string | null };

export async function dePaciente(db: Db, patientId: string): Promise<Pref | null> {
  const { rows: [r] } = await db.query(`SELECT weekdays, shift, professional_id FROM patient_preferences WHERE patient_id = $1`, [patientId]);
  if (!r || (!r.weekdays.length && r.shift === 'qualquer' && !r.professional_id)) return null;
  return { dias: r.weekdays.map(Number), turno: r.shift, profissional_id: r.professional_id };
}

/** O horário atende a todas as preferências informadas (dia da semana, turno e profissional). */
export function atende(p: Pref, s: { start_at: Date | string; professional_id?: string | null }, tz: string) {
  const d = new Date(s.start_at);
  const dow = new Date(d.toLocaleDateString('sv-SE', { timeZone: tz }) + 'T12:00:00Z').getUTCDay();
  const h = Number(d.toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit' }));
  if (p.dias.length && !p.dias.includes(dow)) return false;
  if (p.turno !== 'qualquer' && (h < 12 ? 'manha' : 'tarde') !== p.turno) return false;
  if (p.profissional_id && s.professional_id && s.professional_id !== p.profissional_id) return false;
  return true;
}

/** Os horários preferidos primeiro, mantendo a ordem cronológica dentro de cada grupo. */
export function ordenar<T extends { start_at: Date | string; professional_id?: string | null }>(p: Pref | null, slots: T[], tz: string): T[] {
  if (!p) return slots;
  const sim = slots.filter((s) => atende(p, s, tz));
  return [...sim, ...slots.filter((s) => !sim.includes(s))];
}

const view = (r: any) => r && ({
  dias_semana: (r.weekdays as number[]).map(Number), dias_nomes: (r.weekdays as number[]).map((d) => DIAS[d]), turno: r.shift as string, turno_nome: TURNOS[r.shift as keyof typeof TURNOS],
  profissional: r.professional_id ? { id: r.professional_id as string, nome: r.profissional as string } : null,
  observacoes: r.notes as string | null, atualizado: { em: r.updated_at as Date, por: r.updated_by as string } });

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = $1`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}

export async function ver(db: Db, _ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario);
  const { rows: [r] } = await db.query(
    `SELECT x.*, pf.name AS profissional FROM patient_preferences x LEFT JOIN professionals pf ON pf.id = x.professional_id WHERE x.patient_id = $1`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, preferencias: view(r) ?? null };
}

export async function salvar(db: Db, ctx: Ctx, b: z.infer<typeof prefSchema>) {
  const p = await paciente(db, b.prontuario);
  if (b.profissional_id && !(await db.query(`SELECT 1 FROM professionals WHERE id = $1 AND active`, [b.profissional_id])).rowCount) throw notFound('Profissional');
  const dias = [...new Set(b.dias_semana)].sort();
  const { rows: [ant] } = await db.query(`SELECT weekdays, shift, professional_id, notes FROM patient_preferences WHERE patient_id = $1`, [p.id]);
  const { rows: [r] } = await db.query(
    `INSERT INTO patient_preferences (tenant_id, patient_id, weekdays, shift, professional_id, notes, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, patient_id) DO UPDATE SET weekdays = EXCLUDED.weekdays, shift = EXCLUDED.shift, professional_id = EXCLUDED.professional_id,
       notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
    [ctx.tenantId, p.id, dias, b.turno, b.profissional_id ?? null, b.observacoes || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_preference', entityId: r.id, action: ant ? 'alteracao' : 'criacao',
    diff: { prontuario: p.medical_record, de: ant ? { dias: ant.weekdays, turno: ant.shift, profissional_id: ant.professional_id } : null,
            para: { dias, turno: b.turno, profissional_id: b.profissional_id ?? null } } });
  return ver(db, ctx, { prontuario: b.prontuario });
}
