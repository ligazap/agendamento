/**
 * Checagem da medicação pela pulseira (ADR-701).
 *  - A enfermagem lê a pulseira (prontuário) e a etiqueta: a da dose aprazada (MED-AAAA-NNNNNN-dose) ou a da bolsa de quimioterapia (MQT-…).
 *    Paciente, item ou horário errado não passa, e a tentativa fica guardada: por isso a resposta é 200 com `ok: false`, e não um erro
 *    (o erro desfaria a transação e o registro junto).
 *  - A leitura que bateu vale 15 minutos, para quem leu, e autoriza uma administração.
 *  - O hospital pode exigir a leitura; sem ela, só com o motivo escrito. O relatório mostra os dois casos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { codigo39 } from '../lib/codigo39.js';
import { audit } from './audit.js';
import { TOLERANCIA_MIN, VIAS, horarios } from './aprazamento.js';
import { alergiasAtivas } from './prontuario.js';

const VALE_MIN = 15;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const lido = z.string().trim().min(1).max(60).transform((s) => s.toUpperCase());
export const conferirSchema = z.object({ pulseira: lido, etiqueta: lido, meio: z.enum(['camera', 'leitor']).default('leitor') }).strict();
export const politicaSchema = z.object({ exigir: z.boolean() }).strict();
export const relatorioSchema = z.object({ de: dia, ate: dia }).strict().refine((p) => p.de <= p.ate, 'O início é depois do fim')
  .refine((p) => Date.parse(p.ate) - Date.parse(p.de) <= 366 * 864e5, 'Período de até um ano');
export const etiquetasSchema = z.object({ data: dia.optional(), paciente_id: z.string().uuid().optional() }).strict();

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const DOSE = /^(MED-\d{4}-\d{6})-(\d{1,3})$/, BOLSA = /^MQT-\d{4}-\d{6}$/;
const eEtiqueta = (s: string) => DOSE.test(s) || BOLSA.test(s);
const br = (v: number) => String(v).replace('.', ',');

export async function politica(db: Db) {
  const { rows: [r] } = await db.query(`SELECT * FROM bedside_settings`);
  return { exigir: !!r?.require_scan, alterado_por: (r?.updated_by ?? null) as string | null, alterado_em: (r?.updated_at ?? null) as Date | null };
}
export async function definirPolitica(db: Db, ctx: Ctx, b: z.infer<typeof politicaSchema>) {
  const antes = await politica(db);
  await db.query(`INSERT INTO bedside_settings (tenant_id, require_scan, updated_by) VALUES ($1,$2,$3)
    ON CONFLICT (tenant_id) DO UPDATE SET require_scan = $2, updated_by = $3, updated_at = now()`, [ctx.tenantId, b.exigir, ator(ctx)]);
  await audit(db, ctx, { entity: 'bedside_settings', entityId: ctx.tenantId, action: 'leitura_exigencia', diff: { antes: antes.exigir, depois: b.exigir } });
  return politica(db);
}

type Achado = { kind: 'medicacao' | 'quimioterapia' | null; patient_id: string | null; order_id: string | null; scheduled_at: string | null; compounding_id: string | null };
type Barrado = { codigo: string; mensagem: string };

export async function conferir(db: Db, ctx: Ctx, b: z.infer<typeof conferirSchema>) {
  // leu na ordem trocada: aceita
  const [pulseira, etiqueta] = eEtiqueta(b.pulseira) && !eEtiqueta(b.etiqueta) ? [b.etiqueta, b.pulseira] : [b.pulseira, b.etiqueta];
  const hora = (d: Date | string) => new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const a: Achado = { kind: null, patient_id: null, order_id: null, scheduled_at: null, compounding_id: null };
  const avisos: string[] = [];
  let item: Record<string, unknown> = {};

  // cadastro unificado: a pulseira antiga continua valendo para o cadastro que ficou
  const { rows: [pac] } = await db.query(
    `SELECT p.id, p.name, p.medical_record, p.birth_date FROM patients_data d JOIN patients p ON p.id = coalesce(d.merged_into, d.id) WHERE upper(d.medical_record) = $1 LIMIT 1`, [pulseira]);
  const avaliar = async (): Promise<Barrado | null> => {
    if (!pac) return { codigo: 'PULSEIRA_DESCONHECIDA', mensagem: `A pulseira ${pulseira} não é de nenhum paciente` };
    a.patient_id = pac.id;
    const dose = DOSE.exec(etiqueta);
    if (!dose && !BOLSA.test(etiqueta)) return { codigo: 'ETIQUETA_DESCONHECIDA', mensagem: `${etiqueta} não é etiqueta de medicação nem de bolsa` };
    if (dose) {
      a.kind = 'medicacao';
      const { rows: [o] } = await db.query(`SELECT o.*, p.name AS paciente FROM med_orders o JOIN patients p ON p.id = o.patient_id WHERE o.code = $1`, [dose[1]]);
      if (!o) return { codigo: 'ETIQUETA_DESCONHECIDA', mensagem: `A prescrição ${dose[1]} não existe` };
      a.order_id = o.id;
      if (o.patient_id !== pac.id) return { codigo: 'PACIENTE_ERRADO', mensagem: `Esta medicação é de ${o.paciente}, e a pulseira é de ${pac.name}` };
      const passo = o.interval_hours * 3_600_000, h = new Date(new Date(o.first_at).getTime() + (Number(dose[2]) - 1) * passo), agora = Date.now();
      if (Number(dose[2]) < 1 || h >= new Date(o.ends_at)) return { codigo: 'ETIQUETA_DESCONHECIDA', mensagem: `${o.drug} não tem a dose ${dose[2]}` };
      a.scheduled_at = h.toISOString();
      if (!o.active) return { codigo: 'PRESCRICAO_SUSPENSA', mensagem: `${o.drug} foi suspenso: devolva à farmácia` };
      const { rows: [ja] } = await db.query(`SELECT given, recorded_by, recorded_at FROM med_administrations WHERE order_id = $1 AND scheduled_at = $2`, [o.id, a.scheduled_at]);
      if (ja) return { codigo: 'HORARIO_CHECADO', mensagem: `A dose de ${hora(h)} já foi checada por ${ja.recorded_by} em ${hora(ja.recorded_at)}` };
      if (h.getTime() - agora > TOLERANCIA_MIN * 60_000) return { codigo: 'ANTECIPADO', mensagem: `Esta dose é das ${hora(h)}: só se administra até ${TOLERANCIA_MIN} minutos antes` };
      if (agora >= h.getTime() + passo) return { codigo: 'HORARIO_PASSADO', mensagem: `Esta dose era das ${hora(h)} e a seguinte já venceu: registre como não administrada e fale com o prescritor` };
      const atraso = Math.round((agora - h.getTime()) / 60_000);
      if (atraso > TOLERANCIA_MIN) avisos.push(`Dose com ${atraso} minutos de atraso`);
      item = { prescricao_id: o.id, horario: a.scheduled_at, medicamento: o.drug, dose: o.dose, via: VIAS[o.route] ?? o.route, alta_vigilancia: o.high_alert, prescrito_por: o.prescriber };
      return null;
    }
    a.kind = 'quimioterapia';
    const { rows: [m] } = await db.query(
      `SELECT m.*, p.name AS paciente, i.route, i.infusion, i.final_mg, i.dose_unit, q.status AS presc_status, ap.id AS ag_id, ap.status AS ag_status, ap.protocol,
              (SELECT status FROM drug_administrations d WHERE d.prescription_item_id = m.prescription_item_id AND d.status <> 'interrompida' LIMIT 1) AS adm
         FROM chemo_compoundings m JOIN patients p ON p.id = m.patient_id JOIN chemo_prescription_items i ON i.id = m.prescription_item_id
         JOIN chemo_prescriptions q ON q.id = m.prescription_id JOIN appointments ap ON ap.id = m.appointment_id WHERE m.code = $1`, [etiqueta]);
    if (!m) return { codigo: 'ETIQUETA_DESCONHECIDA', mensagem: `A bolsa ${etiqueta} não existe` };
    a.compounding_id = m.id;
    if (m.patient_id !== pac.id) return { codigo: 'PACIENTE_ERRADO', mensagem: `Esta bolsa é de ${m.paciente}, e a pulseira é de ${pac.name}` };
    if (m.adm) return { codigo: 'JA_ADMINISTRADA', mensagem: `${m.drug} já foi ${m.adm === 'concluida' ? 'administrada' : 'iniciada'} neste atendimento` };
    if (m.presc_status !== 'validada') return { codigo: 'PRESCRICAO_SUSPENSA', mensagem: 'A prescrição não está validada: devolva a bolsa à farmácia' };
    if (m.status !== 'liberada') return { codigo: 'BOLSA_NAO_LIBERADA', mensagem: `A bolsa está ${m.status}: só a liberada pela farmácia vai para o paciente` };
    if (new Date(m.expires_at) < new Date()) return { codigo: 'BOLSA_VENCIDA', mensagem: `A bolsa venceu em ${hora(m.expires_at)}: devolva à farmácia` };
    if (m.ag_status !== 'em_atendimento') return { codigo: 'ATENDIMENTO_NAO_INICIADO', mensagem: 'Faça o check-in do paciente na poltrona antes de administrar' };
    const un = m.dose_unit === 'UI/m2' ? 'UI' : 'mg';
    item = { item_id: m.prescription_item_id, bolsa: m.code, atendimento: m.protocol, medicamento: m.drug, dose: `${br(Number(m.final_mg))} ${un}`, dose_mg: Number(m.final_mg), unidade: un,
      via: m.route, infusao: m.infusion ?? null, validade: m.expires_at, alta_vigilancia: true };
    return null;
  };
  const barrado = await avaliar();
  const { rows: [r] } = await db.query(
    `INSERT INTO bedside_scans (tenant_id, kind, patient_id, order_id, scheduled_at, compounding_id, wristband, label, method, allowed, block_code, message, recorded_by, recorded_user)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, a.kind, a.patient_id, a.order_id, a.scheduled_at, a.compounding_id, pulseira, etiqueta, b.meio, !barrado, barrado?.codigo ?? null, barrado?.mensagem ?? null, ator(ctx), ctx.actorId]);
  if (barrado) {
    await audit(db, ctx, { entity: 'bedside_scan', entityId: r.id, action: 'leitura_barrada', reason: barrado.mensagem, diff: { codigo: barrado.codigo, etiqueta } });
    return { ok: false as const, ...barrado };
  }
  const alergias = (await alergiasAtivas(db, [pac.id])).get(pac.id) ?? [];
  return { ok: true as const, leitura_id: r.id as string, vale_min: VALE_MIN, tipo: a.kind, avisos,
    paciente: { id: pac.id as string, nome: pac.name as string, prontuario: pac.medical_record as string, nascimento: pac.birth_date as string | null, alergias }, ...item };
}

/** Na administração: confere a leitura (ou o motivo de não haver) e devolve o que gravar na linha. */
export async function exigirLeitura(db: Db, ctx: Ctx, b: { leitura_id?: string; sem_leitura?: string }, alvo: { order_id: string; scheduled_at: string } | { prescription_item_id: string }) {
  if (b.leitura_id) {
    const { rows: [l] } = await db.query(
      `SELECT s.*, m.prescription_item_id, m.code AS bolsa, s.recorded_at > now() - make_interval(mins => $2) AS vale,
              EXISTS (SELECT 1 FROM med_administrations x WHERE x.scan_id = s.id) OR EXISTS (SELECT 1 FROM drug_administrations x WHERE x.scan_id = s.id) AS usada
         FROM bedside_scans s LEFT JOIN chemo_compoundings m ON m.id = s.compounding_id WHERE s.id = $1`, [b.leitura_id, VALE_MIN]);
    const bate = l?.allowed && ('order_id' in alvo ? l.order_id === alvo.order_id && new Date(l.scheduled_at).toISOString() === alvo.scheduled_at : l.prescription_item_id === alvo.prescription_item_id);
    if (!bate) throw new AppError(422, 'LEITURA_INVALIDA', 'A leitura não é desta medicação: leia a pulseira e a etiqueta de novo');
    if (l.usada) throw new AppError(409, 'LEITURA_USADA', 'Esta leitura já autorizou uma administração: leia de novo');
    if (!l.vale || l.recorded_user !== ctx.actorId) throw new AppError(422, 'LEITURA_VENCIDA', `A leitura vale ${VALE_MIN} minutos e só para quem leu: leia de novo`);
    return { scan_id: b.leitura_id, motivo: null, bolsa: (l.bolsa ?? null) as string | null };
  }
  if (!b.sem_leitura && (await politica(db)).exigir)
    throw new AppError(422, 'LEITURA_OBRIGATORIA', 'O hospital exige ler a pulseira e a etiqueta. Se não for possível, escreva o motivo');
  return { scan_id: null, motivo: b.sem_leitura ?? null, bolsa: null };
}

export const BLOQUEIOS: Record<string, string> = { PACIENTE_ERRADO: 'Paciente errado', ANTECIPADO: 'Antes da hora', HORARIO_PASSADO: 'Dose vencida', HORARIO_CHECADO: 'Dose já checada', JA_ADMINISTRADA: 'Droga já administrada',
  PRESCRICAO_SUSPENSA: 'Prescrição suspensa', BOLSA_NAO_LIBERADA: 'Bolsa não liberada', BOLSA_VENCIDA: 'Bolsa vencida', ATENDIMENTO_NAO_INICIADO: 'Sem check-in', PULSEIRA_DESCONHECIDA: 'Pulseira desconhecida', ETIQUETA_DESCONHECIDA: 'Etiqueta desconhecida' };

export async function relatorio(db: Db, ctx: Ctx, q: z.infer<typeof relatorioSchema>) {
  const p = [q.de, q.ate, ctx.timezone], no = (c: string) => `(${c} AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`;
  const { rows: tot } = await db.query(
    `SELECT tipo, count(*)::int AS administradas, count(scan_id)::int AS com_leitura, count(no_scan_reason)::int AS com_motivo FROM (
       SELECT 'medicacao' AS tipo, scan_id, no_scan_reason FROM med_administrations WHERE given AND ${no('recorded_at')}
       UNION ALL SELECT 'quimioterapia', scan_id, no_scan_reason FROM drug_administrations WHERE ${no('started_at')}) x GROUP BY 1`, p);
  const { rows: porCodigo } = await db.query(`SELECT block_code AS codigo, count(*)::int AS total FROM bedside_scans WHERE NOT allowed AND ${no('recorded_at')} GROUP BY 1 ORDER BY 2 DESC, 1`, p);
  const { rows: barradas } = await db.query(
    `SELECT s.recorded_at AS em, s.block_code AS codigo, s.message AS mensagem, s.recorded_by AS por, s.label AS etiqueta, p.name AS paciente
       FROM bedside_scans s LEFT JOIN patients p ON p.id = s.patient_id WHERE NOT s.allowed AND ${no('s.recorded_at')} ORDER BY s.recorded_at DESC LIMIT 100`, p);
  const { rows: sem } = await db.query(
    `SELECT * FROM (
       SELECT a.recorded_at AS em, o.drug AS medicamento, p.name AS paciente, a.no_scan_reason AS motivo, a.recorded_by AS por
         FROM med_administrations a JOIN med_orders o ON o.id = a.order_id JOIN patients p ON p.id = o.patient_id WHERE a.given AND a.no_scan_reason IS NOT NULL AND ${no('a.recorded_at')}
       UNION ALL SELECT d.started_at, i.drug, p.name, d.no_scan_reason, d.started_by FROM drug_administrations d JOIN chemo_prescription_items i ON i.id = d.prescription_item_id
         JOIN appointments ap ON ap.id = d.appointment_id JOIN patients p ON p.id = ap.patient_id WHERE d.no_scan_reason IS NOT NULL AND ${no('d.started_at')}) x ORDER BY em DESC LIMIT 100`, p);
  const soma = (k: 'administradas' | 'com_leitura' | 'com_motivo') => tot.reduce((s: number, t: any) => s + t[k], 0);
  const adm = soma('administradas'), com = soma('com_leitura');
  return { de: q.de, ate: q.ate, politica: await politica(db), administradas: adm, com_leitura: com, com_motivo: soma('com_motivo'), com_leitura_pct: adm ? Math.round((com / adm) * 1000) / 10 : null, por_tipo: tot,
    bloqueios_total: porCodigo.reduce((s: number, c: any) => s + c.total, 0), bloqueios: porCodigo.map((c: any) => ({ ...c, nome: BLOQUEIOS[c.codigo] ?? c.codigo })),
    barradas: barradas.map((x: any) => ({ ...x, nome: BLOQUEIOS[x.codigo] ?? x.codigo })), sem_leitura: sem };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
/** Uma etiqueta por dose ainda não checada do dia, de 90 × 38 mm. */
export async function etiquetas(db: Db, ctx: Ctx, q: z.infer<typeof etiquetasSchema>) {
  const data = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [j] } = await db.query(`SELECT ($1::date::timestamp AT TIME ZONE $2) AS ini, (($1::date + 1)::timestamp AT TIME ZONE $2) AS fim`, [data, ctx.timezone]);
  const { rows } = await db.query(
    `SELECT o.*, p.name AS paciente, p.medical_record, p.birth_date,
            (SELECT coalesce(array_agg(a.scheduled_at), '{}') FROM med_administrations a WHERE a.order_id = o.id AND a.scheduled_at >= $1 AND a.scheduled_at < $2) AS feitas
       FROM med_orders o JOIN patients p ON p.id = o.patient_id
      WHERE o.active AND o.first_at < $2 AND o.ends_at > $1 AND ($3::uuid IS NULL OR o.patient_id = $3) ORDER BY p.name, o.drug LIMIT 500`, [j.ini, j.fim, q.paciente_id ?? null]);
  const dh = (d: Date) => d.toLocaleString('pt-BR', { timeZone: ctx.timezone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const doses = rows.flatMap((o: any) => {
    const ini = new Date(o.first_at), feitas = new Set(o.feitas.map((f: Date) => new Date(f).getTime()));
    return horarios(ini, o.interval_hours, new Date(o.ends_at), new Date(j.ini), new Date(j.fim)).filter((h) => !feitas.has(h.getTime()))
      .map((h) => ({ o, h, codigo: `${o.code}-${Math.round((h.getTime() - ini.getTime()) / (o.interval_hours * 3_600_000)) + 1}` }));
  }).sort((a, b) => a.o.paciente.localeCompare(b.o.paciente) || a.h.getTime() - b.h.getTime());
  if (!doses.length) throw new AppError(404, 'SEM_DOSES', 'Nenhuma dose a administrar neste dia');
  if (doses.length > 600) throw new AppError(422, 'MUITAS_ETIQUETAS', `São ${doses.length} etiquetas: imprima por paciente`);
  await audit(db, ctx, { entity: 'med_order', entityId: ctx.tenantId, action: 'etiquetas', diff: { data, etiquetas: doses.length, paciente_id: q.paciente_id } });
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Etiquetas da medicação ${esc(data.split('-').reverse().join('/'))}</title>
<style>body{font-family:Arial,sans-serif;margin:10mm;color:#000}.dica{font-size:12px;color:#444}.ets{display:grid;grid-template-columns:repeat(2,90mm);gap:3mm}
.et{width:90mm;height:38mm;box-sizing:border-box;border:1px dashed #999;padding:2mm 3mm;overflow:hidden;break-inside:avoid;font-size:10px;line-height:1.25}
.et b{font-size:12px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.et .av{background:#000;color:#fff;font-weight:bold;padding:0 3px}.et svg{margin:1mm 0 .5mm -2mm}
@page{margin:8mm}@media print{body{margin:0}.dica{display:none}.et{border-color:transparent}}</style></head><body>
<p class="dica">${doses.length} etiqueta(s), uma por dose. Imprima com Ctrl+P em tamanho real (100%): reduzida, o leitor pode não ler.</p><div class="ets">${doses.map(({ o, h, codigo }) =>
    `<div class="et"><b>${esc(o.paciente)}</b>${esc(o.medical_record)}${o.birth_date ? ` · nasc. ${esc(String(o.birth_date).split('-').reverse().join('/'))}` : ''}<b>${esc(o.drug)} ${esc(o.dose)}</b>${esc(VIAS[o.route] ?? o.route)} · <strong>${esc(dh(h))}</strong>${o.high_alert ? ' <span class="av">ALTA VIGILÂNCIA</span>' : ''}${codigo39(codigo, 84, 10)}${esc(codigo)}</div>`).join('')}</div></body></html>`;
}
