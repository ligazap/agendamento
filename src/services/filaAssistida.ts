/**
 * Fila e recepção, leva 8 (ADR-598 a 604).
 *  - Senha pelo WhatsApp (ADR-598): com a regra ligada, a senha emitida (recepção, portal ou totem) sai pelo LigaZap
 *    (evento queue.ticket_issued) com a sala e o link de acompanhamento; sem o nome do procedimento. Feito em chamada.gerarSenha.
 *  - Chamada assistida (ADR-599): a senha marcada (visual, auditiva, mobilidade, cognitiva ou outro, com observação)
 *    aparece em destaque e a chamada avisa a recepção para buscar o paciente pessoalmente.
 *  - Volta à sala (ADR-600): o paciente em atendimento que sai para exame ou medicação volta a aguardar com a mesma senha,
 *    na frente da fila da sala (ou de outra sala), com o motivo.
 *  - Espera dos prioritários (ADR-601): espera até a 1ª chamada dos prioritários (Lei 10.048) x demais, por dia e sala,
 *    com média, p90 e quantos passaram do limite.
 *  - Presença dos médicos (ADR-602): chegada e saída no dia; quem tem agenda hoje e não chegou depois do 1º horário fica em atraso.
 *  - Desistências da fila (ADR-603): quem foi embora sem atendimento, com motivo padronizado; a senha e o agendamento são
 *    cancelados (sem taxa); relatório com a taxa por dia e sala.
 *  - Atendimentos de balcão (ADR-604): registro rápido do que não tem senha, com a contagem por tipo, hora e atendente.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { ver } from './chamada.js';
import { getAppointment, releaseAppointment } from './appointments.js';   // importação circular: só dentro das funções

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodo = z.object({ de: data, ate: data }).refine((q) => q.ate >= q.de, { message: 'ate antes de de', path: ['ate'] })
  .refine((q) => (Date.parse(q.ate) - Date.parse(q.de)) / 864e5 <= 31, { message: 'até 31 dias', path: ['ate'] });
const nomeDe = (m: Record<string, string>) => (k: string | null) => (k ? m[k] ?? k : null);

async function senhaDeHoje(db: Db, ctx: Ctx, id: string) {
  const { rows: [q] } = await db.query(`SELECT q.*, a.status AS ag_status FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id WHERE q.id = $1 FOR UPDATE OF q`, [id]);
  if (!q) throw notFound('Senha');
  if (q.day !== diaIso(new Date(), ctx.timezone)) throw new AppError(409, 'SENHA_DE_OUTRO_DIA', 'A senha é de outro dia');
  return q;
}

// ------------------------------------------------------------------ chamada assistida (ADR-599)
export const NECESSIDADES = { visual: 'Deficiência visual', auditiva: 'Deficiência auditiva', mobilidade: 'Mobilidade reduzida', cognitiva: 'Deficiência cognitiva', outro: 'Outro' } as const;
export const assistidaSchema = z.object({
  tipo: z.enum(Object.keys(NECESSIDADES) as [keyof typeof NECESSIDADES]).nullable(),
  obs: z.string().trim().min(2).max(200).optional(),
}).strict().refine((b) => b.tipo !== 'outro' || b.obs, { message: 'Descreva a necessidade', path: ['obs'] });
export async function assistida(db: Db, ctx: Ctx, id: string, b: z.infer<typeof assistidaSchema>) {
  const q = await senhaDeHoje(db, ctx, id);
  if (['cancelado'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', 'A senha está cancelada');
  await db.query(`UPDATE queue_tickets SET assisted_need = $2, assisted_note = $3 WHERE id = $1`, [id, b.tipo, b.tipo ? b.obs ?? null : null]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: b.tipo ? 'chamada_assistida' : 'chamada_assistida_removida',
    diff: { senha: q.code, de: q.assisted_need, para: b.tipo } });
  return ver(db, id);
}

// ------------------------------------------------------------------ volta à sala (ADR-600)
export const voltaSchema = z.object({ motivo: z.string().trim().min(3).max(200), sala_id: uuid.optional() }).strict();
export async function voltarSala(db: Db, ctx: Ctx, id: string, b: z.infer<typeof voltaSchema>) {
  const q = await senhaDeHoje(db, ctx, id);
  if (q.status !== 'em_atendimento') throw new AppError(409, 'NAO_EM_ATENDIMENTO', 'Só volta à sala a senha em atendimento');
  if (q.ag_status !== 'em_atendimento') throw new AppError(409, 'ATENDIMENTO_ENCERRADO', 'O atendimento já foi encerrado');
  let sala = q.room_id;
  if (b.sala_id) {
    const { rows: [r] } = await db.query(`SELECT id FROM rooms WHERE id = $1 AND active`, [b.sala_id]);
    if (!r) throw notFound('Sala');
    sala = r.id;
  }
  await db.query(`UPDATE queue_tickets SET status = 'aguardando', room_id = $2, returned_at = now(), return_count = return_count + 1, return_reason = $3
                   WHERE id = $1`, [id, sala, b.motivo]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'volta_a_sala', oldStatus: 'em_atendimento', newStatus: 'aguardando',
    reason: b.motivo, diff: { senha: q.code, sala_mudou: sala !== q.room_id, vez: q.return_count + 1 } });
  return ver(db, id);
}

// ------------------------------------------------------------------ desistências (ADR-603)
export const DESISTENCIAS = { demora: 'Demora no atendimento', mal_estar: 'Passou mal', compromisso: 'Outro compromisso',
  outro_servico: 'Foi atendido em outro serviço', sem_motivo: 'Saiu sem avisar', outro: 'Outro' } as const;
export const desistenciaSchema = z.object({
  motivo: z.enum(Object.keys(DESISTENCIAS) as [keyof typeof DESISTENCIAS]),
  obs: z.string().trim().min(2).max(150).optional(),
}).strict().refine((b) => b.motivo !== 'outro' || b.obs, { message: 'Descreva o motivo', path: ['obs'] });
export async function desistir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desistenciaSchema>) {
  const q = await senhaDeHoje(db, ctx, id);
  if (!['aguardando', 'chamado', 'ausente'].includes(q.status)) throw new AppError(409, 'TRANSICAO_INVALIDA', `A senha está "${q.status}"`);
  const texto = `Desistiu: ${DESISTENCIAS[b.motivo]}${b.obs ? ` (${b.obs})` : ''}`.slice(0, 200);
  await db.query(`UPDATE queue_tickets SET status = 'cancelado', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3, gave_up = true, give_up_reason = $4
                   WHERE id = $1`, [id, ator(ctx), texto, b.motivo]);
  // o agendamento sai da agenda (sem taxa de cancelamento): o horário volta e a fila de espera é avisada
  let agendamento = q.ag_status;
  if (['agendado', 'confirmado'].includes(q.ag_status)) {
    await releaseAppointment(db, ctx, await getAppointment(db, ctx, q.appointment_id, true), 'cancelado', texto);
    agendamento = 'cancelado';
  }
  await audit(db, ctx, { entity: 'queue_ticket', entityId: id, action: 'desistencia', oldStatus: q.status, newStatus: 'cancelado', reason: texto,
    diff: { senha: q.code, motivo: b.motivo, agendamento } });
  return ver(db, id);
}

export const relatorioSchema = periodo.and(z.object({ limite: z.coerce.number().int().min(5).max(240).default(30) }));
export async function desistencias(db: Db, ctx: Ctx, q: z.infer<typeof periodo>) {
  const { rows } = await db.query(
    `SELECT q.day::text AS dia, r.name AS sala, count(*)::int AS senhas, count(*) FILTER (WHERE q.gave_up)::int AS desistencias
       FROM queue_tickets q JOIN rooms r ON r.id = q.room_id
      WHERE q.day BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 1, 2`, [q.de, q.ate]);
  const { rows: mot } = await db.query(
    `SELECT give_up_reason AS motivo, count(*)::int AS n, round(avg(extract(epoch FROM cancelled_at - arrived_at) / 60))::int AS espera_media_min
       FROM queue_tickets WHERE gave_up AND day BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [q.de, q.ate]);
  const { rows: lista } = await db.query(
    `SELECT q.id, q.code, q.day::text AS dia, q.give_up_reason, q.cancel_reason, q.arrived_at, q.cancelled_at, r.name AS sala, p.name AS paciente
       FROM queue_tickets q JOIN rooms r ON r.id = q.room_id JOIN patients p ON p.id = q.patient_id
      WHERE q.gave_up AND q.day BETWEEN $1 AND $2 ORDER BY q.cancelled_at DESC LIMIT 200`, [q.de, q.ate]);
  const senhas = rows.reduce((s: number, r: any) => s + r.senhas, 0), des = rows.reduce((s: number, r: any) => s + r.desistencias, 0);
  const taxa = (d: number, n: number) => (n ? Math.round((d / n) * 1000) / 10 : 0);
  return {
    de: q.de, ate: q.ate, totais: { senhas, desistencias: des, taxa_pct: taxa(des, senhas) },
    por_dia_sala: rows.map((r: any) => ({ dia: r.dia, sala: r.sala, senhas: r.senhas, desistencias: r.desistencias, taxa_pct: taxa(r.desistencias, r.senhas) })),
    por_motivo: mot.map((m: any) => ({ motivo: m.motivo, nome: DESISTENCIAS[m.motivo as keyof typeof DESISTENCIAS], n: m.n, espera_media_min: m.espera_media_min })),
    lista: lista.map((l: any) => ({ id: l.id, senha: l.code, dia: l.dia, sala: l.sala, paciente: l.paciente, motivo: l.give_up_reason,
      detalhe: l.cancel_reason, espera_min: Math.round((new Date(l.cancelled_at).getTime() - new Date(l.arrived_at).getTime()) / 60000) })),
  };
}

// ------------------------------------------------------------------ espera dos prioritários (ADR-601)
export async function esperaPrioritarios(db: Db, ctx: Ctx, q: z.infer<typeof relatorioSchema>) {
  const { rows } = await db.query(
    `WITH e AS (
       SELECT q.day, r.name AS sala, q.priority > 0 AS prio, extract(epoch FROM q.first_called_at - q.arrived_at) / 60 AS min
         FROM queue_tickets q JOIN rooms r ON r.id = q.room_id
        WHERE q.day BETWEEN $1 AND $2 AND q.first_called_at IS NOT NULL)
     SELECT day::text AS dia, sala, prio, count(*)::int AS n, round(avg(min))::int AS media,
            round(percentile_cont(0.9) WITHIN GROUP (ORDER BY min))::int AS p90, count(*) FILTER (WHERE min > $3)::int AS acima
       FROM e GROUP BY 1, 2, 3 ORDER BY 1, 2, 3 DESC`, [q.de, q.ate, q.limite]);
  const { rows: [t] } = await db.query(
    `SELECT count(*) FILTER (WHERE q.priority > 0)::int AS np, round(avg(m) FILTER (WHERE q.priority > 0))::int AS mp,
            count(*) FILTER (WHERE q.priority > 0 AND m > $3)::int AS ap,
            count(*) FILTER (WHERE q.priority = 0)::int AS nd, round(avg(m) FILTER (WHERE q.priority = 0))::int AS md,
            count(*) FILTER (WHERE q.priority = 0 AND m > $3)::int AS ad
       FROM (SELECT q.*, extract(epoch FROM q.first_called_at - q.arrived_at) / 60 AS m FROM queue_tickets q
              WHERE q.day BETWEEN $1 AND $2 AND q.first_called_at IS NOT NULL) q`, [q.de, q.ate, q.limite]);
  const linhas = new Map<string, any>();
  for (const r of rows as any[]) {
    const k = `${r.dia}|${r.sala}`;
    if (!linhas.has(k)) linhas.set(k, { dia: r.dia, sala: r.sala, prioritarios: null, demais: null });
    linhas.get(k)[r.prio ? 'prioritarios' : 'demais'] = { n: r.n, media_min: r.media, p90_min: r.p90, acima_do_limite: r.acima };
  }
  const lista = [...linhas.values()].map((l) => ({ ...l,
    alerta: !!(l.prioritarios && l.demais && l.prioritarios.media_min > l.demais.media_min) }));
  return {
    de: q.de, ate: q.ate, limite_min: q.limite,
    totais: { prioritarios: { n: t.np, media_min: t.mp, acima_do_limite: t.ap }, demais: { n: t.nd, media_min: t.md, acima_do_limite: t.ad } },
    por_dia_sala: lista, alertas: lista.filter((l) => l.alerta).length,
  };
}

// ------------------------------------------------------------------ presença dos médicos (ADR-602)
export const presencaQuerySchema = z.object({ dia: data.optional() });
export const presencaSchema = z.object({ profissional_id: uuid, acao: z.enum(['chegada', 'saida']), obs: z.string().trim().min(2).max(200).optional() }).strict();
export async function presenca(db: Db, ctx: Ctx, q: z.infer<typeof presencaQuerySchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), dia = q.dia ?? hoje;
  const { rows } = await db.query(
    `WITH ag AS (
       SELECT a.professional_id, min(a.start_at) AS primeiro, max(a.end_at) AS ultimo, count(*)::int AS n,
              count(*) FILTER (WHERE a.status IN ('agendado','confirmado'))::int AS a_atender
         FROM appointments a
        WHERE a.professional_id IS NOT NULL AND (a.start_at AT TIME ZONE $2)::date = $1
          AND a.status NOT IN ('cancelado','reagendado') GROUP BY 1)
     SELECT pr.id, pr.name, ag.primeiro, ag.ultimo, coalesce(ag.n, 0) AS n, coalesce(ag.a_atender, 0) AS a_atender,
            pp.arrived_at, pp.arrived_by, pp.left_at, pp.left_by, pp.note
       FROM professionals pr LEFT JOIN ag ON ag.professional_id = pr.id
       LEFT JOIN professional_presence pp ON pp.professional_id = pr.id AND pp.day = $1
      WHERE ag.professional_id IS NOT NULL OR pp.id IS NOT NULL
      ORDER BY ag.primeiro NULLS LAST, pr.name`, [dia, ctx.timezone]);
  const agora = Date.now();
  const lista = rows.map((r: any) => {
    const situacao = r.left_at ? 'saiu' : r.arrived_at ? 'presente'
      : dia === hoje && r.primeiro && new Date(r.primeiro).getTime() < agora ? 'atrasado' : dia < hoje ? 'nao_veio' : 'aguardando';
    return { profissional: { id: r.id, nome: r.name }, agenda: r.n ? { primeiro: r.primeiro, ultimo: r.ultimo, agendamentos: r.n, a_atender: r.a_atender } : null,
      chegada: r.arrived_at ? { em: r.arrived_at, por: r.arrived_by } : null, saida: r.left_at ? { em: r.left_at, por: r.left_by } : null,
      obs: r.note, situacao,
      atraso_min: situacao === 'atrasado' ? Math.round((agora - new Date(r.primeiro).getTime()) / 60000)
        : r.arrived_at && r.primeiro ? Math.max(0, Math.round((new Date(r.arrived_at).getTime() - new Date(r.primeiro).getTime()) / 60000)) : null };
  });
  const conta = (s: string) => lista.filter((l: any) => l.situacao === s).length;
  return { dia, hoje: dia === hoje, resumo: { com_agenda: lista.filter((l: any) => l.agenda).length, presentes: conta('presente'), atrasados: conta('atrasado'),
    sairam: conta('saiu'), aguardando: conta('aguardando'), nao_vieram: conta('nao_veio') }, profissionais: lista };
}
export async function registrarPresenca(db: Db, ctx: Ctx, b: z.infer<typeof presencaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows: [pr] } = await db.query(`SELECT id, name FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr) throw notFound('Profissional');
  const { rows: [pp] } = await db.query(`SELECT * FROM professional_presence WHERE professional_id = $1 AND day = $2 FOR UPDATE`, [pr.id, hoje]);
  if (b.acao === 'chegada') {
    if (pp) throw new AppError(409, 'JA_CHEGOU', `${pr.name} já chegou hoje`);
    const { rows: [n] } = await db.query(
      `INSERT INTO professional_presence (tenant_id, professional_id, day, arrived_by, note) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [ctx.tenantId, pr.id, hoje, ator(ctx), b.obs ?? null]);
    await audit(db, ctx, { entity: 'professional_presence', entityId: n.id, action: 'chegada', diff: { profissional: pr.name } });
  } else {
    if (!pp) throw new AppError(409, 'SEM_CHEGADA', `${pr.name} não teve a chegada registrada hoje`);
    if (pp.left_at) throw new AppError(409, 'JA_SAIU', `${pr.name} já saiu`);
    await db.query(`UPDATE professional_presence SET left_at = now(), left_by = $2, note = coalesce($3, note) WHERE id = $1`, [pp.id, ator(ctx), b.obs ?? null]);
    await audit(db, ctx, { entity: 'professional_presence', entityId: pp.id, action: 'saida', diff: { profissional: pr.name } });
  }
  return presenca(db, ctx, {});
}

// ------------------------------------------------------------------ atendimentos de balcão (ADR-604)
export const BALCAO = { informacao: 'Informação', entrega_documento: 'Entrega de documento', recebimento_documento: 'Recebimento de documento',
  convenio: 'Dúvida de convênio', financeiro: 'Financeiro', agendamento: 'Agendamento no balcão', outro: 'Outro' } as const;
export const balcaoSchema = z.object({
  tipo: z.enum(Object.keys(BALCAO) as [keyof typeof BALCAO]),
  obs: z.string().trim().min(2).max(200).optional(),
  paciente_id: uuid.optional(), guiche_id: uuid.optional(),
}).strict().refine((b) => b.tipo !== 'outro' || b.obs, { message: 'Descreva o atendimento', path: ['obs'] });
export async function registrarBalcao(db: Db, ctx: Ctx, b: z.infer<typeof balcaoSchema>) {
  if (b.paciente_id && !(await db.query(`SELECT 1 FROM patients_data WHERE id = $1`, [b.paciente_id])).rowCount) throw notFound('Paciente');
  if (b.guiche_id && !(await db.query(`SELECT 1 FROM reception_desks WHERE id = $1 AND active`, [b.guiche_id])).rowCount) throw notFound('Guichê');
  const { rows: [n] } = await db.query(
    `INSERT INTO counter_services (tenant_id, kind, note, patient_id, desk_id, served_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
    [ctx.tenantId, b.tipo, b.obs ?? null, b.paciente_id ?? null, b.guiche_id ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'counter_service', entityId: n.id, action: 'registro', diff: { tipo: b.tipo } });
  return { id: n.id, tipo: b.tipo, nome: BALCAO[b.tipo], em: n.created_at };
}
export async function balcao(db: Db, ctx: Ctx, q: z.infer<typeof periodo>) {
  const base = `FROM counter_services c WHERE (c.created_at AT TIME ZONE $3)::date BETWEEN $1 AND $2`;
  const [tipos, horas, pessoas, lista] = await Promise.all([
    db.query(`SELECT kind, count(*)::int AS n ${base} GROUP BY 1 ORDER BY 2 DESC`, [q.de, q.ate, ctx.timezone]),
    db.query(`SELECT extract(hour FROM c.created_at AT TIME ZONE $3)::int AS h, count(*)::int AS n ${base} GROUP BY 1 ORDER BY 1`, [q.de, q.ate, ctx.timezone]),
    db.query(`SELECT served_by, count(*)::int AS n ${base} GROUP BY 1 ORDER BY 2 DESC LIMIT 30`, [q.de, q.ate, ctx.timezone]),
    db.query(`SELECT c.id, c.kind, c.note, c.created_at, c.served_by, p.name AS paciente, d.name AS guiche
                FROM counter_services c LEFT JOIN patients p ON p.id = c.patient_id LEFT JOIN reception_desks d ON d.id = c.desk_id
               WHERE (c.created_at AT TIME ZONE $3)::date BETWEEN $1 AND $2 ORDER BY c.created_at DESC LIMIT 100`, [q.de, q.ate, ctx.timezone]),
  ]);
  const nome = nomeDe(BALCAO);
  return {
    de: q.de, ate: q.ate, total: tipos.rows.reduce((s: number, r: any) => s + r.n, 0),
    por_tipo: tipos.rows.map((r: any) => ({ tipo: r.kind, nome: nome(r.kind), n: r.n })),
    por_hora: horas.rows.map((r: any) => ({ hora: r.h, n: r.n })),
    por_atendente: pessoas.rows.map((r: any) => ({ atendente: r.served_by, n: r.n })),
    lista: lista.rows.map((r: any) => ({ id: r.id, tipo: r.kind, nome: nome(r.kind), obs: r.note, em: r.created_at, por: r.served_by, paciente: r.paciente, guiche: r.guiche })),
  };
}
export { periodo as periodoSchema };
