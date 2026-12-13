/**
 * Necessidades de acessibilidade (ADR-162).
 *  - Um registro por paciente com as necessidades para o atendimento (intérprete de Libras, cadeira de rodas, maca,
 *    acompanhante etc.) e uma observação.
 *  - A busca de horários da equipe e o agendamento mostram as necessidades; a lista do dia junta os pacientes marcados
 *    que precisam de preparo, com horário, sala e andar, e o total por necessidade.
 *  - O bot e o portal não veem as necessidades.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const NECESSIDADES = {
  libras: 'Intérprete de Libras', cadeira_rodas: 'Cadeira de rodas', maca: 'Maca', acompanhante: 'Acompanhante obrigatório',
  baixa_visao: 'Baixa visão', surdez: 'Deficiência auditiva', obesidade: 'Pessoa obesa (cadeira e maca adequadas)',
  tea: 'TEA (ambiente calmo, espera curta)', mobilidade_reduzida: 'Mobilidade reduzida',
} as const;
type Codigo = keyof typeof NECESSIDADES;
const CODIGOS = Object.keys(NECESSIDADES) as [Codigo, ...Codigo[]];

export const salvarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  necessidades: z.array(z.enum(CODIGOS)).max(9).default([]),
  observacoes: z.string().trim().max(300).optional(),
}).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

const nomes = (n: string[]) => n.map((c) => ({ codigo: c, nome: NECESSIDADES[c as Codigo] ?? c }));
export type Acessibilidade = { necessidades: { codigo: string; nome: string }[]; observacoes: string | null };

export async function dePaciente(db: Db, patientId: string): Promise<Acessibilidade | null> {
  const { rows: [r] } = await db.query(`SELECT needs, notes FROM patient_accessibility WHERE patient_id = $1`, [patientId]);
  if (!r || (!r.needs.length && !r.notes)) return null;
  return { necessidades: nomes(r.needs), observacoes: r.notes };
}

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = $1`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}
const pac = (p: any) => ({ id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string });

export async function ver(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await paciente(db, q.prontuario);
  const { rows: [r] } = await db.query(`SELECT * FROM patient_accessibility WHERE patient_id = $1`, [p.id]);
  return { paciente: pac(p), acessibilidade: r ? { necessidades: nomes(r.needs), observacoes: r.notes as string | null,
    atualizado: { em: r.updated_at as Date, por: r.updated_by as string } } : null };
}

export async function salvar(db: Db, ctx: Ctx, b: z.infer<typeof salvarSchema>) {
  const p = await paciente(db, b.prontuario);
  const needs = [...new Set(b.necessidades)].sort();
  const { rows: [ant] } = await db.query(`SELECT needs, notes FROM patient_accessibility WHERE patient_id = $1`, [p.id]);
  const { rows: [r] } = await db.query(
    `INSERT INTO patient_accessibility (tenant_id, patient_id, needs, notes, updated_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, patient_id) DO UPDATE SET needs = EXCLUDED.needs, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING id`, [ctx.tenantId, p.id, needs, b.observacoes || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_accessibility', entityId: r.id, action: ant ? 'alteracao' : 'criacao',
    diff: { prontuario: p.medical_record, de: ant ? { necessidades: ant.needs, observacoes: ant.notes } : null, para: { necessidades: needs, observacoes: b.observacoes || null } } });
  return ver(db, { prontuario: b.prontuario });
}

/** Pacientes com necessidades registradas e o total por necessidade. */
export async function lista(db: Db) {
  const { rows } = await db.query(
    `SELECT x.*, p.name, p.medical_record FROM patient_accessibility x JOIN patients p ON p.id = x.patient_id
      WHERE cardinality(x.needs) > 0 ORDER BY x.updated_at DESC LIMIT 300`);
  const total: Record<string, number> = {};
  for (const r of rows) for (const n of r.needs) total[n] = (total[n] ?? 0) + 1;
  return { pacientes: rows.map((r: any) => ({ paciente: pac({ id: r.patient_id, name: r.name, medical_record: r.medical_record }),
      necessidades: nomes(r.needs), observacoes: r.notes as string | null, atualizado: { em: r.updated_at as Date, por: r.updated_by as string } })),
    por_necessidade: Object.entries(total).sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ codigo: c, nome: NECESSIDADES[c as Codigo] ?? c, pacientes: n })),
    necessidades: nomes(CODIGOS) };
}

/** Os atendimentos do dia de pacientes com necessidades, para a recepção preparar. */
export async function dia(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const data = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, a.type::text AS tipo, p.name, p.medical_record, a.patient_id,
            pr.name AS procedimento, pf.name AS profissional, r.name AS sala, r.floor AS andar, x.needs, x.notes
       FROM appointments a JOIN patient_accessibility x ON x.patient_id = a.patient_id AND (cardinality(x.needs) > 0 OR x.notes IS NOT NULL)
       JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento')
      ORDER BY a.start_at, p.name`, [data, ctx.timezone]);
  const total: Record<string, number> = {};
  for (const r of rows) for (const n of r.needs) total[n] = (total[n] ?? 0) + 1;
  return { data, atendimentos: rows.map((r: any) => ({ id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date,
      status: r.status as string, tipo: r.tipo as string, paciente: pac({ id: r.patient_id, name: r.name, medical_record: r.medical_record }),
      procedimento: r.procedimento as string, profissional: r.profissional as string | null, sala: r.sala as string, andar: r.andar as string | null,
      necessidades: nomes(r.needs), observacoes: r.notes as string | null })),
    por_necessidade: Object.entries(total).sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ codigo: c, nome: NECESSIDADES[c as Codigo] ?? c, atendimentos: n })) };
}
