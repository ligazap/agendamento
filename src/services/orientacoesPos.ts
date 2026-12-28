/**
 * Orientações pós-procedimento (ADR-176).
 *  - Por procedimento (administrador): título, cuidados, sinais de alerta e contato. Uma ativa por procedimento.
 *  - Na baixa do atendimento (realizado), o paciente recebe as orientações pelo WhatsApp (evento `appointment.aftercare`),
 *    uma vez por atendimento; a recepção pode reenviar. Cada envio fica registrado.
 *  - Mensagem de cuidado (essencial): não depende do consentimento para mensagens não essenciais.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const criarSchema = z.object({
  procedimento_id: z.string().uuid(),
  titulo: z.string().trim().min(3).max(80),
  texto: z.string().trim().min(10).max(1500),
  sinais_alerta: z.string().trim().min(3).max(600).optional(),
  contato: z.string().trim().min(3).max(120).optional(),
}).strict();

const view = (r: any) => ({ id: r.id as string, procedimento: { id: r.procedure_id, codigo: r.proc_code, nome: r.proc_name },
  titulo: r.title as string, texto: r.body as string, sinais_alerta: r.warning_signs as string | null, contato: r.contact as string | null,
  ativa: r.active as boolean, envios_30_dias: (r.envios ?? 0) as number, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT i.*, pr.code AS proc_code, pr.name AS proc_name,
    (SELECT count(*)::int FROM aftercare_sends s WHERE s.instruction_id = i.id AND s.delivered AND s.created_at > now() - interval '30 days') AS envios
  FROM aftercare_instructions i JOIN procedures pr ON pr.id = i.procedure_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY i.active DESC, pr.name, i.created_at DESC LIMIT 300`);
  return { orientacoes: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE i.id = $1`, [id]);
  if (!r) throw notFound('Orientação');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
  if (!p) throw notFound('Procedimento');
  const { rows: [r] } = await db.query(
    `INSERT INTO aftercare_instructions (tenant_id, procedure_id, title, body, warning_signs, contact, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, b.procedimento_id, b.titulo, b.texto, b.sinais_alerta ?? null, b.contato ?? null, ator(ctx)]);
  if (!r) throw new AppError(409, 'ORIENTACAO_EXISTENTE', 'Já há uma orientação ativa para este procedimento: desative a atual antes');
  await audit(db, ctx, { entity: 'aftercare_instruction', entityId: r.id, action: 'inclusao', diff: { procedimento_id: b.procedimento_id, titulo: b.titulo } });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM aftercare_instructions WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Orientação');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADA', 'A orientação já está desativada');
  await db.query(`UPDATE aftercare_instructions SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'aftercare_instruction', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

export function mensagem(ctx: Ctx, i: { title: string; body: string; warning_signs?: string | null; contact?: string | null }, nome: string) {
  return [`🩺 *${ctx.tenantName}*`, `Olá, ${nome.split(' ')[0]}! Cuidados depois de *${i.title}*:`, i.body,
    ...(i.warning_signs ? [`⚠️ Procure atendimento se: ${i.warning_signs}`] : []), ...(i.contact ? [`📞 ${i.contact}`] : [])].join('\n');
}

/**
 * Envia a orientação do procedimento do atendimento realizado. No automático, uma vez por atendimento e só se houver
 * orientação (senão null); no manual (reenvio), sempre, e sem orientação → 422.
 */
export async function enviar(db: Db, ctx: Ctx, appointmentId: string, modo: 'automatico' | 'manual') {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.patient_id, a.procedure_id, pr.name AS proc_name, p.name, p.phone_whatsapp, p.medical_record
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  if (a.status !== 'realizado') throw new AppError(422, 'ATENDIMENTO_NAO_REALIZADO', 'As orientações vão depois do atendimento realizado');
  const { rows: [i] } = await db.query(`SELECT * FROM aftercare_instructions WHERE procedure_id = $1 AND active`, [a.procedure_id]);
  if (!i) {
    if (modo === 'automatico') return null;
    throw new AppError(422, 'SEM_ORIENTACAO', `${a.proc_name} não tem orientação pós-procedimento cadastrada`);
  }
  // quem pediu "sem lembretes" não recebe (o banco barra e registra, ADR-681): a tela pede a entrega impressa
  const { rows: [pref] } = await db.query(`SELECT no_reminders FROM patient_contact_prefs WHERE patient_id = $1`, [a.patient_id]);
  const entregue = !!a.phone_whatsapp && !pref?.no_reminders;
  const { rows: [s] } = await db.query(
    `INSERT INTO aftercare_sends (tenant_id, appointment_id, instruction_id, patient_id, mode, delivered, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING RETURNING id, created_at`, [ctx.tenantId, a.id, i.id, a.patient_id, modo, entregue, ator(ctx)]);
  if (!s) return null;
  const msg = mensagem(ctx, i, a.name);
  if (a.phone_whatsapp)
    await enqueue(db, ctx.tenantId, 'appointment.aftercare', {
      agendamento: { id: a.id, protocolo: a.protocol, procedimento: a.proc_name },
      paciente: { nome: a.name, telefone: a.phone_whatsapp, prontuario: a.medical_record },
      orientacao: { titulo: i.title }, mensagem_whatsapp: msg,
    });
  await audit(db, ctx, { entity: 'aftercare_send', entityId: s.id, action: modo === 'manual' ? 'reenvio' : 'envio', diff: { agendamento: a.protocol, orientacao: i.title, entregue } });
  return { id: s.id as string, titulo: i.title as string, enviado: entregue, modo, mensagem_whatsapp: msg,
    ...(entregue ? {} : { aviso: a.phone_whatsapp ? 'O paciente pediu para não receber mensagens automáticas: entregue as orientações impressas' : 'Paciente sem WhatsApp: entregue as orientações impressas' }) };
}

export async function envios(db: Db, appointmentId: string) {
  const { rows } = await db.query(
    `SELECT s.*, i.title FROM aftercare_sends s JOIN aftercare_instructions i ON i.id = s.instruction_id WHERE s.appointment_id = $1 ORDER BY s.created_at`, [appointmentId]);
  return rows.map((r) => ({ id: r.id, titulo: r.title, modo: r.mode, enviado: r.delivered, em: r.created_at, por: r.created_by }));
}
