/**
 * Recepção, leva ADR-578 a 585 (migration 249). A transferência de sala fica em chamada.ts; o aviso de vez, em filaAvisos.ts.
 *  - Avisos na TV (ADR-580): letreiro com avisos do hospital, para todos os painéis ou um, com início e fim.
 *  - Passagem de turno (ADR-582): o que fica para o próximo turno, com a foto da fila no momento; quem assume dá ciência
 *    (outra pessoa).
 *  - Pendências de amanhã (ADR-583): agendamentos do dia com o que trava a chegada.
 *  - Faltas por dia e hora (ADR-584): taxa de falta por dia da semana e hora marcada.
 *  - Cortesia com aprovação (ADR-585): a recepção pede a isenção de uma conta particular pendente; o admin (outra pessoa)
 *    aprova ou nega. Aprovada, a conta fica com valor zero, o desconto total com o motivo e a situação "particular_pago".
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const periodo = (max: number) => z.object({ de: dia, ate: dia })
  .refine((q) => q.de <= q.ate && Date.parse(q.ate) - Date.parse(q.de) <= max * 864e5, `Período de até ${max} dias`);
const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ avisos na TV (ADR-580)
export const avisoSchema = z.object({ texto: z.string().trim().min(3).max(160), painel_id: uuid.optional(), de: dia, ate: dia }).strict()
  .refine((b) => b.de <= b.ate, { message: 'O fim deve ser igual ou depois do início', path: ['ate'] })
  .refine((b) => Date.parse(b.ate) - Date.parse(b.de) <= 366 * 864e5, { message: 'No máximo um ano', path: ['ate'] });
const avView = (a: any, hoje: string) => ({ id: a.id as string, texto: a.text as string, painel: a.panel_id ? { id: a.panel_id as string, nome: a.painel as string } : null,
  de: a.starts_on as string, ate: a.ends_on as string, ativo: a.active as boolean, no_ar: a.active && a.starts_on <= hoje && hoje <= a.ends_on,
  criado: { em: a.created_at as Date, por: a.created_by as string } });
export async function avisosTv(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(`SELECT n.*, c.name AS painel FROM panel_notices n LEFT JOIN call_panels c ON c.id = n.panel_id
                                    WHERE n.ends_on >= $1::date - 30 ORDER BY n.active DESC, n.starts_on DESC LIMIT 200`, [hoje]);
  return { avisos: rows.map((a: any) => avView(a, hoje)) };
}
export async function criarAvisoTv(db: Db, ctx: Ctx, b: z.infer<typeof avisoSchema>) {
  if (b.painel_id && !(await db.query(`SELECT 1 FROM call_panels WHERE id = $1 AND revoked_at IS NULL`, [b.painel_id])).rowCount) throw notFound('Painel');
  const { rows: [a] } = await db.query(
    `INSERT INTO panel_notices (tenant_id, panel_id, text, starts_on, ends_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.painel_id ?? null, b.texto, b.de, b.ate, ator(ctx)]);
  await audit(db, ctx, { entity: 'panel_notice', entityId: a.id, action: 'inclusao', diff: { texto: b.texto, de: b.de, ate: b.ate } });
  return (await avisosTv(db, ctx)).avisos.find((x) => x.id === a.id)!;
}
export async function desativarAvisoTv(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(`UPDATE panel_notices SET active = false WHERE id = $1 AND active RETURNING id`, [id]);
  if (!a) throw notFound('Aviso ativo');
  await audit(db, ctx, { entity: 'panel_notice', entityId: id, action: 'desativacao' });
  return avisosTv(db, ctx);
}

// ------------------------------------------------------------------ passagem de turno (ADR-582)
export const passagemSchema = z.object({ recados: z.string().trim().min(5).max(2000) }).strict();
export const cienciaSchema = z.object({ observacao: z.string().trim().min(2).max(500).optional() }).strict();
async function fotoDoTurno(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows: [f] } = await db.query(
    `SELECT (SELECT count(*)::int FROM queue_tickets WHERE day = $1 AND status = 'aguardando' AND (desk_stage IS NULL OR desk_stage = 'liberado')) AS aguardando,
            (SELECT count(*)::int FROM queue_tickets WHERE day = $1 AND status = 'aguardando' AND desk_stage IN ('guiche','chamado')) AS no_guiche,
            (SELECT count(*)::int FROM queue_tickets WHERE day = $1 AND status = 'chamado') AS chamados,
            (SELECT count(*)::int FROM queue_tickets WHERE day = $1 AND status = 'ausente') AS ausentes,
            (SELECT count(*)::int FROM reception_calls WHERE outcome = 'retornar' AND created_at > now() - interval '7 days') AS ligacoes_a_retornar,
            (SELECT count(*)::int FROM appointments a WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status::text IN ('agendado','confirmado')
                AND a.start_at < now() - interval '15 minutes'
                AND NOT EXISTS (SELECT 1 FROM queue_tickets q WHERE q.appointment_id = a.id AND q.status <> 'cancelado')) AS nao_chegaram,
            (SELECT count(*)::int FROM courtesy_requests WHERE status = 'pendente') AS cortesias_pendentes,
            (SELECT count(*)::int FROM professional_delays WHERE day = $1 AND cleared_at IS NULL) AS atrasos_medicos`, [hoje, ctx.timezone]);
  return f as Record<string, number>;
}
const pasView = (p: any) => ({ id: p.id as string, recados: p.notes as string, foto: p.snapshot as Record<string, number>,
  passada: { em: p.created_at as Date, por: p.created_by as string },
  ciencia: p.ack_at ? { em: p.ack_at as Date, por: p.ack_by as string, observacao: p.ack_note as string | null } : null });
export async function passagens(db: Db) {
  const { rows } = await db.query(`SELECT * FROM reception_handovers WHERE created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 100`);
  const lista = rows.map(pasView);
  return { pendente: lista.find((p) => !p.ciencia) ?? null, passagens: lista };
}
export async function passarTurno(db: Db, ctx: Ctx, b: z.infer<typeof passagemSchema>) {
  const foto = await fotoDoTurno(db, ctx);
  const { rows: [p] } = await db.query(`INSERT INTO reception_handovers (tenant_id, notes, snapshot, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
    [ctx.tenantId, b.recados, JSON.stringify(foto), ator(ctx)]);
  await audit(db, ctx, { entity: 'reception_handover', entityId: p.id, action: 'passagem', diff: foto });
  return pasView(p);
}
export async function darCiencia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cienciaSchema>) {
  const { rows: [p] } = await db.query(`SELECT * FROM reception_handovers WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Passagem de turno');
  if (p.ack_at) throw new AppError(409, 'CIENCIA_JA_DADA', `Ciência já dada por ${p.ack_by}`);
  if (p.created_by === ator(ctx)) throw new AppError(422, 'MESMA_PESSOA', 'A ciência é de quem assume o turno, não de quem passou');
  const { rows: [r] } = await db.query(`UPDATE reception_handovers SET ack_by = $2, ack_at = now(), ack_note = $3 WHERE id = $1 RETURNING *`,
    [id, ator(ctx), b.observacao ?? null]);
  await audit(db, ctx, { entity: 'reception_handover', entityId: id, action: 'ciencia' });
  return pasView(r);
}

// ------------------------------------------------------------------ pendências de amanhã (ADR-583)
export const PENDENCIAS = { nao_confirmado: 'Não confirmado', cadastro_incompleto: 'Cadastro incompleto', carteirinha_vencida: 'Carteirinha vencida',
  guia_pendente: 'Guia aguardando autorização', guia_negada: 'Guia negada', documentos: 'Documento obrigatório não entregue',
  debito: 'Débito em aberto', sem_whatsapp: 'Sem WhatsApp' } as const;
export const pendenciasSchema = z.object({ dia: dia.optional(), profissional_id: uuid.optional() });
export async function pendenciasDoDia(db: Db, ctx: Ctx, q: z.infer<typeof pendenciasSchema>) {
  const d = q.dia ?? somaDias(diaIso(new Date(), ctx.timezone), 1);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.id AS patient_id, p.name, p.medical_record, pr.name AS servico, pf.name AS medico,
            i.name AS convenio, f.status::text AS fin,
            a.status::text = 'agendado' AS nao_confirmado,
            (pd.mother_name IS NULL OR pd.sex IS NULL OR pd.race_color IS NULL OR pd.address_zip IS NULL OR pd.address_number IS NULL) AS cadastro_incompleto,
            (f.insurer_id IS NOT NULL AND p.card_valid_until IS NOT NULL AND p.card_valid_until < $1::date) AS carteirinha_vencida,
            f.status::text = 'pendente_autorizacao' AS guia_pendente, f.status::text = 'negado' AS guia_negada,
            EXISTS (SELECT 1 FROM procedure_required_docs rd WHERE rd.procedure_id = a.procedure_id AND rd.active AND rd.mandatory
                      AND NOT EXISTS (SELECT 1 FROM appointment_doc_checks c WHERE c.appointment_id = a.id AND c.doc_id = rd.id AND c.delivered)) AS documentos,
            EXISTS (SELECT 1 FROM financial_records ff JOIN appointments aa ON aa.id = ff.appointment_id
                     WHERE ff.patient_id = a.patient_id AND ff.status = 'particular_pendente' AND aa.status = 'realizado' AND ff.amount_expected > 0) AS debito,
            p.phone_whatsapp IS NULL AS sem_whatsapp
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN patients_data pd ON pd.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status::text IN ('agendado','confirmado')
        AND ($3::uuid IS NULL OR a.professional_id = $3)
      ORDER BY a.start_at LIMIT 1000`, [d, ctx.timezone, q.profissional_id ?? null]);
  const chaves = Object.keys(PENDENCIAS) as (keyof typeof PENDENCIAS)[];
  const itens = rows.map((r: any) => ({ agendamento: { id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, situacao: r.status as string,
      servico: r.servico as string, medico: r.medico as string | null, convenio: r.convenio as string | null },
    paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string },
    pendencias: chaves.filter((k) => r[k]).map((k) => ({ codigo: k, nome: PENDENCIAS[k] })) })).filter((x) => x.pendencias.length);
  return { dia: d, agendamentos: rows.length, com_pendencia: itens.length,
    por_tipo: chaves.map((k) => ({ codigo: k, nome: PENDENCIAS[k], total: itens.filter((x) => x.pendencias.some((p) => p.codigo === k)).length })).filter((x) => x.total),
    itens };
}

// ------------------------------------------------------------------ faltas por dia e hora (ADR-584)
export const faltasHoraSchema = periodo(366);
const SEMANA = ['', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
export async function faltasPorHora(db: Db, ctx: Ctx, q: z.infer<typeof faltasHoraSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), ate = q.ate > hoje ? hoje : q.ate;
  const { rows } = await db.query(
    `SELECT extract(isodow FROM a.start_at AT TIME ZONE $1)::int AS dow, extract(hour FROM a.start_at AT TIME ZONE $1)::int AS hora,
            count(*)::int AS total, count(*) FILTER (WHERE a.status = 'faltou')::int AS faltas
       FROM appointments a
      WHERE (a.start_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date AND a.status::text IN ('realizado','faltou','em_atendimento')
      GROUP BY 1, 2 ORDER BY 1, 2`, [ctx.timezone, q.de, ate]);
  const horas = [...new Set(rows.map((r: any) => r.hora as number))].sort((a, b) => a - b);
  const taxa = (r: any) => (r.total ? Math.round((r.faltas / r.total) * 1000) / 10 : null);
  const tot = rows.reduce((s: number, r: any) => s + r.total, 0), fal = rows.reduce((s: number, r: any) => s + r.faltas, 0);
  const pior = [...rows].filter((r: any) => r.total >= 5).sort((a: any, b: any) => taxa(b)! - taxa(a)!)[0];
  return { de: q.de, ate, total: tot, faltas: fal, taxa_geral: tot ? Math.round((fal / tot) * 1000) / 10 : null, horas,
    dias: [1, 2, 3, 4, 5, 6, 7].filter((d) => rows.some((r: any) => r.dow === d)).map((d) => ({ dia_semana: d, nome: SEMANA[d],
      celulas: horas.map((h) => { const r: any = rows.find((x: any) => x.dow === d && x.hora === h); return { hora: h, total: r?.total ?? 0, faltas: r?.faltas ?? 0, taxa: r ? taxa(r) : null }; }) })),
    pior: pior ? { dia_semana: SEMANA[pior.dow], hora: pior.hora, taxa: taxa(pior), total: pior.total, faltas: pior.faltas } : null };
}

// ------------------------------------------------------------------ cortesia com aprovação (ADR-585)
export const cortesiaSchema = z.object({ agendamento_id: uuid, motivo: z.string().trim().min(10).max(300) }).strict();
export const decisaoSchema = z.object({ aprovar: z.boolean(), observacao: z.string().trim().min(3).max(300).optional() }).strict()
  .refine((b) => b.aprovar || !!b.observacao, { message: 'Informe o motivo da negativa', path: ['observacao'] });
export const cortesiasSchema = z.object({ situacao: z.enum(['pendente', 'todas']).default('pendente') });
const SQL_CORT = `SELECT c.*, a.protocol, a.start_at, p.name AS paciente, p.medical_record, pr.name AS servico FROM courtesy_requests c
  JOIN appointments a ON a.id = c.appointment_id JOIN patients p ON p.id = c.patient_id JOIN procedures pr ON pr.id = a.procedure_id`;
const cortView = (c: any) => ({ id: c.id as string, situacao: c.status as 'pendente' | 'aprovada' | 'negada', valor: Number(c.amount), motivo: c.reason as string,
  agendamento: { id: c.appointment_id as string, protocolo: c.protocol as string, inicio: c.start_at as Date, servico: c.servico as string },
  paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
  pedido: { em: c.requested_at as Date, por: c.requested_by as string },
  decisao: c.decided_at ? { em: c.decided_at as Date, por: c.decided_by as string, observacao: c.decision_note as string | null } : null });
export async function cortesias(db: Db, q: z.infer<typeof cortesiasSchema>) {
  const { rows } = await db.query(`${SQL_CORT} WHERE ($1 = 'todas' OR c.status = 'pendente') ORDER BY c.requested_at DESC LIMIT 200`, [q.situacao]);
  return { cortesias: rows.map(cortView) };
}
export async function pedirCortesia(db: Db, ctx: Ctx, b: z.infer<typeof cortesiaSchema>) {
  const { rows: [f] } = await db.query(
    `SELECT f.id, f.status::text AS status, f.amount_expected::float AS valor, a.patient_id FROM appointments a
       LEFT JOIN financial_records f ON f.appointment_id = a.id WHERE a.id = $1`, [b.agendamento_id]);
  if (!f) throw notFound('Agendamento');
  if (f.status !== 'particular_pendente' || !(f.valor > 0))
    throw new AppError(422, 'NAO_PARTICULAR_PENDENTE', 'Cortesia só para atendimento particular com valor em aberto');
  await db.query('SAVEPOINT cortesia');
  let id: string;
  try {
    ({ rows: [{ id }] } = await db.query(
      `INSERT INTO courtesy_requests (tenant_id, appointment_id, financial_record_id, patient_id, amount, reason, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [ctx.tenantId, b.agendamento_id, f.id, f.patient_id, f.valor, b.motivo, ator(ctx)]));
    await db.query('RELEASE SAVEPOINT cortesia');
  } catch (e: any) {
    await db.query('ROLLBACK TO SAVEPOINT cortesia');
    if (e?.code === '23505') throw new AppError(409, 'CORTESIA_JA_PEDIDA', 'Já há um pedido de cortesia pendente para este atendimento');
    throw e;
  }
  await audit(db, ctx, { entity: 'courtesy_request', entityId: id, action: 'pedido', reason: b.motivo, diff: { valor: f.valor } });
  const { rows: [c] } = await db.query(`${SQL_CORT} WHERE c.id = $1`, [id]);
  return cortView(c);
}
export async function decidirCortesia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof decisaoSchema>) {
  const { rows: [c] } = await db.query(`SELECT * FROM courtesy_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Pedido de cortesia');
  if (c.status !== 'pendente') throw new AppError(409, 'JA_DECIDIDA', `O pedido já foi ${c.status}`);
  if (c.requested_by === ator(ctx)) throw new AppError(403, 'MESMA_PESSOA', 'Quem pediu a cortesia não pode aprová-la');
  let valor = Number(c.amount);
  if (b.aprovar) {
    const { rows: [f] } = await db.query(`SELECT status::text AS status, amount_expected::float AS v, discount_amount::float AS d, discount_reason FROM financial_records WHERE id = $1 FOR UPDATE`,
      [c.financial_record_id]);
    if (!f || f.status !== 'particular_pendente' || !(f.v > 0)) throw new AppError(409, 'CONTA_MUDOU', 'A conta não está mais em aberto (paga, cancelada ou já zerada)');
    valor = f.v;
    const motivo = `Cortesia aprovada: ${c.reason}`;
    await db.query(`UPDATE financial_records SET amount_expected = 0, discount_amount = $2, discount_reason = $3, status = 'particular_pago', billed_at = now() WHERE id = $1`,
      [c.financial_record_id, r2(f.d + f.v), (f.discount_reason ? `${f.discount_reason} | ${motivo}` : motivo).slice(0, 1000)]);
    await audit(db, ctx, { entity: 'financial_record', entityId: c.financial_record_id, action: 'cortesia', oldStatus: 'particular_pendente', newStatus: 'particular_pago',
      reason: c.reason, diff: { de: f.v, para: 0, pedido_id: id } });
  }
  await db.query(`UPDATE courtesy_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, amount = $5 WHERE id = $1`,
    [id, b.aprovar ? 'aprovada' : 'negada', ator(ctx), b.observacao ?? null, valor]);
  await audit(db, ctx, { entity: 'courtesy_request', entityId: id, action: b.aprovar ? 'aprovacao' : 'negacao', reason: b.observacao });
  const { rows: [r] } = await db.query(`${SQL_CORT} WHERE c.id = $1`, [id]);
  return cortView(r);
}
