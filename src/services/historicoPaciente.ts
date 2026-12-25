/**
 * Histórico de agendamentos do paciente (ADR-223), sem tabela nova.
 *  - Cabeçalho: nome, nome social, prontuário, CPF, CNS, sexo, idade, acomodação, convênio e plano do cadastro.
 *  - Todos os agendamentos (inclusive cancelados, faltas e reagendados), do mais recente ao mais antigo, com tipo, status,
 *    unidade, sala e andar, especialidade, prestador, serviço, plano do agendamento e situação financeira.
 *  - "Atualizado por" e "atualizado em": a última linha da auditoria do agendamento (audit_logs).
 */
import { z } from 'zod';
import type { Ctx } from '../middleware/auth.js';
import { indicadores } from './fichaPaciente.js';
import type { Db } from '../db.js';
import { AppError } from '../lib/errors.js';

// filtros (ADR-531): período (de/até, pelo dia do agendamento), situação e profissional; sem filtro, tudo
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const historicoSchema = z.object({
  limite: z.coerce.number().int().min(1).max(500).default(200),
  de: dia.optional(), ate: dia.optional(),
  status: z.enum(['agendado', 'confirmado', 'em_atendimento', 'realizado', 'faltou', 'cancelado', 'reagendado']).optional(),
  profissional_id: z.string().uuid().optional(),
});

export async function historico(db: Db, patientId: string, q: z.infer<typeof historicoSchema>, ctx?: Ctx) {
  const { rows: [p] } = await db.query(
    `SELECT p.id, p.name, p.cpf, p.cns, p.medical_record, p.birth_date::text AS nascimento, pd.sex, pd.social_name, pd.accommodation, i.name AS convenio, pl.name AS plano
       FROM patients p JOIN patients_data pd ON pd.id = p.id
       LEFT JOIN insurers i ON i.id = p.insurer_id LEFT JOIN insurance_plans pl ON pl.id = p.plan_id
      WHERE p.id = $1`, [patientId]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.type::text AS tipo, a.subtype::text AS subtipo, a.status::text AS status, a.start_at, a.end_at,
            r.name AS sala, r.floor AS andar, r.unit AS unidade, coalesce(s1.name, s2.name) AS especialidade, pf.name AS prestador, pf.council AS conselho,
            pr.name AS servico, i.name AS convenio, pl.name AS plano, f.status::text AS status_financeiro,
            a.cancel_reason, l.actor_name AS atualizado_por, coalesce(l.created_at, a.updated_at) AS atualizado_em
       FROM appointments a JOIN rooms r ON r.id = a.room_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN specialties s1 ON s1.id = a.specialty_id LEFT JOIN specialties s2 ON s2.id = pr.specialty_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id
       LEFT JOIN insurers i ON i.id = f.insurer_id LEFT JOIN insurance_plans pl ON pl.id = f.plan_id
       LEFT JOIN LATERAL (SELECT actor_name, created_at FROM audit_logs
                           WHERE entity = 'appointment' AND entity_id = a.id::text ORDER BY created_at DESC, id DESC LIMIT 1) l ON true
      WHERE a.patient_id = $1
        AND ($3::date IS NULL OR (a.start_at AT TIME ZONE $7)::date >= $3::date) AND ($4::date IS NULL OR (a.start_at AT TIME ZONE $7)::date <= $4::date)
        AND ($5::text IS NULL OR a.status::text = $5) AND ($6::uuid IS NULL OR a.professional_id = $6)
      ORDER BY a.start_at DESC LIMIT $2`, [patientId, q.limite, q.de ?? null, q.ate ?? null, q.status ?? null, q.profissional_id ?? null, ctx?.timezone ?? 'America/Sao_Paulo']);
  // profissionais que já atenderam o paciente, para o filtro (ADR-531)
  const { rows: profs } = await db.query(`SELECT DISTINCT pf.id, pf.name AS nome FROM appointments a JOIN professionals pf ON pf.id = a.professional_id
    WHERE a.patient_id = $1 ORDER BY pf.name`, [patientId]);
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM appointments WHERE patient_id = $1`, [patientId]);
  const hoje = new Date();
  const nasc = p.nascimento as string | null;
  const idade = nasc ? (() => {
    const [y, m, d] = nasc.split('-').map(Number);
    const M = hoje.getUTCMonth() + 1, D = hoje.getUTCDate();
    return hoje.getUTCFullYear() - y - (M < m || (M === m && D < d) ? 1 : 0);
  })() : null;
  return {
    paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string | null, cpf: p.cpf as string | null,
      cns: p.cns as string | null, sexo: (p.sex as string | null) ?? null, idade,
      nome_social: (p.social_name as string | null) ?? null, acomodacao: (p.accommodation as string | null) ?? null,
      convenio: p.convenio as string | null, plano: p.plano as string | null },
    total: n as number,
    profissionais: profs,
    ...(ctx ? { indicadores: await indicadores(db, ctx, patientId) } : {}),
    agendamentos: rows.map((a: any) => ({
      id: a.id as string, protocolo: a.protocol as string, tipo: a.tipo as string, encaixe: a.subtipo === 'encaixe', status: a.status as string,
      inicio: a.start_at as Date, fim: a.end_at as Date, sala: a.sala as string, andar: (a.andar as string | null) ?? null, unidade: (a.unidade as string | null) ?? null,
      especialidade: (a.especialidade as string | null) ?? null, prestador: a.prestador ? { nome: a.prestador as string, conselho: (a.conselho as string | null) ?? null } : null,
      servico: a.servico as string, plano: a.convenio ? [a.convenio, a.plano].filter(Boolean).join(' · ') : 'Particular',
      status_financeiro: (a.status_financeiro as string | null) ?? null, motivo_cancelamento: (a.cancel_reason as string | null) ?? null,
      atualizado_por: (a.atualizado_por as string | null) ?? null, atualizado_em: a.atualizado_em as Date,
    })),
  };
}
