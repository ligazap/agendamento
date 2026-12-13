/**
 * Conciliação medicamentosa (ADR-110): na transição do cuidado, o farmacêutico obtém a lista dos remédios de uso em
 * casa (melhor histórico possível, de mais de uma fonte quando der) e decide cada um com a equipe.
 *  - Transição: admissão, início da quimioterapia, pronto atendimento, alta ou consulta; uma em andamento por paciente.
 *  - Item: remédio, dose, via, frequência, indicação e a última dose; decisão (manter, suspender, suspender até nova
 *    ordem, ajustar, substituir); discrepância (omissão, dose, frequência, via, duplicidade, interação, alergia, sem
 *    indicação, outra), intencional (documentada) ou não. A não intencional exige a intervenção farmacêutica, que fica
 *    pendente até a resposta do médico (aceita ou recusada).
 *  - Alertas na inclusão: alergia registrada no prontuário que casa com o nome; o mesmo remédio duas vezes. O contexto
 *    mostra se o paciente está em quimioterapia e as drogas da prescrição ativa, para a checagem de interação.
 *  - Concluir exige: itens decididos (ou "não usa medicamentos") e nenhuma intervenção pendente. Concluída, não muda.
 *  - No portal, o paciente vê a última lista conferida: o que continua e o que foi suspenso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { emQuimioterapia } from './imunizacao.js';
import { alergiasQueCasam, normaliza } from './prontuario.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const PRAZO_HORAS = 24;
export const TRANSICOES = { admissao: 'Admissão', inicio_quimio: 'Início da quimioterapia', pronto_atendimento: 'Pronto atendimento', alta: 'Alta', consulta: 'Consulta' } as const;
export const FONTES = ['paciente', 'cuidador', 'receitas', 'embalagens', 'prontuario_externo', 'farmacia_comunitaria'] as const;
export const VIAS = ['oral', 'sublingual', 'subcutanea', 'intramuscular', 'endovenosa', 'topica', 'inalatoria', 'retal', 'transdermica', 'oftalmica', 'outra'] as const;
export const DECISOES = { manter: 'Manter', suspender: 'Suspender', suspender_temporariamente: 'Suspender até nova ordem', ajustar: 'Ajustar dose ou horário', substituir: 'Substituir' } as const;
export const DISCREPANCIAS = { nenhuma: 'Nenhuma', omissao: 'Omissão', dose: 'Dose', frequencia: 'Frequência', via: 'Via', duplicidade: 'Duplicidade',
  interacao: 'Interação', alergia: 'Alergia', sem_indicacao: 'Sem indicação', outra: 'Outra' } as const;
type Disc = keyof typeof DISCREPANCIAS;
const k = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const criarSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  atendimento: z.string().trim().min(3).max(40).optional(),
  transicao: z.enum(k(TRANSICOES)),
  fontes: z.array(z.enum(FONTES)).min(1).max(6),
  farmaceutico_id: z.string().uuid(),
  observacao: z.string().trim().min(3).max(2000).optional(),
}).strict();
const itemBase = {
  medicamento: z.string().trim().min(2).max(120), dose: z.string().trim().min(1).max(60), via: z.enum(VIAS),
  frequencia: z.string().trim().min(2).max(60), indicacao: z.string().trim().min(2).max(120).nullable().optional(),
  ultima_dose: z.string().datetime({ offset: true }).nullable().optional(),
  decisao: z.enum(k(DECISOES)).nullable().optional(), decisao_nota: z.string().trim().min(3).max(500).nullable().optional(),
  discrepancia: z.enum(k(DISCREPANCIAS)).optional(), intencional: z.boolean().nullable().optional(),
  intervencao: z.string().trim().min(5).max(1000).nullable().optional(),
};
export const itemSchema = z.object(itemBase).strict();
export const alterarItemSchema = z.object(itemBase).partial().strict();
export const removerSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const respostaSchema = z.object({ resposta: z.enum(['aceita', 'recusada']), medico_id: z.string().uuid(), nota: z.string().trim().min(3).max(500).optional() }).strict();
export const concluirSchema = z.object({ sem_medicamentos: z.boolean().default(false) }).strict();
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['em_andamento', 'concluida', 'cancelada', 'todas']).default('em_andamento'), busca: z.string().trim().max(40).optional() });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `cmd_${ano}`]);
  return `CMD-${ano}-${String(c.value).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- consultar

const C_SQL = `
  SELECT c.*, p.name AS paciente, p.medical_record, ph.name AS farmaceutico, a.protocol AS atendimento
    FROM med_reconciliations c JOIN patients p ON p.id = c.patient_id JOIN professionals ph ON ph.id = c.pharmacist_id
    LEFT JOIN appointments a ON a.id = c.appointment_id`;
const I_SQL = `SELECT i.*, m.name AS medico FROM med_reconciliation_items i LEFT JOIN professionals m ON m.id = i.response_by`;

function itemView(i: any, alertas: string[] = []) {
  return {
    id: i.id as string, medicamento: i.drug as string, dose: i.dose as string, via: i.route as string, frequencia: i.frequency as string,
    indicacao: i.indication as string | null, ultima_dose: i.last_dose_at as Date | null,
    decisao: i.decision as keyof typeof DECISOES | null, decisao_nota: i.decision_note as string | null,
    discrepancia: i.discrepancy as Disc, intencional: i.intentional as boolean | null, intervencao: i.intervention as string | null,
    resposta: i.response ? { situacao: i.response as string, medico: i.medico as string | null, nota: i.response_note as string | null, em: i.responded_at as Date | null, registrado_por: i.responded_by as string | null } : null,
    removido: i.removed_reason as string | null, alertas,
  };
}

function cView(c: any, itens: any[], contexto?: any) {
  const ativos = itens.filter((i) => !i.removido);
  const vence = new Date(new Date(c.started_at).getTime() + PRAZO_HORAS * 3_600_000);
  return {
    id: c.id as string, codigo: c.code as string, situacao: c.status as 'em_andamento' | 'concluida' | 'cancelada',
    paciente: { id: c.patient_id as string, nome: c.paciente as string, prontuario: c.medical_record as string },
    atendimento: c.atendimento as string | null, transicao: c.transition as keyof typeof TRANSICOES, fontes: c.sources as string[],
    farmaceutico: c.farmaceutico as string, sem_medicamentos: c.no_home_meds as boolean, observacao: c.notes as string | null,
    inicio: { por: c.started_by as string, em: c.started_at as Date }, prazo: vence, atrasada: c.status === 'em_andamento' && vence < new Date(),
    conclusao: c.concluded_at ? { por: c.concluded_by as string, em: c.concluded_at as Date } : null, cancelamento: c.cancel_reason as string | null,
    itens, resumo: {
      itens: ativos.length, sem_decisao: ativos.filter((i) => !i.decisao).length,
      discrepancias: ativos.filter((i) => i.discrepancia !== 'nenhuma').length,
      nao_intencionais: ativos.filter((i) => i.intencional === false).length,
      intervencoes_pendentes: ativos.filter((i) => i.resposta?.situacao === 'pendente').length,
    },
    contexto: contexto ?? null,
  };
}
export type Conciliacao = ReturnType<typeof cView>;

async function alertasDe(db: Db, patientId: string, itens: any[]) {
  const ativos = itens.filter((i) => !i.removed_reason);
  const alerg = await alergiasQueCasam(db, patientId, ativos.map((i) => String(i.drug)));
  return (i: any) => {
    if (i.removed_reason) return [];
    const out = alerg.filter((a) => a.nome === i.drug).map((a) => `Alergia registrada: ${a.substancia} (${a.gravidade})`);
    const n = normaliza(i.drug);
    if (ativos.some((o) => o.id !== i.id && normaliza(o.drug) === n)) out.push('Duplicidade: o mesmo remédio em outro item');
    return out;
  };
}

export async function ver(db: Db, id: string) {
  const { rows: [c] } = await db.query(`${C_SQL} WHERE c.id = $1`, [id]);
  if (!c) throw notFound('Conciliação');
  const { rows: is } = await db.query(`${I_SQL} WHERE i.reconciliation_id = $1 ORDER BY i.created_at`, [id]);
  const al = await alertasDe(db, c.patient_id, is);
  const quimio = await emQuimioterapia(db, c.patient_id);
  const { rows: drogas } = await db.query(
    `SELECT DISTINCT it.drug FROM chemo_prescription_items it JOIN chemo_prescriptions q ON q.id = it.prescription_id
      WHERE q.patient_id = $1 AND q.status IN ('prescrita','validada') ORDER BY it.drug`, [c.patient_id]);
  return cView(c, is.map((i: any) => itemView(i, al(i))), { quimioterapia: quimio, drogas_quimio: drogas.map((d: any) => d.drug as string) });
}

export async function listar(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${C_SQL} WHERE ($1 = 'todas' OR c.status = $1) AND ($2::text IS NULL OR upper(p.medical_record) = upper($2) OR upper(c.code) = upper($2))
      ORDER BY c.started_at ${q.situacao === 'em_andamento' ? 'ASC' : 'DESC'} LIMIT 300`, [q.situacao, q.busca || null]);
  const ids = rows.map((r: any) => r.id);
  const { rows: is } = ids.length ? await db.query(`${I_SQL} WHERE i.reconciliation_id = ANY($1::uuid[])`, [ids]) : { rows: [] as any[] };
  const lista = rows.map((c: any) => cView(c, is.filter((i: any) => i.reconciliation_id === c.id).map((i: any) => itemView(i))));
  // indicadores dos últimos 30 dias
  const { rows: [m] } = await db.query(
    `SELECT count(*) FILTER (WHERE c.status = 'concluida')::int AS concluidas,
            count(*) FILTER (WHERE c.status = 'concluida' AND c.concluded_at - c.started_at <= make_interval(hours => $1))::int AS no_prazo,
            count(*) FILTER (WHERE c.status = 'concluida' AND EXISTS (SELECT 1 FROM med_reconciliation_items i WHERE i.reconciliation_id = c.id AND i.removed_reason IS NULL AND i.intentional = false))::int AS com_nao_intencional
       FROM med_reconciliations c WHERE c.started_at > now() - interval '30 days'`, [PRAZO_HORAS]);
  const { rows: [iv] } = await db.query(
    `SELECT count(*) FILTER (WHERE i.response IS NOT NULL)::int AS intervencoes, count(*) FILTER (WHERE i.response = 'aceita')::int AS aceitas,
            count(*) FILTER (WHERE i.response IN ('aceita','recusada'))::int AS respondidas, count(*) FILTER (WHERE i.response = 'pendente')::int AS pendentes,
            count(*)::int AS itens
       FROM med_reconciliation_items i JOIN med_reconciliations c ON c.id = i.reconciliation_id
      WHERE i.removed_reason IS NULL AND c.started_at > now() - interval '30 days' AND c.status <> 'cancelada'`);
  const { rows: [ab] } = await db.query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE started_at < now() - make_interval(hours => $1))::int AS atrasadas FROM med_reconciliations WHERE status = 'em_andamento'`, [PRAZO_HORAS]);
  const pct = (n: number, d: number) => d ? Math.round((100 * n) / d) : null;
  return {
    conciliacoes: lista,
    indicadores: {
      em_andamento: ab.n as number, atrasadas: ab.atrasadas as number, concluidas_30d: m.concluidas as number,
      no_prazo_pct: pct(m.no_prazo, m.concluidas), com_discrepancia_nao_intencional_pct: pct(m.com_nao_intencional, m.concluidas),
      itens_30d: iv.itens as number, intervencoes_30d: iv.intervencoes as number, intervencoes_pendentes: iv.pendentes as number,
      aceitacao_pct: pct(iv.aceitas, iv.respondidas),
    },
  };
}

// ---------------------------------------------------------------- registrar

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  let apptId: string | null = null;
  if (b.atendimento) {
    const { rows: [a] } = await db.query(`SELECT id, patient_id FROM appointments WHERE protocol = upper($1)`, [b.atendimento]);
    if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
    if (a.patient_id !== p.id) throw new AppError(422, 'ATENDIMENTO_DE_OUTRO_PACIENTE', 'O atendimento é de outro paciente');
    apptId = a.id;
  }
  const { rows: [f] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.farmaceutico_id]);
  if (!f?.active || f.kind !== 'farmaceutico') throw new AppError(422, 'FARMACEUTICO_INVALIDO', 'A conciliação é feita por um farmacêutico ativo');
  const { rows: [ja] } = await db.query(`SELECT code FROM med_reconciliations WHERE patient_id = $1 AND status = 'em_andamento'`, [p.id]);
  if (ja) throw new AppError(409, 'CONCILIACAO_EM_ANDAMENTO', `O paciente já tem a conciliação ${ja.code} em andamento`);
  const code = await codigo(db, ctx);
  const { rows: [c] } = await db.query(
    `INSERT INTO med_reconciliations (tenant_id, code, patient_id, appointment_id, transition, sources, pharmacist_id, notes, started_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, p.id, apptId, b.transicao, [...new Set(b.fontes)], b.farmaceutico_id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: c.id, action: 'inicio', newStatus: 'em_andamento', diff: { codigo: code, transicao: b.transicao } });
  return ver(db, c.id);
}

async function emAndamento(db: Db, id: string) {
  const { rows: [c] } = await db.query(`SELECT * FROM med_reconciliations WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Conciliação');
  if (c.status !== 'em_andamento') throw new AppError(409, 'CONCILIACAO_FECHADA', 'A conciliação já foi concluída ou cancelada');
  return c;
}

/** Discrepância, intenção e intervenção coerentes; a intervenção nova fica pendente. */
function regras(i: { discrepancia: Disc; intencional: boolean | null; intervencao: string | null; decisao: string | null; decisao_nota: string | null }) {
  if (i.discrepancia === 'nenhuma' && i.intencional !== null) throw new AppError(422, 'SEM_DISCREPANCIA', 'Sem discrepância, não há intenção a registrar');
  if (i.discrepancia !== 'nenhuma' && i.intencional === null) throw new AppError(422, 'INTENCAO', 'Diga se a discrepância é intencional (documentada) ou não');
  if (i.intencional === false && !i.intervencao) throw new AppError(422, 'SEM_INTERVENCAO', 'Discrepância não intencional exige a intervenção farmacêutica');
  if (['suspender', 'suspender_temporariamente', 'substituir', 'ajustar'].includes(i.decisao ?? '') && !i.decisao_nota)
    throw new AppError(422, 'SEM_JUSTIFICATIVA', 'Suspender, ajustar ou substituir pede a justificativa');
}

export async function incluirItem(db: Db, ctx: Ctx, id: string, b: z.infer<typeof itemSchema>) {
  const c = await emAndamento(db, id);
  if (c.no_home_meds) throw new AppError(422, 'SEM_MEDICAMENTOS', 'A conciliação foi marcada como "não usa medicamentos"');
  const disc = b.discrepancia ?? 'nenhuma', intencional = disc === 'nenhuma' ? null : (b.intencional ?? null);
  const intervencao = intencional === false ? (b.intervencao ?? null) : null;
  regras({ discrepancia: disc, intencional, intervencao, decisao: b.decisao ?? null, decisao_nota: b.decisao_nota ?? null });
  const { rows: [i] } = await db.query(
    `INSERT INTO med_reconciliation_items (tenant_id, reconciliation_id, drug, dose, route, frequency, indication, last_dose_at, decision, decision_note,
       discrepancy, intentional, intervention, response, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, id, b.medicamento, b.dose, b.via, b.frequencia, b.indicacao ?? null, b.ultima_dose ?? null, b.decisao ?? null, b.decisao_nota ?? null,
     disc, intencional, intervencao, intervencao ? 'pendente' : null, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: id, action: 'item', diff: { item: i.id, medicamento: b.medicamento, discrepancia: disc, intencional } });
  return ver(db, id);
}

async function itemDe(db: Db, itemId: string) {
  const { rows: [i] } = await db.query(`SELECT * FROM med_reconciliation_items WHERE id = $1`, [itemId]);
  if (!i) throw notFound('Item');
  return i;
}

export async function alterarItem(db: Db, ctx: Ctx, itemId: string, b: z.infer<typeof alterarItemSchema>) {
  const i = await itemDe(db, itemId);
  await emAndamento(db, i.reconciliation_id);
  if (i.removed_reason) throw new AppError(409, 'ITEM_REMOVIDO', 'O item foi removido');
  if (i.response && i.response !== 'pendente' && (b.discrepancia !== undefined || b.intencional !== undefined || b.intervencao !== undefined))
    throw new AppError(409, 'INTERVENCAO_RESPONDIDA', 'A intervenção já foi respondida pelo médico: registre um item novo se for preciso');
  const novo = {
    drug: b.medicamento ?? i.drug, dose: b.dose ?? i.dose, route: b.via ?? i.route, frequency: b.frequencia ?? i.frequency,
    indication: b.indicacao !== undefined ? b.indicacao : i.indication, last_dose_at: b.ultima_dose !== undefined ? b.ultima_dose : i.last_dose_at,
    decision: b.decisao !== undefined ? b.decisao : i.decision, decision_note: b.decisao_nota !== undefined ? b.decisao_nota : i.decision_note,
    discrepancy: (b.discrepancia ?? i.discrepancy) as Disc,
    intentional: b.intencional !== undefined ? b.intencional : i.intentional,
    intervention: b.intervencao !== undefined ? b.intervencao : i.intervention,
  };
  if (novo.discrepancy === 'nenhuma') { novo.intentional = null; novo.intervention = null; }
  if (novo.intentional !== false) novo.intervention = null;
  regras({ discrepancia: novo.discrepancy, intencional: novo.intentional, intervencao: novo.intervention, decisao: novo.decision, decisao_nota: novo.decision_note });
  const resposta = novo.intervention ? (i.response && novo.intervention === i.intervention ? i.response : 'pendente') : null;
  await db.query(
    `UPDATE med_reconciliation_items SET drug=$2, dose=$3, route=$4, frequency=$5, indication=$6, last_dose_at=$7, decision=$8, decision_note=$9,
       discrepancy=$10, intentional=$11, intervention=$12, response=$13,
       response_by = CASE WHEN $13::text IS DISTINCT FROM response THEN NULL ELSE response_by END,
       responded_at = CASE WHEN $13::text IS DISTINCT FROM response THEN NULL ELSE responded_at END,
       updated_by=$14, updated_at=now() WHERE id = $1`,
    [itemId, novo.drug, novo.dose, novo.route, novo.frequency, novo.indication, novo.last_dose_at, novo.decision, novo.decision_note,
     novo.discrepancy, novo.intentional, novo.intervention, resposta, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: i.reconciliation_id, action: 'item_alterado', diff: { item: itemId, ...b } });
  return ver(db, i.reconciliation_id);
}

export async function removerItem(db: Db, ctx: Ctx, itemId: string, b: z.infer<typeof removerSchema>) {
  const i = await itemDe(db, itemId);
  await emAndamento(db, i.reconciliation_id);
  if (i.removed_reason) throw new AppError(409, 'ITEM_REMOVIDO', 'O item já foi removido');
  await db.query(`UPDATE med_reconciliation_items SET removed_reason = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [itemId, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: i.reconciliation_id, action: 'item_removido', reason: b.motivo, diff: { item: itemId, medicamento: i.drug } });
  return ver(db, i.reconciliation_id);
}

export async function responder(db: Db, ctx: Ctx, itemId: string, b: z.infer<typeof respostaSchema>) {
  const i = await itemDe(db, itemId);
  await emAndamento(db, i.reconciliation_id);
  if (i.response !== 'pendente' || i.removed_reason) throw new AppError(409, 'SEM_INTERVENCAO_PENDENTE', 'O item não tem intervenção pendente');
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'A resposta é de um médico ativo');
  if (b.resposta === 'recusada' && !b.nota) throw new AppError(422, 'SEM_JUSTIFICATIVA', 'A recusa pede a justificativa do médico');
  await db.query(`UPDATE med_reconciliation_items SET response = $2, response_by = $3, response_note = $4, responded_at = now(), responded_by = $5 WHERE id = $1`,
    [itemId, b.resposta, b.medico_id, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: i.reconciliation_id, action: 'resposta', newStatus: b.resposta, diff: { item: itemId } });
  return ver(db, i.reconciliation_id);
}

export async function concluir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof concluirSchema>) {
  await emAndamento(db, id);
  const atual = await ver(db, id);
  const ativos = atual.itens.filter((i) => !i.removido);
  if (b.sem_medicamentos && ativos.length) throw new AppError(422, 'TEM_MEDICAMENTOS', 'Há remédios listados: não dá para marcar "não usa medicamentos"');
  if (!b.sem_medicamentos && !ativos.length) throw new AppError(422, 'LISTA_VAZIA', 'Liste os remédios de casa ou marque que o paciente não usa medicamentos');
  if (atual.resumo.sem_decisao) throw new AppError(422, 'ITENS_SEM_DECISAO', `${atual.resumo.sem_decisao} remédio(s) sem decisão`);
  if (atual.resumo.intervencoes_pendentes) throw new AppError(422, 'INTERVENCAO_PENDENTE', `${atual.resumo.intervencoes_pendentes} intervenção(ões) aguardando o médico`);
  await db.query(`UPDATE med_reconciliations SET status = 'concluida', no_home_meds = $2, concluded_at = now(), concluded_by = $3 WHERE id = $1`, [id, b.sem_medicamentos, ator(ctx)]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: id, action: 'conclusao', oldStatus: 'em_andamento', newStatus: 'concluida',
    diff: { itens: ativos.length, discrepancias: atual.resumo.discrepancias, nao_intencionais: atual.resumo.nao_intencionais } });
  return ver(db, id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  await emAndamento(db, id);
  await db.query(`UPDATE med_reconciliations SET status = 'cancelada', cancel_reason = $2 WHERE id = $1`, [id, b.motivo]);
  await audit(db, ctx, { entity: 'med_reconciliation', entityId: id, action: 'cancelamento', oldStatus: 'em_andamento', newStatus: 'cancelada', reason: b.motivo });
  return ver(db, id);
}

// ---------------------------------------------------------------- portal

/** A última lista conferida pela farmácia: o que continua e o que foi suspenso. */
export async function listaDoPaciente(db: Db, patientId: string) {
  // uma consulta só (o painel do portal tem teto de consultas): a última concluída e os itens dela
  const { rows: [c] } = await db.query(
    `SELECT r.concluded_at, r.no_home_meds,
            coalesce((SELECT json_agg(json_build_object('drug', i.drug, 'dose', i.dose, 'route', i.route, 'frequency', i.frequency, 'decision', i.decision, 'decision_note', i.decision_note) ORDER BY i.drug)
                        FROM med_reconciliation_items i WHERE i.reconciliation_id = r.id AND i.removed_reason IS NULL), '[]') AS itens
       FROM med_reconciliations r WHERE r.patient_id = $1 AND r.status = 'concluida' ORDER BY r.concluded_at DESC LIMIT 1`, [patientId]);
  if (!c) return null;
  const rows = c.itens as any[];
  const it = (r: any) => ({ medicamento: r.drug as string, dose: r.dose as string, via: r.route as string, frequencia: r.frequency as string, decisao: r.decision as string, nota: r.decision_note as string | null });
  return {
    conferida_em: c.concluded_at as Date, sem_medicamentos: c.no_home_meds as boolean,
    continuar: rows.filter((r: any) => ['manter', 'ajustar', 'substituir'].includes(r.decision)).map(it),
    suspensos: rows.filter((r: any) => ['suspender', 'suspender_temporariamente'].includes(r.decision)).map(it),
  };
}
