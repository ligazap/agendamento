/**
 * Aproveitamento de frascos na quimioterapia (ADR-719).
 *  - A farmácia informa, por item do estoque, quanto tem o frasco e por quantas horas ele vale depois de aberto. As drogas do protocolo
 *    ligadas ao mesmo item dividem o frasco (fluorouracil em bolus e no infusor, por exemplo).
 *  - Plano do dia: das prescrições validadas, quantos frascos abrir preparando tudo junto e quantos seriam um paciente por vez.
 *  - Abrir frascos cria um saldo com validade. Cada bolsa manipulada tira a dose do frasco aberto do mesmo lote, o que vence primeiro antes.
 *  - O que sobra é usado em outra bolsa ou descartado com motivo; vencido, só descarte. Nada disso mexe no estoque do hospital.
 *  - Dias próximos: quando juntar dois dias (até 2 de distância) poupa frasco, o sistema mostra. Quem remarca é a equipe.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { exigirLoteLivre } from './recolhimentoLote.js';
import { diaIso, somaDias } from './atestados.js';
import { unidadeDaOperacao } from './unidades.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { DIAS_A_FRENTE: 14, JUNTAR_DIAS: 2 } as const;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), qtd = z.number().positive().max(1_000_000).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'até 3 casas decimais');
export const painelSchema = z.object({ data: dia.optional() });
export const indicadorSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) });
export const configSchema = z.object({ item_id: z.string().uuid(), por_frasco: qtd, estabilidade_h: z.number().int().min(1).max(720), preco: z.number().min(0).max(10_000_000).nullable().optional() }).strict();
export const abrirSchema = z.object({ item_id: z.string().uuid(), frascos: z.number().int().min(1).max(200), lote: z.string().trim().min(2).max(40), aberto_em: z.string().datetime({ offset: true }).optional() }).strict();
export const descarteSchema = z.object({ quantidade: qtd.optional(), motivo: z.string().trim().min(3).max(300) }).strict();

const r3 = (n: number) => Math.round(n * 1000) / 1000, teto = (dose: number, frasco: number) => Math.ceil(r3(dose) / frasco - 1e-9);
/** Frascos de uma lista de doses: preparando junto e um paciente por vez. */
export function conta(doses: number[], frasco: number) {
  const total = r3(doses.reduce((s, d) => s + d, 0)), juntos = teto(total, frasco), separados = doses.reduce((s, d) => s + teto(d, frasco), 0);
  return { total, juntos, separados, poupa: separados - juntos, sobra: r3(juntos * frasco - total) };
}

const CONFIG = `SELECT i.id, i.name, s.amount_per_vial, s.stability_hours, s.price, min(CASE d.dose_unit WHEN 'UI/m2' THEN 'UI' ELSE 'mg' END) AS unidade FROM inventory_items i JOIN protocol_drugs d ON d.inventory_item_id = i.id AND d.active AND d.route <> 'VO'
  LEFT JOIN vial_settings s ON s.inventory_item_id = i.id WHERE i.active OR s.id IS NOT NULL GROUP BY i.id, i.name, s.amount_per_vial, s.stability_hours, s.price`;
const ABERTOS = `SELECT o.*, i.name AS item, o.vials * o.amount_per_vial - coalesce(u.usado, 0) AS saldo, coalesce(u.bolsas, 0)::int AS bolsas FROM vial_openings o JOIN inventory_items i ON i.id = o.inventory_item_id
  LEFT JOIN LATERAL (SELECT sum(x.amount) AS usado, count(*) FILTER (WHERE x.kind = 'bolsa') AS bolsas FROM vial_uses x WHERE x.opening_id = o.id) u ON true WHERE in_branch(o.branch_id)`;   // o frasco aberto fica na unidade (ADR-729)
type Cfg = { id: string; nome: string; unidade: string; por_frasco: number | null; estabilidade_h: number | null; preco: number | null };
async function configs(db: Db): Promise<Cfg[]> {
  const { rows } = await db.query(`${CONFIG} ORDER BY i.name`);
  return rows.map((r: any) => ({ id: r.id, nome: r.name, unidade: r.unidade, por_frasco: r.amount_per_vial === null ? null : Number(r.amount_per_vial), estabilidade_h: r.stability_hours, preco: r.price === null ? null : Number(r.price) }));
}
const frascoView = (o: any, un: string) => ({ id: o.id as string, item_id: o.inventory_item_id as string, item: o.item as string, unidade: un, frascos: o.vials as number, por_frasco: Number(o.amount_per_vial), lote: o.batch as string, aberto: o.opened_at as Date, validade: o.expires_at as Date, vencido: +new Date(o.expires_at) < Date.now(), saldo: Number(o.saldo), bolsas: o.bolsas as number, por: o.created_by as string });

/** Doses por dia e item: a prescrição ativa; sem ela, a última dose do paciente na mesma droga do protocolo (previsão). */
const DOSES = `SELECT a.id AS atendimento_id, (a.start_at AT TIME ZONE $1)::date::text AS dia, a.start_at, a.protocol AS atendimento, p.name AS paciente, p.medical_record, pd.inventory_item_id AS item_id, pd.drug, coalesce(i.final_mg, u.final_mg) AS dose, i.id AS prescrito, q.status AS prescricao,
      m.id AS bolsa_id, m.code AS bolsa, m.drug_batch, m.status AS bolsa_status, m.prepared_at, EXISTS (SELECT 1 FROM vial_uses x WHERE x.compounding_id = m.id) AS com_frasco
    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN protocol_drugs pd ON pd.protocol_id = a.therapy_protocol_id AND pd.route <> 'VO' AND pd.inventory_item_id IS NOT NULL
    LEFT JOIN LATERAL (SELECT q.id, q.status FROM chemo_prescriptions q WHERE q.appointment_id = a.id AND q.status IN ('prescrita', 'validada') ORDER BY q.created_at DESC LIMIT 1) q ON true
    LEFT JOIN chemo_prescription_items i ON i.prescription_id = q.id AND i.protocol_drug_id = pd.id
    LEFT JOIN LATERAL (SELECT l.final_mg FROM chemo_prescription_items l JOIN chemo_prescriptions k ON k.id = l.prescription_id AND k.status = 'validada' WHERE k.patient_id = a.patient_id AND l.protocol_drug_id = pd.id ORDER BY k.created_at DESC LIMIT 1) u ON q.id IS NULL AND pd.active
    LEFT JOIN chemo_compoundings m ON m.prescription_item_id = i.id AND m.status <> 'descartada'
   WHERE a.type = 'medicacao' AND a.status IN ('agendado', 'confirmado', 'em_atendimento', 'realizado') AND in_branch(a.branch_id) AND (a.start_at AT TIME ZONE $1)::date BETWEEN $2 AND $3 AND coalesce(i.final_mg, u.final_mg) > 0`;

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), data = q.data ?? hoje, cfg = await configs(db), un = new Map(cfg.map((c) => [c.id, c.unidade]));
  const { rows } = await db.query(`${DOSES} ORDER BY a.start_at, pd.position`, [ctx.timezone, data, data]);
  const { rows: ab } = await db.query(`SELECT * FROM (${ABERTOS}) z WHERE z.saldo > 0 ORDER BY z.expires_at`), abertos = ab.map((o: any) => frascoView(o, un.get(o.inventory_item_id) ?? 'mg'));
  const dose = (r: any) => ({ atendimento: r.atendimento as string, inicio: r.start_at as Date, paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, droga: r.drug as string, dose: Number(r.dose),
    situacao: (r.bolsa_id ? 'preparada' : r.prescricao === 'validada' ? 'a_preparar' : r.prescricao === 'prescrita' ? 'a_validar' : 'previsao') as 'preparada' | 'a_preparar' | 'a_validar' | 'previsao', bolsa: r.bolsa_id ? { id: r.bolsa_id as string, codigo: r.bolsa as string, lote: r.drug_batch as string, com_frasco: !!r.com_frasco } : null });
  const itens = cfg.map((c) => { const ds = rows.filter((r: any) => r.item_id === c.id).map(dose), faltam = ds.filter((d) => d.situacao !== 'preparada').map((d) => d.dose);
    const usavel = r3(abertos.filter((o) => o.item_id === c.id && !o.vencido).reduce((s, o) => s + o.saldo, 0)), reservado = r3(ds.filter((d) => d.bolsa && !d.bolsa.com_frasco).reduce((s, d) => s + d.dose, 0));
    return { ...c, doses: ds, dia: c.por_frasco && ds.length ? conta(ds.map((d) => d.dose), c.por_frasco) : null, ja_aberto: usavel, falta_abrir: c.por_frasco ? Math.max(0, teto(faltam.reduce((s, d) => s + d, 0) + reservado - usavel, c.por_frasco)) : null }; }).filter((c) => c.doses.length);
  return { data, hoje, itens, abertos, sem_frasco: await bolsasSemFrasco(db, un), configurar: cfg.filter((c) => !c.por_frasco).map((c) => ({ id: c.id, nome: c.nome })), config: cfg, juntar: await juntar(db, ctx, hoje, cfg) };
}
/** Bolsas dos últimos 7 dias, de droga configurada, sem o frasco de onde saíram. */
async function bolsasSemFrasco(db: Db, un: Map<string, string>) {
  const { rows } = await db.query(`SELECT m.id, m.code, m.drug, m.dose_mg, m.drug_batch, m.prepared_at, p.name AS paciente, pd.inventory_item_id FROM chemo_compoundings m JOIN patients p ON p.id = m.patient_id JOIN chemo_prescription_items i ON i.id = m.prescription_item_id JOIN protocol_drugs pd ON pd.id = i.protocol_drug_id
    JOIN vial_settings s ON s.inventory_item_id = pd.inventory_item_id WHERE m.prepared_at > now() - interval '7 days' AND m.prepared_at > s.created_at AND NOT EXISTS (SELECT 1 FROM vial_uses x WHERE x.compounding_id = m.id) ORDER BY m.prepared_at DESC LIMIT 100`);
  return rows.map((m: any) => ({ id: m.id as string, codigo: m.code as string, droga: m.drug as string, item_id: m.inventory_item_id as string, dose: Number(m.dose_mg), unidade: un.get(m.inventory_item_id) ?? 'mg', lote: m.drug_batch as string, em: m.prepared_at as Date, paciente: m.paciente as string }));
}
async function juntar(db: Db, ctx: Ctx, hoje: string, cfg: Cfg[]) {
  const { rows } = await db.query(DOSES, [ctx.timezone, somaDias(hoje, 1), somaDias(hoje, REGRAS.DIAS_A_FRENTE)]), out: { item: string; unidade: string; preco: number | null; de: string; para: string; pacientes: string[]; poupa: number; dias: number }[] = [];
  for (const c of cfg) { if (!c.por_frasco) continue; const f = c.por_frasco, m = new Map<string, any[]>();
    for (const r of rows) if (r.item_id === c.id) m.set(r.dia, [...(m.get(r.dia) ?? []), r]);
    const dias = [...m.keys()].sort(), doses = (d: string) => m.get(d)!.map((r) => Number(r.dose));
    for (let i = 0; i < dias.length; i++) for (let j = i + 1; j < dias.length; j++) { const n = Math.round((Date.parse(dias[j]) - Date.parse(dias[i])) / 864e5); if (n > REGRAS.JUNTAR_DIAS) break;
      const poupa = conta(doses(dias[i]), f).juntos + conta(doses(dias[j]), f).juntos - conta([...doses(dias[i]), ...doses(dias[j])], f).juntos; if (poupa < 1) continue;
      // quem muda é o dia com menos pacientes
      const [de, para] = m.get(dias[i])!.length < m.get(dias[j])!.length ? [dias[i], dias[j]] : [dias[j], dias[i]];
      out.push({ item: c.nome, unidade: c.unidade, preco: c.preco, de, para, pacientes: [...new Set(m.get(de)!.map((r) => `${r.paciente} (${r.medical_record})`))], poupa, dias: n }); } }
  return out.sort((a, b) => b.poupa * (b.preco ?? 1) - a.poupa * (a.preco ?? 1)).slice(0, 20);
}
async function item(db: Db, id: string) { const c = (await configs(db)).find((x) => x.id === id); if (!c) throw notFound('Medicamento'); return c; }
export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const c = await item(db, b.item_id);
  const { rows: [r] } = await db.query(`INSERT INTO vial_settings (tenant_id, inventory_item_id, amount_per_vial, stability_hours, price, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (tenant_id, inventory_item_id) DO UPDATE SET amount_per_vial = $3, stability_hours = $4, price = $5, updated_by = $6, updated_at = now() RETURNING id`, [ctx.tenantId, c.id, b.por_frasco, b.estabilidade_h, b.preco ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'vial_setting', entityId: r.id, action: 'configuracao', diff: { item: c.nome, ...b } });
  return item(db, c.id);
}
export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  const c = await item(db, b.item_id); if (!c.por_frasco) throw new AppError(422, 'FRASCO_NAO_CONFIGURADO', `Informe antes o tamanho do frasco e a estabilidade de ${c.nome}`);
  await exigirLoteLivre(db, b.lote, c.nome);   // ADR-724
  const em = b.aberto_em ? new Date(b.aberto_em) : new Date(); if (+em > Date.now() + 60_000) throw new AppError(422, 'DATA_FUTURA', 'A abertura não pode ser no futuro');
  if (+em + c.estabilidade_h! * 36e5 < Date.now()) throw new AppError(422, 'FRASCO_VENCIDO', 'Pela estabilidade informada, este frasco já venceu');
  const { rows: [o] } = await db.query(`INSERT INTO vial_openings (tenant_id, inventory_item_id, vials, amount_per_vial, price, batch, opened_at, expires_at, created_by, branch_id) VALUES ($1,$2,$3,$4,$5,upper($6),$7::timestamptz,$7::timestamptz + make_interval(hours => $8),$9,$10) RETURNING id`,
    [ctx.tenantId, c.id, b.frascos, c.por_frasco, c.preco, b.lote, em, c.estabilidade_h, ator(ctx), (await unidadeDaOperacao(db)).id]);
  await audit(db, ctx, { entity: 'vial_opening', entityId: o.id, action: 'abertura', diff: { item: c.nome, frascos: b.frascos, lote: b.lote.toUpperCase() } });
  return ver(db, o.id);
}
async function ver(db: Db, id: string) {
  const { rows: [o] } = await db.query(`SELECT * FROM (${ABERTOS}) z WHERE z.id = $1`, [id]); if (!o) throw notFound('Frasco aberto');
  return frascoView(o, (await configs(db)).find((c) => c.id === o.inventory_item_id)?.unidade ?? 'mg');
}
/** Uma pessoa por vez no saldo de cada medicamento. */
const travar = (db: Db, itemId: string) => db.query(`SELECT pg_advisory_xact_lock(hashtext('frasco:' || $1::text))`, [itemId]);
/** Liga a bolsa aos frascos abertos do mesmo lote. Pode sair de mais de um. */
export async function ligarBolsa(db: Db, ctx: Ctx, bolsaId: string) {
  const { rows: [m] } = await db.query(`SELECT m.id, m.code, m.dose_mg, m.drug, m.drug_batch, m.prepared_at, pd.inventory_item_id,
      (SELECT a.branch_id FROM chemo_prescriptions q JOIN appointments a ON a.id = q.appointment_id WHERE q.id = i.prescription_id) AS un FROM chemo_compoundings m JOIN chemo_prescription_items i ON i.id = m.prescription_item_id JOIN protocol_drugs pd ON pd.id = i.protocol_drug_id WHERE m.id = $1`, [bolsaId]);
  if (!m) throw notFound('Bolsa'); if (!m.inventory_item_id) throw new AppError(422, 'DROGA_SEM_ITEM', `${m.drug} não está ligada a um item do estoque no protocolo`);
  await travar(db, m.inventory_item_id);
  const { rows: [ja] } = await db.query(`SELECT 1 FROM vial_uses WHERE compounding_id = $1`, [m.id]); if (ja) throw new AppError(409, 'BOLSA_JA_LIGADA', `A bolsa ${m.code} já tem o frasco registrado`);
  const { rows } = await db.query(`SELECT * FROM (${ABERTOS}) z WHERE z.inventory_item_id = $1 AND z.batch = upper($2) AND z.saldo > 0 AND z.expires_at > $3 AND ($4::uuid IS NULL OR z.branch_id = $4) ORDER BY z.expires_at, z.opened_at`, [m.inventory_item_id, m.drug_batch, m.prepared_at, m.un]);
  let falta = Number(m.dose_mg); const saiu: { id: string; q: number }[] = [];
  for (const o of rows) { const q = r3(Math.min(falta, Number(o.saldo))); if (q > 0) { saiu.push({ id: o.id, q }); falta = r3(falta - q); } if (falta <= 0) break; }
  if (falta > 0) throw new AppError(409, 'FRASCO_INSUFICIENTE', rows.length ? `Faltam ${String(falta).replace('.', ',')} nos frascos abertos do lote ${m.drug_batch}: registre a abertura de mais um` : `Nenhum frasco aberto do lote ${m.drug_batch}: registre a abertura`);
  for (const x of saiu) await db.query(`INSERT INTO vial_uses (tenant_id, opening_id, kind, compounding_id, amount, created_by) VALUES ($1,$2,'bolsa',$3,$4,$5)`, [ctx.tenantId, x.id, m.id, x.q, ator(ctx)]);
  await audit(db, ctx, { entity: 'vial_opening', entityId: saiu[0].id, action: 'uso', diff: { bolsa: m.code, quantidade: Number(m.dose_mg), frascos: saiu.length } });
  return { bolsa: m.code as string, aberturas: saiu.length };
}
export async function descartar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof descarteSchema>) {
  await travar(db, (await ver(db, id)).item_id); const o = await ver(db, id), q = b.quantidade ?? o.saldo;
  if (o.saldo <= 0 || q > o.saldo) throw new AppError(409, 'SALDO_INSUFICIENTE', `O frasco tem ${String(o.saldo).replace('.', ',')} ${o.unidade}`);
  await db.query(`INSERT INTO vial_uses (tenant_id, opening_id, kind, amount, reason, created_by) VALUES ($1,$2,'descarte',$3,$4,$5)`, [ctx.tenantId, id, q, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'vial_opening', entityId: id, action: 'descarte', reason: b.motivo, diff: { item: o.item, quantidade: q } });
  return ver(db, id);
}
/** O que se poupou no período: os frascos que as bolsas pediriam uma por vez menos os abertos. O que ainda está inteiro e dentro da validade não conta. */
export async function indicadores(db: Db, _ctx: Ctx, q: z.infer<typeof indicadorSchema>) {
  const { rows } = await db.query(`WITH o AS (SELECT * FROM vial_openings WHERE in_branch(branch_id) AND opened_at > now() - make_interval(days => $1)),
      b AS (SELECT o.inventory_item_id, x.compounding_id, sum(x.amount) AS dose, max(o.amount_per_vial) AS frasco FROM vial_uses x JOIN o ON o.id = x.opening_id WHERE x.kind = 'bolsa' GROUP BY 1, 2)
    SELECT i.id, i.name, s.price, (SELECT sum(o.vials) FROM o WHERE o.inventory_item_id = i.id)::int AS abertos, (SELECT sum(o.vials * o.price) FROM o WHERE o.inventory_item_id = i.id) AS gasto,
      coalesce((SELECT sum(ceil(b.dose / b.frasco - 1e-9)) FROM b WHERE b.inventory_item_id = i.id), 0)::int AS separados, (SELECT count(*) FROM b WHERE b.inventory_item_id = i.id)::int AS bolsas,
      coalesce((SELECT sum(x.amount) FROM vial_uses x JOIN o ON o.id = x.opening_id WHERE x.kind = 'descarte' AND o.inventory_item_id = i.id), 0) AS descartado, coalesce((SELECT sum(x.amount / o.amount_per_vial * o.price) FROM vial_uses x JOIN o ON o.id = x.opening_id WHERE x.kind = 'descarte' AND o.inventory_item_id = i.id), 0) AS valor_descartado,
      (SELECT sum(o.vials * o.amount_per_vial) FROM o WHERE o.inventory_item_id = i.id) AS total,
      coalesce((SELECT sum(floor(z.saldo / z.amount_per_vial)) FROM (${ABERTOS}) z WHERE z.inventory_item_id = i.id AND z.expires_at > now() AND z.opened_at > now() - make_interval(days => $1)), 0)::int AS intactos
    FROM inventory_items i LEFT JOIN vial_settings s ON s.inventory_item_id = i.id WHERE i.id IN (SELECT inventory_item_id FROM o) ORDER BY i.name`, [q.dias]);
  const cfg = await configs(db), itens = rows.map((r: any) => { const poupados = r.separados - (r.abertos - r.intactos); return { id: r.id as string, nome: r.name as string, unidade: cfg.find((c) => c.id === r.id)?.unidade ?? 'mg', bolsas: r.bolsas as number, abertos: r.abertos as number, separados: r.separados as number, poupados, valor_poupado: r.price === null ? null : Math.round(poupados * Number(r.price) * 100) / 100,
    descartado: Number(r.descartado), descarte_pct: Math.round(Number(r.descartado) / Number(r.total) * 100), valor_descartado: Math.round(Number(r.valor_descartado) * 100) / 100 }; });
  return { dias: q.dias, itens, total: { poupados: itens.reduce((s, x) => s + x.poupados, 0), valor_poupado: Math.round(itens.reduce((s, x) => s + (x.valor_poupado ?? 0), 0) * 100) / 100, valor_descartado: Math.round(itens.reduce((s, x) => s + x.valor_descartado, 0) * 100) / 100, sem_preco: itens.filter((x) => x.valor_poupado === null).length } };
}
/** Meu dia da farmácia: sobras a usar ou descartar; o destaque é a vencida. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE z.expires_at < now())::int AS extra FROM (${ABERTOS}) z WHERE z.saldo > 0`;
