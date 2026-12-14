/**
 * Liberação automática de vagas não confirmadas (ADR-194).
 *  - Regra do hospital: N horas antes (1 a 72), aviso X horas antes da liberação (0 a 48; 0 = sem aviso) e os tipos
 *    (consulta, exame). Uma regra ativa; a nova substitui a anterior; só é desativada.
 *  - O pg_cron (enqueue_auto_release) manda o aviso appointment.release_warning e marca em auto_release_marks o
 *    agendamento que continua 'agendado' depois do prazo (marcado antes dele e, com aviso, avisado).
 *  - O app faz o cancelamento completo das marcas pendentes (estoque, leitos, fila de espera e o evento
 *    appointment.cancelled), sem taxa de cancelamento: em segundo plano depois de cada busca de horários da equipe ou
 *    do bot (numa transação própria, fora da leitura; a vaga aparece na busca seguinte) e no "processar agora" da
 *    recepção. Quem confirmou nesse meio-tempo fica como "ignorado".
 */
import { z } from 'zod';
import { withTenantTx, type Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { getAppointment, releaseAppointments, webhookData } from './appointments.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MOTIVO = 'Sem confirmação até o prazo: vaga liberada automaticamente';
export const regraSchema = z.object({
  horas_antes: z.number().int().min(1).max(72),
  aviso_horas: z.number().int().min(0).max(48).default(0),
  tipos: z.array(z.enum(['consulta', 'exame'])).min(1).max(2).default(['consulta', 'exame']),
}).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });

const viewRegra = (r: any) => r && ({ id: r.id as string, horas_antes: r.hours_before as number, aviso_horas: r.warn_hours as number,
  tipos: r.types as string[], ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM auto_release_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}

export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const tipos = [...new Set(b.tipos)];
  const { rows: [atual] } = await db.query(`SELECT id FROM auto_release_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE auto_release_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO auto_release_rules (tenant_id, hours_before, warn_hours, types, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.horas_antes, b.aviso_horas, tipos, ator(ctx)]);
  await audit(db, ctx, { entity: 'auto_release_rule', entityId: r.id, action: 'inclusao', diff: { ...b, tipos, substitui: atual?.id ?? null } });
  return config(db);
}

export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM auto_release_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'A liberação automática já está desligada');
  await db.query(`UPDATE auto_release_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'auto_release_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}

/** Cancela as vagas marcadas pelo pg_cron que continuam sem confirmação. Barato quando não há marca pendente. */
export async function processar(db: Db, ctx: Ctx) {
  const { rows: [tem] } = await db.query(`SELECT EXISTS (SELECT 1 FROM auto_release_marks WHERE processed_at IS NULL) AS t`);
  if (!tem.t) return { liberados: 0, ignorados: 0, fila_espera_notificados: 0 };
  const { rows } = await db.query(
    `SELECT m.id, m.appointment_id, (a.status = 'agendado' AND a.start_at > now()) AS libera
       FROM auto_release_marks m JOIN appointments a ON a.id = m.appointment_id
      WHERE m.processed_at IS NULL ORDER BY m.marked_at LIMIT 50 FOR UPDATE OF m SKIP LOCKED`);
  if (!rows.length) return { liberados: 0, ignorados: 0, fila_espera_notificados: 0 };
  // o sistema age em nome do hospital: o bot que disparou a busca não é o autor (e o evento leva os dados completos)
  const sys: Ctx = { ...ctx, isBot: false, actorName: 'Liberação automática' };
  const ids = rows.filter((r: any) => r.libera).map((r: any) => r.appointment_id as string);
  const rel = await releaseAppointments(db, sys, ids, 'cancelado', MOTIVO);
  for (const id of ids) {
    await audit(db, sys, { entity: 'appointment', entityId: id, action: 'liberacao_automatica', reason: MOTIVO });
    const out = await getAppointment(db, sys, id);
    await enqueue(db, ctx.tenantId, 'appointment.cancelled', webhookData(out, { motivo: MOTIVO, liberacao_automatica: true }));
  }
  await db.query(`UPDATE auto_release_marks SET processed_at = now(), result = CASE WHEN appointment_id = ANY($2::uuid[]) THEN 'liberado' ELSE 'ignorado' END
                   WHERE id = ANY($1::uuid[])`, [rows.map((r: any) => r.id), ids]);
  return { liberados: ids.length, ignorados: rows.length - ids.length, fila_espera_notificados: rel.notified };
}

/** Depois da busca de horários: processa numa transação própria, sem atrasar nem pesar na leitura. Um por hospital. */
const emCurso = new Set<string>();
export function processarEmSegundoPlano(ctx: Ctx) {
  if (emCurso.has(ctx.tenantId)) return;
  emCurso.add(ctx.tenantId);
  withTenantTx(ctx.tenantId, (db) => processar(db, ctx), 'liberacao-automatica')
    .catch((e) => console.error('[liberação automática]', e?.message ?? e))
    .finally(() => emCurso.delete(ctx.tenantId));
}

/** Painel: o que será liberado nas próximas horas (sem confirmação) e o que foi liberado nos últimos N dias. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const { regra } = await config(db);
  const { rows: liberados } = await db.query(
    `SELECT m.result, m.marked_at, m.processed_at, a.id, a.protocol, a.type, a.status, a.start_at, p.name AS paciente, p.medical_record,
            pr.name AS procedimento, pf.name AS profissional
       FROM auto_release_marks m JOIN appointments a ON a.id = m.appointment_id JOIN patients p ON p.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE m.marked_at >= now() - make_interval(days => $1) ORDER BY m.marked_at DESC LIMIT 300`, [q.dias]);
  const { rows: risco } = regra ? await db.query(
    `SELECT a.id, a.protocol, a.type, a.start_at, a.start_at - make_interval(hours => $1) AS libera_em, p.name AS paciente, p.medical_record,
            p.phone_whatsapp IS NOT NULL AS whatsapp, pr.name AS procedimento, pf.name AS profissional,
            EXISTS (SELECT 1 FROM notification_log n WHERE n.appointment_id = a.id AND n.kind = 'release_warn') AS avisado
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.status = 'agendado' AND a.type::text = ANY($2::text[]) AND a.start_at > now()
        AND a.start_at - make_interval(hours => $1) <= now() + interval '24 hours'
        AND NOT EXISTS (SELECT 1 FROM auto_release_marks m WHERE m.appointment_id = a.id)
      ORDER BY a.start_at LIMIT 300`, [regra.horas_antes, regra.tipos]) : { rows: [] as any[] };
  const pac = (r: any) => ({ nome: r.paciente as string, prontuario: r.medical_record as string });
  return {
    regra,
    proximas_24h: risco.map((r: any) => ({ id: r.id, protocolo: r.protocol, tipo: r.type, inicio: r.start_at, libera_em: r.libera_em,
      paciente: pac(r), procedimento: r.procedimento, profissional: r.profissional, avisado: r.avisado as boolean,
      // com aviso ligado, só é liberado quem recebeu o aviso
      sera_liberado: regra!.aviso_horas === 0 || r.avisado })),
    historico: liberados.map((r: any) => ({ id: r.id, protocolo: r.protocol, tipo: r.type, inicio: r.start_at, status: r.status,
      paciente: pac(r), procedimento: r.procedimento, profissional: r.profissional, marcado_em: r.marked_at,
      situacao: (r.result ?? 'pendente') as 'liberado' | 'ignorado' | 'pendente', processado_em: r.processed_at })),
    resumo: { liberados: liberados.filter((r: any) => r.result === 'liberado').length, ignorados: liberados.filter((r: any) => r.result === 'ignorado').length,
      em_risco_24h: risco.length },
  };
}
