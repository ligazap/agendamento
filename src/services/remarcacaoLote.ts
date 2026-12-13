/**
 * Remarcação em lote (ADR-142).
 *  - Origem: bloqueio de agenda (os agendamentos afetados), ausência de profissional ou lista manual.
 *  - Proposta: para cada agendamento (em ordem de horário), o próximo horário livre a partir da data escolhida, com o mesmo
 *    profissional ou qualquer um da grade; dois itens do lote não recebem o mesmo horário. Cirurgia fica de fora (mapa cirúrgico).
 *  - Confirmação: cada item é remarcado pelo núcleo da agenda (rescheduleAppointment: conflitos, estoque, cobertura e aviso
 *    ao paciente pelo LigaZap). O item que falha fica registrado com o erro, sem desfazer os outros (savepoint por item).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { getProcedure, getProtocol } from './catalog.js';
import { findSlots } from './availability.js';
import * as preferencias from './preferencias.js';
import { rescheduleAppointment } from './appointments.js';
import { afetados } from './bloqueios.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
export const ORIGENS = { bloqueio: 'Bloqueio de agenda', ausencia: 'Ausência do profissional', manual: 'Lista manual' } as const;

export const loteSchema = z.object({
  origem: z.enum(['bloqueio', 'ausencia', 'manual']),
  motivo: z.string().trim().min(5).max(300),
  agendamentos: z.array(z.string().trim().min(3).max(40)).max(100).optional(),
  bloqueio_ids: z.array(z.string().uuid()).max(100).optional(),
  profissional_id: z.string().uuid().optional(),
  ausencia_de: data.optional(),
  ausencia_ate: data.optional(),
  a_partir_de: data.optional(),
  mesmo_profissional: z.boolean().default(true),
}).strict();
export const confirmarSchema = z.object({ ignorar: z.array(z.string().uuid()).max(100).default([]) }).strict();

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rml_${ano}`]);
  return `RML-${ano}-${String(c.value).padStart(6, '0')}`;
}

async function alvos(db: Db, ctx: Ctx, b: z.infer<typeof loteSchema>): Promise<string[]> {
  if (b.origem === 'bloqueio') {
    if (!b.bloqueio_ids?.length) throw new AppError(422, 'BLOQUEIO_OBRIGATORIO', 'Informe os bloqueios');
    return (await afetados(db, b.bloqueio_ids)).map((a: any) => a.id);
  }
  if (b.origem === 'ausencia') {
    if (!b.profissional_id || !b.ausencia_de) throw new AppError(422, 'AUSENCIA_INCOMPLETA', 'Informe o profissional e o período da ausência');
    const ate = b.ausencia_ate ?? b.ausencia_de;
    if (ate < b.ausencia_de) throw new AppError(422, 'DATA_INVALIDA', 'O fim da ausência vem depois do início');
    const { rows } = await db.query(
      `SELECT id FROM appointments WHERE professional_id = $1 AND status IN ('agendado','confirmado') AND start_at > now()
          AND start_at >= ($2::date)::timestamp AT TIME ZONE $4 AND start_at < ($3::date + 1)::timestamp AT TIME ZONE $4 ORDER BY start_at`,
      [b.profissional_id, b.ausencia_de, ate, ctx.timezone]);
    return rows.map((r: any) => r.id);
  }
  if (!b.agendamentos?.length) throw new AppError(422, 'AGENDAMENTOS_OBRIGATORIOS', 'Informe os agendamentos (protocolos)');
  const { rows } = await db.query(`SELECT id, protocol FROM appointments WHERE protocol = ANY($1::text[]) OR id::text = ANY($1::text[])`, [b.agendamentos.map((x) => x.toUpperCase())]);
  const faltam = b.agendamentos.filter((x) => !rows.some((r: any) => r.protocol === x.toUpperCase() || r.id === x));
  if (faltam.length) throw new AppError(404, 'AGENDAMENTO_NAO_ENCONTRADO', `Não encontrado: ${faltam.join(', ')}`);
  return rows.map((r: any) => r.id);
}

const sobrepoe = (a: { s: Date; e: Date }, b: { s: Date; e: Date }) => a.s < b.e && b.s < a.e;

export async function propor(db: Db, ctx: Ctx, b: z.infer<typeof loteSchema>) {
  const ids = [...new Set(await alvos(db, ctx, b))];
  if (!ids.length) throw new AppError(422, 'SEM_AGENDAMENTOS', 'Nenhum agendamento futuro para remarcar');
  const { rows: aps } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.type, a.start_at, a.end_at, a.patient_id, a.procedure_id, a.therapy_protocol_id, a.professional_id FROM appointments a
      WHERE a.id = ANY($1) ORDER BY a.start_at`, [ids]);
  const invalido = aps.find((a: any) => !['agendado', 'confirmado'].includes(a.status) || new Date(a.start_at) <= new Date());
  if (invalido) throw new AppError(422, 'AGENDAMENTO_INVALIDO', `${invalido.protocol} está ${invalido.status === 'agendado' || invalido.status === 'confirmado' ? 'no passado' : invalido.status}`);
  const { rows: [emLote] } = await db.query(
    `SELECT a.protocol, r.code FROM reschedule_batch_items i JOIN reschedule_batches r ON r.id = i.batch_id JOIN appointments a ON a.id = i.appointment_id
      WHERE i.appointment_id = ANY($1) AND r.status = 'proposto' LIMIT 1`, [ids]);
  if (emLote) throw new AppError(409, 'JA_EM_LOTE', `${emLote.protocol} já está no lote ${emLote.code}: confirme ou cancele-o`);
  const de = b.a_partir_de ?? (b.origem === 'ausencia' ? addD(b.ausencia_ate ?? b.ausencia_de!, 1) : hojeDe(ctx));
  if (de < hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A remarcação começa hoje ou depois');
  const cod = await codigo(db, ctx);
  const { rows: [lote] } = await db.query(
    `INSERT INTO reschedule_batches (tenant_id, code, origin, reason, from_date, same_professional, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, cod, b.origem, b.motivo, de, b.mesmo_profissional, ator(ctx)]);
  const usados: { s: Date; e: Date; pf: string | null; rm: string; ch: string | null; eq: string | null; pac: string }[] = [];
  for (const a of aps) {
    let escolhido: any = null, erro: string | null = null;
    if (a.type === 'cirurgia') erro = 'Cirurgia: remarque pelo mapa cirúrgico';
    else {
      const proc = await getProcedure(db, a.procedure_id);
      const prot = a.therapy_protocol_id ? await getProtocol(db, a.therapy_protocol_id, proc) : null;
      const slots = preferencias.ordenar(await preferencias.dePaciente(db, a.patient_id), await findSlots(db, ctx, { procedure: proc, protocol: prot, professionalId: b.mesmo_profissional ? a.professional_id : null,
        from: de, to: addD(de, 30), patientId: a.patient_id, limit: 80, perDay: 20 }), ctx.timezone);
      escolhido = slots.find((s) => {
        const x = { s: new Date(s.start_at), e: new Date(s.end_at) };
        // no lote de ausência, não devolve o horário do próprio período ausente
        if (b.origem === 'ausencia' && sobrepoe(x, { s: new Date(a.start_at), e: new Date(a.end_at) })) return false;
        return !usados.some((u) => sobrepoe(x, u) && (u.pac === a.patient_id || (u.pf && u.pf === s.professional_id)
          || (u.rm === s.room_id && (u.ch ?? null) === (s.chair_id ?? null)) || (u.eq && u.eq === s.equipment_id)));
      }) ?? null;
      if (!escolhido) erro = 'Sem horário livre nos 30 dias seguintes';
    }
    if (escolhido) usados.push({ s: new Date(escolhido.start_at), e: new Date(escolhido.end_at), pf: escolhido.professional_id, rm: escolhido.room_id,
      ch: escolhido.chair_id, eq: escolhido.equipment_id, pac: a.patient_id });
    await db.query(
      `INSERT INTO reschedule_batch_items (tenant_id, batch_id, appointment_id, original_start, proposed_start, proposed_end, professional_id, room_id, equipment_id, chair_id, status, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [ctx.tenantId, lote.id, a.id, a.start_at, escolhido?.start_at ?? null, escolhido?.end_at ?? null, escolhido?.professional_id ?? null, escolhido?.room_id ?? null,
       escolhido?.equipment_id ?? null, escolhido?.chair_id ?? null, escolhido ? 'proposto' : 'sem_horario', erro]);
  }
  await audit(db, ctx, { entity: 'reschedule_batch', entityId: lote.id, action: 'proposta', newStatus: 'proposto', reason: b.motivo,
    diff: { codigo: cod, origem: b.origem, agendamentos: aps.length, a_partir_de: de } });
  return ver(db, ctx, lote.id);
}

export async function confirmar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof confirmarSchema>) {
  const { rows: [l] } = await db.query(`SELECT * FROM reschedule_batches WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Lote de remarcação');
  if (l.status !== 'proposto') throw new AppError(409, 'LOTE_FINALIZADO', `O lote está ${l.status}`);
  const { rows: itens } = await db.query(
    `SELECT i.*, a.procedure_id, a.therapy_protocol_id, a.protocol FROM reschedule_batch_items i JOIN appointments a ON a.id = i.appointment_id
      WHERE i.batch_id = $1 AND i.status = 'proposto' ORDER BY i.original_start`, [id]);
  let remarcados = 0, falhas = 0;
  for (const it of itens) {
    if (b.ignorar.includes(it.id)) { await db.query(`UPDATE reschedule_batch_items SET status = 'ignorado' WHERE id = $1`, [it.id]); continue; }
    await db.query('SAVEPOINT item_lote');
    try {
      const token = encodeSlot({ tn: ctx.tenantId, pc: it.procedure_id, tp: it.therapy_protocol_id, s: new Date(it.proposed_start).toISOString(),
        e: new Date(it.proposed_end).toISOString(), pf: it.professional_id, rm: it.room_id, eq: it.equipment_id, ch: it.chair_id, bd: null });
      const r = await rescheduleAppointment(db, ctx, it.appointment_id, { slot_token: token, motivo: `Lote ${l.code}: ${l.reason}` });
      await db.query('RELEASE SAVEPOINT item_lote');
      await db.query(`UPDATE reschedule_batch_items SET status = 'remarcado', new_appointment_id = $2 WHERE id = $1`, [it.id, r.novo_agendamento.id]);
      remarcados++;
    } catch (e: any) {
      await db.query('ROLLBACK TO SAVEPOINT item_lote');
      await db.query(`UPDATE reschedule_batch_items SET status = 'falhou', error = left($2, 300) WHERE id = $1`, [it.id, e?.message ?? 'erro']);
      falhas++;
    }
  }
  await db.query(`UPDATE reschedule_batches SET status = 'concluido', finished_by = $2, finished_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'reschedule_batch', entityId: id, action: 'confirmacao', oldStatus: 'proposto', newStatus: 'concluido',
    diff: { remarcados, falhas, ignorados: itens.filter((i: any) => b.ignorar.includes(i.id)).length } });
  return ver(db, ctx, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`SELECT status FROM reschedule_batches WHERE id = $1 FOR UPDATE`, [id]);
  if (!l) throw notFound('Lote de remarcação');
  if (l.status !== 'proposto') throw new AppError(409, 'LOTE_FINALIZADO', `O lote está ${l.status}`);
  await db.query(`UPDATE reschedule_batches SET status = 'cancelado', finished_by = $2, finished_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'reschedule_batch', entityId: id, action: 'cancelamento', oldStatus: 'proposto', newStatus: 'cancelado' });
  return ver(db, ctx, id);
}

const fmt = (d: Date | null, tz: string) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null);
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`SELECT * FROM reschedule_batches WHERE id = $1`, [id]);
  if (!l) throw notFound('Lote de remarcação');
  const { rows: itens } = await db.query(
    `SELECT i.*, a.protocol, a.status AS ap_status, p.name AS paciente, p.medical_record, pr.name AS procedimento, pfo.name AS prof_original, pfn.name AS prof_proposto,
            rm.name AS sala, ch.code AS poltrona, na.protocol AS novo_protocolo
       FROM reschedule_batch_items i JOIN appointments a ON a.id = i.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pfo ON pfo.id = a.professional_id LEFT JOIN professionals pfn ON pfn.id = i.professional_id LEFT JOIN rooms rm ON rm.id = i.room_id
       LEFT JOIN chairs ch ON ch.id = i.chair_id LEFT JOIN appointments na ON na.id = i.new_appointment_id
      WHERE i.batch_id = $1 ORDER BY i.original_start`, [id]);
  const tz = ctx.timezone;
  return {
    id: l.id as string, codigo: l.code as string, origem: l.origin as string, origem_nome: ORIGENS[l.origin as keyof typeof ORIGENS], motivo: l.reason as string,
    a_partir_de: l.from_date as string, mesmo_profissional: l.same_professional as boolean, status: l.status as string,
    criado: { em: l.created_at as Date, por: l.created_by as string }, finalizado: l.finished_at ? { em: l.finished_at as Date, por: l.finished_by as string } : null,
    contagem: Object.fromEntries(['proposto', 'sem_horario', 'remarcado', 'ignorado', 'falhou'].map((s) => [s, itens.filter((i: any) => i.status === s).length])),
    itens: itens.map((i: any) => ({
      id: i.id as string, agendamento: { id: i.appointment_id as string, protocolo: i.protocol as string, status: i.ap_status as string, procedimento: i.procedimento as string },
      paciente: { nome: i.paciente as string, prontuario: i.medical_record as string },
      original: { inicio: i.original_start as Date, inicio_local: fmt(i.original_start, tz), profissional: i.prof_original as string | null },
      proposta: i.proposed_start ? { inicio: i.proposed_start as Date, inicio_local: fmt(i.proposed_start, tz), profissional: i.prof_proposto as string | null,
        sala: i.sala as string | null, poltrona: i.poltrona as string | null } : null,
      status: i.status as string, novo_agendamento: i.novo_protocolo as string | null, erro: i.error as string | null,
    })),
  };
}

/** Painel: lotes propostos e os dos últimos 30 dias. */
export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT r.*, count(i.*) FILTER (WHERE i.status = 'proposto')::int AS propostos, count(i.*) FILTER (WHERE i.status = 'remarcado')::int AS remarcados,
            count(i.*) FILTER (WHERE i.status IN ('sem_horario','falhou'))::int AS pendentes, count(i.*)::int AS itens
       FROM reschedule_batches r LEFT JOIN reschedule_batch_items i ON i.batch_id = r.id
      WHERE r.status = 'proposto' OR r.created_at > now() - interval '30 days' GROUP BY r.id ORDER BY (r.status = 'proposto') DESC, r.created_at DESC LIMIT 100`);
  const lotes = rows.map((l: any) => ({ id: l.id as string, codigo: l.code as string, origem: l.origin as string, origem_nome: ORIGENS[l.origin as keyof typeof ORIGENS],
    motivo: l.reason as string, status: l.status as string, criado: { em: l.created_at as Date, por: l.created_by as string },
    itens: l.itens as number, propostos: l.propostos as number, remarcados: l.remarcados as number, pendentes: l.pendentes as number }));
  void ctx;
  return { contagem: { abertos: lotes.filter((l) => l.status === 'proposto').length, remarcados_30_dias: lotes.reduce((s, l) => s + l.remarcados, 0),
    sem_horario: lotes.reduce((s, l) => s + l.pendentes, 0) }, lotes };
}
