/**
 * Risco de falta e confirmação ativa (ADR-143).
 *  - Lista dos agendamentos dos próximos dias (amanhã até D+N), priorizada pelo risco de falta:
 *    +2 por falta nos últimos 12 meses (até 6); +1 se faltou em 30% ou mais dos últimos atendimentos (3 ou mais);
 *    +1 primeira consulta; +1 agendado com 30 dias ou mais de antecedência; +1 ainda não confirmado;
 *    +1 se a última ligação ficou sem contato. Baixo: 0 a 1; médio: 2 a 3; alto: 4 ou mais.
 *  - Ligação: confirmou (confirma o agendamento), cancelou (cancela, com motivo), pedir para remarcar, sem contato, recado.
 *    Guarda o escore do momento. Não se altera.
 *  - Consulta de risco alto não confirmada: sugestão de encaixe no horário (o encaixe da agenda já aceita a sobreposição).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { cancelAppointment, confirmAppointment } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const RESULTADOS = { confirmado: 'Confirmou', cancelado: 'Cancelou', remarcar: 'Pediu para remarcar', sem_contato: 'Sem contato', recado: 'Deixou recado' } as const;

export const listaSchema = z.object({ dias: z.coerce.number().int().min(1).max(7).default(2) });
export const ligacaoSchema = z.object({
  resultado: z.enum(['confirmado', 'cancelado', 'remarcar', 'sem_contato', 'recado']),
  motivo: z.string().trim().min(3).max(300).optional(),
  observacao: z.string().trim().max(500).optional(),
}).strict();

export const SQL = `SELECT a.id, a.protocol, a.start_at, a.status, a.type, a.subtype, a.created_at, a.patient_id, p.name AS paciente, p.medical_record,
       pr.name AS procedimento, pf.name AS profissional,
       (SELECT count(*) FROM appointments x WHERE x.patient_id = a.patient_id AND x.status = 'faltou' AND x.start_at > now() - interval '365 days')::int AS faltas,
       (SELECT count(*) FROM appointments x WHERE x.patient_id = a.patient_id AND x.status IN ('realizado','faltou') AND x.start_at > now() - interval '365 days')::int AS passados,
       (SELECT jsonb_build_object('resultado', c.result, 'em', c.called_at, 'por', c.called_by, 'observacao', c.notes) FROM confirmation_calls c
         WHERE c.appointment_id = a.id ORDER BY c.called_at DESC LIMIT 1) AS ultima,
       (SELECT count(*) FROM confirmation_calls c WHERE c.appointment_id = a.id)::int AS tentativas
  FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id`;

export function risco(a: { faltas: number; passados: number; subtype: string | null; created_at: Date; start_at: Date; status: string; ultima: any }) {
  const motivos: string[] = [];
  let pontos = 0;
  if (a.faltas) { pontos += Math.min(6, a.faltas * 2); motivos.push(`${a.faltas} falta(s) em 12 meses`); }
  if (a.passados >= 3 && a.faltas / a.passados >= 0.3) { pontos += 1; motivos.push(`faltou em ${Math.round((a.faltas / a.passados) * 100)}% dos atendimentos`); }
  if (a.subtype === 'primeira_consulta') { pontos += 1; motivos.push('primeira consulta'); }
  if ((new Date(a.start_at).getTime() - new Date(a.created_at).getTime()) / 86_400_000 >= 30) { pontos += 1; motivos.push('agendado com 30 dias ou mais'); }
  if (a.status === 'agendado') { pontos += 1; motivos.push('não confirmado'); }
  if (a.ultima?.resultado === 'sem_contato') { pontos += 1; motivos.push('última ligação sem contato'); }
  return { pontos, nivel: (pontos >= 4 ? 'alto' : pontos >= 2 ? 'medio' : 'baixo') as 'alto' | 'medio' | 'baixo', motivos };
}

const view = (a: any, tz: string) => {
  const r = risco(a);
  return {
    id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date,
    inicio_local: new Date(a.start_at).toLocaleString('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
    status: a.status as string, tipo: a.type as string, subtipo: a.subtype as string | null, procedimento: a.procedimento as string, profissional: a.profissional as string | null,
    paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
    risco: r, tentativas: a.tentativas as number,
    ultima_ligacao: a.ultima ? { ...a.ultima, resultado_nome: RESULTADOS[a.ultima.resultado as keyof typeof RESULTADOS] } : null,
    sugestao_encaixe: a.type === 'consulta' && r.nivel === 'alto' && a.status !== 'confirmado',
  };
};

/** Lista priorizada: não confirmados primeiro, maior risco, horário. */
export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(
    `${SQL} WHERE a.status IN ('agendado','confirmado') AND a.start_at >= ($1::date + 1)::timestamp AT TIME ZONE $3
        AND a.start_at < ($1::date + 1 + $2::int)::timestamp AT TIME ZONE $3 ORDER BY a.start_at LIMIT 500`, [hoje, q.dias, ctx.timezone]);
  const itens = rows.map((a: any) => view(a, ctx.timezone))
    .sort((a, z) => Number(a.status === 'confirmado') - Number(z.status === 'confirmado') || z.risco.pontos - a.risco.pontos || +new Date(a.inicio) - +new Date(z.inicio));
  const { rows: [t] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'faltou')::int AS faltas, count(*)::int AS total FROM appointments
      WHERE status IN ('realizado','faltou') AND start_at > now() - interval '30 days' AND start_at < now()`);
  return {
    contagem: { agendamentos: itens.length, a_confirmar: itens.filter((i) => i.status === 'agendado').length, confirmados: itens.filter((i) => i.status === 'confirmado').length,
      risco_alto: itens.filter((i) => i.risco.nivel === 'alto').length, risco_medio: itens.filter((i) => i.risco.nivel === 'medio').length,
      sem_contato: itens.filter((i) => i.ultima_ligacao?.resultado === 'sem_contato').length, sugestoes_encaixe: itens.filter((i) => i.sugestao_encaixe).length,
      taxa_falta_30_dias: t.total ? Math.round((t.faltas / t.total) * 1000) / 10 : null },
    agendamentos: itens,
  };
}

export async function ligacoes(db: Db, id: string) {
  const { rows } = await db.query(`SELECT * FROM confirmation_calls WHERE appointment_id = $1 ORDER BY called_at DESC`, [id]);
  return rows.map((c: any) => ({ id: c.id as string, resultado: c.result as string, resultado_nome: RESULTADOS[c.result as keyof typeof RESULTADOS],
    risco: { pontos: c.risk_score as number, nivel: c.risk_level as string }, observacao: c.notes as string | null, em: c.called_at as Date, por: c.called_by as string }));
}

export async function registrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ligacaoSchema>) {
  const { rows: [a] } = await db.query(`${SQL} WHERE a.id = $1`, [id]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INVALIDO', `O agendamento está ${a.status}`);
  if (new Date(a.start_at) <= new Date()) throw new AppError(422, 'HORARIO_PASSADO', 'O agendamento já passou');
  if (b.resultado === 'cancelado' && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento');
  const r = risco(a);
  const { rows: [c] } = await db.query(
    `INSERT INTO confirmation_calls (tenant_id, appointment_id, patient_id, risk_score, risk_level, result, notes, called_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, a.patient_id, Math.min(r.pontos, 20), r.nivel, b.resultado, b.observacao ?? b.motivo ?? null, ator(ctx)]);
  if (b.resultado === 'confirmado') await confirmAppointment(db, ctx, id, {});
  if (b.resultado === 'cancelado') await cancelAppointment(db, ctx, id, { motivo: `Ligação de confirmação: ${b.motivo}` });
  await audit(db, ctx, { entity: 'confirmation_call', entityId: c.id, action: 'ligacao', newStatus: b.resultado, reason: b.motivo,
    diff: { agendamento: a.protocol, risco: r.pontos, nivel: r.nivel } });
  const { rows: [n] } = await db.query(`${SQL} WHERE a.id = $1`, [id]);
  return { ...view(n, ctx.timezone), ligacoes: await ligacoes(db, id) };
}
