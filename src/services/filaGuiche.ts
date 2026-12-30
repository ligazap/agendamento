/**
 * Fila, guichê e caixa: leva ADR-586 a 593 (migration 250). A chamada, o ausente automático, a pausa no chamar do guichê,
 * a espera na TV e a página do celular ficam em chamada.ts e painel.ts; aqui, as regras e as telas.
 *  - Encerrar a fila do dia (ADR-586): as senhas que sobraram (aguardando, chamada ou ausente) viram canceladas com o
 *    motivo; o dia fica fechado para senha nova. Hoje ou um dia passado, uma vez por dia.
 *  - Ausente automático (ADR-587): limite de chamadas (2 a 10) ou desligado.
 *  - Espera estimada na TV (ADR-589): liga por painel.
 *  - Pausa do guichê (ADR-590): intervalo, almoço, reunião, suporte ou outro (com observação); o guichê em pausa não chama.
 *  - Recado ao consultório (ADR-591): mensagem curta para a sala, com leitura e resposta; urgente fica no topo.
 *  - Fila do caixa (ADR-592): quem terminou o atendimento hoje e tem conta particular em aberto, pela ordem de saída;
 *    o caixa com turno aberto chama na TV ("Senha N005, Caixa 1"). Complementa a lista "a receber" (ADR-042).
 *  - Escala dos guichês (ADR-593): quem fica em qual guichê por turno (manhã, tarde, noite) e a cobertura mínima.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { ver } from './chamada.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const minDe = (de: Date | string, ate: Date | string = new Date()) => Math.max(0, Math.round((new Date(ate).getTime() - new Date(de).getTime()) / 60_000));
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// ------------------------------------------------------------------ regras da fila (ADR-587)
export const regrasSchema = z.object({ ausente_apos: z.number().int().min(2).max(10).nullable().optional(), senha_whatsapp: z.boolean().optional() }).strict()
  .refine((b) => b.ausente_apos !== undefined || b.senha_whatsapp !== undefined, { message: 'Informe ausente_apos ou senha_whatsapp' });
export async function regras(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM queue_rules`);
  return { ausente_apos: (r?.auto_absent_calls ?? null) as number | null, senha_whatsapp: !!r?.whatsapp_ticket, alterado: r ? { em: r.updated_at as Date, por: r.updated_by as string } : null };
}
export async function definirRegras(db: Db, ctx: Ctx, b: z.infer<typeof regrasSchema>) {
  const atual = await regras(db);
  const ausente = b.ausente_apos === undefined ? atual.ausente_apos : b.ausente_apos;
  const whats = b.senha_whatsapp ?? atual.senha_whatsapp;
  await db.query(`INSERT INTO queue_rules (tenant_id, auto_absent_calls, whatsapp_ticket, updated_by) VALUES ($1,$2,$3,$4)
                  ON CONFLICT (tenant_id) DO UPDATE SET auto_absent_calls = EXCLUDED.auto_absent_calls, whatsapp_ticket = EXCLUDED.whatsapp_ticket,
                         updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [ctx.tenantId, ausente, whats, ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_rules', entityId: ctx.tenantId, action: 'alteracao', diff: { ausente_apos: ausente, senha_whatsapp: whats } });
  return regras(db);
}

// ------------------------------------------------------------------ espera estimada na TV (ADR-589)
export const esperaTvSchema = z.object({ ativo: z.boolean() }).strict();
export async function esperaNaTv(db: Db, ctx: Ctx, panelId: string, b: z.infer<typeof esperaTvSchema>) {
  const { rows: [p] } = await db.query(`UPDATE call_panels SET show_wait = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id, name`, [panelId, b.ativo]);
  if (!p) throw notFound('Painel ativo');
  await audit(db, ctx, { entity: 'call_panel', entityId: panelId, action: b.ativo ? 'espera_ligada' : 'espera_desligada' });
  return { id: p.id as string, nome: p.name as string, mostrar_espera: b.ativo };
}

// ------------------------------------------------------------------ encerrar a fila do dia (ADR-586)
export const encerrarSchema = z.object({ dia: dia.optional(), motivo: z.string().trim().min(3).max(200) }).strict();
export const encerramentoSchema = z.object({ dia: dia.optional() });
const ABERTAS = ['aguardando', 'chamado', 'ausente'];
async function senhasDoDia(db: Db, d: string, encerradas: boolean) {
  const { rows } = await db.query(
    `SELECT q.id, q.code, q.status, q.call_count, q.arrived_at, q.cancelled_at, q.desk_stage, p.name, p.medical_record, r.name AS sala
       FROM queue_tickets q JOIN patients p ON p.id = q.patient_id JOIN rooms r ON r.id = q.room_id
      WHERE q.day = $1 AND ${encerradas ? 'q.day_closed' : `q.status = ANY($2::text[])`} ORDER BY q.arrived_at`, encerradas ? [d] : [d, ABERTAS]);
  return rows.map((q: any) => ({ id: q.id as string, senha: q.code as string, situacao: q.status as string, chamadas: q.call_count as number,
    no_guiche: ['guiche', 'chamado'].includes(q.desk_stage ?? ''), paciente: { nome: q.name as string, prontuario: q.medical_record as string },
    sala: q.sala as string, chegada_em: q.arrived_at as Date, espera_min: minDe(q.arrived_at, q.cancelled_at ?? new Date()) }));
}
export async function encerramento(db: Db, ctx: Ctx, q: z.infer<typeof encerramentoSchema>) {
  const d = q.dia ?? diaIso(new Date(), ctx.timezone);
  const { rows: [c] } = await db.query(`SELECT * FROM queue_day_closures WHERE day = $1`, [d]);
  return { dia: d, encerramento: c ? { id: c.id as string, motivo: c.reason as string, totais: c.counts as Record<string, number>, em: c.closed_at as Date, por: c.closed_by as string } : null,
    abertas: c ? [] : await senhasDoDia(db, d, false), encerradas: c ? await senhasDoDia(db, d, true) : [] };
}
export async function encerrarDia(db: Db, ctx: Ctx, b: z.infer<typeof encerrarSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), d = b.dia ?? hoje;
  if (d > hoje) throw new AppError(422, 'DIA_FUTURO', 'Só se encerra a fila de hoje ou de um dia passado');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('senha:' || $1 || ':' || $2))`, [ctx.tenantId, d]);   // a mesma trava da senha nova
  if ((await db.query(`SELECT 1 FROM queue_day_closures WHERE day = $1`, [d])).rowCount) throw new AppError(409, 'FILA_JA_ENCERRADA', 'A fila desse dia já foi encerrada');
  const { rows } = await db.query(
    `UPDATE queue_tickets q SET status = 'cancelado', day_closed = true, cancelled_at = now(), cancelled_by = $3, cancel_reason = $4
       FROM (SELECT id, status AS antes FROM queue_tickets WHERE day = $1 AND status = ANY($2::text[]) FOR UPDATE) o
      WHERE q.id = o.id RETURNING q.id, o.antes`, [d, ABERTAS, ator(ctx), `Fila encerrada: ${b.motivo}`]);
  const totais: Record<string, number> = { aguardando: 0, chamado: 0, ausente: 0 };
  for (const r of rows as any[]) totais[r.antes]++;
  const { rows: [c] } = await db.query(`INSERT INTO queue_day_closures (tenant_id, day, reason, counts, closed_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, d, b.motivo, JSON.stringify({ ...totais, total: rows.length }), ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_day', entityId: c.id, action: 'encerramento', reason: b.motivo, diff: { dia: d, ...totais, total: rows.length } });
  return encerramento(db, ctx, { dia: d });
}

// ------------------------------------------------------------------ pausa do guichê (ADR-590)
export const PAUSAS = { intervalo: 'Intervalo', almoco: 'Almoço', reuniao: 'Reunião', suporte: 'Suporte (sistema ou equipamento)', outro: 'Outro' } as const;
export const pausaSchema = z.object({ motivo: z.enum(Object.keys(PAUSAS) as [keyof typeof PAUSAS, ...(keyof typeof PAUSAS)[]]),
  observacao: z.string().trim().min(2).max(200).optional() }).strict()
  .refine((b) => b.motivo !== 'outro' || !!b.observacao, { message: 'Descreva o motivo', path: ['observacao'] });
export const pausasSchema = z.object({ dia: dia.optional() });
export async function pausar(db: Db, ctx: Ctx, deskId: string, b: z.infer<typeof pausaSchema>) {
  const { rows: [g] } = await db.query(`SELECT id, name FROM reception_desks WHERE id = $1 AND active`, [deskId]);
  if (!g) throw notFound('Guichê ativo');
  await db.query('SAVEPOINT pausa');
  let id: string;
  try {
    ({ rows: [{ id }] } = await db.query(`INSERT INTO reception_desk_pauses (tenant_id, desk_id, reason, note, started_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [ctx.tenantId, deskId, b.motivo, b.observacao ?? null, ator(ctx)]));
    await db.query('RELEASE SAVEPOINT pausa');
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT pausa');
    if (e?.code === '23505') throw new AppError(409, 'JA_EM_PAUSA', `${g.name} já está em pausa`);
    throw e;
  }
  await audit(db, ctx, { entity: 'reception_desk', entityId: deskId, action: 'pausa', reason: b.observacao, diff: { motivo: b.motivo } });
  return pausas(db, ctx, {});
}
export async function retomar(db: Db, ctx: Ctx, deskId: string) {
  const { rows: [p] } = await db.query(`UPDATE reception_desk_pauses SET ended_at = now(), ended_by = $2 WHERE desk_id = $1 AND ended_at IS NULL RETURNING started_at, reason`,
    [deskId, ator(ctx)]);
  if (!p) throw new AppError(409, 'SEM_PAUSA', 'O guichê não está em pausa');
  await audit(db, ctx, { entity: 'reception_desk', entityId: deskId, action: 'retomada', diff: { motivo: p.reason, minutos: minDe(p.started_at) } });
  return pausas(db, ctx, {});
}
export async function pausas(db: Db, ctx: Ctx, q: z.infer<typeof pausasSchema>) {
  const d = q.dia ?? diaIso(new Date(), ctx.timezone);
  const { rows: gs } = await db.query(`SELECT id, name FROM reception_desks WHERE active ORDER BY name`);
  const { rows: ps } = await db.query(
    `SELECT * FROM reception_desk_pauses WHERE ended_at IS NULL OR (started_at AT TIME ZONE $2)::date = $1::date ORDER BY started_at`, [d, ctx.timezone]);
  const pv = (p: any) => ({ id: p.id as string, motivo: p.reason as keyof typeof PAUSAS, nome: PAUSAS[p.reason as keyof typeof PAUSAS], observacao: p.note as string | null,
    inicio: p.started_at as Date, por: p.started_by as string, fim: p.ended_at as Date | null, minutos: minDe(p.started_at, p.ended_at ?? new Date()) });
  return { dia: d, guiches: gs.map((g: any) => {
    const doG = ps.filter((p: any) => p.desk_id === g.id);
    const aberta = doG.find((p: any) => !p.ended_at);
    const doDia = doG.filter((p: any) => diaIso(new Date(p.started_at), ctx.timezone) === d);
    return { id: g.id as string, nome: g.name as string, em_pausa: aberta ? pv(aberta) : null, pausas: doDia.map(pv), minutos_no_dia: doDia.reduce((s: number, p: any) => s + pv(p).minutos, 0) };
  }) };
}

// ------------------------------------------------------------------ recado ao consultório (ADR-591)
export const recadoSchema = z.object({ sala_id: uuid, senha_id: uuid.optional(), texto: z.string().trim().min(2).max(300), urgente: z.boolean().default(false) }).strict();
export const respostaSchema = z.object({ texto: z.string().trim().min(1).max(300) }).strict();
export const recadosSchema = z.object({ sala_id: uuid.optional(), dia: dia.optional() });
const SQL_REC = `SELECT m.*, r.name AS sala, q.code AS senha FROM room_messages m JOIN rooms r ON r.id = m.room_id LEFT JOIN queue_tickets q ON q.id = m.ticket_id`;
const recView = (m: any) => ({ id: m.id as string, sala: { id: m.room_id as string, nome: m.sala as string }, senha: m.senha as string | null, texto: m.text as string,
  urgente: m.urgent as boolean, enviado: { em: m.sent_at as Date, por: m.sent_by as string },
  lido: m.read_at ? { em: m.read_at as Date, por: m.read_by as string } : null,
  resposta: m.replied_at ? { texto: m.reply as string, em: m.replied_at as Date, por: m.replied_by as string } : null });
export async function recados(db: Db, ctx: Ctx, q: z.infer<typeof recadosSchema>) {
  const d = q.dia ?? diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(`${SQL_REC} WHERE (m.sent_at AT TIME ZONE $1)::date = $2::date AND ($3::uuid IS NULL OR m.room_id = $3)
                                    ORDER BY (m.read_at IS NULL AND m.urgent) DESC, (m.read_at IS NULL) DESC, m.sent_at DESC LIMIT 300`, [ctx.timezone, d, q.sala_id ?? null]);
  const lista = rows.map(recView);
  return { dia: d, nao_lidos: lista.filter((m) => !m.lido).length, recados: lista };
}
async function umRecado(db: Db, id: string) {
  const { rows: [m] } = await db.query(`${SQL_REC} WHERE m.id = $1`, [id]);
  if (!m) throw notFound('Recado');
  return recView(m);
}
export async function enviarRecado(db: Db, ctx: Ctx, b: z.infer<typeof recadoSchema>) {
  if (!(await db.query(`SELECT 1 FROM rooms WHERE id = $1 AND active`, [b.sala_id])).rowCount) throw notFound('Sala');
  if (b.senha_id && !(await db.query(`SELECT 1 FROM queue_tickets WHERE id = $1 AND day = $2`, [b.senha_id, diaIso(new Date(), ctx.timezone)])).rowCount)
    throw new AppError(422, 'SENHA_INVALIDA', 'A senha não é de hoje');
  const { rows: [m] } = await db.query(`INSERT INTO room_messages (tenant_id, room_id, ticket_id, text, urgent, sent_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.sala_id, b.senha_id ?? null, b.texto, b.urgente, ator(ctx)]);
  await audit(db, ctx, { entity: 'room_message', entityId: m.id, action: 'envio', diff: { urgente: b.urgente } });
  return umRecado(db, m.id);
}
export async function lerRecado(db: Db, ctx: Ctx, id: string) {
  const { rowCount } = await db.query(`UPDATE room_messages SET read_by = $2, read_at = now() WHERE id = $1 AND read_at IS NULL`, [id, ator(ctx)]);
  if (rowCount) await audit(db, ctx, { entity: 'room_message', entityId: id, action: 'leitura' });
  return umRecado(db, id);
}
export async function responderRecado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof respostaSchema>) {
  const { rows: [m] } = await db.query(`SELECT replied_at FROM room_messages WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Recado');
  if (m.replied_at) throw new AppError(409, 'JA_RESPONDIDO', 'O recado já foi respondido');
  await db.query(`UPDATE room_messages SET read_by = coalesce(read_by, $2), read_at = coalesce(read_at, now()), reply = $3, replied_by = $2, replied_at = now() WHERE id = $1`,
    [id, ator(ctx), b.texto]);
  await audit(db, ctx, { entity: 'room_message', entityId: id, action: 'resposta' });
  return umRecado(db, id);
}

// ------------------------------------------------------------------ fila do caixa (ADR-592)
export const chamarCaixaSchema = z.object({ caixa_id: uuid }).strict();
export async function filaDoCaixa(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `SELECT q.id, q.code, q.cashier_called_at, q.cashier_call_count, cx.name AS caixa, p.name, p.medical_record, a.protocol, pr.name AS servico,
            coalesce(a.finished_at, q.served_at, a.updated_at) AS saida, f.id AS registro_id, f.amount_expected::float AS valor
       FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id JOIN patients p ON p.id = q.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN cash_registers cx ON cx.id = q.cashier_register_id
      WHERE q.day = $1 AND in_branch(a.branch_id) AND q.status <> 'cancelado' AND a.status = 'realizado' AND f.status = 'particular_pendente' AND f.amount_expected > 0
      ORDER BY saida, q.arrived_at LIMIT 200`, [hoje]);
  const { rows: [t] } = await db.query(`SELECT s.register_id, r.name FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id
                                         WHERE s.status = 'aberto' AND s.operator_id = $1`, [ctx.actorId]);
  return { meu_caixa: t ? { id: t.register_id as string, nome: t.name as string } : null,
    fila: rows.map((r: any) => ({ id: r.id as string, senha: r.code as string, paciente: { nome: r.name as string, prontuario: r.medical_record as string },
      agendamento: { protocolo: r.protocol as string, servico: r.servico as string }, registro_id: r.registro_id as string, valor: r.valor as number,
      saida_em: r.saida as Date, minutos: minDe(r.saida), chamada: r.cashier_called_at ? { caixa: r.caixa as string, em: r.cashier_called_at as Date, vezes: r.cashier_call_count as number } : null })) };
}
export async function chamarCaixa(db: Db, ctx: Ctx, ticketId: string, b: z.infer<typeof chamarCaixaSchema>) {
  const { rows: [s] } = await db.query(`SELECT r.name FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id
                                         WHERE s.register_id = $1 AND s.status = 'aberto' AND s.operator_id = $2 AND r.active`, [b.caixa_id, ctx.actorId]);
  if (!s) throw new AppError(409, 'CAIXA_FECHADO', 'Abra o seu turno neste caixa antes de chamar');
  const { rows: [q] } = await db.query(
    `SELECT q.id, q.code, q.day, f.status::text AS fin, a.status::text AS ag FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id WHERE q.id = $1 AND q.status <> 'cancelado' FOR UPDATE OF q`, [ticketId]);
  if (!q) throw notFound('Senha');
  if (q.day !== diaIso(new Date(), ctx.timezone)) throw new AppError(409, 'SENHA_DE_OUTRO_DIA', 'A senha é de outro dia');
  if (q.ag !== 'realizado' || q.fin !== 'particular_pendente') throw new AppError(422, 'NADA_A_RECEBER', 'A senha não tem conta particular em aberto de atendimento realizado');
  await db.query(`UPDATE queue_tickets SET cashier_register_id = $2, cashier_called_at = now(), cashier_call_count = cashier_call_count + 1, cashier_called_by = $3 WHERE id = $1`,
    [ticketId, b.caixa_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_ticket', entityId: ticketId, action: 'chamada_caixa', diff: { senha: q.code, caixa: s.name } });
  return ver(db, ticketId);
}

// ------------------------------------------------------------------ escala dos guichês (ADR-593)
export const TURNOS = { manha: 'Manhã', tarde: 'Tarde', noite: 'Noite' } as const;
const turno = z.enum(['manha', 'tarde', 'noite']);
export const escalaSchema = z.object({ de: dia, ate: dia }).refine((q) => q.de <= q.ate && Date.parse(q.ate) - Date.parse(q.de) <= 31 * 864e5, 'Período de até 31 dias');
export const escalarSchema = z.object({ guiche_id: uuid, dia, turno, pessoa: z.string().trim().min(2).max(80) }).strict();
export const coberturaSchema = z.object({ minimo: z.number().int().min(0).max(20) }).strict();
export async function escala(db: Db, q: z.infer<typeof escalaSchema>) {
  const { rows: gs } = await db.query(`SELECT id, name FROM reception_desks WHERE active ORDER BY name`);
  const { rows: [c] } = await db.query(`SELECT min_desks FROM reception_desk_settings`);
  const minimo = (c?.min_desks ?? 1) as number;
  const { rows } = await db.query(`SELECT s.*, d.name AS guiche FROM reception_desk_shifts s JOIN reception_desks d ON d.id = s.desk_id
                                    WHERE s.active AND s.day BETWEEN $1::date AND $2::date ORDER BY s.day, s.shift, d.name`, [q.de, q.ate]);
  const dias: string[] = [];
  for (let d = q.de; d <= q.ate; d = somaDias(d, 1)) dias.push(d);
  const turnos = Object.keys(TURNOS) as (keyof typeof TURNOS)[];
  const cobertura = dias.flatMap((d) => turnos.map((t) => ({ dia: d, turno: t, escalados: rows.filter((r: any) => r.day === d && r.shift === t).length })));
  return { de: q.de, ate: q.ate, minimo, guiches: gs.map((g: any) => ({ id: g.id as string, nome: g.name as string })), turnos: turnos.map((t) => ({ codigo: t, nome: TURNOS[t] })),
    escalas: rows.map((r: any) => ({ id: r.id as string, guiche_id: r.desk_id as string, guiche: r.guiche as string, dia: r.day as string, turno: r.shift as string, pessoa: r.person as string })),
    cobertura, faltas: cobertura.filter((x) => x.escalados < minimo).map((x) => ({ ...x, faltam: minimo - x.escalados })) };
}
export async function escalar(db: Db, ctx: Ctx, b: z.infer<typeof escalarSchema>) {
  if (b.dia < diaIso(new Date(), ctx.timezone)) throw new AppError(422, 'DIA_PASSADO', 'Não se escala um dia que já passou');
  const { rows: [g] } = await db.query(`SELECT name FROM reception_desks WHERE id = $1 AND active`, [b.guiche_id]);
  if (!g) throw notFound('Guichê ativo');
  await db.query('SAVEPOINT escala');
  let id: string;
  try {
    ({ rows: [{ id }] } = await db.query(`INSERT INTO reception_desk_shifts (tenant_id, desk_id, day, shift, person, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [ctx.tenantId, b.guiche_id, b.dia, b.turno, b.pessoa, ator(ctx)]));
    await db.query('RELEASE SAVEPOINT escala');
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT escala');
    if (e?.code === '23505') throw e.constraint === 'reception_desk_shifts_pessoa_ux'
      ? new AppError(409, 'PESSOA_JA_ESCALADA', `${b.pessoa} já está em outro guichê nesse turno`)
      : new AppError(409, 'GUICHE_JA_ESCALADO', `${g.name} já tem alguém nesse turno`);
    throw e;
  }
  await audit(db, ctx, { entity: 'reception_desk_shift', entityId: id, action: 'inclusao', diff: { guiche: g.name, dia: b.dia, turno: b.turno, pessoa: b.pessoa } });
  return { id, guiche_id: b.guiche_id, guiche: g.name as string, dia: b.dia, turno: b.turno, pessoa: b.pessoa };
}
export async function tirarDaEscala(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`UPDATE reception_desk_shifts SET active = false, removed_by = $2, removed_at = now() WHERE id = $1 AND active RETURNING id`, [id, ator(ctx)]);
  if (!s) throw notFound('Escala ativa');
  await audit(db, ctx, { entity: 'reception_desk_shift', entityId: id, action: 'remocao' });
  return { ok: true };
}
export async function definirCobertura(db: Db, ctx: Ctx, b: z.infer<typeof coberturaSchema>) {
  await db.query(`INSERT INTO reception_desk_settings (tenant_id, min_desks, updated_by) VALUES ($1,$2,$3)
                  ON CONFLICT (tenant_id) DO UPDATE SET min_desks = EXCLUDED.min_desks, updated_by = EXCLUDED.updated_by, updated_at = now()`, [ctx.tenantId, b.minimo, ator(ctx)]);
  await audit(db, ctx, { entity: 'reception_desk_settings', entityId: ctx.tenantId, action: 'cobertura', diff: { minimo: b.minimo } });
  return { minimo: b.minimo };
}
