/**
 * Substituição de profissional (ADR-154).
 *  - Proposta: os agendamentos futuros (agendado/confirmado) do profissional no período passam, no MESMO horário, para um
 *    substituto: o indicado ou um profissional ativo da mesma especialidade. Ele precisa ter grade ativa naquele dia e horário
 *    (mesmo tipo e procedimento; a sala é a da grade) e estar livre (slot_conflicts). Dois itens não usam o mesmo substituto
 *    ou sala no mesmo horário. Cirurgia fica de fora (mapa cirúrgico); sem substituto, o item segue para a remarcação em lote.
 *  - Aplicação: cada item é remarcado pelo núcleo da agenda (rescheduleAppointment: conflitos, estoque, cobertura e aviso ao
 *    paciente pelo LigaZap), com savepoint por item: o que falha fica registrado sem desfazer os outros.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { encodeSlot } from '../lib/slotToken.js';
import { audit } from './audit.js';
import { rescheduleAppointment } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const propostaSchema = z.object({
  profissional_id: z.string().uuid(),
  substituto_id: z.string().uuid().optional(),
  de: data,
  ate: data,
  motivo: z.string().trim().min(5).max(300),
}).strict();
export const aplicarSchema = z.object({ ignorar: z.array(z.string().uuid()).max(200).default([]) }).strict();

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `sub_${ano}`]);
  return `SUB-${ano}-${String(c.value).padStart(6, '0')}`;
}

const sobrepoe = (a: { s: Date; e: Date }, b: { s: Date; e: Date }) => a.s < b.e && b.s < a.e;

export async function propor(db: Db, ctx: Ctx, b: z.infer<typeof propostaSchema>) {
  if (b.ate < b.de) throw new AppError(422, 'DATA_INVALIDA', 'O fim do período vem depois do início');
  if (b.de < hojeDe(ctx)) throw new AppError(422, 'DATA_PASSADA', 'O período começa hoje ou depois');
  if ((Date.parse(b.ate) - Date.parse(b.de)) / 86_400_000 > 62) throw new AppError(422, 'PERIODO_LONGO', 'O período tem no máximo 62 dias');
  if (b.substituto_id === b.profissional_id) throw new AppError(422, 'SUBSTITUTO_INVALIDO', 'O substituto é outro profissional');
  const { rows: [pf] } = await db.query(`SELECT id, name, specialty_id FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  if (b.substituto_id) {
    const { rows: [s] } = await db.query(`SELECT active FROM professionals WHERE id = $1`, [b.substituto_id]);
    if (!s) throw notFound('Substituto');
    if (!s.active) throw new AppError(422, 'SUBSTITUTO_INATIVO', 'O substituto está inativo');
  } else if (!pf.specialty_id) throw new AppError(422, 'SUBSTITUTO_OBRIGATORIO', 'O profissional não tem especialidade: indique o substituto');

  const { rows: aps } = await db.query(
    `SELECT a.id, a.protocol, a.type, a.start_at, a.end_at, a.patient_id, a.procedure_id, a.equipment_id, a.chair_id FROM appointments a
      WHERE a.professional_id = $1 AND a.status IN ('agendado','confirmado') AND a.start_at > now()
        AND a.start_at >= ($2::date)::timestamp AT TIME ZONE $4 AND a.start_at < ($3::date + 1)::timestamp AT TIME ZONE $4 ORDER BY a.start_at`,
    [b.profissional_id, b.de, b.ate, ctx.timezone]);
  if (!aps.length) throw new AppError(422, 'SEM_AGENDAMENTOS', 'Nenhum agendamento futuro do profissional no período');
  const ids = aps.map((a: any) => a.id);
  const { rows: [aberto] } = await db.query(
    `SELECT a.protocol, s.code FROM professional_substitution_items i JOIN professional_substitutions s ON s.id = i.substitution_id
       JOIN appointments a ON a.id = i.appointment_id WHERE i.appointment_id = ANY($1) AND s.status = 'proposta' LIMIT 1`, [ids]);
  if (aberto) throw new AppError(409, 'JA_EM_SUBSTITUICAO', `${aberto.protocol} já está na substituição ${aberto.code}: aplique ou cancele-a`);

  const cod = await codigo(db, ctx);
  const { rows: [sub] } = await db.query(
    `INSERT INTO professional_substitutions (tenant_id, code, professional_id, substitute_id, from_date, to_date, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, cod, b.profissional_id, b.substituto_id ?? null, b.de, b.ate, b.motivo, ator(ctx)]);
  const usados: { s: Date; e: Date; pf: string; rm: string }[] = [];
  for (const a of aps) {
    let esc: { pf: string; rm: string } | null = null;
    if (a.type !== 'cirurgia') {
      // substitutos com grade que cobre o horário inteiro (no fuso da unidade) e livres nele
      const { rows: cands } = await db.query(
        `SELECT p.id AS pf, t.room_id AS rm FROM professionals p JOIN schedule_templates t ON t.professional_id = p.id AND t.active
          WHERE p.active AND p.id <> $1 AND (CASE WHEN $2::uuid IS NOT NULL THEN p.id = $2 ELSE p.specialty_id = $3 END)
            AND t.appointment_type = $4::appointment_type AND (t.procedure_ids IS NULL OR $5 = ANY(t.procedure_ids))
            AND t.weekday = extract(isodow FROM $6::timestamptz AT TIME ZONE $11)
            AND ($6::timestamptz AT TIME ZONE $11)::date BETWEEN t.valid_from AND coalesce(t.valid_until, 'infinity'::date)
            AND grade_semana_ok(t.valid_from, t.week_interval, ($6::timestamptz AT TIME ZONE $11)::date)
            AND ($6::timestamptz AT TIME ZONE $11)::time >= t.start_time AND ($7::timestamptz AT TIME ZONE $11)::time <= t.end_time
            AND ($7::timestamptz AT TIME ZONE $11)::date = ($6::timestamptz AT TIME ZONE $11)::date
            AND cardinality(slot_conflicts($4::appointment_type, p.id, t.room_id, $8, $9, $6, $7, $10, false, $12)) = 0
          ORDER BY p.name, t.room_id`,
        [b.profissional_id, b.substituto_id ?? null, pf.specialty_id, a.type, a.procedure_id, a.start_at, a.end_at, a.equipment_id, a.chair_id,
         a.patient_id, ctx.timezone, a.id]);
      const x = { s: new Date(a.start_at), e: new Date(a.end_at) };
      esc = cands.find((c: any) => !usados.some((u) => sobrepoe(x, u) && (u.pf === c.pf || u.rm === c.rm))) ?? null;
      if (esc) usados.push({ ...x, ...esc });
    }
    await db.query(
      `INSERT INTO professional_substitution_items (tenant_id, substitution_id, appointment_id, original_start, substitute_id, room_id, status, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ctx.tenantId, sub.id, a.id, a.start_at, esc?.pf ?? null, esc?.rm ?? null, esc ? 'proposto' : 'sem_substituto',
       esc ? null : a.type === 'cirurgia' ? 'Cirurgia: troque pelo mapa cirúrgico' : 'Nenhum substituto com grade livre neste horário']);
  }
  await audit(db, ctx, { entity: 'professional_substitution', entityId: sub.id, action: 'proposta', newStatus: 'proposta', reason: b.motivo,
    diff: { codigo: cod, profissional_id: b.profissional_id, substituto_id: b.substituto_id ?? null, de: b.de, ate: b.ate, agendamentos: aps.length } });
  return ver(db, ctx, sub.id);
}

export async function aplicar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aplicarSchema>) {
  const { rows: [s] } = await db.query(`SELECT * FROM professional_substitutions WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Substituição');
  if (s.status !== 'proposta') throw new AppError(409, 'SUBSTITUICAO_FINALIZADA', `A substituição está ${s.status}`);
  const { rows: itens } = await db.query(
    `SELECT i.*, a.procedure_id, a.therapy_protocol_id, a.end_at, a.equipment_id, a.chair_id FROM professional_substitution_items i
       JOIN appointments a ON a.id = i.appointment_id WHERE i.substitution_id = $1 AND i.status = 'proposto' ORDER BY i.original_start`, [id]);
  let aplicados = 0, falhas = 0;
  for (const it of itens) {
    if (b.ignorar.includes(it.id)) { await db.query(`UPDATE professional_substitution_items SET status = 'ignorado' WHERE id = $1`, [it.id]); continue; }
    await db.query('SAVEPOINT item_substituicao');
    try {
      const token = encodeSlot({ tn: ctx.tenantId, pc: it.procedure_id, tp: it.therapy_protocol_id, s: new Date(it.original_start).toISOString(),
        e: new Date(it.end_at).toISOString(), pf: it.substitute_id, rm: it.room_id, eq: it.equipment_id, ch: it.chair_id, bd: null });
      const r = await rescheduleAppointment(db, ctx, it.appointment_id, { slot_token: token, motivo: `Substituição ${s.code}: ${s.reason}` });
      await db.query('RELEASE SAVEPOINT item_substituicao');
      await db.query(`UPDATE professional_substitution_items SET status = 'aplicado', new_appointment_id = $2 WHERE id = $1`, [it.id, r.novo_agendamento.id]);
      aplicados++;
    } catch (e: any) {
      await db.query('ROLLBACK TO SAVEPOINT item_substituicao');
      await db.query(`UPDATE professional_substitution_items SET status = 'falhou', error = left($2, 300) WHERE id = $1`, [it.id, e?.message ?? 'erro']);
      falhas++;
    }
  }
  await db.query(`UPDATE professional_substitutions SET status = 'aplicada', finished_by = $2, finished_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_substitution', entityId: id, action: 'aplicacao', oldStatus: 'proposta', newStatus: 'aplicada',
    diff: { aplicados, falhas, ignorados: itens.filter((i: any) => b.ignorar.includes(i.id)).length } });
  return ver(db, ctx, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`SELECT status FROM professional_substitutions WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Substituição');
  if (s.status !== 'proposta') throw new AppError(409, 'SUBSTITUICAO_FINALIZADA', `A substituição está ${s.status}`);
  await db.query(`UPDATE professional_substitutions SET status = 'cancelada', finished_by = $2, finished_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'professional_substitution', entityId: id, action: 'cancelamento', oldStatus: 'proposta', newStatus: 'cancelada' });
  return ver(db, ctx, id);
}

const fmt = (d: Date | null, tz: string) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null);
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(
    `SELECT s.*, p.name AS profissional, q.name AS substituto FROM professional_substitutions s JOIN professionals p ON p.id = s.professional_id
       LEFT JOIN professionals q ON q.id = s.substitute_id WHERE s.id = $1`, [id]);
  if (!s) throw notFound('Substituição');
  const { rows: itens } = await db.query(
    `SELECT i.*, a.protocol, a.status AS ap_status, pa.name AS paciente, pa.medical_record, pr.name AS procedimento, q.name AS substituto, rm.name AS sala,
            na.protocol AS novo_protocolo
       FROM professional_substitution_items i JOIN appointments a ON a.id = i.appointment_id JOIN patients pa ON pa.id = a.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals q ON q.id = i.substitute_id LEFT JOIN rooms rm ON rm.id = i.room_id
       LEFT JOIN appointments na ON na.id = i.new_appointment_id WHERE i.substitution_id = $1 ORDER BY i.original_start`, [id]);
  return {
    id: s.id as string, codigo: s.code as string, status: s.status as string, motivo: s.reason as string,
    profissional: { id: s.professional_id as string, nome: s.profissional as string },
    substituto: s.substitute_id ? { id: s.substitute_id as string, nome: s.substituto as string } : null,
    de: s.from_date as string, ate: s.to_date as string,
    criado: { em: s.created_at as Date, por: s.created_by as string }, finalizado: s.finished_at ? { em: s.finished_at as Date, por: s.finished_by as string } : null,
    contagem: Object.fromEntries(['proposto', 'sem_substituto', 'aplicado', 'ignorado', 'falhou'].map((x) => [x, itens.filter((i: any) => i.status === x).length])),
    itens: itens.map((i: any) => ({
      id: i.id as string, status: i.status as string, erro: i.error as string | null,
      agendamento: { id: i.appointment_id as string, protocolo: i.protocol as string, status: i.ap_status as string, procedimento: i.procedimento as string },
      paciente: { nome: i.paciente as string, prontuario: i.medical_record as string },
      inicio: i.original_start as Date, inicio_local: fmt(i.original_start, ctx.timezone),
      substituto: i.substitute_id ? { id: i.substitute_id as string, nome: i.substituto as string, sala: i.sala as string | null } : null,
      novo_agendamento: i.novo_protocolo as string | null,
    })),
  };
}

/** Painel: substituições propostas e as dos últimos 30 dias. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT s.id, s.code, s.status, s.reason, s.from_date, s.to_date, s.created_at, p.name AS profissional, q.name AS substituto,
            count(i.*)::int AS itens, count(i.*) FILTER (WHERE i.status = 'proposto')::int AS propostos,
            count(i.*) FILTER (WHERE i.status = 'aplicado')::int AS aplicados, count(i.*) FILTER (WHERE i.status IN ('sem_substituto','falhou'))::int AS pendentes
       FROM professional_substitutions s JOIN professionals p ON p.id = s.professional_id LEFT JOIN professionals q ON q.id = s.substitute_id
       LEFT JOIN professional_substitution_items i ON i.substitution_id = s.id
      WHERE s.status = 'proposta' OR s.created_at > now() - interval '30 days' GROUP BY s.id, p.name, q.name
      ORDER BY (s.status = 'proposta') DESC, s.created_at DESC LIMIT 100`);
  const lista = rows.map((s: any) => ({ id: s.id as string, codigo: s.code as string, status: s.status as string, motivo: s.reason as string,
    profissional: s.profissional as string, substituto: s.substituto as string | null, de: s.from_date as string, ate: s.to_date as string, criado_em: s.created_at as Date,
    itens: s.itens as number, propostos: s.propostos as number, aplicados: s.aplicados as number, pendentes: s.pendentes as number }));
  return { contagem: { abertas: lista.filter((s) => s.status === 'proposta').length, aplicados_30_dias: lista.reduce((n, s) => n + s.aplicados, 0),
    sem_substituto: lista.filter((s) => s.status === 'proposta').reduce((n, s) => n + s.pendentes, 0) }, substituicoes: lista };
}
