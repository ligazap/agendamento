/**
 * Transporte do paciente (ADR-144).
 *  - Pedido ligado ao agendamento: TFD, ambulância, van da prefeitura, carro do hospital ou outro, com o local e o horário
 *    de embarque (no dia do agendamento, antes do início), a volta, o acompanhante e a mobilidade.
 *  - Fluxo: solicitado → confirmado (referência do transportador) → realizado; ou cancelado com motivo.
 *  - Agendamento cancelado, remarcado ou com falta: o gatilho do banco marca o pedido pendente para revisão. A recepção
 *    transfere o pedido para o novo agendamento (volta a solicitado, para reconfirmar) ou cancela.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
export const TIPOS = { tfd: 'TFD (tratamento fora do domicílio)', ambulancia: 'Ambulância', van_prefeitura: 'Van da prefeitura', carro_hospital: 'Carro do hospital', outro: 'Outro' } as const;
export const MOBILIDADE = { deambula: 'Deambula', cadeira_de_rodas: 'Cadeira de rodas', maca: 'Maca' } as const;

export const pedidoSchema = z.object({
  agendamento: z.string().trim().min(3).max(40),
  tipo: z.enum(Object.keys(TIPOS) as [keyof typeof TIPOS]),
  transportador: z.string().trim().min(2).max(120).optional(),
  local_embarque: z.string().trim().min(3).max(200),
  horario_embarque: hora,
  volta: z.boolean().default(true),
  acompanhante: z.boolean().default(false),
  mobilidade: z.enum(Object.keys(MOBILIDADE) as [keyof typeof MOBILIDADE]).default('deambula'),
  observacao: z.string().trim().max(500).optional(),
}).strict();
export const confirmarSchema = z.object({ referencia: z.string().trim().min(2).max(80) }).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const transferirSchema = z.object({ agendamento: z.string().trim().min(3).max(40), horario_embarque: hora.optional() }).strict();
export const listaSchema = z.object({ de: data.optional(), ate: data.optional() });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `trp_${ano}`]);
  return `TRP-${ano}-${String(c.value).padStart(6, '0')}`;
}

const SQL = `SELECT t.*, a.protocol, a.start_at, a.status AS ap_status, p.name AS paciente, p.medical_record, pr.name AS procedimento
               FROM transport_requests t JOIN appointments a ON a.id = t.appointment_id JOIN patients p ON p.id = t.patient_id JOIN procedures pr ON pr.id = a.procedure_id`;
const view = (t: any, tz: string) => ({
  id: t.id as string, codigo: t.code as string, paciente: { id: t.patient_id as string, nome: t.paciente as string, prontuario: t.medical_record as string },
  agendamento: { id: t.appointment_id as string, protocolo: t.protocol as string, inicio: t.start_at as Date, status: t.ap_status as string, procedimento: t.procedimento as string,
    inicio_local: new Date(t.start_at).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) },
  tipo: t.kind as string, tipo_nome: TIPOS[t.kind as keyof typeof TIPOS], transportador: t.provider as string | null, local_embarque: t.pickup_place as string,
  embarque: t.pickup_at as Date, embarque_local: new Date(t.pickup_at).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
  volta: t.return_trip as boolean, acompanhante: t.companion as boolean, mobilidade: t.mobility as string, mobilidade_nome: MOBILIDADE[t.mobility as keyof typeof MOBILIDADE],
  observacao: t.notes as string | null, status: t.status as string, solicitado: { em: t.requested_at as Date, por: t.requested_by as string },
  confirmacao: t.confirmed_at ? { em: t.confirmed_at as Date, por: t.confirmed_by as string, referencia: t.confirmation_ref as string | null } : null,
  realizado_em: t.done_at as Date | null, motivo_cancelamento: t.cancel_reason as string | null,
  revisao: t.needs_review ? (t.review_reason as string) : null,
});

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`${SQL} WHERE t.id = $1`, [id]);
  if (!t) throw notFound('Pedido de transporte');
  return view(t, ctx.timezone);
}

async function agendamentoAtivo(db: Db, protocolo: string) {
  const { rows: [a] } = await db.query(`SELECT id, protocol, patient_id, start_at, status FROM appointments WHERE protocol = upper($1) OR id::text = $1`, [protocolo]);
  if (!a) throw new AppError(404, 'AGENDAMENTO_NAO_ENCONTRADO', `Agendamento ${protocolo} não encontrado`);
  if (!['agendado', 'confirmado'].includes(a.status) || new Date(a.start_at) <= new Date())
    throw new AppError(422, 'AGENDAMENTO_INVALIDO', `O agendamento ${a.protocol} não é futuro e ativo (${a.status})`);
  return a;
}
async function embarque(db: Db, ctx: Ctx, a: any, hhmm: string) {
  const { rows: [r] } = await db.query(`SELECT ((($1::timestamptz AT TIME ZONE $3)::date) + $2::time) AT TIME ZONE $3 AS t`, [a.start_at, hhmm, ctx.timezone]);
  if (new Date(r.t) >= new Date(a.start_at)) throw new AppError(422, 'EMBARQUE_APOS_AGENDAMENTO', 'O embarque precisa ser antes do horário do agendamento');
  return r.t as Date;
}

export async function solicitar(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  const a = await agendamentoAtivo(db, b.agendamento);
  const { rows: [dup] } = await db.query(`SELECT code FROM transport_requests WHERE appointment_id = $1 AND status IN ('solicitado','confirmado')`, [a.id]);
  if (dup) throw new AppError(409, 'TRANSPORTE_EXISTENTE', `O agendamento já tem o transporte ${dup.code}`);
  const t = await embarque(db, ctx, a, b.horario_embarque);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO transport_requests (tenant_id, code, appointment_id, patient_id, kind, provider, pickup_place, pickup_at, return_trip, companion, mobility, notes, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [ctx.tenantId, cod, a.id, a.patient_id, b.tipo, b.transportador ?? null, b.local_embarque, t, b.volta, b.acompanhante, b.mobilidade, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'transport_request', entityId: r.id, action: 'solicitacao', newStatus: 'solicitado', diff: { codigo: cod, agendamento: a.protocol, tipo: b.tipo } });
  return ver(db, ctx, r.id);
}

async function travar(db: Db, id: string) {
  const { rows: [t] } = await db.query(`SELECT * FROM transport_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Pedido de transporte');
  if (['realizado', 'cancelado'].includes(t.status)) throw new AppError(409, 'TRANSPORTE_FINALIZADO', `O transporte está ${t.status}`);
  return t;
}

export async function confirmar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof confirmarSchema>) {
  const t = await travar(db, id);
  if (t.status !== 'solicitado') throw new AppError(409, 'JA_CONFIRMADO', 'O transporte já foi confirmado');
  if (t.needs_review) throw new AppError(409, 'TRANSPORTE_EM_REVISAO', `${t.review_reason}: transfira para o novo agendamento ou cancele`);
  await db.query(`UPDATE transport_requests SET status = 'confirmado', confirmed_by = $2, confirmed_at = now(), confirmation_ref = $3 WHERE id = $1`, [id, ator(ctx), b.referencia]);
  await audit(db, ctx, { entity: 'transport_request', entityId: id, action: 'confirmacao', oldStatus: 'solicitado', newStatus: 'confirmado', diff: { referencia: b.referencia } });
  return ver(db, ctx, id);
}

export async function realizar(db: Db, ctx: Ctx, id: string) {
  const t = await travar(db, id);
  if (t.status !== 'confirmado') throw new AppError(409, 'NAO_CONFIRMADO', 'Só o transporte confirmado pode ser realizado');
  if (t.needs_review) throw new AppError(409, 'TRANSPORTE_EM_REVISAO', `${t.review_reason}: transfira para o novo agendamento ou cancele`);
  await db.query(`UPDATE transport_requests SET status = 'realizado', done_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'transport_request', entityId: id, action: 'realizacao', oldStatus: 'confirmado', newStatus: 'realizado' });
  return ver(db, ctx, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const t = await travar(db, id);
  await db.query(`UPDATE transport_requests SET status = 'cancelado', cancel_reason = $2, needs_review = false, review_reason = NULL WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'transport_request', entityId: id, action: 'cancelamento', oldStatus: t.status, newStatus: 'cancelado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function transferir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof transferirSchema>) {
  const t = await travar(db, id);
  const a = await agendamentoAtivo(db, b.agendamento);
  if (a.patient_id !== t.patient_id) throw new AppError(422, 'OUTRO_PACIENTE', 'O agendamento é de outro paciente');
  if (a.id === t.appointment_id) throw new AppError(422, 'MESMO_AGENDAMENTO', 'O transporte já é deste agendamento');
  const hhmm = b.horario_embarque ?? new Date(t.pickup_at).toLocaleTimeString('sv-SE', { timeZone: ctx.timezone, hour: '2-digit', minute: '2-digit' });
  const novo = await embarque(db, ctx, a, hhmm);
  await db.query(
    `UPDATE transport_requests SET appointment_id = $2, pickup_at = $3, status = 'solicitado', confirmed_by = NULL, confirmed_at = NULL, confirmation_ref = NULL,
            needs_review = false, review_reason = NULL WHERE id = $1`, [id, a.id, novo]);
  await audit(db, ctx, { entity: 'transport_request', entityId: id, action: 'transferencia', oldStatus: t.status, newStatus: 'solicitado',
    diff: { de: t.appointment_id, para: a.protocol, embarque: novo } });
  return ver(db, ctx, id);
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE t.patient_id = $1 ORDER BY t.pickup_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, transportes: rows.map((t: any) => view(t, ctx.timezone)) };
}

/** Painel: pedidos ativos do período (padrão: hoje e 7 dias) e todos os que estão em revisão. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const de = q.de ?? hojeDe(ctx);
  const ate = q.ate ?? new Date(Date.parse(de + 'T12:00:00Z') + 7 * 86_400_000).toISOString().slice(0, 10);
  if (ate < de) throw new AppError(422, 'DATA_INVALIDA', 'O fim vem depois do início');
  const { rows } = await db.query(
    `${SQL} WHERE (t.status IN ('solicitado','confirmado') AND t.needs_review)
        OR (t.pickup_at >= ($1::date)::timestamp AT TIME ZONE $3 AND t.pickup_at < ($2::date + 1)::timestamp AT TIME ZONE $3)
      ORDER BY t.needs_review DESC, t.pickup_at LIMIT 500`, [de, ate, ctx.timezone]);
  const lista = rows.map((t: any) => view(t, ctx.timezone));
  return {
    periodo: { de, ate },
    contagem: { pedidos: lista.length, solicitados: lista.filter((t) => t.status === 'solicitado').length, confirmados: lista.filter((t) => t.status === 'confirmado').length,
      em_revisao: lista.filter((t) => t.revisao && ['solicitado', 'confirmado'].includes(t.status)).length,
      maca_ou_cadeira: lista.filter((t) => t.mobilidade !== 'deambula' && ['solicitado', 'confirmado'].includes(t.status)).length },
    transportes: lista,
  };
}
