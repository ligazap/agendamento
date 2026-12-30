/**
 * Manipulação de quimioterapia na farmácia oncológica (ADR-126).
 *  - Ordem de manipulação por droga da prescrição validada: o farmacêutico registra a dose da bolsa (igual à prescrita,
 *    tolerância de 1%), o lote e a validade do medicamento (não vencido), o diluente e os volumes, a estabilidade (horas)
 *    e o armazenamento. A validade da bolsa = preparo + estabilidade.
 *  - Dupla checagem: outro farmacêutico confere paciente, droga, dose, diluente, volume, rótulo e integridade e libera.
 *  - Etiqueta da bolsa só da liberada. Descarte com motivo (a droga volta a "a preparar").
 *  - Enfermagem: com manipulação registrada para a droga, só administra a liberada e dentro da validade; o lote da
 *    administração é o código da manipulação.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { exigirLoteLivre } from './recolhimentoLote.js';
import { codigo39 } from '../lib/codigo39.js';
import { ESTILO_IMPRESSO } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const virgula = (n: number) => String(n).replace('.', ',');
export const DILUENTES = { sf09: 'SF 0,9%', sg5: 'SG 5%', ad: 'Água destilada', nenhum: 'Sem diluição' } as const;
export const CONFERENCIA = ['paciente', 'droga', 'dose', 'diluente', 'volume', 'rotulo', 'integridade'] as const;
const CONFERENCIA_TXT: Record<string, string> = { paciente: 'paciente', droga: 'droga', dose: 'dose', diluente: 'diluente', volume: 'volume final', rotulo: 'rótulo', integridade: 'integridade da bolsa' };

export const preparoSchema = z.object({
  item_id: z.string().uuid(),
  preparador_id: z.string().uuid(),
  dose_mg: z.number().positive().max(100000),
  lote: z.string().trim().min(2).max(40),
  validade_lote: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  diluente: z.enum(Object.keys(DILUENTES) as [keyof typeof DILUENTES]),
  volume_diluente_ml: z.number().min(0).max(3000),
  volume_final_ml: z.number().positive().max(3000),
  estabilidade_h: z.number().int().min(1).max(168),
  armazenamento: z.enum(['ambiente', 'refrigerado']),
  fotoprotecao: z.boolean().default(false),
  observacao: z.string().trim().max(500).optional(),
}).strict();
export const liberacaoSchema = z.object({
  conferente_id: z.string().uuid(),
  checagem: z.object(Object.fromEntries(CONFERENCIA.map((c) => [c, z.boolean()])) as Record<(typeof CONFERENCIA)[number], z.ZodBoolean>).strict(),
}).strict();
export const descarteSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const devolucaoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const painelSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `manipulacao_qt_${ano}`]);
  return `MQT-${ano}-${String(c.value).padStart(6, '0')}`;
}
async function farmaceutico(db: Db, id: string, papel: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, kind, active FROM professionals WHERE id = $1`, [id]);
  if (!p?.active || p.kind !== 'farmaceutico') throw new AppError(422, 'FARMACEUTICO_INVALIDO', `${papel} precisa ser um farmacêutico ativo`);
  return p;
}

const M_SQL = `SELECT m.*, p.name AS paciente, p.medical_record, p.birth_date, a.protocol AS atendimento, a.start_at, q.code AS prescricao,
    i.route, i.infusion, i.dose_unit, pp.name AS preparador, pc.name AS conferente
  FROM chemo_compoundings m JOIN patients p ON p.id = m.patient_id JOIN appointments a ON a.id = m.appointment_id
  JOIN chemo_prescriptions q ON q.id = m.prescription_id JOIN chemo_prescription_items i ON i.id = m.prescription_item_id
  JOIN professionals pp ON pp.id = m.preparer_id LEFT JOIN professionals pc ON pc.id = m.checker_id`;
const view = (m: any) => {
  const vencida = m.status !== 'descartada' && new Date(m.expires_at) < new Date();
  return {
    id: m.id as string, codigo: m.code as string, situacao: vencida ? 'vencida' : (m.status as string),
    paciente: { nome: m.paciente as string, prontuario: m.medical_record as string, nascimento: m.birth_date as string | null },
    atendimento: m.atendimento as string, prescricao: m.prescricao as string, item_id: m.prescription_item_id as string,
    droga: m.drug as string, dose_mg: Number(m.dose_mg), unidade: m.dose_unit === 'UI/m2' ? 'UI' : 'mg', via: m.route as string, infusao: m.infusion as string | null,
    lote: m.drug_batch as string, validade_lote: m.drug_expiry as string,
    diluente: m.diluent as string, diluente_nome: DILUENTES[m.diluent as keyof typeof DILUENTES], volume_diluente_ml: Number(m.diluent_ml), volume_final_ml: Number(m.final_volume_ml),
    concentracao_mg_ml: Math.round((Number(m.dose_mg) / Number(m.final_volume_ml)) * 1000) / 1000,
    estabilidade_h: m.stability_hours as number, armazenamento: m.storage as string, fotoprotecao: m.light_protection as boolean, observacao: m.notes as string | null,
    preparo: { por: m.preparador as string, registrado_por: m.prepared_by as string, em: m.prepared_at as Date }, validade: m.expires_at as Date,
    liberacao: m.checked_at ? { conferente: m.conferente as string, por: m.checked_by as string, em: m.checked_at as Date } : null,
    devolucao: m.returned_at ? { em: m.returned_at as Date, por: m.returned_by as string, motivo: m.return_reason as string } : null,
    descarte: m.discarded_at ? { em: m.discarded_at as Date, por: m.discarded_by as string, motivo: m.discard_reason as string } : null,
  };
};
export type Manipulacao = ReturnType<typeof view>;

export async function ver(db: Db, _ctx: Ctx, id: string) {
  const { rows: [m] } = await db.query(`${M_SQL} WHERE m.id = $1`, [id]);
  if (!m) throw notFound('Manipulação');
  return view(m);
}

export async function preparar(db: Db, ctx: Ctx, b: z.infer<typeof preparoSchema>) {
  const { rows: [i] } = await db.query(
    `SELECT i.*, q.status AS presc_status, q.code AS presc_code, q.appointment_id, q.patient_id, a.status AS appt_status
       FROM chemo_prescription_items i JOIN chemo_prescriptions q ON q.id = i.prescription_id JOIN appointments a ON a.id = q.appointment_id
      WHERE i.id = $1 FOR UPDATE OF i`, [b.item_id]);
  if (!i) throw notFound('Droga da prescrição');
  if (i.presc_status !== 'validada') throw new AppError(422, 'PRESCRICAO_NAO_VALIDADA', `A prescrição ${i.presc_code} está ${i.presc_status}: só a validada vai para a manipulação`);
  if (['cancelado', 'faltou', 'concluido'].includes(i.appt_status)) throw new AppError(422, 'ATENDIMENTO_INVALIDO', `O atendimento está ${i.appt_status}`);
  const prep = await farmaceutico(db, b.preparador_id, 'Quem manipula');
  const prescrita = Number(i.final_mg);
  if (Math.abs(b.dose_mg - prescrita) > Math.max(0.01, prescrita * 0.01))
    throw new AppError(422, 'DOSE_DIVERGENTE', `A bolsa teria ${virgula(b.dose_mg)} e a prescrição validada ${virgula(prescrita)}: confira o cálculo`, { informada: b.dose_mg, prescrita });
  await exigirLoteLivre(db, b.lote, i.drug);   // ADR-724
  if (b.validade_lote < hojeDe(ctx)) throw new AppError(422, 'LOTE_VENCIDO', `O lote ${b.lote} venceu em ${b.validade_lote.split('-').reverse().join('/')}`);
  if (b.diluente === 'nenhum' ? b.volume_diluente_ml !== 0 : b.volume_diluente_ml <= 0 || b.volume_final_ml < b.volume_diluente_ml)
    throw new AppError(422, 'VOLUME_INVALIDO', b.diluente === 'nenhum' ? 'Sem diluição, o volume do diluente é 0' : 'Informe o volume do diluente; o volume final não é menor que ele');
  const { rows: [ja] } = await db.query(`SELECT code, status FROM chemo_compoundings WHERE prescription_item_id = $1 AND status <> 'descartada'`, [i.id]);
  if (ja) throw new AppError(409, 'JA_MANIPULADA', `${i.drug} já tem a manipulação ${ja.code} (${ja.status}): descarte-a para preparar outra`);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO chemo_compoundings (tenant_id, code, prescription_item_id, prescription_id, appointment_id, patient_id, drug, dose_mg, drug_batch, drug_expiry,
       diluent, diluent_ml, final_volume_ml, stability_hours, storage, light_protection, notes, preparer_id, prepared_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19, now() + make_interval(hours => $14)) RETURNING id`,
    [ctx.tenantId, cod, i.id, i.prescription_id, i.appointment_id, i.patient_id, i.drug, b.dose_mg, b.lote, b.validade_lote, b.diluente, b.volume_diluente_ml,
     b.volume_final_ml, b.estabilidade_h, b.armazenamento, b.fotoprotecao, b.observacao ?? null, prep.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_compounding', entityId: r.id, action: 'preparo', newStatus: 'preparada',
    diff: { codigo: cod, prescricao: i.presc_code, droga: i.drug, dose_mg: b.dose_mg, lote: b.lote, farmaceutico: prep.name } });
  return ver(db, ctx, r.id);
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberacaoSchema>) {
  const { rows: [m] } = await db.query(`SELECT status, preparer_id, expires_at, code FROM chemo_compoundings WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Manipulação');
  if (m.status !== 'preparada') throw new AppError(409, 'SITUACAO_INVALIDA', `A manipulação está ${m.status}`);
  if (new Date(m.expires_at) < new Date()) throw new AppError(422, 'MANIPULACAO_VENCIDA', 'A estabilidade da bolsa passou: descarte e prepare outra');
  const faltando = CONFERENCIA.filter((c) => !b.checagem[c]);
  if (faltando.length) throw new AppError(422, 'CONFERENCIA_INCOMPLETA', `Dupla checagem incompleta: ${faltando.map((c) => CONFERENCIA_TXT[c]).join(', ')}`, { faltando });
  if (b.conferente_id === m.preparer_id) throw new AppError(422, 'MESMO_RESPONSAVEL', 'A dupla checagem é feita por outro farmacêutico');
  const conf = await farmaceutico(db, b.conferente_id, 'Quem confere');
  await db.query(`UPDATE chemo_compoundings SET status = 'liberada', checker_id = $2, checked_by = $3, checked_at = now(), checklist = $4 WHERE id = $1`,
    [id, conf.id, ator(ctx), JSON.stringify(b.checagem)]);
  await audit(db, ctx, { entity: 'chemo_compounding', entityId: id, action: 'liberacao', oldStatus: 'preparada', newStatus: 'liberada', diff: { codigo: m.code, conferente: conf.name } });
  return ver(db, ctx, id);
}

export async function descartar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof descarteSchema>) {
  const { rows: [m] } = await db.query(`SELECT status, prescription_item_id FROM chemo_compoundings WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Manipulação');
  if (m.status === 'descartada') throw new AppError(409, 'SITUACAO_INVALIDA', 'A manipulação já foi descartada');
  const { rows: [adm] } = await db.query(`SELECT 1 FROM drug_administrations WHERE prescription_item_id = $1 AND status <> 'interrompida'`, [m.prescription_item_id]);
  if (adm) throw new AppError(409, 'JA_ADMINISTRADA', 'A bolsa já foi para a poltrona: não pode ser descartada aqui');
  await db.query(`UPDATE chemo_compoundings SET status = 'descartada', discarded_at = now(), discarded_by = $2, discard_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'chemo_compounding', entityId: id, action: 'descarte', oldStatus: m.status, newStatus: 'descartada', reason: b.motivo });
  return ver(db, ctx, id);
}

/** Devolução da bolsa liberada que não foi administrada (atendimento cancelado/faltou, dose suspensa): volta à farmácia (ADR-665). */
export async function devolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolucaoSchema>) {
  const { rows: [m] } = await db.query(`SELECT status, prescription_item_id, code FROM chemo_compoundings WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Manipulação');
  if (m.status !== 'liberada') throw new AppError(409, 'SITUACAO_INVALIDA', `A bolsa está ${m.status}: só a liberada volta para a farmácia`);
  const { rows: [adm] } = await db.query(`SELECT 1 FROM drug_administrations WHERE prescription_item_id = $1 AND status <> 'interrompida'`, [m.prescription_item_id]);
  if (adm) throw new AppError(409, 'JA_ADMINISTRADA', 'A bolsa já foi para a poltrona: não dá para devolver');
  await db.query(`UPDATE chemo_compoundings SET status = 'devolvida', returned_at = now(), returned_by = $2, return_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'chemo_compounding', entityId: id, action: 'devolucao', oldStatus: 'liberada', newStatus: 'devolvida', reason: b.motivo });
  return ver(db, ctx, id);
}

/** Reaproveitamento da bolsa devolvida, se ainda dentro da estabilidade: volta a liberada para o mesmo item (ADR-665). */
export async function reaproveitar(db: Db, ctx: Ctx, id: string) {
  const { rows: [m] } = await db.query(`SELECT status, expires_at, code FROM chemo_compoundings WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw notFound('Manipulação');
  if (m.status !== 'devolvida') throw new AppError(409, 'SITUACAO_INVALIDA', `A bolsa está ${m.status}: só a devolvida pode ser reaproveitada`);
  if (new Date(m.expires_at) < new Date()) throw new AppError(422, 'MANIPULACAO_VENCIDA', `A bolsa ${m.code} passou da estabilidade: descarte-a`);
  await db.query(`UPDATE chemo_compoundings SET status = 'liberada', returned_at = NULL, returned_by = NULL, return_reason = NULL WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'chemo_compounding', entityId: id, action: 'reaproveitamento', oldStatus: 'devolvida', newStatus: 'liberada', diff: { codigo: m.code } });
  return ver(db, ctx, id);
}

/** Painel do dia: cada droga das prescrições validadas dos atendimentos do dia, com a situação da manipulação. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const dia = q.data ?? hojeDe(ctx);
  const { rows } = await db.query(
    `SELECT i.id AS item_id, i.drug, i.final_mg, i.dose_unit, i.route, q.code AS prescricao, a.protocol AS atendimento, a.start_at, p.name AS paciente, p.medical_record,
            m.id AS m_id, m.code AS m_code, m.status AS m_status, m.expires_at, (d.id IS NOT NULL) AS administrada
       FROM chemo_prescription_items i JOIN chemo_prescriptions q ON q.id = i.prescription_id JOIN appointments a ON a.id = q.appointment_id
       JOIN patients p ON p.id = q.patient_id
       LEFT JOIN chemo_compoundings m ON m.prescription_item_id = i.id AND m.status <> 'descartada'
       LEFT JOIN drug_administrations d ON d.prescription_item_id = i.id AND d.status <> 'interrompida'
      WHERE q.status = 'validada' AND (a.start_at AT TIME ZONE $2)::date = $1 AND a.status NOT IN ('cancelado', 'faltou')
      ORDER BY a.start_at, a.protocol, i.position`, [dia, ctx.timezone]);
  const agora = new Date();
  const itens = rows.map((r: any) => {
    const situacao = r.administrada ? 'administrada' : !r.m_id ? 'a_preparar' : new Date(r.expires_at) < agora ? 'vencida' : (r.m_status as string);
    return { item_id: r.item_id as string, atendimento: r.atendimento as string, inicio: r.start_at as Date, prescricao: r.prescricao as string,
      paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, droga: r.drug as string, dose_mg: Number(r.final_mg),
      unidade: r.dose_unit === 'UI/m2' ? 'UI' : 'mg', via: r.route as string, situacao,
      manipulacao: r.m_id ? { id: r.m_id as string, codigo: r.m_code as string, validade: r.expires_at as Date } : null };
  });
  const { rows: [d] } = await db.query(
    `SELECT count(*)::int AS n FROM chemo_compoundings m JOIN appointments a ON a.id = m.appointment_id
      WHERE m.status = 'descartada' AND (a.start_at AT TIME ZONE $2)::date = $1`, [dia, ctx.timezone]);
  const cont: Record<string, number> = { a_preparar: 0, preparada: 0, liberada: 0, devolvida: 0, vencida: 0, administrada: 0 };
  for (const x of itens) cont[x.situacao]++;
  return { data: dia, contagem: { ...cont, descartadas: d.n }, itens };
}

/** Para a enfermagem: a manipulação ativa da droga (para conferir a liberação, a validade e o lote). */
export async function exigirParaAdministrar(db: Db, itemId: string, lote: string | undefined) {
  const { rows: [m] } = await db.query(`SELECT m.code, m.status, m.expires_at, m.drug_batch, i.drug FROM chemo_prescription_items i LEFT JOIN chemo_compoundings m ON m.prescription_item_id = i.id AND m.status <> 'descartada' WHERE i.id = $1`, [itemId]);
  if (m) await exigirLoteLivre(db, m.code ? m.drug_batch : lote, m.drug);   // ADR-724
  if (!m?.code) return lote;
  if (m.status !== 'liberada') throw new AppError(422, 'MANIPULACAO_NAO_LIBERADA', `A bolsa ${m.code} ainda não passou pela dupla checagem da farmácia`);
  if (new Date(m.expires_at) < new Date()) throw new AppError(422, 'MANIPULACAO_VENCIDA', `A bolsa ${m.code} passou da estabilidade: devolva à farmácia`);
  if (lote && lote.toUpperCase() !== m.code) throw new AppError(422, 'LOTE_DIVERGENTE', `O rótulo lido (${lote}) não é a bolsa liberada ${m.code} para esta droga`);
  return m.code as string;
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
/** Etiqueta da bolsa (só a liberada). */
export function etiqueta(m: Manipulacao, hospital: string, tz: string) {
  if (m.situacao !== 'liberada') throw new AppError(422, 'ETIQUETA_INDISPONIVEL', `A manipulação está ${m.situacao}: a etiqueta é só da bolsa liberada`);
  const dh = (d: Date) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
  const nasc = m.paciente.nascimento ? String(m.paciente.nascimento).split('-').reverse().join('/') : '-';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Etiqueta ${esc(m.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:16px;color:#111}.et{border:2px solid #111;border-radius:8px;padding:10px 14px;max-width:420px}
.et h1{font-size:18px;margin:0 0 4px}.et .dose{font-size:22px;font-weight:700}.et p{margin:3px 0;font-size:13px}.alerta{border:1px solid #b00;color:#b00;padding:2px 6px;display:inline-block;font-weight:700;font-size:12px}${ESTILO_IMPRESSO}</style></head>
<body><div class="et"><p>${esc(hospital)} · farmácia oncológica</p><h1>${esc(m.paciente.nome)}</h1><p>Prontuário ${esc(m.paciente.prontuario)} · nascimento ${esc(nasc)} · ${esc(m.atendimento)}</p>
<p class="dose">${esc(m.droga)} ${esc(virgula(m.dose_mg))} ${esc(m.unidade)}</p>
<p>${esc(m.diluente_nome)}${m.diluente !== 'nenhum' ? ` ${esc(virgula(m.volume_diluente_ml))} mL` : ''} · volume final ${esc(virgula(m.volume_final_ml))} mL · ${esc(virgula(m.concentracao_mg_ml))} ${esc(m.unidade)}/mL</p>
<p>Via ${esc(m.via)}${m.infusao ? ` · ${esc(m.infusao)}` : ''}</p>
<p>Preparo ${esc(dh(m.preparo.em))} (${esc(m.preparo.por)}) · conferido por ${esc(m.liberacao?.conferente)}</p>
<p><b>Validade: ${esc(dh(m.validade))}</b> · ${m.armazenamento === 'refrigerado' ? 'conservar entre 2 e 8 °C' : 'temperatura ambiente'}</p>
<p>${m.fotoprotecao ? '<span class="alerta">PROTEGER DA LUZ</span> ' : ''}<span class="alerta">QUIMIOTERÁPICO · RISCO</span></p>
<p>Lote do medicamento ${esc(m.lote)} · bolsa <b>${esc(m.codigo)}</b> · prescrição ${esc(m.prescricao)}</p>${codigo39(m.codigo, 84, 11)}</div>
<p class="naoimprime" style="font-size:12px;color:#555">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
