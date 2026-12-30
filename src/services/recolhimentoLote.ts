/**
 * Recolhimento de lote (ADR-724).
 *  - Procura o lote em todo lugar onde ele é escrito: estoque, vacinas, bolsas de quimioterapia, quimioterapia oral e implantes.
 *    "ab-12 3" e "AB123" são o mesmo lote.
 *  - Abrir o recolhimento tira o saldo do estoque na hora (fica separado) e recusa novo uso ou entrada do lote.
 *  - Quem recebeu é calculado dos registros, não digitado. Cada paciente tem o seu contato; vale o último.
 *  - Encerra com o destino do lote. "Liberado" é o alerta que não valia aqui: o saldo volta e o lote pode ser usado.
 *  - O contraste tem tela própria (ADR-287), com a reação por exame.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { UNIDADE_SQL, todasAsUnidades } from './unidades.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const ORIGENS = { anvisa: 'Anvisa', fabricante: 'Fabricante', fornecedor: 'Fornecedor', interno: 'Suspeita do hospital' } as const;
export const RISCOS = { alto: 'Alto', medio: 'Médio', baixo: 'Baixo' } as const;
export const CONTATOS = { avisado: 'Avisado, sem reação', reacao: 'Teve reação', nao_localizado: 'Não atendeu', nao_precisa: 'Não precisa avisar' } as const;
export const DESTINOS = { devolvido: 'Devolvido ao fornecedor', descartado: 'Descartado', sem_saldo: 'Não havia saldo', liberado: 'Liberado: o alerta não valia' } as const;
const ONDE = { estoque: 'Atendimento', vacina: 'Vacina', oral: 'Quimioterapia oral', bolsa: 'Quimioterapia', implante: 'Implante' } as const;

const texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const chaveLote = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const lote = texto(2, 60).refine((l) => chaveLote(l).length >= 2, 'O lote precisa de ao menos 2 letras ou números');
export const procurarSchema = z.object({ lote });
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'encerrados', 'todos']).default('abertos') });
export const abrirSchema = z.object({ lote, produto: texto(2, 200), origem: z.enum(chaves(ORIGENS)), alerta: texto(1, 80).optional(), risco: z.enum(chaves(RISCOS)), motivo: texto(5, 1000), avisar_pacientes: z.boolean().default(true), orientacao: texto(5, 1000).optional(),
  itens: z.array(z.discriminatedUnion('fonte', [z.object({ fonte: z.literal('estoque'), id: z.string().uuid() }).strict(), z.object({ fonte: z.literal('vacina'), id: z.string().uuid() }).strict(), z.object({ fonte: z.literal('registro'), nome: texto(1, 200) }).strict()])).max(50).default([]) }).strict();
export const contatoSchema = z.object({ prontuario: texto(1, 40), desfecho: z.enum(chaves(CONTATOS)), data: dia.optional(), nota: texto(2, 1000).optional() }).strict()
  .refine((b) => !['reacao', 'nao_precisa'].includes(b.desfecho) || !!b.nota, { message: 'Descreva a reação ou por que não precisa avisar', path: ['nota'] });
export const encerrarSchema = z.object({ destino: z.enum(chaves(DESTINOS)), nota: texto(5, 1000), com_pendentes: z.boolean().default(false) }).strict();

const CHAVE = (c: string) => `regexp_replace(upper(${c}), '[^A-Z0-9]', '', 'g')`;
// o que foi dado ao paciente com o lote escrito à mão ou lido do rótulo; "dado" separa a bolsa pronta que ainda não foi usada
const REGISTROS = `(
  SELECT 'oral' AS onde, t.patient_id, d.dispensed_on AS em, t.drug AS nome, d.quantity::numeric AS qtd, 'comprimido(s)' AS unidade, ${CHAVE('d.lot')} AS chave, true AS dado, t.code AS ref
    FROM oral_chemo_dispensings d JOIN oral_chemo_treatments t ON t.id = d.treatment_id
  UNION ALL SELECT 'bolsa', m.patient_id, (m.prepared_at AT TIME ZONE $1)::date, m.drug, m.dose_mg, 'mg', ${CHAVE('m.drug_batch')},
      EXISTS (SELECT 1 FROM drug_administrations x WHERE x.prescription_item_id = m.prescription_item_id AND x.batch = m.code), m.code
    FROM chemo_compoundings m WHERE m.status IN ('preparada', 'liberada') OR EXISTS (SELECT 1 FROM drug_administrations x WHERE x.prescription_item_id = m.prescription_item_id AND x.batch = m.code)
  UNION ALL SELECT 'bolsa', a.patient_id, (x.started_at AT TIME ZONE $1)::date, i.drug, x.dose_mg, 'mg', ${CHAVE('x.batch')}, true, a.protocol
    FROM drug_administrations x JOIN chemo_prescription_items i ON i.id = x.prescription_item_id JOIN appointments a ON a.id = x.appointment_id WHERE x.batch IS NOT NULL AND x.batch !~ '^MQT-'
  UNION ALL SELECT 'implante', i.patient_id, (n.started_at AT TIME ZONE $1)::date, i.name, i.quantity::numeric, 'un', ${CHAVE('i.lot')}, true, n.code
    FROM surgical_implants i JOIN surgical_notes n ON n.id = i.note_id AND n.cancelled_at IS NULL WHERE i.lot IS NOT NULL)`;
// cada linha é um uso do lote por um paciente, por recolhimento. $1 = fuso
const USOS = `(
  SELECT it.recall_id, 'estoque' AS onde, a.patient_id, (m.created_at AT TIME ZONE $1)::date AS em, it.name AS nome, m.quantity AS qtd, coalesce(it.unit, 'un') AS unidade, true AS dado, a.protocol AS ref
    FROM lot_recall_items it JOIN inventory_movements m ON m.lot_id = it.inventory_lot_id AND m.type = 'baixa' JOIN appointments a ON a.id = m.appointment_id
  UNION ALL SELECT it.recall_id, 'vacina', im.patient_id, (im.applied_at AT TIME ZONE $1)::date, it.name, 1, 'dose', true, 'dose ' || im.dose_number FROM lot_recall_items it JOIN immunizations im ON im.lot_id = it.vaccine_lot_id
  UNION ALL SELECT it.recall_id, g.onde, g.patient_id, g.em, g.nome, g.qtd, g.unidade, g.dado, g.ref FROM lot_recall_items it JOIN lot_recalls r ON r.id = it.recall_id JOIN ${REGISTROS} g ON g.chave = r.lot_key AND lower(g.nome) = lower(it.name) WHERE it.source = 'registro')`;
const ULTIMO = `(SELECT DISTINCT ON (c.recall_id, c.patient_id) c.* FROM lot_recall_contacts c ORDER BY c.recall_id, c.patient_id, c.created_at DESC)`;
const LISTA = `SELECT r.*, (SELECT count(*)::int FROM lot_recall_items i WHERE i.recall_id = r.id) AS produtos, (SELECT coalesce(sum(i.quarantined), 0)::float FROM lot_recall_items i WHERE i.recall_id = r.id) AS separado,
    coalesce(e.pacientes, 0) AS pacientes, CASE WHEN r.notify_patients THEN coalesce(e.pendentes, 0) ELSE 0 END AS pendentes, coalesce(e.reacoes, 0) AS reacoes, coalesce(e.bolsas, 0) AS bolsas
  FROM lot_recalls r LEFT JOIN (SELECT u.recall_id, count(DISTINCT u.patient_id) FILTER (WHERE u.dado)::int AS pacientes, count(DISTINCT u.patient_id) FILTER (WHERE u.dado AND (c.outcome IS NULL OR c.outcome = 'nao_localizado'))::int AS pendentes,
      count(DISTINCT u.patient_id) FILTER (WHERE u.dado AND c.outcome = 'reacao')::int AS reacoes, count(DISTINCT u.ref) FILTER (WHERE NOT u.dado)::int AS bolsas
    FROM ${USOS} u LEFT JOIN ${ULTIMO} c ON c.recall_id = u.recall_id AND c.patient_id = u.patient_id GROUP BY 1) e ON e.recall_id = r.id`;

const SITUACAO = { aberto: 'Em andamento', encerrado: 'Encerrado', liberado: 'Liberado' } as const;
const view = (r: any) => ({ id: r.id as string, codigo: r.code as string, lote: r.lot as string, produto: r.product as string, origem: r.origin as string, origem_nome: ORIGENS[r.origin as keyof typeof ORIGENS], alerta: r.alert_number as string | null, risco: r.risk as keyof typeof RISCOS, risco_nome: RISCOS[r.risk as keyof typeof RISCOS], motivo: r.reason as string,
  avisar_pacientes: r.notify_patients as boolean, orientacao: r.guidance as string | null, situacao: r.status as keyof typeof SITUACAO, situacao_nome: SITUACAO[r.status as keyof typeof SITUACAO], destino: r.destination ? DESTINOS[r.destination as keyof typeof DESTINOS] : null, nota_final: r.close_note as string | null, encerrado: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string } : null,
  aberto: { em: r.created_at as Date, por: r.created_by as string }, produtos: r.produtos as number, separado: r.separado as number, pacientes: r.pacientes as number, pendentes: r.pendentes as number, reacoes: r.reacoes as number, bolsas_prontas: r.bolsas as number });

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(`SELECT y.* FROM (${LISTA}) y WHERE CASE $2::text WHEN 'abertos' THEN y.status = 'aberto' WHEN 'encerrados' THEN y.status <> 'aberto' ELSE true END
    ORDER BY (y.status = 'aberto') DESC, array_position(ARRAY['alto', 'medio', 'baixo'], y.risk), y.created_at DESC LIMIT 300`, [ctx.timezone, q.situacao]);
  const itens = rows.map(view), ab = itens.filter((i) => i.situacao === 'aberto'), n = (f: (i: ReturnType<typeof view>) => number) => ab.reduce((t, i) => t + f(i), 0);
  return { itens, resumo: { abertos: ab.length, pendentes: n((i) => i.pendentes), reacoes: n((i) => i.reacoes), bolsas_prontas: n((i) => i.bolsas_prontas) }, opcoes: { origens: ORIGENS, riscos: RISCOS, contatos: CONTATOS, destinos: DESTINOS } };
}

/** Onde o lote aparece no hospital, para escolher os produtos do alerta. */
export async function procurar(db: Db, ctx: Ctx, q: z.infer<typeof procurarSchema>) {
  const k = chaveLote(q.lote);
  const { rows: es } = await db.query(`SELECT l.id, i.name || coalesce(' (' || ${UNIDADE_SQL('l.branch_id', 'l.tenant_id')} || ')', '') AS nome, i.category::text AS categoria, l.lot AS lote, l.expires_on AS validade, l.quantity::float AS saldo, i.unit AS unidade,
      (SELECT count(DISTINCT a.patient_id)::int FROM inventory_movements m JOIN appointments a ON a.id = m.appointment_id WHERE m.lot_id = l.id AND m.type = 'baixa') AS pacientes
    FROM inventory_lots l JOIN inventory_items i ON i.id = l.inventory_item_id WHERE ${CHAVE('l.lot')} = $1 ORDER BY i.name, l.expires_on`, [k]);
  const { rows: va } = await db.query(`SELECT l.id, v.name AS nome, l.lot AS lote, l.expires_on AS validade, l.doses_available::float AS saldo, (SELECT count(DISTINCT m.patient_id)::int FROM immunizations m WHERE m.lot_id = l.id) AS pacientes
    FROM vaccine_lots l JOIN vaccines v ON v.id = l.vaccine_id WHERE ${CHAVE('l.lot')} = $1 ORDER BY v.name`, [k]);
  const { rows: rg } = await db.query(`SELECT min(g.nome) AS nome, array_agg(DISTINCT g.onde) AS onde, count(DISTINCT g.patient_id) FILTER (WHERE g.dado)::int AS pacientes, count(*) FILTER (WHERE NOT g.dado)::int AS bolsas FROM ${REGISTROS} g WHERE g.chave = $2 GROUP BY lower(g.nome) ORDER BY 1`, [ctx.timezone, k]);
  const { rows: ja } = await db.query(`SELECT code, product, status FROM lot_recalls WHERE lot_key = $1 ORDER BY created_at DESC`, [k]);
  return { lote: q.lote, itens: [
    ...es.map((l: any) => ({ fonte: 'estoque' as const, id: l.id as string, nome: l.nome as string, lote: l.lote as string, validade: l.validade as string | null, saldo: l.saldo as number, unidade: (l.unidade ?? 'un') as string, pacientes: l.pacientes as number, bolsas: 0, onde: 'Estoque', contraste: l.categoria === 'contraste' })),
    ...va.map((l: any) => ({ fonte: 'vacina' as const, id: l.id as string, nome: l.nome as string, lote: l.lote as string, validade: l.validade as string | null, saldo: l.saldo as number, unidade: 'dose(s)', pacientes: l.pacientes as number, bolsas: 0, onde: 'Vacinas', contraste: false })),
    ...rg.map((g: any) => ({ fonte: 'registro' as const, id: null, nome: g.nome as string, lote: q.lote, validade: null, saldo: 0, unidade: '', pacientes: g.pacientes as number, bolsas: g.bolsas as number, onde: (g.onde as (keyof typeof ONDE)[]).map((o) => ONDE[o]).join(', '), contraste: false }))],
    recolhimentos: ja.map((r: any) => ({ codigo: r.code as string, produto: r.product as string, situacao: SITUACAO[r.status as keyof typeof SITUACAO] })) };
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${LISTA} WHERE r.id = $2`, [ctx.timezone, id]); if (!r) throw notFound('Recolhimento');
  const { rows: its } = await db.query(`SELECT it.*, it.quarantined::float AS separado, i.quantity_on_hand::float AS saldo, i.quantity_reserved::float AS reservado, l.expires_on FROM lot_recall_items it LEFT JOIN inventory_lots l ON l.id = it.inventory_lot_id LEFT JOIN inventory_items i ON i.id = l.inventory_item_id WHERE it.recall_id = $1 ORDER BY it.source, it.name`, [id]);
  const { rows: ps } = await db.query(`SELECT p.id, p.name, p.medical_record, p.phone_whatsapp AS telefone, (SELECT max(d.death_date)::text FROM patient_deaths d WHERE d.patient_id = p.id AND d.revoked_at IS NULL) AS obito, max(u.em)::text AS ultimo,
      json_agg(json_build_object('onde', u.onde, 'nome', u.nome, 'em', u.em, 'qtd', u.qtd, 'unidade', u.unidade, 'ref', u.ref) ORDER BY u.em DESC) AS usos,
      (SELECT coalesce(json_agg(json_build_object('desfecho', c.outcome, 'nota', c.note, 'data', c.happened_on, 'por', c.created_by) ORDER BY c.created_at DESC), '[]') FROM lot_recall_contacts c WHERE c.recall_id = $2 AND c.patient_id = p.id) AS contatos
    FROM ${USOS} u JOIN patients p ON p.id = u.patient_id WHERE u.recall_id = $2 AND u.dado GROUP BY p.id, p.name, p.medical_record, p.phone_whatsapp ORDER BY max(u.em) DESC, p.name LIMIT 2000`, [ctx.timezone, id]);
  const { rows: bs } = await db.query(`SELECT u.ref, u.nome, u.em, p.name AS paciente, p.medical_record FROM ${USOS} u JOIN patients p ON p.id = u.patient_id WHERE u.recall_id = $2 AND NOT u.dado ORDER BY u.em DESC LIMIT 200`, [ctx.timezone, id]);
  const { rows: ou } = await db.query(`SELECT m.created_at, m.quantity::float AS qtd, m.note, it.name FROM lot_recall_items it JOIN inventory_movements m ON m.lot_id = it.inventory_lot_id AND m.type = 'baixa' WHERE it.recall_id = $1 AND m.appointment_id IS NULL AND coalesce(m.note, '') NOT LIKE 'Quimioterapia oral %' ORDER BY m.created_at DESC LIMIT 200`, [id]);
  // o mesmo número em produto que ficou fora deste e de outros recolhimentos: a equipe decide se é o mesmo alerta
  const { rows: tb } = await db.query(`SELECT min(g.nome) AS nome, count(DISTINCT g.patient_id)::int AS pacientes FROM ${REGISTROS} g WHERE g.chave = $2 AND NOT EXISTS (SELECT 1 FROM lot_recall_items i JOIN lot_recalls x ON x.id = i.recall_id WHERE x.lot_key = $2 AND i.source = 'registro' AND lower(i.name) = lower(g.nome)) GROUP BY lower(g.nome) ORDER BY 1 LIMIT 20`, [ctx.timezone, r.lot_key]);
  const pacientes = ps.map((p: any) => { const cs = (p.contatos as any[]).map((c) => ({ ...c, desfecho_nome: CONTATOS[c.desfecho as keyof typeof CONTATOS] as string })), u = cs[0];
    return { nome: p.name as string, prontuario: p.medical_record as string, telefone: p.telefone as string | null, obito: p.obito as string | null, usos: (p.usos as any[]).map((x) => ({ ...x, onde: ONDE[x.onde as keyof typeof ONDE] })) as { onde: string; nome: string; em: string; qtd: number; unidade: string; ref: string }[],
      contatos: cs as { desfecho: string; desfecho_nome: string; nota: string | null; data: string; por: string }[], pendente: r.notify_patients && (!u || u.desfecho === 'nao_localizado') }; });
  return { ...view(r), itens: its.map((i: any) => ({ fonte: i.source as string, nome: i.name as string, validade: i.expires_on as string | null, separado: i.separado as number, unidade: (i.unit ?? '') as string, falta_para_reservas: i.saldo !== null && i.reservado > i.saldo ? Math.round((i.reservado - i.saldo) * 1000) / 1000 : 0 })),
    lista_pacientes: pacientes.sort((a, b) => Number(b.pendente) - Number(a.pendente)), bolsas: bs.map((b: any) => ({ codigo: b.ref as string, droga: b.nome as string, em: b.em as string, paciente: { nome: b.paciente as string, prontuario: b.medical_record as string } })),
    tambem: tb.map((t: any) => ({ nome: t.nome as string, pacientes: t.pacientes as number })),
    outras_saidas: ou.map((m: any) => ({ em: m.created_at as Date, item: m.name as string, quantidade: m.qtd as number, nota: m.note as string | null })) };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rec_${ano}`]);
  return `REC-${ano}-${String(n.value).padStart(6, '0')}`;
}
const movimento = (db: Db, ctx: Ctx, tipo: 'descarte' | 'entrada', item: string, loteId: string, qtd: number, nota: string) =>
  db.query(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, actor, note, lot_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, item, tipo, qtd, ctx.actorName, nota, loteId]);

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  await todasAsUnidades(db);   // o lote recolhido sai do estoque de todas (ADR-729)
  const k = chaveLote(b.lote); await db.query(`SELECT pg_advisory_xact_lock(hashtext('rec:' || $1::text || $2))`, [ctx.tenantId, k]);
  const { rows: ja } = await db.query(`SELECT code, product, ARRAY(SELECT coalesce(i.inventory_lot_id, i.vaccine_lot_id)::text FROM lot_recall_items i WHERE i.recall_id = r.id AND i.source <> 'registro') AS lotes, ARRAY(SELECT lower(i.name) FROM lot_recall_items i WHERE i.recall_id = r.id AND i.source = 'registro') AS nomes FROM lot_recalls r WHERE lot_key = $1 AND status <> 'liberado'`, [k]);
  const rep = ja.find((r: any) => r.product.toLowerCase() === b.produto.toLowerCase() || b.itens.some((i) => (i.fonte === 'registro' ? r.nomes.includes(i.nome.toLowerCase()) : r.lotes.includes(i.id))));
  if (rep) throw new AppError(409, 'RECOLHIMENTO_REPETIDO', `O recolhimento ${rep.code} (${rep.product}) já trata deste lote`);
  const code = await codigo(db, ctx);
  const { rows: [r] } = await db.query(`INSERT INTO lot_recalls (tenant_id, code, lot, lot_key, product, origin, alert_number, risk, reason, notify_patients, guidance, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, code, b.lote, k, b.produto, b.origem, b.alerta ?? null, b.risco, b.motivo, b.avisar_pacientes, b.orientacao ?? null, ator(ctx)]);
  const novo = (fonte: string, inv: string | null, vac: string | null, nome: string, un: string | null, qtd: number) => db.query(`INSERT INTO lot_recall_items (tenant_id, recall_id, source, inventory_lot_id, vaccine_lot_id, name, unit, quarantined) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, r.id, fonte, inv, vac, nome, un, qtd]);
  const vistos = new Set<string>(); let separado = 0;
  for (const i of [...b.itens].sort((x, y) => ('id' in x ? x.id : x.nome).localeCompare('id' in y ? y.id : y.nome))) {
    const ch = `${i.fonte}:${i.fonte === 'registro' ? i.nome.toLowerCase() : i.id}`; if (vistos.has(ch)) continue; vistos.add(ch);
    if (i.fonte === 'registro') { await novo('registro', null, null, i.nome, null, 0); continue; }
    const { rows: [l] } = i.fonte === 'estoque'
      ? await db.query(`SELECT l.id, l.lot, l.quantity AS qtd, l.inventory_item_id, x.name || coalesce(' (' || ${UNIDADE_SQL('l.branch_id', 'l.tenant_id')} || ')', '') AS nome, x.unit, x.category::text AS categoria FROM inventory_lots l JOIN inventory_items x ON x.id = l.inventory_item_id WHERE l.id = $1 FOR UPDATE OF l`, [i.id])
      : await db.query(`SELECT l.id, l.lot, l.doses_available AS qtd, v.name AS nome, 'dose(s)' AS unit FROM vaccine_lots l JOIN vaccines v ON v.id = l.vaccine_id WHERE l.id = $1 FOR UPDATE OF l`, [i.id]);
    if (!l) throw notFound('Lote'); if (chaveLote(l.lot ?? '') !== k) throw new AppError(422, 'LOTE_DIFERENTE', `${l.nome} está no lote ${l.lot ?? 'sem número'}, não no ${b.lote}`);
    if (l.categoria === 'contraste') throw new AppError(422, 'USE_LOTE_CONTRASTE', 'O contraste é recolhido na tela Lote do contraste');
    const qtd = Number(l.qtd); separado += qtd;
    if (i.fonte === 'estoque') {
      await novo('estoque', l.id, null, l.nome, l.unit, qtd);
      if (qtd > 0) { await db.query(`UPDATE inventory_lots SET quantity = 0 WHERE id = $1`, [l.id]); await movimento(db, ctx, 'descarte', l.inventory_item_id, l.id, qtd, `Separado pelo recolhimento ${code}`); }
    } else { await novo('vacina', null, l.id, l.nome, l.unit, qtd); await db.query(`UPDATE vaccine_lots SET doses_available = 0 WHERE id = $1`, [l.id]); }
  }
  await audit(db, ctx, { entity: 'lot_recall', entityId: r.id, action: 'abertura', newStatus: 'aberto', reason: b.motivo, diff: { codigo: code, lote: b.lote, produto: b.produto, origem: b.origem, risco: b.risco, itens: vistos.size, separado } });
  return ver(db, ctx, r.id);
}
async function aberto(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM lot_recalls WHERE id = $1 FOR UPDATE`, [id]); if (!r) throw notFound('Recolhimento');
  if (r.status !== 'aberto') throw new AppError(409, 'RECOLHIMENTO_ENCERRADO', 'O recolhimento já foi encerrado');
  return r;
}
export async function contatar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof contatoSchema>) {
  const r = await aberto(db, id), hoje = diaIso(new Date(), ctx.timezone), data = b.data ?? hoje;
  if (data > hoje || data < diaIso(r.created_at, ctx.timezone)) throw new AppError(422, 'DATA_INVALIDA', 'O contato fica entre a abertura do recolhimento e hoje');
  const { rows: [p] } = await db.query(`SELECT p.id FROM patients p WHERE upper(p.medical_record) = upper($1)`, [b.prontuario]); if (!p) throw notFound('Paciente');
  if (!(await db.query(`SELECT 1 FROM ${USOS} u WHERE u.recall_id = $2 AND u.patient_id = $3 AND u.dado LIMIT 1`, [ctx.timezone, id, p.id])).rowCount) throw new AppError(422, 'NAO_RECEBEU', 'Não há registro de que este paciente recebeu o lote');
  await db.query(`INSERT INTO lot_recall_contacts (tenant_id, recall_id, patient_id, outcome, note, happened_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, id, p.id, b.desfecho, b.nota ?? null, data, ator(ctx)]);
  await audit(db, ctx, { entity: 'lot_recall', entityId: id, action: 'contato', newStatus: b.desfecho, diff: { prontuario: b.prontuario } });
  return ver(db, ctx, id);
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await todasAsUnidades(db); const r = await aberto(db, id), atual = await ver(db, ctx, id);
  if (b.destino === 'sem_saldo' && atual.separado > 0) throw new AppError(422, 'HA_SALDO_SEPARADO', 'Há saldo separado: informe se foi devolvido ou descartado');
  if (['devolvido', 'descartado'].includes(b.destino) && !atual.separado) throw new AppError(422, 'SEM_SALDO_SEPARADO', 'Não havia saldo separado neste recolhimento');
  if (b.destino !== 'liberado' && atual.bolsas_prontas) throw new AppError(409, 'BOLSAS_PRONTAS', `Descarte antes ${atual.bolsas_prontas} bolsa(s) já preparada(s) com o lote`);
  if (b.destino !== 'liberado' && atual.pendentes && !b.com_pendentes) throw new AppError(409, 'PACIENTES_PENDENTES', `Falta avisar ${atual.pendentes} paciente(s)`, { pendentes: atual.pendentes });
  if (b.destino === 'liberado') {
    const { rows: its } = await db.query(`SELECT it.*, l.inventory_item_id FROM lot_recall_items it LEFT JOIN inventory_lots l ON l.id = it.inventory_lot_id WHERE it.recall_id = $1 AND it.quarantined > 0 ORDER BY it.id`, [id]);
    for (const i of its) {
      if (i.inventory_lot_id) { await db.query(`UPDATE inventory_lots SET quantity = quantity + $2, discarded_at = NULL WHERE id = $1`, [i.inventory_lot_id, i.quarantined]); await movimento(db, ctx, 'entrada', i.inventory_item_id, i.inventory_lot_id, Number(i.quarantined), `Devolvido ao estoque: recolhimento ${r.code} liberado`); }
      else await db.query(`UPDATE vaccine_lots SET doses_available = doses_available + $2::int WHERE id = $1 AND discarded_at IS NULL`, [i.vaccine_lot_id, Math.round(Number(i.quarantined))]);
    }
  }
  const st = b.destino === 'liberado' ? 'liberado' : 'encerrado';
  await db.query(`UPDATE lot_recalls SET status = $2, destination = $3, close_note = $4, closed_at = now(), closed_by = $5 WHERE id = $1`, [id, st, b.destino, b.nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'lot_recall', entityId: id, action: 'encerramento', oldStatus: 'aberto', newStatus: st, reason: b.nota, diff: { destino: b.destino, pendentes: atual.pendentes } });
  return ver(db, ctx, id);
}

// ---------------------------------------------------------------- trava para as outras telas
/** Primeira palavra do nome: "Paclitaxel 300 mg" e "paclitaxel" são o mesmo produto para a trava. */
const raiz = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{3,}/)?.[0] ?? '';
/** Recusa o uso ou a entrada de um lote recolhido. Outro produto com o mesmo número de lote passa. */
export async function exigirLoteLivre(db: Db, numero: string | null | undefined, produto: string) {
  const k = chaveLote(numero ?? ''); if (k.length < 2) return;
  const { rows } = await db.query(`SELECT r.code, r.product, ARRAY(SELECT i.name FROM lot_recall_items i WHERE i.recall_id = r.id) AS nomes FROM lot_recalls r WHERE r.lot_key = $1 AND r.status <> 'liberado'`, [k]);
  const r = rows.find((x: any) => [x.product, ...x.nomes].some((n: string) => raiz(n) === raiz(produto)));
  if (r) throw new AppError(409, 'LOTE_RECOLHIDO', `O lote ${numero} de ${produto} foi recolhido (${r.code}): não use e fale com a farmácia`);
}

/** Meu dia: recolhimentos em andamento; o destaque são os pacientes por avisar. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, coalesce(sum(y.pendentes), 0)::int AS extra FROM (${LISTA}) y WHERE y.status = 'aberto'`;
