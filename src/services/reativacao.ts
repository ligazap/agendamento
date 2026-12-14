/**
 * Reativação de pacientes sem retorno (ADR-178).
 *  - Candidatos: o último atendimento realizado (geral ou na especialidade) foi há N meses ou mais e não há nada marcado.
 *  - Fora do convite: óbito registrado, sem WhatsApp, oposição LGPD a mensagens não essenciais, convite nos últimos 90 dias.
 *  - O convite vai pelo LigaZap (`patient.reactivation`), com a opção de não receber mais; cada convite fica registrado.
 *  - Resultado: quantos convidados agendaram depois do convite.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { semConsentimento } from './lgpd.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const INTERVALO_DIAS = 90;
export const candidatosSchema = z.object({ meses: z.coerce.number().int().min(3).max(60).default(12), especialidade_id: z.string().uuid().optional() });
export const enviarSchema = z.object({ meses: z.number().int().min(3).max(60), especialidade_id: z.string().uuid().optional(),
  limite: z.number().int().min(1).max(500).default(100), simular: z.boolean().default(false) }).strict();
export const resultadoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90) });

const mesAno = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });

async function candidatos(db: Db, ctx: Ctx, meses: number, especialidadeId?: string) {
  const { rows } = await db.query(
    `WITH ult AS (SELECT a.patient_id, max(a.start_at) AS ultimo FROM appointments a
                   WHERE a.status = 'realizado' AND ($2::uuid IS NULL OR a.specialty_id = $2) GROUP BY 1)
     SELECT u.patient_id, u.ultimo, p.name, p.medical_record, p.phone_whatsapp,
            (SELECT max(r.sent_at) FROM reactivation_invitations r WHERE r.patient_id = u.patient_id) AS convidado_em,
            EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = u.patient_id AND d.revoked_at IS NULL) AS obito
       FROM ult u JOIN patients p ON p.id = u.patient_id
      WHERE u.ultimo < now() - make_interval(months => $1)
        AND NOT EXISTS (SELECT 1 FROM appointments f WHERE f.patient_id = u.patient_id AND f.status IN ('agendado','confirmado') AND f.start_at > now())
      ORDER BY u.ultimo LIMIT 5000`, [meses, especialidadeId ?? null]);
  const oposicao = await semConsentimento(db, rows.map((r) => r.patient_id), 'whatsapp_nao_essencial');
  const corte = Date.now() - INTERVALO_DIAS * 864e5;
  const motivo = (r: any) => (r.obito ? 'obito' : !r.phone_whatsapp ? 'sem_whatsapp' : oposicao.has(r.patient_id) ? 'oposicao_lgpd'
    : r.convidado_em && new Date(r.convidado_em).getTime() > corte ? 'convidado_recentemente' : null);
  return rows.map((r) => ({ r, motivo: motivo(r) }));
}
async function especialidade(db: Db, id?: string) {
  if (!id) return null;
  const { rows: [s] } = await db.query(`SELECT id, name FROM specialties WHERE id = $1`, [id]);
  if (!s) throw notFound('Especialidade');
  return s as { id: string; name: string };
}
const contaFora = (xs: { motivo: string | null }[]) => xs.reduce((o, x) => (x.motivo ? { ...o, [x.motivo]: (o[x.motivo] ?? 0) + 1 } : o), {} as Record<string, number>);

export async function lista(db: Db, ctx: Ctx, q: z.infer<typeof candidatosSchema>) {
  const esp = await especialidade(db, q.especialidade_id);
  const xs = await candidatos(db, ctx, q.meses, q.especialidade_id);
  return { meses: q.meses, especialidade: esp?.name ?? null, total: xs.length, aptos: xs.filter((x) => !x.motivo).length, fora: contaFora(xs),
    candidatos: xs.slice(0, 200).map(({ r, motivo }) => ({ paciente: { id: r.patient_id, nome: r.name, prontuario: r.medical_record },
      ultimo_atendimento: r.ultimo, convidado_em: r.convidado_em, fora: motivo })) };
}

export async function enviar(db: Db, ctx: Ctx, b: z.infer<typeof enviarSchema>) {
  if (!b.simular) await db.query(`SELECT pg_advisory_xact_lock(hashtext('reativacao:' || $1))`, [ctx.tenantId]);
  const esp = await especialidade(db, b.especialidade_id);
  const xs = await candidatos(db, ctx, b.meses, b.especialidade_id);
  const aptos = xs.filter((x) => !x.motivo).slice(0, b.limite);
  if (!b.simular) {
    for (const { r } of aptos) {
      const nome = String(r.name).split(' ')[0];
      await enqueue(db, ctx.tenantId, 'patient.reactivation', {
        paciente: { nome: r.name, telefone: r.phone_whatsapp, prontuario: r.medical_record },
        ultimo_atendimento: r.ultimo, especialidade: esp?.name ?? null,
        mensagem_whatsapp: [`👋 *${ctx.tenantName}*`, `Olá, ${nome}! Faz tempo que não nos vemos${esp ? ` na ${esp.name}` : ''}: seu último atendimento foi em ${mesAno(r.ultimo)}.`,
          'Que tal marcar o seu acompanhamento? Responda esta mensagem para agendar.', 'Se não quiser mais receber estes lembretes, responda SAIR.'].join('\n'),
      });
      await db.query(`INSERT INTO reactivation_invitations (tenant_id, patient_id, specialty_id, months, last_visit, sent_by) VALUES ($1,$2,$3,$4,($5::timestamptz AT TIME ZONE $7)::date,$6)`,
        [ctx.tenantId, r.patient_id, esp?.id ?? null, b.meses, r.ultimo, ator(ctx), ctx.timezone]);
    }
    if (aptos.length) await audit(db, ctx, { entity: 'tenant', entityId: ctx.tenantId, action: 'reativacao_pacientes',
      diff: { enviados: aptos.length, meses: b.meses, especialidade: esp?.name ?? null } });
  }
  return { simulacao: b.simular, enviados: b.simular ? 0 : aptos.length, aptos: xs.filter((x) => !x.motivo).length, fora: contaFora(xs) };
}

export async function resultado(db: Db, q: z.infer<typeof resultadoSchema>) {
  const { rows } = await db.query(
    `SELECT r.id, r.sent_at, r.last_visit, r.months, s.name AS especialidade, p.name, p.medical_record,
            (SELECT min(a.created_at) FROM appointments a WHERE a.patient_id = r.patient_id AND a.created_at > r.sent_at) AS agendou_em
       FROM reactivation_invitations r JOIN patients p ON p.id = r.patient_id LEFT JOIN specialties s ON s.id = r.specialty_id
      WHERE r.sent_at > now() - make_interval(days => $1) ORDER BY r.sent_at DESC LIMIT 500`, [q.dias]);
  const agendaram = rows.filter((r) => r.agendou_em).length;
  return { dias: q.dias, convidados: rows.length, agendaram, taxa_pct: rows.length ? Math.round((agendaram / rows.length) * 1000) / 10 : 0,
    convites: rows.map((r) => ({ id: r.id, paciente: { nome: r.name, prontuario: r.medical_record }, enviado_em: r.sent_at, ultimo_atendimento: r.last_visit,
      meses: r.months, especialidade: r.especialidade, agendou_em: r.agendou_em })) };
}
