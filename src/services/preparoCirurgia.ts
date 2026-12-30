/**
 * Preparo para a cirurgia (ADR-721): da marcação até a véspera, o que falta para cada paciente chegar pronto.
 *  - Dez itens por cirurgia. O que o sistema já sabe vem sozinho: a avaliação do anestesista (ADR-677), a autorização da conta,
 *    a reserva de sangue, o leito e as pendências da fila cirúrgica (ADR-145). O resto a equipe confirma, e fica quem e quando.
 *  - Exames, risco e avaliação têm validade contada até o dia da cirurgia. Remarcada a cirurgia, o preparo acompanha, menos a
 *    orientação ao paciente, que precisa ser dada de novo com a data nova.
 *  - Remédios: suspender (com quantos dias antes), manter ou ajustar, sempre com o médico que decidiu. O sistema calcula a última
 *    dose e cobra a confirmação do paciente nessa data. Não sugere conduta.
 *  - Este painel não bloqueia a cirurgia: o bloqueio segue na cirurgia segura e na ficha anestésica.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, somaDias, ESTILO_IMPRESSO } from './atestados.js';
import { JEJUM } from './anestesia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const PADRAO = { pronto_dias: 5, validade_dias: 90, chegada_min: 120 } as const;
export const ITENS = { exames: 'Exames pré-operatórios', risco: 'Risco cirúrgico', anestesia: 'Avaliação do anestesista', autorizacao: 'Autorização do convênio', consentimento: 'Consentimento da cirurgia',
  remedios: 'Remédios de uso', orientacao: 'Orientação ao paciente', sangue: 'Reserva de sangue', leito: 'Leito para depois', opme: 'Prótese ou material especial' } as const;
type Item = keyof typeof ITENS;
export const SITUACOES = { feito: 'Pronto', dispensado: 'Não precisa', pendente: 'Falta', vencido: 'Vencido', problema: 'Problema' } as const;
type Situacao = keyof typeof SITUACOES;
export const ACOES = { suspender: 'Suspender', manter: 'Manter', ajustar: 'Ajustar' } as const;

const texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const listaSchema = z.object({ dias: z.coerce.number().int().min(1).max(180).default(30), situacao: z.enum(['todas', 'faltando', 'prontas']).default('todas'), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const configSchema = z.object({ pronto_dias: z.number().int().min(1).max(30), validade_dias: z.number().int().min(7).max(365), chegada_min: z.number().int().min(30).max(720) }).strict();
export const checarSchema = z.object({ item: z.enum(chaves(ITENS)), situacao: z.enum(['feito', 'dispensado', 'problema', 'pendente']), data: dia.optional(), nota: texto(2, 500).optional() }).strict()
  .refine((b) => b.situacao === 'feito' || !!b.nota, { message: 'Escreva o motivo', path: ['nota'] });
export const remedioSchema = z.object({ remedio: texto(2, 160), acao: z.enum(chaves(ACOES)), dias_antes: z.number().int().min(1).max(60).optional(), instrucao: texto(2, 500).optional(), medico: texto(3, 160) }).strict()
  .refine((b) => (b.acao === 'suspender') === (b.dias_antes !== undefined), { message: 'Informe quantos dias antes, só para suspender', path: ['dias_antes'] })
  .refine((b) => b.acao !== 'ajustar' || !!b.instrucao, { message: 'Escreva como ajustar', path: ['instrucao'] });
export const confirmarSchema = z.object({ ultima_dose: dia }).strict();
export const retirarSchema = z.object({ motivo: texto(3, 300) }).strict();

const HOJE = `(now() AT TIME ZONE $1)::date`, DIA = `(a.start_at AT TIME ZONE $1)::date`;
const m = (i: Item) => `c.k->'${i}'->>'status'`, mData = (i: Item) => `(c.k->'${i}'->>'done_on')::date`;
const vale = (data: string) => `CASE WHEN ${data} < b.dia - g.validade THEN 'vencido' ELSE 'feito' END`;
const manual = (i: Item, senao = `'pendente'`) => `coalesce(${m(i)}, ${senao})`;
/** O que foi confirmado na mão, ou na fila cirúrgica, com a validade contada até a cirurgia. */
const comValidade = (i: Item, fila: string) => `CASE WHEN ${m(i)} = 'feito' THEN ${vale(mData(i))} WHEN ${m(i)} IS NOT NULL THEN ${m(i)}
  WHEN q.checklist ? '${fila}' THEN ${vale(`((q.checklist->'${fila}'->>'em')::timestamptz AT TIME ZONE $1)::date`)} ELSE 'pendente' END`;
const REGRA: Record<Item, string> = {
  exames: comValidade('exames', 'exames'), risco: comValidade('risco', 'risco_cirurgico'),
  anestesia: `CASE WHEN v.conclusion = 'inapto' THEN 'problema' WHEN v.dia IS NOT NULL THEN ${vale('v.dia')} WHEN ${m('anestesia')} = 'feito' THEN ${vale(mData('anestesia'))} ELSE ${manual('anestesia')} END`,
  autorizacao: `CASE WHEN f.status IS NULL OR f.status = 'cancelado' THEN ${manual('autorizacao')} WHEN f.status = 'negado' THEN 'problema' WHEN f.status = 'pendente_autorizacao' THEN 'pendente' WHEN f.validade < b.dia THEN 'vencido' ELSE 'feito' END`,
  consentimento: manual('consentimento', `CASE WHEN q.checklist ? 'consentimento' THEN 'feito' ELSE 'pendente' END`),
  remedios: `CASE WHEN ${m('remedios')} = 'problema' OR md.tarde THEN 'problema' WHEN md.confirmar THEN 'pendente' WHEN md.n > 0 THEN 'feito' ELSE ${manual('remedios')} END`,
  orientacao: `CASE WHEN (c.k->'orientacao'->>'surgery_id')::uuid = b.id THEN ${manual('orientacao')} ELSE 'pendente' END`,
  sangue: `CASE WHEN ${m('sangue')} IS DISTINCT FROM 'problema' AND sg.codigo IS NOT NULL THEN 'feito' ELSE ${manual('sangue')} END`,
  leito: `CASE WHEN ${m('leito')} IS DISTINCT FROM 'problema' AND lt.leito IS NOT NULL THEN 'feito' ELSE ${manual('leito')} END`,
  opme: `CASE WHEN b.opme_required THEN ${manual('opme')} END`,
};
// $1 = fuso. A cadeia de remarcações leva junto o que já foi feito para a mesma cirurgia.
const SQL = `SELECT z.*, z.faltam = 0 AS pronto, z.faltam > 0 AND z.dias <= z.pronto_dias AS atrasada FROM (
 SELECT b.*, b.dia - ${HOJE} AS dias, g.*, x.itens, (SELECT count(*) FROM jsonb_each_text(x.itens) e WHERE e.value NOT IN ('feito', 'dispensado'))::int AS faltam,
    c.k AS manual, q.checklist, q.codigo AS fila, v.conclusion, v.conclusion_notes, v.dia AS av_dia, v.anestesista, v.asa, f.status AS conta, f.validade AS conta_validade, f.autorizacao, sg.codigo AS sangue_codigo, lt.leito AS leito_nome, md.lista AS remedios
  FROM (SELECT s.id, s.opme_required, s.laterality, s.anesthesia_type, a.id AS appointment_id, a.protocol, a.patient_id, a.start_at, a.status AS ag_status, a.professional_id, ${DIA} AS dia, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone,
      pr.name AS procedimento, r.name AS sala, mm.name AS cirurgiao
    FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id LEFT JOIN professionals mm ON mm.id = a.professional_id
    WHERE a.status IN ('agendado', 'confirmado') AND s.map_status IN ('previsto', 'confirmado') AND ${DIA} >= ${HOJE}) b
  LEFT JOIN surgery_prep_settings st ON true
  CROSS JOIN LATERAL (SELECT coalesce(st.ready_days, ${PADRAO.pronto_dias})::int AS pronto_dias, coalesce(st.exam_valid_days, ${PADRAO.validade_dias})::int AS validade, coalesce(st.arrive_minutes, ${PADRAO.chegada_min})::int AS chegada_min) g
  CROSS JOIN LATERAL (WITH RECURSIVE h AS (SELECT o.id, o.rescheduled_from, 0 AS n FROM appointments o WHERE o.id = b.appointment_id
      UNION ALL SELECT o.id, o.rescheduled_from, h.n + 1 FROM appointments o JOIN h ON o.id = h.rescheduled_from WHERE h.n < 20)
    SELECT array_agg(h.id) AS ags, array_agg(s2.id) FILTER (WHERE s2.id IS NOT NULL) AS cirs FROM h LEFT JOIN surgeries s2 ON s2.appointment_id = h.id) h
  CROSS JOIN LATERAL (SELECT coalesce(jsonb_object_agg(k.item, to_jsonb(k)), '{}') AS k FROM (SELECT DISTINCT ON (k.item) k.item, k.status, k.done_on, k.note, k.created_by, k.surgery_id FROM surgery_prep_checks k WHERE k.surgery_id = ANY(h.cirs) ORDER BY k.item, k.created_at DESC) k) c
  LEFT JOIN LATERAL (SELECT q.checklist, q.code AS codigo FROM surgical_queue q WHERE q.appointment_id = ANY(h.ags) AND q.status <> 'removido' ORDER BY q.created_at DESC LIMIT 1) q ON true
  LEFT JOIN LATERAL (SELECT w.conclusion, w.conclusion_notes, w.asa, (w.created_at AT TIME ZONE $1)::date AS dia, an.name AS anestesista FROM preanesthetic_assessments w JOIN professionals an ON an.id = w.anesthetist_id WHERE w.surgery_id = ANY(h.cirs) ORDER BY w.created_at DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT f.status::text AS status, f.authorization_valid_until AS validade, f.authorization_number AS autorizacao FROM financial_records f WHERE f.appointment_id = b.appointment_id ORDER BY f.created_at DESC LIMIT 1) f ON true
  LEFT JOIN LATERAL (SELECT t.code AS codigo FROM transfusion_requests t WHERE t.appointment_id = ANY(h.ags) AND t.status = 'aberta' ORDER BY t.requested_at DESC LIMIT 1) sg ON true
  LEFT JOIN LATERAL (SELECT bd.code AS leito FROM bed_reservations br JOIN beds bd ON bd.id = br.bed_id WHERE br.appointment_id = b.appointment_id AND br.status <> 'liberado' ORDER BY br.created_at DESC LIMIT 1) lt ON true
  CROSS JOIN LATERAL (SELECT count(*)::int AS n, coalesce(bool_or(d.action = 'suspender' AND d.confirmed_for = b.id AND d.stopped_on > b.dia - d.days_before), false) AS tarde,
      coalesce(bool_or(d.action = 'suspender' AND d.confirmed_for IS DISTINCT FROM b.id AND b.dia - d.days_before <= ${HOJE}), false) AS confirmar,
      coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'drug', d.drug, 'action', d.action, 'days', d.days_before, 'instruction', d.instruction, 'prescriber', d.prescriber, 'limite', b.dia - d.days_before, 'stopped', CASE WHEN d.confirmed_for = b.id THEN d.stopped_on END) ORDER BY d.days_before DESC NULLS LAST, d.drug), '[]') AS lista
    FROM surgery_prep_meds d WHERE d.surgery_id = ANY(h.cirs) AND d.removed_at IS NULL) md
  CROSS JOIN LATERAL (SELECT jsonb_strip_nulls(jsonb_build_object(${chaves(ITENS).map((i) => `'${i}', ${REGRA[i]}`).join(', ')})) AS itens) x) z`;

const br = (d: string) => d.split('-').reverse().join('/');
type Remedio = { id: string; nome: string; acao: keyof typeof ACOES; acao_nome: string; dias_antes: number | null; instrucao: string | null; medico: string; ultima_dose_ate: string | null; parou_em: string | null; tarde: boolean; confirmar: boolean };
function view(r: any, tz: string) {
  const hoje = diaIso(new Date(), tz);
  const remedios: Remedio[] = r.remedios.map((d: any) => ({ id: d.id, nome: d.drug, acao: d.action, acao_nome: ACOES[d.action as keyof typeof ACOES], dias_antes: d.days, instrucao: d.instruction, medico: d.prescriber,
    ultima_dose_ate: d.limite, parou_em: d.stopped, tarde: !!d.stopped && d.stopped > d.limite, confirmar: d.action === 'suspender' && !d.stopped && d.limite <= hoje }));
  const detalhe = (i: Item, st: Situacao): string | null => {
    const k = r.manual[i], mao = k && (i !== 'orientacao' || k.surgery_id === r.id) ? [k.status === 'feito' ? `em ${br(k.done_on)}` : null, k.note].filter(Boolean).join(': ') || null : null, venc = st === 'vencido' ? `vale ${r.validade} dias, até a cirurgia` : null;
    const daFila = (c: string) => (r.checklist?.[c] ? [`fila cirúrgica, em ${br(diaIso(r.checklist[c].em, tz))}`, r.checklist[c].referencia].filter(Boolean).join(': ') : null);
    if (i === 'exames' || i === 'risco') return [mao ?? daFila(i === 'exames' ? 'exames' : 'risco_cirurgico'), venc].filter(Boolean).join('; ') || null;
    if (i === 'anestesia' && r.conclusion) return [`${r.anestesista}, em ${br(r.av_dia)}, ASA ${r.asa}`, r.conclusion === 'inapto' ? `não liberou: ${r.conclusion_notes}` : r.conclusion_notes, venc].filter(Boolean).join('; ');
    if (i === 'anestesia') return [mao, venc].filter(Boolean).join('; ') || null;
    if (i === 'autorizacao' && r.conta && r.conta !== 'cancelado') return { negado: 'convênio negou', pendente_autorizacao: 'convênio ainda não respondeu', isento_coberto: 'não precisa de senha', particular_pendente: 'particular', particular_pago: 'particular, pago' }[r.conta as string]
      ?? [r.autorizacao ? `senha ${r.autorizacao}` : 'autorizada', r.conta_validade ? `vale até ${br(r.conta_validade)}` : null].filter(Boolean).join(', ');
    if (i === 'consentimento') return mao ?? daFila('consentimento');
    if (i === 'remedios' && remedios.length) { const t = remedios.filter((x) => x.tarde), c = remedios.filter((x) => x.confirmar);
      return t.length ? `tomou depois do prazo: ${t.map((x) => x.nome).join(', ')}` : c.length ? `confirmar com o paciente se parou: ${c.map((x) => x.nome).join(', ')}` : [mao, `${remedios.length} com orientação`].filter(Boolean).join('; '); }
    if (i === 'orientacao' && k && !mao) return 'a cirurgia mudou de data: orientar de novo';
    if (i === 'sangue' && r.sangue_codigo) return [mao && st === 'problema' ? mao : null, `pedido ${r.sangue_codigo}`].filter(Boolean).join('; ');
    if (i === 'leito' && r.leito_nome) return [mao && st === 'problema' ? mao : null, `leito ${r.leito_nome}`].filter(Boolean).join('; ');
    return mao;
  };
  const itens = chaves(ITENS).filter((i) => r.itens[i]).map((i) => { const st = r.itens[i] as Situacao; return { item: i, nome: ITENS[i], situacao: st, situacao_nome: SITUACOES[st], detalhe: detalhe(i, st), por: (r.manual[i]?.created_by ?? null) as string | null,
    // o que vem de outro módulo se resolve lá
    automatico: i === 'anestesia' ? !!r.conclusion : i === 'autorizacao' ? !!r.conta && r.conta !== 'cancelado' : i === 'remedios' ? remedios.length > 0 : false }; });
  const falta = itens.filter((i) => !['feito', 'dispensado'].includes(i.situacao));
  return { id: r.id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, dia: r.dia as string, dias: r.dias as number, confirmada: r.ag_status === 'confirmado', paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null },
    procedimento: r.procedimento as string, lateralidade: r.laterality as string | null, sala: r.sala as string, cirurgiao: r.cirurgiao as string | null, fila: r.fila as string | null, itens, faltam: falta.map((i) => i.nome), problemas: falta.filter((i) => ['problema', 'vencido'].includes(i.situacao)).length,
    pronto: r.pronto as boolean, atrasada: r.atrasada as boolean, remedios, chegada: new Date(+new Date(r.start_at) - r.chegada_min * 60_000), jejum: { solidos: new Date(+new Date(r.start_at) - JEJUM.solidos_h * 3_600_000), liquidos: new Date(+new Date(r.start_at) - JEJUM.liquidos_h * 3_600_000) } };
}

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM surgery_prep_settings`);
  return c ? { pronto_dias: c.ready_days as number, validade_dias: c.exam_valid_days as number, chegada_min: c.arrive_minutes as number, padrao: false } : { ...PADRAO, padrao: true };
}
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const dig = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`SELECT y.* FROM (${SQL}) y WHERE y.dias <= $2 AND ($3::text IS NULL OR y.paciente ILIKE '%' || $3 || '%' OR upper(y.medical_record) = upper($3) OR upper(y.protocol) = upper($3) OR (length($4) = 11 AND EXISTS (SELECT 1 FROM patients c WHERE c.id = y.patient_id AND c.cpf = $4)))
    ORDER BY y.start_at LIMIT 400`, [ctx.timezone, q.dias, q.busca || null, dig]);
  const todas = rows.map((r: any) => view(r, ctx.timezone)), falta: Partial<Record<Item, number>> = {};
  for (const c of todas) for (const i of c.itens) if (!['feito', 'dispensado'].includes(i.situacao)) falta[i.item] = (falta[i.item] ?? 0) + 1;
  return { itens: todas.filter((c) => q.situacao === 'todas' || (q.situacao === 'prontas') === c.pronto), regras: await config(db), nomes: ITENS, acoes: ACOES,
    resumo: { cirurgias: todas.length, prontas: todas.filter((c) => c.pronto).length, atrasadas: todas.filter((c) => c.atrasada).length, com_problema: todas.filter((c) => c.problemas).length },
    o_que_mais_falta: (Object.entries(falta) as [Item, number][]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([i, n]) => ({ item: i, nome: ITENS[i], n })) };
}
async function linha(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE z.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Cirurgia marcada');
  return r;
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const r = await linha(db, ctx, id), v = view(r, ctx.timezone);
  // o que o farmacêutico já levantou na conciliação ajuda a lembrar dos remédios que faltam na lista
  const { rows: uso } = await db.query(`SELECT i.drug, i.dose, i.frequency FROM med_reconciliation_items i WHERE i.removed_reason IS NULL AND i.reconciliation_id = (SELECT c.id FROM med_reconciliations c WHERE c.patient_id = $1 AND c.status <> 'cancelada' ORDER BY c.started_at DESC LIMIT 1) ORDER BY i.drug`, [r.patient_id]);
  const { rows: al } = await db.query(`SELECT substance FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' ORDER BY substance`, [r.patient_id]);
  const { rows: hs } = await db.query(`SELECT k.item, k.status, k.done_on, k.note, k.created_by, k.created_at FROM surgery_prep_checks k WHERE k.surgery_id = $1 ORDER BY k.created_at DESC LIMIT 60`, [id]);
  const tem = v.remedios.map((x) => x.nome.toLowerCase());
  return { ...v, regras: await config(db), alergias: al.map((x: any) => x.substance as string), em_uso: uso.filter((u: any) => !tem.some((t) => t.includes(u.drug.toLowerCase()) || u.drug.toLowerCase().includes(t))).map((u: any) => ({ nome: u.drug as string, uso: `${u.dose}, ${u.frequency}` })),
    historico: hs.map((h: any) => ({ item: ITENS[h.item as Item], situacao: SITUACOES[h.status as Situacao], data: h.done_on as string, nota: h.note as string | null, por: h.created_by as string, em: h.created_at as Date })) };
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows } = await db.query(`${SQL} WHERE upper(z.medical_record) = upper($2) ORDER BY z.start_at`, [ctx.timezone, q.prontuario]);
  return { cirurgias: rows.map((r: any) => view(r, ctx.timezone)) };
}
export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const antes = await config(db);
  await db.query(`INSERT INTO surgery_prep_settings (tenant_id, ready_days, exam_valid_days, arrive_minutes, updated_by) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (tenant_id) DO UPDATE SET ready_days = excluded.ready_days, exam_valid_days = excluded.exam_valid_days, arrive_minutes = excluded.arrive_minutes, updated_by = excluded.updated_by, updated_at = now()`, [ctx.tenantId, b.pronto_dias, b.validade_dias, b.chegada_min, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgery_prep_settings', entityId: ctx.tenantId, action: 'configuracao', diff: { antes, depois: b } });
  return config(db);
}
export async function checar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof checarSchema>) {
  const r = await linha(db, ctx, id), hoje = diaIso(new Date(), ctx.timezone), data = b.data ?? hoje;
  if (!r.itens[b.item]) throw new AppError(422, 'ITEM_NAO_SE_APLICA', 'Esta cirurgia não usa prótese nem material especial');
  if (b.item === 'anestesia' && r.conclusion) throw new AppError(409, 'VEM_DE_OUTRA_TELA', 'Já há avaliação do anestesista: refaça na tela de anestesia');
  if (b.item === 'autorizacao' && r.conta && r.conta !== 'cancelado') throw new AppError(409, 'VEM_DE_OUTRA_TELA', 'A autorização vem da conta: resolva no faturamento');
  if (b.item === 'remedios' && b.situacao === 'feito') throw new AppError(422, 'INFORME_OS_REMEDIOS', 'Inclua os remédios, ou marque que o paciente não usa nenhum');
  if (b.item === 'remedios' && b.situacao === 'dispensado' && r.remedios.length) throw new AppError(409, 'HA_REMEDIOS', 'Há remédios na lista: retire antes');
  if (['consentimento', 'orientacao'].includes(b.item) && b.situacao === 'dispensado') throw new AppError(422, 'ITEM_OBRIGATORIO', `${ITENS[b.item]} não pode ser dispensado`);
  if (data > hoje || data < somaDias(hoje, -365)) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre um ano atrás e hoje');
  await db.query(`INSERT INTO surgery_prep_checks (tenant_id, surgery_id, item, status, done_on, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, id, b.item, b.situacao, data, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgery_prep', entityId: id, action: 'item', oldStatus: r.itens[b.item], newStatus: b.situacao, diff: { item: b.item, data } });
  return ver(db, ctx, id);
}
export async function incluirRemedio(db: Db, ctx: Ctx, id: string, b: z.infer<typeof remedioSchema>) {
  const r = await linha(db, ctx, id);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('prep:' || $1::text))`, [id]);
  if ((await linha(db, ctx, id)).remedios.some((x: any) => x.drug.toLowerCase() === b.remedio.toLowerCase())) throw new AppError(409, 'REMEDIO_REPETIDO', `${b.remedio} já está na lista`);
  const { rows: [n] } = await db.query(`INSERT INTO surgery_prep_meds (tenant_id, surgery_id, drug, action, days_before, instruction, prescriber, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, id, b.remedio, b.acao, b.dias_antes ?? null, b.instrucao ?? null, b.medico, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgery_prep', entityId: id, action: 'remedio', diff: { id: n.id, acao: b.acao, dias_antes: b.dias_antes ?? null } });
  const curto = b.dias_antes !== undefined && somaDias(r.dia, -b.dias_antes) < diaIso(new Date(), ctx.timezone);
  return { ...(await ver(db, ctx, id)), aviso: curto ? `A última dose deveria ter sido até ${br(somaDias(r.dia, -b.dias_antes!))}: avise o médico` : null };
}
async function remedio(db: Db, medId: string) {
  const { rows: [d] } = await db.query(`SELECT * FROM surgery_prep_meds WHERE id = $1 FOR UPDATE`, [medId]); if (!d) throw notFound('Remédio');
  if (d.removed_at) throw new AppError(409, 'REMEDIO_RETIRADO', 'O remédio já saiu da lista');
  return d;
}
/** A cirurgia que vale hoje: a orientação pode ter sido dada antes de uma remarcação. */
async function atual(db: Db, surgeryId: string) {
  const { rows: [r] } = await db.query(`WITH RECURSIVE h AS (SELECT a.id, 0 AS n FROM surgeries s JOIN appointments a ON a.id = s.appointment_id WHERE s.id = $1 UNION ALL SELECT a.id, h.n + 1 FROM appointments a JOIN h ON a.rescheduled_from = h.id WHERE h.n < 20)
    SELECT s.id FROM h JOIN surgeries s ON s.appointment_id = h.id ORDER BY h.n DESC LIMIT 1`, [surgeryId]);
  return r.id as string;
}
export async function confirmar(db: Db, ctx: Ctx, medId: string, b: z.infer<typeof confirmarSchema>) {
  const d = await remedio(db, medId), hoje = diaIso(new Date(), ctx.timezone); if (d.action !== 'suspender') throw new AppError(422, 'REMEDIO_MANTIDO', 'Só se confirma o remédio a suspender');
  if (b.ultima_dose > hoje || b.ultima_dose < somaDias(hoje, -365)) throw new AppError(422, 'DATA_INVALIDA', 'A última dose fica entre um ano atrás e hoje');
  const id = await atual(db, d.surgery_id); await linha(db, ctx, id);
  await db.query(`UPDATE surgery_prep_meds SET stopped_on = $2, confirmed_for = $3, confirmed_by = $4, confirmed_at = now() WHERE id = $1`, [medId, b.ultima_dose, id, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgery_prep', entityId: id, action: 'remedio_confirmado', diff: { id: medId, ultima_dose: b.ultima_dose } });
  return ver(db, ctx, id);
}
export async function retirar(db: Db, ctx: Ctx, medId: string, b: z.infer<typeof retirarSchema>) {
  const d = await remedio(db, medId), id = await atual(db, d.surgery_id); await linha(db, ctx, id);
  await db.query(`UPDATE surgery_prep_meds SET removed_at = now(), removed_by = $2, remove_reason = $3 WHERE id = $1`, [medId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'surgery_prep', entityId: id, action: 'remedio_retirado', reason: b.motivo, diff: { id: medId } });
  return ver(db, ctx, id);
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Folha para o paciente levar: data, chegada, jejum e remédios, em palavras simples. */
export async function imprimir(db: Db, ctx: Ctx, id: string) {
  const c = await ver(db, ctx, id), dh = (d: Date) => new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, dateStyle: 'short', timeStyle: 'short' }).replace(', ', ' às '), rem = (a: string) => c.remedios.filter((x) => x.acao === a), nota = (x: Remedio) => (x.instrucao ? `: ${esc(x.instrucao)}` : '');
  const bloco = (t: string, xs: string[]) => (xs.length ? `<h2>${t}</h2><ul>${xs.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
  const semLista = !c.remedios.length && c.itens.find((i) => i.item === 'remedios')?.situacao !== 'dispensado';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Preparo para a cirurgia</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.6}.muted{color:#5f6b76}h2{font-size:1.1rem;margin:20px 0 6px}${ESTILO_IMPRESSO}</style></head>
<body><div class="doc"><p class="muted">${esc(ctx.tenantName)}</p><h1>Preparo para a sua cirurgia</h1>
<p>Paciente: <b>${esc(c.paciente.nome)}</b>, prontuário ${esc(c.paciente.prontuario)}.<br>Cirurgia: ${esc(c.procedimento)}${c.cirurgiao ? `, com ${esc(c.cirurgiao)}` : ''}.<br>Data: <b>${dh(c.inicio)}</b>. Chegue até <b>${dh(c.chegada)}</b>.</p>
${bloco('Jejum', [`Comida e leite: pare até <b>${dh(c.jejum.solidos)}</b>.`, `Água e outros líquidos sem resíduo: pare até <b>${dh(c.jejum.liquidos)}</b>.`, 'Se a equipe deu outro horário, siga o que ela disse.'])}
${bloco('Remédios para parar', rem('suspender').map((x) => `<b>${esc(x.nome)}</b>: última dose até ${br(x.ultima_dose_ate!)}${nota(x)}`))}${bloco('Remédios para mudar', rem('ajustar').map((x) => `<b>${esc(x.nome)}</b>${nota(x)}`))}${bloco('Remédios para continuar', rem('manter').map((x) => `<b>${esc(x.nome)}</b>${nota(x)}`))}
<p>${semLista ? 'Os seus remédios ainda não foram conferidos: fale com a equipe antes da cirurgia. ' : ''}Não pare nem mude nenhum outro remédio por conta própria.</p>
${bloco('Traga', ['Documento com foto, cartão do convênio ou do SUS e os exames que tiver em casa.', 'A lista ou as caixas dos remédios que usa.', 'Um acompanhante adulto.'])}
${bloco('Avise antes de vir', ['Febre, tosse, gripe, ferida na pele perto do local da cirurgia ou qualquer piora.', 'Se comeu, bebeu ou tomou remédio fora do combinado.'])}
<div class="assinatura"><div class="linha-ass"></div>Recebi e entendi as orientações<div class="muted">paciente ou responsável, com a data</div></div></div><p class="muted naoimprime">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
/** Meu dia: cirurgias dentro do prazo com algo faltando; o destaque é a de hoje ou amanhã. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT count(*) FILTER (WHERE y.atrasada)::int AS n, count(*) FILTER (WHERE y.atrasada AND y.dias <= 1)::int AS extra FROM (${SQL}) y`;
