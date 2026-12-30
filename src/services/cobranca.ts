/**
 * Cobrança de particulares (ADR-085).
 *  - Carteira: atendimento particular realizado e não pago, por paciente, com a idade da dívida (dias desde o atendimento
 *    mais antigo) em faixas (até 30, 31–60, 61–90, mais de 90), o último contato e a promessa de pagamento.
 *  - Contato de cobrança: canal, resultado, promessa (data e valor) e observação, com o saldo do momento. A promessa
 *    vencida com saldo em aberto aparece como "promessa quebrada".
 *  - Lembrete pelo LigaZap (`billing.reminder`, com `mensagem_whatsapp`): sem nome de procedimento nem diagnóstico (só
 *    valor e datas), no máximo um a cada 3 dias por paciente. A régua envia de uma vez para quem deve há N dias ou mais,
 *    sem lembrete no intervalo, sem promessa em dia e sem contestação; com `simular`, só lista. Quem se opôs a mensagens
 *    não essenciais pelo WhatsApp (LGPD, ADR-086) não recebe lembrete.
 *  - Desconto negociado no atendimento pendente (faturamento até 30% do valor; acima, só o admin), com motivo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { descontoMaximo } from './precos.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import * as pixCobranca from './pixCobranca.js';
import { semConsentimento } from './lgpd.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const r2 = (v: number) => Math.round(v * 100) / 100;
const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const br = (d: string) => d.split('-').reverse().join('/');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const INTERVALO_LEMBRETE_DIAS = 3;
export const DESCONTO_MAX_FATURAMENTO = 30;   // %

export const carteiraSchema = z.object({
  faixa: z.enum(['ate_30', '31_60', '61_90', 'acima_90', 'todas']).default('todas'),
  situacao: z.enum(['todas', 'sem_contato', 'promessa_em_dia', 'promessa_quebrada', 'contestacao']).default('todas'),
  busca: z.string().trim().max(60).optional(),
});
export const contatoSchema = z.object({
  canal: z.enum(['telefone', 'whatsapp', 'email', 'presencial', 'carta']),
  resultado: z.enum(['sem_resposta', 'promessa', 'recusa', 'contestacao', 'pago_informado', 'outros']),
  promessa_data: dia.optional(),
  promessa_valor: z.number().positive().max(1_000_000).optional(),
  observacao: z.string().trim().max(500).optional(),
}).refine((b) => (b.resultado === 'promessa') === !!b.promessa_data, { message: 'Promessa de pagamento exige a data (e só ela leva data)', path: ['promessa_data'] });
export const reguaSchema = z.object({
  dias_minimos: z.number().int().min(1).max(365).default(7),
  intervalo_dias: z.number().int().min(INTERVALO_LEMBRETE_DIAS).max(90).default(7),
  simular: z.boolean().default(false),
});
export const descontoSchema = z.object({
  valor: z.number().positive().max(1_000_000).multipleOf(0.01),
  motivo: z.string().trim().min(5).max(300),
});
// Acordo de parcelamento (ADR-657)
export const acordoSchema = z.object({
  parcelas: z.number().int().min(1).max(36),
  primeiro_vencimento: dia,
  intervalo_dias: z.number().int().min(7).max(60).default(30),
  valor: z.number().positive().max(1_000_000).multipleOf(0.01).optional(),   // padrão: todo o saldo
  observacao: z.string().trim().min(1).max(300).optional(),
}).strict();
export const parcelaPagaSchema = z.object({
  valor: z.number().positive().max(1_000_000).multipleOf(0.01).optional(),   // padrão: o que falta na parcela
  forma: z.enum(['dinheiro', 'pix', 'cartao', 'boleto']).optional(),
}).strict();
export const cancelarAcordoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

const faixaDe = (d: number) => (d <= 30 ? 'ate_30' : d <= 60 ? '31_60' : d <= 90 ? '61_90' : 'acima_90');

/** Uma linha por paciente com dívida, já com o último contato, o último lembrete e a última promessa. */
async function devedores(db: Db, ctx: Ctx, pacienteId?: string) {
  const { rows } = await db.query(
    `WITH d AS (
       SELECT f.patient_id, count(*)::int AS n, sum(f.amount_expected)::float AS total,
              min((a.start_at AT TIME ZONE $1)::date) AS desde, max((a.start_at AT TIME ZONE $1)::date) AS ultimo_atend
         FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
        WHERE f.status = 'particular_pendente' AND a.status = 'realizado' AND f.amount_expected > 0 AND ($2::uuid IS NULL OR f.patient_id = $2) AND ($2::uuid IS NOT NULL OR in_branch(a.branch_id))
        GROUP BY f.patient_id)
     SELECT d.*, to_char(d.desde, 'YYYY-MM-DD') AS desde_s, p.name, p.medical_record, p.phone_whatsapp IS NOT NULL AS tem_whatsapp,
            c.created_at AS c_em, c.channel AS c_canal, c.outcome AS c_res, c.created_by AS c_por,
            l.created_at AS l_em, coalesce(ac.pago, 0)::float AS pago_acordo, to_char(pm.promised_on, 'YYYY-MM-DD') AS pm_data, pm.promised_amount::float AS pm_valor
       FROM d JOIN patients p ON p.id = d.patient_id
       LEFT JOIN LATERAL (SELECT * FROM collection_contacts x WHERE x.patient_id = d.patient_id AND NOT x.automatic ORDER BY x.created_at DESC LIMIT 1) c ON true
       LEFT JOIN LATERAL (SELECT created_at FROM collection_contacts x WHERE x.patient_id = d.patient_id AND x.outcome = 'lembrete' ORDER BY x.created_at DESC LIMIT 1) l ON true
       LEFT JOIN LATERAL (SELECT promised_on, promised_amount FROM collection_contacts x WHERE x.patient_id = d.patient_id AND x.outcome = 'promessa'
                           ORDER BY x.created_at DESC LIMIT 1) pm ON true
       -- pago em acordo (ADR-657) e ainda sem baixa no caixa: das contas que o acordo cobria, o que o caixa já baixou não abate de novo
       LEFT JOIN LATERAL (
         SELECT sum(least(y.cobertas, greatest(0, y.pago - greatest(0, y.total - y.cobertas)))) AS pago FROM (
           SELECT g.total, (SELECT coalesce(sum(i.paid_amount), 0) FROM payment_agreement_installments i WHERE i.agreement_id = g.id) AS pago,
                  (SELECT coalesce(sum(f.amount_expected), 0) FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
                    WHERE f.patient_id = g.patient_id AND f.status = 'particular_pendente' AND a.status = 'realizado' AND f.amount_expected > 0
                      AND a.start_at <= g.created_at) AS cobertas
             FROM payment_agreements g WHERE g.patient_id = d.patient_id) y) ac ON true
      ORDER BY d.desde, d.total DESC LIMIT 2000`, [ctx.timezone, pacienteId ?? null]);
  const hoje = hojeDe(ctx), hojeMs = Date.parse(`${hoje}T12:00:00Z`);
  return rows.map((r: any) => {
    const dias = Math.round((hojeMs - Date.parse(`${r.desde_s}T12:00:00Z`)) / 864e5);
    // a promessa vale até ser superada por outro contato (recusa, contestação…) feito depois dela
    const promessaAtiva = r.pm_data && r.c_res === 'promessa';
    return {
      paciente_id: r.patient_id, paciente: r.name, prontuario: r.medical_record, tem_whatsapp: r.tem_whatsapp,
      atendimentos: r.n, total: r2(r.total),
      pago_acordo: r2(Math.min(r.pago_acordo, r.total)), a_cobrar: r2(Math.max(0, r.total - r.pago_acordo)), desde: r.desde_s, dias, faixa: faixaDe(dias),
      ultimo_contato: r.c_em ? { em: r.c_em, canal: r.c_canal, resultado: r.c_res, por: r.c_por } : null,
      ultimo_lembrete: r.l_em,
      promessa: promessaAtiva ? { data: r.pm_data, valor: r.pm_valor, situacao: r.pm_data >= hoje ? 'em_dia' : 'quebrada' } : null,
      contestacao: r.c_res === 'contestacao',
    };
  });
}

export async function carteira(db: Db, ctx: Ctx, q: z.infer<typeof carteiraSchema>) {
  const todos = await devedores(db, ctx);
  const faixas = { ate_30: 0, '31_60': 0, '61_90': 0, acima_90: 0 } as Record<string, number>;
  for (const d of todos) faixas[d.faixa] = r2(faixas[d.faixa] + d.total);
  const busca = q.busca?.toLowerCase();
  const lista = todos.filter((d) => (q.faixa === 'todas' || d.faixa === q.faixa)
    && (q.situacao === 'todas' || (q.situacao === 'sem_contato' && !d.ultimo_contato) || (q.situacao === 'contestacao' && d.contestacao)
        || (q.situacao === 'promessa_em_dia' && d.promessa?.situacao === 'em_dia') || (q.situacao === 'promessa_quebrada' && d.promessa?.situacao === 'quebrada'))
    && (!busca || d.paciente.toLowerCase().includes(busca) || d.prontuario?.toLowerCase().includes(busca)));
  return {
    resumo: {
      pacientes: todos.length, total: r2(todos.reduce((s, d) => s + d.total, 0)), faixas,
      sem_contato: todos.filter((d) => !d.ultimo_contato).length,
      promessas_em_dia: todos.filter((d) => d.promessa?.situacao === 'em_dia').length,
      promessas_quebradas: todos.filter((d) => d.promessa?.situacao === 'quebrada').length,
      contestacoes: todos.filter((d) => d.contestacao).length,
    },
    devedores: lista,
  };
}

async function paciente(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record, phone_whatsapp FROM patients WHERE medical_record = $1`, [prontuario]);
  if (!p) throw notFound('Paciente');
  return p;
}

export async function detalhe(db: Db, ctx: Ctx, prontuario: string) {
  const p = await paciente(db, prontuario);
  const [d] = await devedores(db, ctx, p.id);
  const { rows: contas } = await db.query(
    `SELECT f.id, f.amount_expected::float AS valor, f.discount_amount::float AS desconto, f.discount_reason, a.protocol,
            to_char((a.start_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS data, pr.name AS procedimento
       FROM financial_records f JOIN appointments a ON a.id = f.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE f.patient_id = $1 AND f.status = 'particular_pendente' AND a.status = 'realizado' AND f.amount_expected > 0 ORDER BY a.start_at`, [p.id, ctx.timezone]);
  const { rows: cs } = await db.query(
    `SELECT channel, outcome, to_char(promised_on, 'YYYY-MM-DD') AS promessa_data, promised_amount::float AS promessa_valor, debt_amount::float AS saldo,
            automatic, note, created_by, created_at FROM collection_contacts WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 100`, [p.id]);
  return {
    paciente: { nome: p.name, prontuario: p.medical_record, tem_whatsapp: !!p.phone_whatsapp },
    situacao: d ?? null,
    contas: contas.map((c: any) => ({ id: c.id, atendimento: c.protocol, data: c.data, procedimento: c.procedimento, valor: c.valor,
                                      desconto: c.desconto || null, motivo_desconto: c.discount_reason })),
    contatos: cs.map((c: any) => ({ canal: c.channel, resultado: c.outcome, promessa_data: c.promessa_data, promessa_valor: c.promessa_valor, saldo: c.saldo,
                                    automatico: c.automatic, observacao: c.note, por: c.created_by, em: c.created_at })),
    acordo: await acordoAtivo(db, ctx, p.id),
  };
}

// o acordo foi todo pago, mas a conta segue pendente: quem baixa a conta é o caixa
const semBaixa = () => new AppError(409, 'ACORDO_SEM_BAIXA', 'A dívida já foi paga no acordo de parcelamento: dê baixa das contas no caixa');
const saldo = async (db: Db, ctx: Ctx, pacienteId: string) => (await devedores(db, ctx, pacienteId))[0]?.total ?? 0;

export async function registrarContato(db: Db, ctx: Ctx, prontuario: string, b: z.infer<typeof contatoSchema>) {
  const p = await paciente(db, prontuario);
  const s = await saldo(db, ctx, p.id);
  if (!s) throw new AppError(422, 'SEM_DIVIDA', 'O paciente não tem atendimento particular em aberto');
  if (b.promessa_data && b.promessa_data < hojeDe(ctx)) throw new AppError(422, 'PROMESSA_NO_PASSADO', 'A data prometida não pode ser passada');
  if (b.promessa_valor && b.promessa_valor > s + 0.004) throw new AppError(422, 'PROMESSA_ACIMA_DO_SALDO', `O saldo em aberto é ${brl(s)}`);
  await db.query(
    `INSERT INTO collection_contacts (tenant_id, patient_id, channel, outcome, promised_on, promised_amount, debt_amount, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, p.id, b.canal, b.resultado, b.promessa_data ?? null, b.promessa_valor ?? null, s, b.observacao || null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: p.id, action: 'contato_cobranca', diff: { canal: b.canal, resultado: b.resultado, promessa_data: b.promessa_data } });
  return detalhe(db, ctx, prontuario);
}

/** Mensagem do lembrete: valor e datas, sem procedimento (dado de saúde fica fora do WhatsApp). */
async function lembrar(db: Db, ctx: Ctx, d: Awaited<ReturnType<typeof devedores>>[number], telefone: string) {
  const { rows: [t] } = await db.query(`SELECT name FROM tenants WHERE id = $1`, [ctx.tenantId]);
  const nome = d.paciente.split(' ')[0];
  const pix = await pixCobranca.copiaCola(db, d.a_cobrar);   // PIX copia-e-cola (ADR-656), se o hospital configurou
  let msg = `💳 *Pagamento em aberto*\nOlá, ${nome}! Consta em aberto ${brl(d.a_cobrar)} de ${d.atendimentos === 1 ? 'atendimento particular' : `${d.atendimentos} atendimentos particulares`}`
    + ` desde ${br(d.desde)} no ${t.name}.\nVocê pode pagar na recepção (Pix, cartão ou dinheiro) ou responder aqui para combinarmos. Se já pagou, desconsidere.`;
  if (pix) msg += `\n\n📲 *Pague pelo Pix* (copia e cola):\n${pix.pix_copia_cola}`;
  await enqueue(db, ctx.tenantId, 'billing.reminder', {
    paciente: { nome: d.paciente, telefone, prontuario: d.prontuario }, valor_em_aberto: d.a_cobrar, atendimentos: d.atendimentos, desde: d.desde,
    mensagem_whatsapp: msg, ...(pix ? { pix_copia_cola: pix.pix_copia_cola } : {}),
  });
  await db.query(
    `INSERT INTO collection_contacts (tenant_id, patient_id, channel, outcome, debt_amount, automatic, created_by) VALUES ($1,$2,'whatsapp','lembrete',$3,true,$4)`,
    [ctx.tenantId, d.paciente_id, d.a_cobrar, ator(ctx)]);
  return msg;
}

export async function enviarLembrete(db: Db, ctx: Ctx, prontuario: string) {
  const p = await paciente(db, prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('cobranca:' || $1))`, [p.id]);
  const [d] = await devedores(db, ctx, p.id);
  if (!d) throw new AppError(422, 'SEM_DIVIDA', 'O paciente não tem atendimento particular em aberto');
  if (!(d.a_cobrar > 0)) throw semBaixa();
  if (!p.phone_whatsapp) throw new AppError(422, 'SEM_WHATSAPP', 'Paciente sem WhatsApp cadastrado');
  const { rows: [ob] } = await db.query(`SELECT 1 FROM patient_deaths WHERE patient_id = $1 AND revoked_at IS NULL`, [p.id]);
  if (ob) throw new AppError(422, 'PACIENTE_FALECIDO', 'Há registro de óbito do paciente: não se envia cobrança pelo WhatsApp');
  if ((await semConsentimento(db, [p.id], 'whatsapp_nao_essencial')).size)
    throw new AppError(422, 'OPOSICAO_WHATSAPP', 'O paciente se opôs a mensagens não essenciais pelo WhatsApp (LGPD): cobre por outro canal');
  if (d.ultimo_lembrete && Date.now() - new Date(d.ultimo_lembrete).getTime() < INTERVALO_LEMBRETE_DIAS * 864e5)
    throw new AppError(409, 'LEMBRETE_RECENTE', `Já houve lembrete nos últimos ${INTERVALO_LEMBRETE_DIAS} dias`);
  const msg = await lembrar(db, ctx, d, p.phone_whatsapp);
  return { enviado: true, mensagem_whatsapp: msg };
}

/** Régua: lembrete para quem deve há `dias_minimos` ou mais, sem lembrete no intervalo, sem promessa em dia e sem contestação. */
export async function regua(db: Db, ctx: Ctx, b: z.infer<typeof reguaSchema>) {
  if (!b.simular) await db.query(`SELECT pg_advisory_xact_lock(hashtext('cobranca:regua:' || $1))`, [ctx.tenantId]);
  const todos = await devedores(db, ctx);
  const corte = Date.now() - b.intervalo_dias * 864e5;
  const oposicao = await semConsentimento(db, todos.map((d) => d.paciente_id), 'whatsapp_nao_essencial');
  // Registro de óbito (ADR-172): fora da régua
  const falecidos = new Set((await db.query(`SELECT patient_id FROM patient_deaths WHERE revoked_at IS NULL AND patient_id = ANY($1::uuid[])`, [todos.map((d) => d.paciente_id)])).rows.map((r: any) => r.patient_id));
  // Acordo de parcelamento em dia (ADR-657): fica fora da régua enquanto não vence parcela
  const hoje = hojeDe(ctx);
  const acordoEmDia = new Set((await db.query(
    `SELECT a.patient_id FROM payment_agreements a WHERE a.status = 'ativo' AND a.patient_id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM payment_agreement_installments i WHERE i.agreement_id = a.id AND i.due_date < $2 AND i.paid_amount < i.amount - 0.004)`,
    [todos.map((d) => d.paciente_id), hoje])).rows.map((r: any) => r.patient_id));
  const motivo = (d: (typeof todos)[number]) => (falecidos.has(d.paciente_id) ? 'obito' : d.dias < b.dias_minimos ? 'recente' : !d.tem_whatsapp ? 'sem_whatsapp' : oposicao.has(d.paciente_id) ? 'oposicao_lgpd' : d.contestacao ? 'contestacao'
    : !(d.a_cobrar > 0) ? 'acordo_a_baixar' : acordoEmDia.has(d.paciente_id) ? 'acordo_em_dia' : d.promessa?.situacao === 'em_dia' ? 'promessa_em_dia' : d.ultimo_lembrete && new Date(d.ultimo_lembrete).getTime() > corte ? 'lembrete_recente' : null);
  const alvo = todos.filter((d) => !motivo(d));
  const fora: Record<string, number> = {};
  for (const d of todos) { const m = motivo(d); if (m) fora[m] = (fora[m] ?? 0) + 1; }
  if (!b.simular) {
    const ids = alvo.map((d) => d.paciente_id);
    const { rows } = await db.query(`SELECT id, phone_whatsapp FROM patients WHERE id = ANY($1::uuid[])`, [ids]);
    const tel = new Map(rows.map((r: any) => [r.id, r.phone_whatsapp]));
    for (const d of alvo) await lembrar(db, ctx, d, tel.get(d.paciente_id));
    if (alvo.length) await audit(db, ctx, { entity: 'tenant', entityId: ctx.tenantId, action: 'regua_cobranca', diff: { enviados: alvo.length, dias_minimos: b.dias_minimos, intervalo_dias: b.intervalo_dias } });
  }
  return { simulacao: b.simular, enviados: b.simular ? 0 : alvo.length, alvo: alvo.length, valor: r2(alvo.reduce((s, d) => s + d.a_cobrar, 0)), fora_da_regua: fora,
           pacientes: alvo.map((d) => ({ paciente: d.paciente, prontuario: d.prontuario, total: d.a_cobrar, dias: d.dias })) };
}

/** Desconto negociado no atendimento particular pendente. */
export async function darDesconto(db: Db, ctx: Ctx, registroId: string, b: z.infer<typeof descontoSchema>) {
  const { rows: [f] } = await db.query(
    `SELECT f.status, f.amount_expected::float AS v, f.discount_amount::float AS d, f.discount_reason, f.patient_id FROM financial_records f WHERE f.id = $1 FOR UPDATE`, [registroId]);
  if (!f) throw notFound('Conta do atendimento');
  if (f.status !== 'particular_pendente') throw new AppError(409, 'TRANSICAO_INVALIDA', 'Desconto só em atendimento particular pendente');
  if (b.valor >= f.v) throw new AppError(422, 'DESCONTO_INVALIDO', 'O desconto deve ser menor que o valor em aberto');
  const original = f.v + f.d, totalDesc = r2(f.d + b.valor), pct = totalDesc / original * 100;
  const max = await descontoMaximo(db, ctx.role, DESCONTO_MAX_FATURAMENTO);
  if (max !== null && pct > max + 1e-9) throw new AppError(403, 'DESCONTO_ACIMA_DO_LIMITE', `Desconto acima de ${String(max).replace('.', ',')}% do valor só com o administrador`);
  const motivo = f.discount_reason ? `${f.discount_reason} | ${b.motivo}` : b.motivo;
  await db.query(`UPDATE financial_records SET amount_expected = amount_expected - $2, discount_amount = $3, discount_reason = $4 WHERE id = $1`,
    [registroId, b.valor, totalDesc, motivo.slice(0, 1000)]);
  await audit(db, ctx, { entity: 'financial_record', entityId: registroId, action: 'desconto', reason: b.motivo,
                         diff: { de: f.v, para: r2(f.v - b.valor), desconto: b.valor, desconto_total: totalDesc, percentual: r2(pct) } });
  return { id: registroId, valor_original: r2(original), desconto: totalDesc, percentual: r2(pct), valor: r2(f.v - b.valor) };
}

// ===== Acordo de parcelamento (ADR-657) =====
/** Acordo ativo do paciente com as parcelas e a situação calculada (em_dia/quebrado). */
async function acordoAtivo(db: Db, ctx: Ctx, pacienteId: string) {
  const { rows: [a] } = await db.query(
    `SELECT id, total::float AS total, installments, note, created_by, created_at FROM payment_agreements
      WHERE patient_id = $1 AND status = 'ativo'`, [pacienteId]);
  if (!a) return null;
  const { rows: ps } = await db.query(
    `SELECT n, to_char(due_date, 'YYYY-MM-DD') AS vencimento, amount::float AS valor, paid_amount::float AS pago, paid_at, method
       FROM payment_agreement_installments WHERE agreement_id = $1 ORDER BY n`, [a.id]);
  const hoje = hojeDe(ctx);
  const parcelas = ps.map((p: any) => ({ n: p.n, vencimento: p.vencimento, valor: p.valor, pago: p.pago, forma: p.method,
    situacao: p.pago >= p.valor - 0.004 ? 'paga' : p.vencimento < hoje ? 'atrasada' : 'em_aberto' }));
  const quebrado = parcelas.some((p) => p.situacao === 'atrasada');
  const pago = r2(parcelas.reduce((s, p) => s + p.pago, 0));
  return { id: a.id, total: a.total, parcelas: a.installments, observacao: a.note, criado_por: a.created_by, criado_em: a.created_at,
           pago, saldo: r2(a.total - pago), situacao: quebrado ? 'quebrado' : 'em_dia', parcelas_detalhe: parcelas };
}

export async function verAcordo(db: Db, ctx: Ctx, prontuario: string) {
  const p = await paciente(db, prontuario);
  return { paciente: { nome: p.name, prontuario: p.medical_record }, acordo: await acordoAtivo(db, ctx, p.id), saldo_aberto: await saldo(db, ctx, p.id) };
}

export async function criarAcordo(db: Db, ctx: Ctx, prontuario: string, b: z.infer<typeof acordoSchema>) {
  const p = await paciente(db, prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('cobranca:acordo:' || $1))`, [p.id]);
  const [d] = await devedores(db, ctx, p.id);
  if (!d) throw new AppError(422, 'SEM_DIVIDA', 'O paciente não tem atendimento particular em aberto');
  if (await acordoAtivo(db, ctx, p.id)) throw new AppError(409, 'ACORDO_ATIVO', 'Já há um acordo ativo: quite, cancele ou aguarde antes de abrir outro');
  const s = d.a_cobrar;
  if (!(s > 0)) throw semBaixa();
  const total = r2(b.valor ?? s);
  if (total > s + 0.004) throw new AppError(422, 'ACIMA_DO_SALDO', `O saldo em aberto é ${brl(s)}`);
  if (b.primeiro_vencimento < hojeDe(ctx)) throw new AppError(422, 'VENCIMENTO_NO_PASSADO', 'O primeiro vencimento não pode ser passado');
  const base = Math.floor((total / b.parcelas) * 100) / 100;
  const parcelas = Array.from({ length: b.parcelas }, (_, i) => i === b.parcelas - 1 ? r2(total - base * (b.parcelas - 1)) : base);
  if (parcelas.some((v) => !(v > 0))) throw new AppError(422, 'PARCELA_ZERADA', 'Parcelas demais para esse valor');
  const { rows: [a] } = await db.query(
    `INSERT INTO payment_agreements (tenant_id, patient_id, total, installments, note, created_by)
     VALUES (current_tenant(), $1, $2, $3, $4, $5) RETURNING id`, [p.id, total, b.parcelas, b.observacao ?? null, ator(ctx)]);
  for (let i = 0; i < b.parcelas; i++) {
    const venc = new Date(`${b.primeiro_vencimento}T12:00:00Z`); venc.setUTCDate(venc.getUTCDate() + i * b.intervalo_dias);
    await db.query(
      `INSERT INTO payment_agreement_installments (tenant_id, agreement_id, n, due_date, amount) VALUES (current_tenant(), $1, $2, $3, $4)`,
      [a.id, i + 1, venc.toISOString().slice(0, 10), parcelas[i]]);
  }
  await audit(db, ctx, { entity: 'patient', entityId: p.id, action: 'acordo_criado', diff: { total, parcelas: b.parcelas, primeiro_vencimento: b.primeiro_vencimento, intervalo_dias: b.intervalo_dias } });
  return verAcordo(db, ctx, prontuario);
}

export async function marcarParcela(db: Db, ctx: Ctx, prontuario: string, n: number, b: z.infer<typeof parcelaPagaSchema>) {
  const p = await paciente(db, prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('cobranca:acordo:' || $1))`, [p.id]);
  const { rows: [a] } = await db.query(`SELECT id FROM payment_agreements WHERE patient_id = $1 AND status = 'ativo'`, [p.id]);
  if (!a) throw new AppError(409, 'SEM_ACORDO', 'O paciente não tem acordo ativo');
  const { rows: [pc] } = await db.query(
    `SELECT amount::float AS valor, paid_amount::float AS pago FROM payment_agreement_installments WHERE agreement_id = $1 AND n = $2 FOR UPDATE`, [a.id, n]);
  if (!pc) throw notFound('Parcela');
  const falta = r2(pc.valor - pc.pago);
  if (falta <= 0) throw new AppError(409, 'PARCELA_PAGA', 'Parcela já quitada');
  const valor = r2(b.valor ?? falta);
  if (valor > falta + 0.004) throw new AppError(422, 'ACIMA_DA_PARCELA', `Falta ${brl(falta)} nessa parcela`);
  const novo = r2(pc.pago + valor);
  await db.query(
    `UPDATE payment_agreement_installments SET paid_amount = $3, paid_at = now(), paid_by = $4, method = coalesce($5, method)
      WHERE agreement_id = $1 AND n = $2`, [a.id, n, novo, ator(ctx), b.forma ?? null]);
  const { rows: [resto] } = await db.query(
    `SELECT count(*) FILTER (WHERE paid_amount < amount - 0.004)::int AS abertas FROM payment_agreement_installments WHERE agreement_id = $1`, [a.id]);
  if (resto.abertas === 0)
    await db.query(`UPDATE payment_agreements SET status = 'quitado', closed_by = $2, closed_at = now(), close_reason = 'Quitado' WHERE id = $1`, [a.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: p.id, action: 'acordo_parcela', diff: { parcela: n, valor, quitado: resto.abertas === 0 } });
  return verAcordo(db, ctx, prontuario);
}

export async function cancelarAcordo(db: Db, ctx: Ctx, prontuario: string, b: z.infer<typeof cancelarAcordoSchema>) {
  const p = await paciente(db, prontuario);
  const { rowCount } = await db.query(
    `UPDATE payment_agreements SET status = 'cancelado', closed_by = $2, closed_at = now(), close_reason = $3 WHERE patient_id = $1 AND status = 'ativo'`,
    [p.id, ator(ctx), b.motivo.slice(0, 300)]);
  if (!rowCount) throw new AppError(409, 'SEM_ACORDO', 'O paciente não tem acordo ativo');
  await audit(db, ctx, { entity: 'patient', entityId: p.id, action: 'acordo_cancelado', reason: b.motivo });
  return verAcordo(db, ctx, prontuario);
}
