import type { Db } from '../db.js';

/** R$ no formato brasileiro (R$ 1.234,50) nos avisos que a recepção lê. */
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
import type { Procedure } from './catalog.js';
import * as precos from './precos.js';

export type FinancialStatus = 'pendente_autorizacao' | 'autorizado' | 'negado' | 'isento_coberto'
  | 'particular_pendente' | 'particular_pago' | 'faturado' | 'cancelado';

export interface Coverage {
  tipo_pagamento: 'convenio' | 'particular';
  convenio: { id: string; nome: string } | null;
  plano: { id: string; nome: string } | null;
  coberto: boolean;
  exige_autorizacao: boolean;
  prazo_autorizacao_dias: number;
  coparticipacao: number;
  valor_previsto: number;
  /** particular: tabela usada (null = a padrão), valor de tabela e acréscimo de horário especial (ADR-728) */
  tabela?: { id: string; nome: string } | null;
  tabela_id?: string;
  valor_tabela?: number;
  acrescimo_pct?: number;
  valor_varia?: boolean;
  regras_preco?: precos.Regras;
  status_financeiro_inicial: FinancialStatus | null;
  avisos: string[];
  bloqueios: { codigo: string; mensagem: string }[];
}

interface PatientFin { id?: string; insurer_id: string | null; plan_id: string | null; card_valid_until: string | null }

/**
 * Regra de cobertura: convênio/plano × procedimento → status financeiro inicial do agendamento.
 * Regra específica do plano tem precedência sobre a regra genérica do convênio (plan_id NULL).
 */
export async function evaluateCoverage(db: Db, args: {
  procedure: Procedure; insurerId?: string | null; planId?: string | null;
  patient?: PatientFin | null; startAt?: Date | null; acceptParticular?: boolean;
  /** Memória da transação (vários agendamentos seguidos): convênio, plano e regra não mudam entre eles. */
  memo?: Map<string, Promise<unknown>>;
  tz: string; roomId?: string | null; mantido?: { valor: number; tabelaId: string } | null;
}): Promise<Coverage> {
  const umaVez = <T>(k: string, f: () => Promise<T>): Promise<T> => {
    if (!args.memo) return f();
    if (!args.memo.has(k)) args.memo.set(k, f());
    return args.memo.get(k) as Promise<T>;
  };
  const { procedure: p, patient, startAt } = args;
  const insurerId = args.insurerId ?? patient?.insurer_id ?? null;
  const planId = args.planId ?? (args.insurerId ? null : patient?.plan_id) ?? null;

  const precoParticular = () => precos.particular(db, { procedureId: p.id, tipo: p.appointment_type, tz: args.tz, start: startAt, patientId: patient?.id, roomId: args.roomId, mantido: args.mantido });
  const particular = async (avisos: (v: number) => string[] = () => []): Promise<Coverage> => { const pr = await precoParticular(); return {
    tipo_pagamento: 'particular', convenio: null, plano: null, coberto: true, exige_autorizacao: false,
    prazo_autorizacao_dias: 0, coparticipacao: 0, valor_previsto: pr.valor,
    status_financeiro_inicial: 'particular_pendente', bloqueios: [],
    avisos: [...avisos(pr.valor), ...(pr.acrescimo_pct ? [`Horário especial: acréscimo de ${String(pr.acrescimo_pct).replace('.', ',')}% no valor.`] : [])],
    tabela: pr.tabela, tabela_id: pr.tabela_id, valor_tabela: pr.base, acrescimo_pct: pr.acrescimo_pct, valor_varia: pr.varia, regras_preco: pr.regras,
  }; };

  if (!insurerId) return particular();
  const ins: any = await umaVez(`convenio:${insurerId}`, async () => (await db.query(`SELECT id, name, kind FROM insurers WHERE id = $1 AND active`, [insurerId])).rows[0]);
  if (!ins) return { ...await particular(), bloqueios: [{ codigo: 'CONVENIO_INVALIDO', mensagem: 'Convênio não encontrado ou inativo' }] };
  if (ins.kind === 'particular') return particular();

  const plan: any = planId ? await umaVez(`plano:${planId}`, async () => (await db.query(`SELECT id, name FROM insurance_plans WHERE id = $1`, [planId])).rows[0]) : null;
  const rule: any = await umaVez(`regra:${insurerId}:${p.id}:${planId}`, async () => (await db.query(
    `SELECT r.*, EXISTS (SELECT 1 FROM coverage_price_history h WHERE h.insurer_id = r.insurer_id AND h.plan_id IS NOT DISTINCT FROM r.plan_id
                                                                AND h.procedure_id = r.procedure_id) AS tem_historico
       FROM coverage_rules r WHERE r.insurer_id = $1 AND r.procedure_id = $2 AND (r.plan_id = $3 OR r.plan_id IS NULL)
     ORDER BY r.plan_id NULLS LAST LIMIT 1`, [insurerId, p.id, planId])).rows[0]);
  // reajuste com vigência (ADR-076): o preço vigente na data do atendimento (fuso do hospital); sem data, hoje
  const quando = startAt ?? new Date();
  const vigente: any = rule?.covered && rule.tem_historico ? await umaVez(`preco:${rule.id}:${quando.toISOString().slice(0, 13)}`, async () => (await db.query(
    `SELECT h.price FROM coverage_price_history h
      WHERE h.insurer_id = $1 AND h.plan_id IS NOT DISTINCT FROM $2 AND h.procedure_id = $3
        AND h.valid_from <= ($4::timestamptz AT TIME ZONE (SELECT timezone FROM tenants WHERE id = current_tenant()))::date
      ORDER BY h.valid_from DESC LIMIT 1`, [rule.insurer_id, rule.plan_id, rule.procedure_id, quando.toISOString()])).rows[0]) : null;

  const base: Coverage = {
    tipo_pagamento: 'convenio', convenio: { id: ins.id, nome: ins.name },
    plano: plan ? { id: plan.id, nome: plan.name } : null,
    coberto: !!rule?.covered, exige_autorizacao: !!rule?.requires_authorization,
    prazo_autorizacao_dias: rule?.auth_lead_days ?? 0, coparticipacao: Number(rule?.copay_amount ?? 0),
    // convênio sem preço negociado: o da tabela Particular
    valor_previsto: Number(vigente?.price ?? rule?.negotiated_price ?? (rule?.covered ? (await db.query(`SELECT preco_particular($1, ($2::timestamptz AT TIME ZONE $3)::date, (SELECT branch_id FROM rooms WHERE id = $4)) AS v`,
      [p.id, quando.toISOString(), args.tz, args.roomId ?? null])).rows[0].v : 0)),
    status_financeiro_inicial: null, avisos: [], bloqueios: [],
  };

  if (!rule?.covered) {
    const msg = `${p.name} não tem cobertura em ${ins.name}${plan ? ` (${plan.name})` : ''}.`;
    if (args.acceptParticular) return particular((v) => [`${msg} Agendado como PARTICULAR (${brl(v)}).`]);
    base.bloqueios.push({ codigo: 'NAO_COBERTO', mensagem: `${msg} Pode ser agendado como particular (aceita_particular=true).` });
    return base;
  }

  // Carteirinha vencida na data do atendimento
  if (patient?.card_valid_until && startAt && new Date(patient.card_valid_until + 'T23:59:59') < startAt
      && patient.insurer_id === insurerId)
    base.bloqueios.push({ codigo: 'CARTEIRINHA_VENCIDA',
      mensagem: `Carteirinha do convênio vencida em ${patient.card_valid_until.split('-').reverse().join('/')}. Solicite a carteirinha atualizada.` });

  if (rule.requires_authorization) {
    base.status_financeiro_inicial = 'pendente_autorizacao';
    base.avisos.push(`Exige guia/autorização prévia da operadora (prazo usual: ${rule.auth_lead_days} dia(s)).`);
    if (startAt && (startAt.getTime() - Date.now()) / 86_400_000 < rule.auth_lead_days)
      base.avisos.push('Atenção: antecedência menor que o prazo de autorização da operadora — risco de reagendamento.');
  } else {
    base.status_financeiro_inicial = 'isento_coberto';
  }
  if (base.coparticipacao > 0) base.avisos.push(`Coparticipação estimada: ${brl(base.coparticipacao)}.`);
  return base;
}

/** Pendência financeira: atendimento particular já realizado e não quitado. */
export async function financialPendency(db: Db, patientId: string) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n, coalesce(sum(f.amount_expected),0) AS total
       FROM financial_records f JOIN appointments a ON a.id = f.appointment_id
      WHERE f.patient_id = $1 AND f.status = 'particular_pendente' AND a.status = 'realizado'`, [patientId]);
  // Taxas de falta e de cancelamento tardio pendentes (ADR-175)
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS n, coalesce(sum(amount),0) AS total FROM appointment_fees WHERE patient_id = $1 AND status = 'pendente'`, [patientId]);
  return { quantidade: (rows[0].n as number) + (t.n as number), total: Number(rows[0].total) + Number(t.total), ...(t.n ? { taxas: t.n as number } : {}) };
}
