/**
 * Medicamento de alto custo por outra via (ADR-716): farmácia do Estado, ação judicial, doação ou programa do laboratório.
 *  - O pedido passa por montando, enviado, aprovado ou negado, e encerrado. Negado pode ser enviado de novo.
 *  - O remédio é do paciente: entregas, usos e acertos formam um saldo à parte, fora do estoque do hospital.
 *  - Próximo uso: a próxima infusão marcada; sem ela, o último uso mais o intervalo; antes do primeiro uso, a data informada.
 *  - Avisa antes de faltar: o saldo que ainda vale na data não cobre um uso e faltam 15 dias ou menos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, somaDias } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { FALTA_DIAS: 15, URGENTE_DIAS: 5, RENOVAR_DIAS: 30, LOTE_DIAS: 30 } as const;
export const VIAS = { estado: 'Farmácia do Estado', judicial: 'Ação judicial', doacao: 'Doação', programa: 'Programa do laboratório', outra: 'Outra' } as const;
export const UNIDADES = { frasco: 'frasco(s)', comprimido: 'comprimido(s)', capsula: 'cápsula(s)', ampola: 'ampola(s)', seringa: 'seringa(s)', caixa: 'caixa(s)' } as const;
/** Sugestão para começar: cada órgão tem a sua lista, e a equipe ajusta no pedido. */
export const DOCUMENTOS: Record<keyof typeof VIAS, string[]> = {
  estado: ['Laudo para solicitação do medicamento (LME)', 'Receita médica', 'Relatório médico', 'Exames pedidos no protocolo', 'Documento, CPF e cartão SUS', 'Comprovante de residência'],
  judicial: ['Relatório médico', 'Receita médica', 'Negativa por escrito', 'Exames', 'Documento e CPF', 'Comprovante de residência', 'Orçamentos'],
  doacao: ['Receita médica', 'Relatório médico', 'Termo de doação', 'Conferência de lote, validade e conservação'],
  programa: ['Formulário do programa', 'Receita médica', 'Relatório médico', 'Autorização do paciente'],
  outra: ['Receita médica', 'Relatório médico'],
};
const chaves = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), qtd = z.number().int().min(1).max(100_000);
const documentos = z.array(z.object({ nome: texto(2, 120), ok: z.boolean() }).strict()).max(20);
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'encerrados', 'todos']).default('abertos'), via: z.enum(chaves(VIAS)).optional(), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const criarSchema = z.object({ prontuario: texto(1, 40), medicamento: texto(2, 200), via: z.enum(chaves(VIAS)), unidade: z.enum(chaves(UNIDADES)), por_uso: z.number().int().min(1).max(1000), intervalo_dias: z.number().int().min(1).max(365).optional(),
  precisa_em: dia.optional(), responsavel: texto(2, 120).optional(), observacao: texto(2, 1000).optional() }).strict();
export const editarSchema = z.object({ medicamento: texto(2, 200).optional(), por_uso: z.number().int().min(1).max(1000).optional(), intervalo_dias: z.number().int().min(1).max(365).nullable().optional(), precisa_em: dia.nullable().optional(),
  responsavel: texto(2, 120).nullable().optional(), observacao: texto(2, 1000).nullable().optional(), documentos: documentos.optional() }).strict().refine((b) => Object.keys(b).length, 'Nada para mudar');
export const andamentoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('enviar'), data: dia, numero: texto(2, 60).optional(), prazo: dia.optional(), nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('aprovar'), data: dia, validade: dia.optional(), nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('negar'), data: dia, nota: texto(3, 1000) }).strict(),
  z.object({ acao: z.literal('renovar'), data: dia, validade: dia, nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('anotar'), data: dia, prazo: dia.optional(), nota: texto(2, 1000) }).strict(),
  z.object({ acao: z.literal('encerrar'), data: dia, nota: texto(3, 1000) }).strict(),
]);
export const movimentoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('entrega'), data: dia, quantidade: qtd, lote: texto(1, 60), validade: dia, nota: texto(2, 1000).optional() }).strict(),
  z.object({ tipo: z.literal('uso'), data: dia, quantidade: qtd, nota: texto(2, 1000).optional() }).strict(),
  z.object({ tipo: z.literal('acerto'), data: dia, quantidade: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Informe a diferença'), nota: texto(3, 1000) }).strict(),
]);

// $1 = fuso. O que vence primeiro sai primeiro: o que resta é, no máximo, o que foi entregue com validade depois da data.
const HOJE = `(now() AT TIME ZONE $1)::date`;
const SQL = `SELECT x.*, x.obito IS NULL AND x.status <> 'encerrado' AND x.proximo IS NOT NULL AND x.proximo <= ${HOJE} + ${REGRAS.FALTA_DIAS} AND x.saldo_valido < x.per_use AS falta,
    x.status = 'enviado' AND x.answer_due < ${HOJE} AS prazo_vencido, x.status = 'aprovado' AND x.valid_until <= ${HOJE} + ${REGRAS.RENOVAR_DIAS} AS renovar,
    x.status <> 'encerrado' AND x.saldo > x.entregue_longe AS lote_vencendo FROM (
  SELECT r.*, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone, (SELECT max(d.death_date)::text FROM patient_deaths d WHERE d.patient_id = r.patient_id AND d.revoked_at IS NULL) AS obito, m.*, n.proximo, n.origem_proximo,
      LEAST(m.saldo, (SELECT coalesce(sum(l.quantity), 0) FROM drug_access_log l WHERE l.request_id = r.id AND (l.kind = 'entrega' AND l.expires_on >= coalesce(n.proximo, ${HOJE}) OR l.kind = 'acerto' AND l.quantity > 0)))::int AS saldo_valido
    FROM drug_access_requests r JOIN patients p ON p.id = r.patient_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(l.quantity), 0)::int AS saldo, max(l.happened_on) FILTER (WHERE l.kind = 'uso') AS ultimo_uso, coalesce(sum(l.quantity) FILTER (WHERE l.kind = 'entrega' AND l.expires_on > ${HOJE} + ${REGRAS.LOTE_DIAS} OR l.kind = 'acerto' AND l.quantity > 0), 0)::int AS entregue_longe,
      min(l.expires_on) FILTER (WHERE l.kind = 'entrega') AS menor_validade FROM drug_access_log l WHERE l.request_id = r.id) m
    CROSS JOIN LATERAL (SELECT min((a.start_at AT TIME ZONE $1)::date) AS marcada FROM appointments a WHERE a.patient_id = r.patient_id AND a.type = 'medicacao' AND a.status IN ('agendado','confirmado') AND a.start_at >= (${HOJE})::timestamp AT TIME ZONE $1) q
    CROSS JOIN LATERAL (SELECT coalesce(q.marcada, CASE WHEN m.ultimo_uso IS NULL THEN r.needed_by ELSE m.ultimo_uso + r.interval_days END) AS proximo,
      CASE WHEN q.marcada IS NOT NULL THEN 'agenda' WHEN m.ultimo_uso IS NULL THEN 'informado' ELSE 'intervalo' END AS origem_proximo) n) x`;
type Doc = { nome: string; ok: boolean };
const br = (d: string) => d.split('-').reverse().join('/');
function view(r: any, hoje: string) {
  const un = UNIDADES[r.unit as keyof typeof UNIDADES], docs = r.documents as Doc[], dias = r.proximo ? Math.round((Date.parse(r.proximo) - Date.parse(hoje)) / 864e5) : null, alertas: { tipo: string; texto: string; grave: boolean }[] = [];
  if (r.obito && r.status !== 'encerrado') alertas.push({ tipo: 'obito', texto: `Paciente falecido em ${br(r.obito)}: dê destino ao que sobrou e encerre`, grave: false });
  if (r.falta) alertas.push({ tipo: 'falta', texto: `${r.saldo_valido ? `Só ${r.saldo_valido} ${un} valem` : 'Sem remédio'} para ${dias! < 0 ? `o uso previsto em ${br(r.proximo)}, que já passou` : `o uso de ${br(r.proximo)}`}: precisa de ${r.per_use}`, grave: dias! <= REGRAS.URGENTE_DIAS });
  if (r.prazo_vencido) alertas.push({ tipo: 'prazo', texto: `Sem resposta desde ${br(r.answer_due)}: cobrar`, grave: false });
  if (r.renovar) alertas.push({ tipo: 'renovar', texto: r.valid_until < hoje ? `A aprovação venceu em ${br(r.valid_until)}` : `A aprovação vence em ${br(r.valid_until)}: renovar`, grave: r.valid_until < hoje });
  if (r.lote_vencendo) alertas.push({ tipo: 'lote', texto: `Há ${un} com validade vencida ou de até ${REGRAS.LOTE_DIAS} dias`, grave: false });
  return { id: r.id as string, codigo: r.code as string, paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null }, medicamento: r.drug as string, via: r.route as keyof typeof VIAS, via_nome: VIAS[r.route as keyof typeof VIAS],
    unidade: r.unit as string, unidade_nome: un, por_uso: r.per_use as number, intervalo_dias: r.interval_days as number | null, precisa_em: r.needed_by as string | null, responsavel: r.responsible as string | null, observacao: r.notes as string | null, situacao: r.status as string, numero: r.external_number as string | null,
    enviado_em: r.sent_on as string | null, prazo_resposta: r.answer_due as string | null, respondido_em: r.answered_on as string | null, validade: r.valid_until as string | null, documentos: docs, documentos_faltam: docs.filter((d) => !d.ok).length,
    saldo: r.saldo as number, usos_cobertos: Math.floor(r.saldo_valido / r.per_use), ultimo_uso: r.ultimo_uso as string | null, proximo: r.proximo ? { data: r.proximo as string, origem: r.origem_proximo as string, dias: dias! } : null,
    alertas, criado: { em: r.created_at as Date, por: r.created_by as string }, encerrado: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string } : null };
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), dig = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`SELECT x.* FROM (${SQL}) x WHERE CASE $2::text WHEN 'abertos' THEN x.status <> 'encerrado' WHEN 'encerrados' THEN x.status = 'encerrado' ELSE true END AND ($3::text IS NULL OR x.route = $3)
      AND ($4::text IS NULL OR x.paciente ILIKE '%' || $4 || '%' OR x.drug ILIKE '%' || $4 || '%' OR upper(x.medical_record) = upper($4) OR upper(x.code) = upper($4) OR x.external_number = $4 OR (length($5) = 11 AND EXISTS (SELECT 1 FROM patients c WHERE c.id = x.patient_id AND c.cpf = $5)))
    ORDER BY (x.falta IS TRUE) DESC, (x.renovar IS TRUE OR x.prazo_vencido IS TRUE OR x.lote_vencendo) DESC, x.proximo NULLS LAST, x.created_at DESC LIMIT 300`, [ctx.timezone, q.situacao, q.via ?? null, q.busca || null, dig]);
  const { rows: [k] } = await db.query(`SELECT count(*)::int AS abertos, count(*) FILTER (WHERE x.falta)::int AS falta, count(*) FILTER (WHERE x.prazo_vencido)::int AS cobrar, count(*) FILTER (WHERE x.renovar)::int AS renovar, count(*) FILTER (WHERE x.lote_vencendo)::int AS lote FROM (${SQL}) x WHERE x.status <> 'encerrado'`, [ctx.timezone]);
  return { itens: rows.map((r: any) => view(r, hoje)), resumo: k as { abertos: number; falta: number; cobrar: number; renovar: number; lote: number }, vias: VIAS, unidades: UNIDADES, regras: REGRAS };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE x.id = $2`, [ctx.timezone, id]); if (!r) throw notFound('Pedido de medicamento');
  const { rows: h } = await db.query(`SELECT * FROM drug_access_log WHERE request_id = $1 ORDER BY happened_on DESC, created_at DESC`, [id]);
  return { ...view(r, diaIso(new Date(), ctx.timezone)), historico: h.map((l: any) => ({ id: l.id as string, tipo: l.kind as string, situacao: l.status as string | null, data: l.happened_on as string, quantidade: l.quantity as number | null, lote: l.batch as string | null, validade: l.expires_on as string | null, nota: l.note as string | null, por: l.created_by as string })) };
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows } = await db.query(`${SQL} WHERE upper(x.medical_record) = upper($2) AND x.status <> 'encerrado' ORDER BY x.created_at DESC`, [ctx.timezone, q.prontuario]);
  return { pedidos: rows.map((r: any) => view(r, diaIso(new Date(), ctx.timezone))) };
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE upper(medical_record) = upper($1)`, [b.prontuario]); if (!p) throw notFound('Paciente');
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('med:' || $1::text))`, [p.id]);
  const { rows: [ja] } = await db.query(`SELECT code FROM drug_access_requests WHERE patient_id = $1 AND lower(drug) = lower($2) AND route = $3 AND status <> 'encerrado'`, [p.id, b.medicamento, b.via]);
  if (ja) throw new AppError(409, 'PEDIDO_REPETIDO', `O pedido ${ja.code} já trata deste medicamento pela mesma via`);
  const hoje = diaIso(new Date(), ctx.timezone), ano = hoje.slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `med_${ano}`]);
  const code = `MED-${ano}-${String(n.value).padStart(6, '0')}`;
  const { rows: [r] } = await db.query(`INSERT INTO drug_access_requests (tenant_id, code, patient_id, drug, route, unit, per_use, interval_days, needed_by, documents, responsible, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [ctx.tenantId, code, p.id, b.medicamento, b.via, b.unidade, b.por_uso, b.intervalo_dias ?? null, b.precisa_em ?? null, JSON.stringify(DOCUMENTOS[b.via].map((nome) => ({ nome, ok: false }))), b.responsavel ?? null, b.observacao ?? null, ator(ctx)]);
  await log(db, ctx, r.id, { kind: 'andamento', status: 'montando', em: hoje });
  await audit(db, ctx, { entity: 'drug_access_request', entityId: r.id, action: 'criacao', newStatus: 'montando', diff: { codigo: code, via: b.via } });
  return ver(db, ctx, r.id);
}
const log = (db: Db, ctx: Ctx, id: string, l: { kind: string; status?: string; em: string; q?: number; lote?: string; validade?: string; nota?: string }) =>
  db.query(`INSERT INTO drug_access_log (tenant_id, request_id, kind, status, happened_on, quantity, batch, expires_on, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [ctx.tenantId, id, l.kind, l.status ?? null, l.em, l.q ?? null, l.lote ?? null, l.validade ?? null, l.nota ?? null, ator(ctx)]);
async function aberto(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM drug_access_requests WHERE id = $1 FOR UPDATE`, [id]); if (!r) throw notFound('Pedido de medicamento');
  if (r.status === 'encerrado') throw new AppError(409, 'PEDIDO_ENCERRADO', 'O pedido já foi encerrado');
  return r;
}
const saldoDe = async (db: Db, id: string) => (await db.query(`SELECT coalesce(sum(quantity), 0)::int AS s FROM drug_access_log WHERE request_id = $1`, [id])).rows[0].s as number;
export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  await aberto(db, id);
  const col = { medicamento: 'drug', por_uso: 'per_use', intervalo_dias: 'interval_days', precisa_em: 'needed_by', responsavel: 'responsible', observacao: 'notes', documentos: 'documents' } as const, ks = Object.keys(b) as (keyof typeof col)[];
  await db.query(`UPDATE drug_access_requests SET ${ks.map((k, i) => `${col[k]} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...ks.map((k) => (k === 'documentos' ? JSON.stringify(b[k]) : b[k]))]);
  await audit(db, ctx, { entity: 'drug_access_request', entityId: id, action: 'edicao', diff: { campos: ks } });
  return ver(db, ctx, id);
}
const DE: Record<string, string[]> = { enviar: ['montando', 'negado'], aprovar: ['enviado'], negar: ['enviado'], renovar: ['aprovado'], anotar: ['montando', 'enviado', 'aprovado', 'negado'], encerrar: ['montando', 'enviado', 'aprovado', 'negado'] };
export async function andamento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof andamentoSchema>) {
  const r = await aberto(db, id), hoje = diaIso(new Date(), ctx.timezone);
  // a doação não tem órgão para responder: pode ser aceita direto
  if (!DE[b.acao].includes(r.status) && !(b.acao === 'aprovar' && r.route === 'doacao' && r.status === 'montando')) throw new AppError(409, 'SITUACAO_INVALIDA', `O pedido está ${r.status}: não dá para ${b.acao}`);
  if (b.data > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro');
  if (['aprovar', 'negar'].includes(b.acao) && r.sent_on && b.data < r.sent_on) throw new AppError(422, 'DATA_INVALIDA', 'A resposta não pode ser antes do envio');
  if ((b.acao === 'enviar' || b.acao === 'anotar') && b.prazo && b.prazo < b.data) throw new AppError(422, 'PRAZO_INVALIDO', 'O prazo da resposta é depois da data');
  if ((b.acao === 'aprovar' || b.acao === 'renovar') && b.validade && b.validade < b.data) throw new AppError(422, 'VALIDADE_INVALIDA', 'A validade é depois da data');
  let novo = r.status as string;
  if (b.acao === 'enviar') { novo = 'enviado'; await db.query(`UPDATE drug_access_requests SET status = 'enviado', sent_on = $2, external_number = coalesce($3, external_number), answer_due = $4, answered_on = NULL WHERE id = $1`, [id, b.data, b.numero ?? null, b.prazo ?? null]); }
  else if (b.acao === 'aprovar') { novo = 'aprovado'; await db.query(`UPDATE drug_access_requests SET status = 'aprovado', answered_on = $2, valid_until = $3 WHERE id = $1`, [id, b.data, b.validade ?? null]); }
  else if (b.acao === 'negar') { novo = 'negado'; await db.query(`UPDATE drug_access_requests SET status = 'negado', answered_on = $2 WHERE id = $1`, [id, b.data]); }
  else if (b.acao === 'renovar') await db.query(`UPDATE drug_access_requests SET valid_until = $2 WHERE id = $1`, [id, b.validade]);
  else if (b.acao === 'anotar') { if (b.prazo) { if (r.status !== 'enviado') throw new AppError(409, 'SITUACAO_INVALIDA', 'O prazo de resposta só vale para pedido enviado'); await db.query(`UPDATE drug_access_requests SET answer_due = $2 WHERE id = $1`, [id, b.prazo]); } }
  else { const s = await saldoDe(db, id); if (s > 0) throw new AppError(409, 'SALDO_SEM_DESTINO', `Ainda há ${s} ${UNIDADES[r.unit as keyof typeof UNIDADES]}: registre o destino com um acerto antes de encerrar`);
    novo = 'encerrado'; await db.query(`UPDATE drug_access_requests SET status = 'encerrado', closed_at = now(), closed_by = $2 WHERE id = $1`, [id, ator(ctx)]); }
  await log(db, ctx, id, { kind: 'andamento', status: novo, em: b.data, nota: [b.acao === 'renovar' ? `Renovado até ${br(b.validade)}` : '', b.nota ?? ''].filter(Boolean).join('. ') || undefined });
  await audit(db, ctx, { entity: 'drug_access_request', entityId: id, action: b.acao, oldStatus: r.status, newStatus: novo });
  return ver(db, ctx, id);
}
export async function movimentar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof movimentoSchema>) {
  const r = await aberto(db, id), hoje = diaIso(new Date(), ctx.timezone), un = UNIDADES[r.unit as keyof typeof UNIDADES];
  if (b.data > hoje || b.data < somaDias(hoje, -365)) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre um ano atrás e hoje');
  if (b.tipo === 'entrega' && r.status !== 'aprovado') throw new AppError(409, 'SITUACAO_INVALIDA', 'Registre a aprovação antes da entrega');
  if (b.tipo === 'entrega' && b.validade < b.data) throw new AppError(422, 'LOTE_VENCIDO', 'O lote já chegou vencido: não receba');
  const q = b.tipo === 'uso' ? -b.quantidade : b.quantidade, s = await saldoDe(db, id);
  if (s + q < 0) throw new AppError(409, 'SALDO_INSUFICIENTE', `O paciente tem ${s} ${un}`);
  await log(db, ctx, id, { kind: b.tipo, em: b.data, q, lote: b.tipo === 'entrega' ? b.lote : undefined, validade: b.tipo === 'entrega' ? b.validade : undefined, nota: b.nota });
  await audit(db, ctx, { entity: 'drug_access_request', entityId: id, action: b.tipo, diff: { quantidade: q, saldo: s + q } });
  return ver(db, ctx, id);
}
/** Meu dia: pedidos com algo a fazer; o destaque é o remédio que vai faltar. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE y.falta)::int AS extra FROM (${SQL}) y WHERE y.falta OR y.prazo_vencido OR y.renovar OR y.lote_vencendo`;
