/**
 * Regulação do SUS (ADR-713): o hospital como unidade executante. Sem integração com o SISREG: a equipe digita ou importa a
 * planilha, e registra lá o que fez aqui.
 *  - Vagas: quantas o hospital ofereceu à central por mês e serviço, quantas foram ocupadas e quantas devolveu sem paciente.
 *  - Solicitação: código, paciente já cadastrado, serviço, dia marcado pela central, prazo para resolver, risco e unidade solicitante.
 *    Ligada ao agendamento do Croft, a situação vem dele (segue as remarcações): a agendar, agendada, compareceu ou faltou.
 *  - Encerrar: "baixa" (compareceu ou faltou, já lançado no SISREG) ou "devolvida" à central, com o motivo. Só o administrador reabre.
 *  - Devolver não cancela o agendamento do Croft: com agendamento de pé, o sistema recusa até alguém cancelar na agenda.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit, auditMany, type AuditEntry } from './audit.js';
import { diaIso, somaDias } from './atestados.js';
import { lerData, lerHora } from './importacao.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { PRAZO_VENCENDO: 3, BAIXA_DIAS: 5, MAX_LINHAS: 500 } as const;
export const RISCOS = { vermelho: 'Vermelho (emergência)', amarelo: 'Amarelo (urgência)', verde: 'Verde (não urgente)', azul: 'Azul (eletivo)' } as const;
export const MOTIVOS = { paciente_desistiu: 'O paciente desistiu', sem_contato: 'Não conseguimos contato', sem_condicao_clinica: 'Sem condição clínica', documento_incompleto: 'Documento ou preparo incompleto',
  duplicada: 'Solicitação duplicada', indisponibilidade_hospital: 'O hospital não pode atender', obito: 'Óbito', outro: 'Outro' } as const;
const chaves = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM');
const codigo = z.string().trim().toUpperCase().transform((s) => s.replace(/[.\-/\s]/g, '')).refine((s) => /^[0-9A-Z]{4,20}$/.test(s), 'O código tem de 4 a 20 letras ou números');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);

export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'encerradas', 'todas']).default('pendentes'), mes: mes.optional(), busca: z.string().trim().max(80).optional() });
export const criarSchema = z.object({ codigo, prontuario: texto(1, 40), procedimento_id: z.string().uuid(), data: dia, hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM').nullable().optional(), prazo: dia.optional(),
  risco: z.enum(chaves(RISCOS)).nullable().optional(), unidade: texto(2, 160).nullable().optional(), observacao: texto(2, 1000).nullable().optional() }).strict();
export const alterarSchema = criarSchema.omit({ codigo: true, prontuario: true }).partial().strict();
export const vincularSchema = z.object({ agendamento_id: z.string().uuid().nullable() }).strict();
export const baixaSchema = z.object({ resultado: z.enum(['compareceu', 'faltou']), nota: texto(2, 1000).optional() }).strict();
export const devolverSchema = z.object({ motivo: z.enum(chaves(MOTIVOS)), nota: texto(2, 1000).optional() }).strict().refine((b) => b.motivo !== 'outro' || b.nota, 'Descreva o motivo');
export const reabrirSchema = z.object({ motivo: texto(5, 500) }).strict();
export const vagasSchema = z.object({ mes });
export const ofertaSchema = z.object({ mes, procedimento_id: z.string().uuid(), quantidade: z.number().int().min(1).max(9999) }).strict();
export const devolverVagasSchema = z.object({ quantidade: z.number().int().min(1).max(9999), motivo: texto(5, 500) }).strict();
export const planilhaSchema = z.object({ conferir: z.boolean(), linhas: z.array(z.array(z.string().max(500)).max(60)).min(2).max(REGRAS.MAX_LINHAS + 1) }).strict();

// ---------------------------------------------------------------- solicitações
// o agendamento de hoje em dia: se foi remarcado, vale o último da corrente
const SQL = `
  SELECT r.*, r.regulated_on::text AS dia, to_char(r.regulated_time, 'HH24:MI') AS hora, r.due_on::text AS prazo, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone, pr.name AS procedimento,
         ap.id AS ap_id, ap.protocol, ap.status::text AS ap_status, ap.start_at, (ap.start_at AT TIME ZONE $1)::date::text AS ap_dia
    FROM regulation_requests r JOIN patients p ON p.id = r.patient_id JOIN procedures pr ON pr.id = r.procedure_id
    LEFT JOIN LATERAL (WITH RECURSIVE ch AS (SELECT a.id, a.protocol, a.status, a.start_at, 0 AS d FROM appointments a WHERE a.id = r.appointment_id
                          UNION ALL SELECT n.id, n.protocol, n.status, n.start_at, ch.d + 1 FROM appointments n JOIN ch ON n.rescheduled_from = ch.id WHERE ch.d < 10)
                       SELECT * FROM ch ORDER BY d DESC LIMIT 1) ap ON true`;
type Situacao = 'a_agendar' | 'cancelada_na_agenda' | 'agendada' | 'compareceu' | 'faltou' | 'concluida' | 'devolvida';
function situacao(r: any): Situacao {
  if (r.status !== 'aberta') return r.status;
  if (!r.ap_id) return 'a_agendar';
  if (['realizado', 'em_atendimento'].includes(r.ap_status)) return 'compareceu';
  if (r.ap_status === 'faltou') return 'faltou';
  return ['agendado', 'confirmado'].includes(r.ap_status) ? 'agendada' : 'cancelada_na_agenda';
}
const difDias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
function view(r: any, hoje: string) {
  const s = situacao(r), falta = difDias(hoje, r.prazo);
  let alerta: string | null = null;
  if (s === 'a_agendar' || s === 'cancelada_na_agenda') alerta = falta < 0 ? 'prazo_vencido' : falta <= REGRAS.PRAZO_VENCENDO ? 'prazo_vencendo' : null;
  else if (s === 'agendada' && r.ap_dia > r.prazo) alerta = 'depois_do_prazo';
  else if ((s === 'compareceu' || s === 'faltou') && difDias(r.ap_dia, hoje) > REGRAS.BAIXA_DIAS) alerta = 'baixa_atrasada';
  return { id: r.id as string, codigo: r.request_code as string, situacao: s, alerta, dias_para_o_prazo: r.status === 'aberta' ? falta : null,
    paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null }, procedimento: { id: r.procedure_id as string, nome: r.procedimento as string },
    data: r.dia as string, hora: r.hora as string | null, prazo: r.prazo as string, risco: r.risk as keyof typeof RISCOS | null, unidade: r.requesting_unit as string | null, observacao: r.notes as string | null, origem: r.origin as string,
    agendamento: r.ap_id ? { id: r.ap_id as string, protocolo: r.protocol as string, status: r.ap_status as string, inicio: r.start_at as Date } : null,
    encerramento: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string, resultado: r.attendance as string | null, motivo: r.return_reason ? MOTIVOS[r.return_reason as keyof typeof MOTIVOS] : null, nota: r.close_note as string | null } : null,
    registro: { por: r.created_by as string, em: r.created_at as Date } };
}
export type Solicitacao = ReturnType<typeof view>;
const PESO: Record<string, number> = { prazo_vencido: 0, baixa_atrasada: 1, prazo_vencendo: 2, depois_do_prazo: 3 };

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), cpf = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`${SQL} WHERE ($2 = 'todas' OR ($2 = 'pendentes') = (r.status = 'aberta')) AND ($3::date IS NULL OR date_trunc('month', r.regulated_on) = $3::date)
      AND ($4::text IS NULL OR r.request_code = upper(regexp_replace($4, '[^0-9A-Za-z]', '', 'g')) OR p.name ILIKE '%' || $4 || '%' OR upper(p.medical_record) = upper($4) OR ($5 <> '' AND p.cpf = $5))
      ORDER BY r.due_on, r.request_code LIMIT 500`, [ctx.timezone, q.situacao, q.mes ? `${q.mes}-01` : null, q.busca || null, cpf]);
  const itens = rows.map((r) => view(r, hoje)); if (q.situacao === 'pendentes') itens.sort((a, b) => (PESO[a.alerta ?? ''] ?? 9) - (PESO[b.alerta ?? ''] ?? 9));
  const { rows: ab } = await db.query(`${SQL} WHERE r.status = 'aberta'`, [ctx.timezone]), l = ab.map((r) => view(r, hoje)), n = (f: (x: Solicitacao) => boolean) => l.filter(f).length;
  return { itens, resumo: { a_agendar: n((x) => x.situacao === 'a_agendar' || x.situacao === 'cancelada_na_agenda'), prazo_vencido: n((x) => x.alerta === 'prazo_vencido'), vencendo: n((x) => x.alerta === 'prazo_vencendo'),
    agendadas: n((x) => x.situacao === 'agendada'), dar_baixa: n((x) => x.situacao === 'compareceu' || x.situacao === 'faltou') }, riscos: RISCOS, motivos: MOTIVOS, regras: REGRAS };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Solicitação');
  // os agendamentos do paciente que podem ser o desta vaga: em volta do dia marcado e ainda sem outra solicitação
  const { rows: ag } = r.status !== 'aberta' ? { rows: [] } : await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS procedimento, a.procedure_id = $3 AS mesmo FROM appointments a LEFT JOIN procedures pr ON pr.id = a.procedure_id
      WHERE a.patient_id = $1 AND a.status IN ('agendado', 'confirmado', 'em_atendimento', 'realizado', 'faltou') AND a.start_at BETWEEN $2::date - 90 AND $2::date + 180
        AND NOT EXISTS (SELECT 1 FROM regulation_requests o WHERE o.appointment_id = a.id AND o.status <> 'devolvida' AND o.id <> $4) ORDER BY (a.procedure_id = $3) DESC NULLS LAST, abs(extract(epoch FROM a.start_at - $2::date)) LIMIT 30`,
    [r.patient_id, r.dia, r.procedure_id, id]);
  return { ...view(r, diaIso(new Date(), ctx.timezone)), candidatos: ag.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, status: a.status as string, procedimento: a.procedimento as string | null, mesmo: !!a.mesmo })) };
}

const conferirPrazo = (data: string, prazo: string) => { if (prazo > somaDias(data, 365)) throw new AppError(422, 'PRAZO_INVALIDO', 'O prazo passa de um ano depois do dia marcado'); };
async function procedimento(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1 AND active`, [id]); if (!p) throw notFound('Procedimento');
}
async function inserir(db: Db, ctx: Ctx, b: { codigo: string; paciente: string; procedimento: string; data: string; hora: string | null; prazo: string; risco: string | null; unidade: string | null; observacao: string | null }, origem: 'digitacao' | 'planilha') {
  const { rows: [r] } = await db.query(`INSERT INTO regulation_requests (tenant_id, request_code, patient_id, procedure_id, regulated_on, regulated_time, due_on, risk, requesting_unit, notes, origin, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (tenant_id, request_code) DO NOTHING RETURNING id`, [ctx.tenantId, b.codigo, b.paciente, b.procedimento, b.data, b.hora, b.prazo, b.risco, b.unidade, b.observacao, origem, ator(ctx)]);
  return r?.id as string | undefined;
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE upper(medical_record) = upper($1)`, [b.prontuario]); if (!p) throw notFound('Paciente');
  await procedimento(db, b.procedimento_id); const prazo = b.prazo ?? b.data; conferirPrazo(b.data, prazo);
  const id = await inserir(db, ctx, { codigo: b.codigo, paciente: p.id, procedimento: b.procedimento_id, data: b.data, hora: b.hora ?? null, prazo, risco: b.risco ?? null, unidade: b.unidade ?? null, observacao: b.observacao ?? null }, 'digitacao');
  if (!id) throw new AppError(409, 'JA_REGISTRADA', `A solicitação ${b.codigo} já está registrada`);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'criacao', newStatus: 'aberta', diff: { codigo: b.codigo } });
  return ver(db, ctx, id);
}
async function aberta(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT *, regulated_on::text AS dia, due_on::text AS prazo FROM regulation_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Solicitação');
  if (r.status !== 'aberta') throw new AppError(409, 'SOLICITACAO_ENCERRADA', 'A solicitação já foi encerrada');
  return r;
}
export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof alterarSchema>) {
  const r = await aberta(db, id); if (b.procedimento_id) await procedimento(db, b.procedimento_id);
  conferirPrazo(b.data ?? r.dia, b.prazo ?? r.prazo);
  const COL: Record<string, string> = { procedimento_id: 'procedure_id', data: 'regulated_on', hora: 'regulated_time', prazo: 'due_on', risco: 'risk', unidade: 'requesting_unit', observacao: 'notes' };
  const ks = Object.keys(b).filter((k) => (b as any)[k] !== undefined); if (!ks.length) throw new AppError(400, 'SEM_ALTERACAO', 'Nada a alterar');
  await db.query(`UPDATE regulation_requests SET ${ks.map((k, i) => `${COL[k]} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...ks.map((k) => (b as any)[k])]);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'alteracao', diff: { campos: ks } });
  return ver(db, ctx, id);
}
export async function vincular(db: Db, ctx: Ctx, id: string, b: z.infer<typeof vincularSchema>) {
  const r = await aberta(db, id);
  if (b.agendamento_id) {
    const { rows: [a] } = await db.query(`SELECT patient_id, status::text AS status FROM appointments WHERE id = $1`, [b.agendamento_id]);
    if (!a) throw notFound('Agendamento');
    if (a.patient_id !== r.patient_id) throw new AppError(422, 'AGENDAMENTO_DE_OUTRO_PACIENTE', 'O agendamento é de outro paciente');
    if (['cancelado', 'reagendado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', 'Este agendamento foi cancelado ou remarcado: escolha o atual');
    const { rows: [o] } = await db.query(`SELECT request_code FROM regulation_requests WHERE appointment_id = $1 AND status <> 'devolvida' AND id <> $2`, [b.agendamento_id, id]);
    if (o) throw new AppError(409, 'AGENDAMENTO_JA_USADO', `Este agendamento já é da solicitação ${o.request_code}`);
  }
  await db.query(`UPDATE regulation_requests SET appointment_id = $2 WHERE id = $1`, [id, b.agendamento_id]);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'agendamento', diff: { agendamento: b.agendamento_id } });
  return ver(db, ctx, id);
}
async function atual(db: Db, ctx: Ctx, id: string) { const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $2`, [ctx.timezone, id]); return { s: situacao(r), r }; }
export async function baixa(db: Db, ctx: Ctx, id: string, b: z.infer<typeof baixaSchema>) {
  const linha = await aberta(db, id), { s, r } = await atual(db, ctx, id);
  if (s === 'agendada') throw new AppError(409, 'AINDA_AGENDADA', 'O agendamento ainda está de pé: registre o atendimento ou a falta na agenda');
  if (s === 'cancelada_na_agenda') throw new AppError(409, 'AGENDAMENTO_CANCELADO', 'O agendamento foi cancelado: escolha outro, desligue-o da solicitação ou devolva a vaga');
  if ((s === 'compareceu' || s === 'faltou') && s !== b.resultado) throw new AppError(422, 'RESULTADO_DIFERENTE', `Na agenda consta que o paciente ${s === 'faltou' ? 'faltou' : 'compareceu'}: corrija lá antes de dar baixa`);
  if (!r.ap_id && linha.dia > diaIso(new Date(), ctx.timezone)) throw new AppError(422, 'DATA_FUTURA', 'O dia marcado ainda não chegou');
  await db.query(`UPDATE regulation_requests SET status = 'concluida', attendance = $2, close_note = $3, closed_at = now(), closed_by = $4 WHERE id = $1`, [id, b.resultado, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'baixa', oldStatus: 'aberta', newStatus: 'concluida', diff: { resultado: b.resultado } });
  return ver(db, ctx, id);
}
export async function devolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolverSchema>) {
  await aberta(db, id); const { s } = await atual(db, ctx, id);
  if (s === 'agendada') throw new AppError(409, 'AINDA_AGENDADA', 'Cancele o agendamento na agenda antes de devolver a vaga');
  if (s === 'compareceu') throw new AppError(409, 'JA_ATENDIDO', 'O paciente foi atendido: dê baixa em vez de devolver');
  await db.query(`UPDATE regulation_requests SET status = 'devolvida', return_reason = $2, close_note = $3, closed_at = now(), closed_by = $4 WHERE id = $1`, [id, b.motivo, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'devolucao', oldStatus: 'aberta', newStatus: 'devolvida', reason: MOTIVOS[b.motivo] });
  return ver(db, ctx, id);
}
export async function reabrir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reabrirSchema>) {
  const { rows: [r] } = await db.query(`SELECT status, appointment_id FROM regulation_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Solicitação');
  if (r.status === 'aberta') throw new AppError(409, 'JA_ABERTA', 'A solicitação está aberta');
  if (r.appointment_id) {
    const { rows: [o] } = await db.query(`SELECT request_code FROM regulation_requests WHERE appointment_id = $1 AND status <> 'devolvida' AND id <> $2`, [r.appointment_id, id]);
    if (o) throw new AppError(409, 'AGENDAMENTO_JA_USADO', `O agendamento desta solicitação já é da ${o.request_code}`);
  }
  await db.query(`UPDATE regulation_requests SET status = 'aberta', attendance = NULL, return_reason = NULL, close_note = NULL, closed_at = NULL, closed_by = NULL WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'regulation_request', entityId: id, action: 'reabertura', oldStatus: r.status, newStatus: 'aberta', reason: b.motivo });
  return ver(db, ctx, id);
}

// ---------------------------------------------------------------- vagas do mês
export async function vagas(db: Db, ctx: Ctx, q: z.infer<typeof vagasSchema>) {
  const { rows } = await db.query(
    `WITH o AS (SELECT f.id, f.procedure_id, f.quantity, (SELECT coalesce(sum(quantity), 0)::int FROM regulation_returns d WHERE d.offer_id = f.id) AS devolvidas FROM regulation_offers f WHERE f.month = $1::date),
          s AS (SELECT procedure_id, count(*) FILTER (WHERE status <> 'devolvida')::int AS ocupadas, count(*) FILTER (WHERE attendance = 'compareceu')::int AS compareceu, count(*) FILTER (WHERE attendance = 'faltou')::int AS faltou,
                       count(*) FILTER (WHERE status = 'devolvida')::int AS pacientes_devolvidos FROM regulation_requests WHERE regulated_on >= $1::date AND regulated_on < $1::date + interval '1 month' GROUP BY 1)
     SELECT o.id, p.id AS procedure_id, p.name, o.quantity, coalesce(o.devolvidas, 0) AS devolvidas, coalesce(s.ocupadas, 0) AS ocupadas, coalesce(s.compareceu, 0) AS compareceu, coalesce(s.faltou, 0) AS faltou, coalesce(s.pacientes_devolvidos, 0) AS pd
       FROM o FULL JOIN s USING (procedure_id) JOIN procedures p ON p.id = coalesce(o.procedure_id, s.procedure_id) ORDER BY p.name`, [`${q.mes}-01`]);
  const { rows: dv } = await db.query(`SELECT d.quantity, d.reason, d.created_by, d.created_at, p.name FROM regulation_returns d JOIN regulation_offers f ON f.id = d.offer_id JOIN procedures p ON p.id = f.procedure_id WHERE f.month = $1::date ORDER BY d.created_at DESC`, [`${q.mes}-01`]);
  return { mes: q.mes, servicos: rows.map((r: any) => ({ oferta_id: r.id as string | null, procedimento: { id: r.procedure_id as string, nome: r.name as string }, oferecidas: r.quantity as number | null, devolvidas: r.devolvidas as number, ocupadas: r.ocupadas as number,
      livres: r.quantity == null ? null : r.quantity - r.devolvidas - r.ocupadas, compareceu: r.compareceu as number, faltou: r.faltou as number, pacientes_devolvidos: r.pd as number,
      falta_pct: r.compareceu + r.faltou ? Math.round((100 * r.faltou) / (r.compareceu + r.faltou)) : null })),
    devolucoes: dv.map((d: any) => ({ procedimento: d.name as string, quantidade: d.quantity as number, motivo: d.reason as string, por: d.created_by as string, em: d.created_at as Date })) };
}
export async function ofertar(db: Db, ctx: Ctx, b: z.infer<typeof ofertaSchema>) {
  await procedimento(db, b.procedimento_id);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('reg_vagas:' || $1))`, [`${ctx.tenantId}${b.mes}${b.procedimento_id}`]);
  const s = (await vagas(db, ctx, { mes: b.mes })).servicos.find((x) => x.procedimento.id === b.procedimento_id);
  if (s && b.quantidade < s.devolvidas) throw new AppError(422, 'MENOS_QUE_DEVOLVIDAS', `Já foram devolvidas ${s.devolvidas} vaga(s) neste mês`);
  const { rows: [o] } = await db.query(`INSERT INTO regulation_offers (tenant_id, month, procedure_id, quantity, updated_by) VALUES ($1, $2::date, $3, $4, $5)
      ON CONFLICT (tenant_id, month, procedure_id) DO UPDATE SET quantity = excluded.quantity, updated_by = excluded.updated_by, updated_at = now() RETURNING id`, [ctx.tenantId, `${b.mes}-01`, b.procedimento_id, b.quantidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'regulation_offer', entityId: o.id, action: 'oferta', diff: { mes: b.mes, de: s?.oferecidas ?? null, para: b.quantidade } });
  return vagas(db, ctx, { mes: b.mes });
}
export async function devolverVagas(db: Db, ctx: Ctx, ofertaId: string, b: z.infer<typeof devolverVagasSchema>) {
  const { rows: [o] } = await db.query(`SELECT id, to_char(month, 'YYYY-MM') AS mes FROM regulation_offers WHERE id = $1 FOR UPDATE`, [ofertaId]);
  if (!o) throw notFound('Oferta de vagas');
  const s = (await vagas(db, ctx, { mes: o.mes })).servicos.find((x) => x.oferta_id === ofertaId)!;
  if (b.quantidade > Math.max(0, s.livres!)) throw new AppError(422, 'SEM_VAGA_LIVRE', `Há ${Math.max(0, s.livres!)} vaga(s) livre(s) para devolver`);
  await db.query(`INSERT INTO regulation_returns (tenant_id, offer_id, quantity, reason, created_by) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, ofertaId, b.quantidade, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'regulation_offer', entityId: ofertaId, action: 'devolucao_vagas', reason: b.motivo, diff: { quantidade: b.quantidade } });
  return vagas(db, ctx, { mes: o.mes });
}

// ---------------------------------------------------------------- planilha
const limpo = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COLUNAS: Record<string, string[]> = {
  codigo: ['codigo', 'codigo da solicitacao', 'solicitacao', 'cod solicitacao', 'numero da solicitacao'], cns: ['cns', 'cartao sus', 'cns do paciente', 'cartao nacional de saude'], cpf: ['cpf', 'cpf do paciente'],
  prontuario: ['prontuario'], paciente: ['paciente', 'nome', 'nome do paciente'], procedimento: ['procedimento', 'servico', 'descricao do procedimento', 'exame'], data: ['data', 'data do agendamento', 'data agendada', 'data da execucao', 'data marcada'],
  hora: ['hora', 'horario'], prazo: ['prazo', 'prazo final', 'data limite'], risco: ['risco', 'classificacao de risco', 'cor'], unidade: ['unidade', 'unidade solicitante', 'solicitante'], observacao: ['observacao', 'observacoes', 'obs'] };
export const MODELO = ['Código da solicitação', 'CNS', 'CPF', 'Procedimento', 'Data', 'Hora', 'Prazo', 'Risco', 'Unidade solicitante', 'Observação'];

/** Confere (ou grava) a planilha. O paciente tem de existir: é achado por CPF, CNS ou prontuário. Linha com erro não entra; código já registrado fica como está. */
export async function planilha(db: Db, ctx: Ctx, b: z.infer<typeof planilhaSchema>) {
  const cab = b.linhas[0].map(limpo), col = Object.fromEntries(Object.entries(COLUNAS).map(([k, ns]) => [k, cab.findIndex((c) => ns.includes(c))]));
  const faltam = [col.codigo < 0 && 'Código da solicitação', col.cns < 0 && col.cpf < 0 && col.prontuario < 0 && 'CPF, CNS ou prontuário', col.procedimento < 0 && 'Procedimento', col.data < 0 && 'Data'].filter(Boolean);
  if (faltam.length) throw new AppError(422, 'COLUNAS_FALTANDO', `Faltam colunas na planilha: ${faltam.join(', ')}`);
  const { rows: procs } = await db.query(`SELECT id, name, code FROM procedures WHERE active`), procDe = (t: string) => procs.filter((p: any) => limpo(p.name) === limpo(t) || limpo(p.code) === limpo(t));
  const linhas = b.linhas.slice(1).map((l, i) => ({ linha: i + 2, v: (k: string) => (col[k] < 0 ? '' : (l[col[k]] ?? '').trim()) })).filter((l) => Object.keys(COLUNAS).some((k) => l.v(k)));
  const so = (s: string) => s.replace(/\D/g, ''), pad = (s: string, n: number) => (so(s) ? so(s).padStart(n, '0') : '');
  const { rows: pacs } = await db.query(`SELECT id, name, cpf, cns, upper(medical_record) AS mr FROM patients WHERE cpf = ANY($1) OR cns = ANY($2) OR upper(medical_record) = ANY($3)`,
    [linhas.map((l) => pad(l.v('cpf'), 11)).filter(Boolean), linhas.map((l) => so(l.v('cns'))).filter(Boolean), linhas.map((l) => l.v('prontuario').toUpperCase()).filter(Boolean)]);
  const { rows: jaTem } = await db.query(`SELECT request_code FROM regulation_requests WHERE request_code = ANY($1)`, [linhas.map((l) => codigo.safeParse(l.v('codigo')).data ?? '')]);
  const vistos = new Set<string>(jaTem.map((r: any) => r.request_code)), saida: { linha: number; codigo: string; paciente: string; situacao: 'pronta' | 'gravada' | 'ja_existe' | 'erro'; erros: string[] }[] = [], trilha: AuditEntry[] = [];
  for (const l of linhas) {
    const erros: string[] = [], c = codigo.safeParse(l.v('codigo')); if (!c.success) erros.push('Código inválido');
    const cpf = pad(l.v('cpf'), 11), cns = so(l.v('cns')), mr = l.v('prontuario').toUpperCase(), achados = new Map<string, any>();
    for (const p of pacs as any[]) if ((cpf && p.cpf === cpf) || (cns && p.cns === cns) || (mr && p.mr === mr)) achados.set(p.id, p);
    if (!achados.size) erros.push('Paciente não encontrado: cadastre antes'); else if (achados.size > 1) erros.push('CPF, CNS e prontuário apontam para pacientes diferentes');
    const p = achados.size === 1 ? [...achados.values()][0] : null, nome = l.v('paciente');
    if (p && nome && limpo(nome).split(' ')[0] !== limpo(p.name).split(' ')[0]) erros.push(`O nome não confere com o cadastro (${p.name})`);
    const pr = procDe(l.v('procedimento')); if (pr.length !== 1) erros.push(pr.length ? 'Há mais de um procedimento com esse nome: use o código' : `Procedimento "${l.v('procedimento').slice(0, 60)}" não existe no catálogo`);
    const data = lerData(l.v('data')), prazo = l.v('prazo') ? lerData(l.v('prazo')) : data, hora = l.v('hora') ? lerHora(l.v('hora')) : null;
    if (!data) erros.push('Data inválida'); if (l.v('prazo') && !prazo) erros.push('Prazo inválido'); if (l.v('hora') && !hora) erros.push('Hora inválida');
    if (data && prazo && prazo > somaDias(data, 365)) erros.push('O prazo passa de um ano depois do dia marcado');
    const rTxt = limpo(l.v('risco')).split(' ')[0], risco = (rTxt && Object.keys(RISCOS).find((k) => k === rTxt)) || null; if (rTxt && !risco) erros.push('Risco: use vermelho, amarelo, verde ou azul');
    const unidade = l.v('unidade') || null, obs = l.v('observacao') || null; if (unidade && (unidade.length < 2 || unidade.length > 160)) erros.push('Unidade solicitante: de 2 a 160 letras'); if (obs && obs.length < 2) erros.push('Observação curta demais');
    const base = { linha: l.linha, codigo: c.data ?? l.v('codigo').slice(0, 20), paciente: (p?.name ?? nome) as string };
    if (c.success && vistos.has(c.data)) { saida.push({ ...base, situacao: 'ja_existe', erros: [] }); continue; }
    if (erros.length) { saida.push({ ...base, situacao: 'erro', erros }); continue; }
    vistos.add(c.data!);
    if (b.conferir) { saida.push({ ...base, situacao: 'pronta', erros: [] }); continue; }
    const id = await inserir(db, ctx, { codigo: c.data!, paciente: p.id, procedimento: pr[0].id, data: data!, hora, prazo: prazo!, risco, unidade, observacao: obs }, 'planilha');
    if (id) trilha.push({ entity: 'regulation_request', entityId: id, action: 'importacao', newStatus: 'aberta', diff: { codigo: c.data } });
    saida.push({ ...base, situacao: id ? 'gravada' : 'ja_existe', erros: [] });
  }
  const n = (s: string) => saida.filter((x) => x.situacao === s).length;
  await auditMany(db, ctx, trilha);
  return { linhas: saida, prontas: n('pronta'), gravadas: n('gravada'), ja_existem: n('ja_existe'), com_erro: n('erro') };
}

/** Meu dia: a resolver (prazo em até 3 dias ou baixa a dar) e, no destaque, o que já atrasou. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE x.atraso)::int AS extra FROM (
  SELECT CASE WHEN ap.status IN ('realizado', 'em_atendimento', 'faltou') THEN (ap.start_at AT TIME ZONE $1)::date < (now() AT TIME ZONE $1)::date - ${REGRAS.BAIXA_DIAS} ELSE r.due_on < (now() AT TIME ZONE $1)::date END AS atraso
    FROM regulation_requests r
    LEFT JOIN LATERAL (WITH RECURSIVE ch AS (SELECT a.id, a.status, a.start_at, 0 AS d FROM appointments a WHERE a.id = r.appointment_id
                          UNION ALL SELECT n.id, n.status, n.start_at, ch.d + 1 FROM appointments n JOIN ch ON n.rescheduled_from = ch.id WHERE ch.d < 10)
                       SELECT * FROM ch ORDER BY d DESC LIMIT 1) ap ON true
   WHERE r.status = 'aberta' AND (ap.status IS NULL OR ap.status::text NOT IN ('agendado', 'confirmado')) AND (ap.status::text IN ('realizado', 'em_atendimento', 'faltou') OR r.due_on <= (now() AT TIME ZONE $1)::date + ${REGRAS.PRAZO_VENCENDO})) x`;
