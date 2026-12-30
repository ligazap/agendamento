/**
 * Descrição cirúrgica e implantes (ADR-706).
 *  - O cirurgião relata a cirurgia feita (o que foi feito, achados, técnica, intercorrências, perda sanguínea, peças, drenos e
 *    pós-operatório), a partir de um modelo do procedimento. A equipe e o conselho ficam congelados como estavam na emissão.
 *  - Texto congelado (hash e gatilho) e código de verificação, conferido em /verificar sem o conteúdo clínico. Uma descrição válida
 *    por cirurgia: para corrigir, cancela com motivo e emite outra, que já vem preenchida.
 *  - Cada implante leva lote ou série (e a validade, o fabricante e o registro na Anvisa). A busca de recolhimento acha os pacientes
 *    pelo lote, série, nome, fabricante ou registro. Enquanto a cirurgia fica sem descrição válida, os implantes da cancelada
 *    continuam na busca: ninguém some da lista durante a correção.
 *  - O sistema registra o que foi feito: implante vencido não é recusado, mas exige ciência e sai escrito no documento.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { ESTILO_IMPRESSO, MEDICOS, abreviar, codigoVerificacao, diaIso, formatarVerificacao, somaDias } from './atestados.js';
import { audit } from './audit.js';
import { hojeEm } from './dia.js';
import { saida } from './inventory.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const PAPEL: Record<string, string> = { cirurgiao: 'Cirurgião', auxiliar: 'Auxiliar', anestesista: 'Anestesista', instrumentador: 'Instrumentador', enfermeiro: 'Enfermeiro' };
const LADO: Record<string, string> = { direita: 'direita', esquerda: 'esquerda', bilateral: 'bilateral' };
const uuid = z.string().uuid(), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine((d) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d, 'data inválida');
const txt = (min: number, max: number) => z.string().trim().min(min).max(max);

export const implanteSchema = z.object({
  item_id: uuid.optional(), nome: txt(2, 200), fabricante: txt(2, 120).optional(), anvisa: z.string().transform((s) => s.replace(/\D/g, '')).pipe(z.string().length(11, 'o registro na Anvisa tem 11 números')).optional(),
  lote: txt(1, 60).optional(), serie: txt(1, 60).optional(), validade: dia.optional(), quantidade: z.number().int().min(1).max(99).default(1), local: txt(2, 120).optional(),
  vencido_ciente: z.boolean().default(false), baixar_estoque: z.boolean().default(false),
}).strict().refine((i) => i.lote || i.serie, { message: 'Informe o lote ou o número de série do implante', path: ['lote'] })
  .refine((i) => !i.serie || i.quantidade === 1, { message: 'Implante com número de série entra um por linha', path: ['quantidade'] })
  .refine((i) => !i.baixar_estoque || i.item_id, { message: 'Para dar baixa, escolha o item do estoque', path: ['item_id'] });
export const emitirSchema = z.object({
  cirurgiao_id: uuid, inicio: z.string().datetime({ offset: true }), fim: z.string().datetime({ offset: true }),
  diagnostico_pre: txt(3, 1000), diagnostico_pos: txt(3, 1000), realizado: txt(3, 1000), achados: txt(3, 4000).optional(), tecnica: txt(20, 8000),
  sem_intercorrencias: z.boolean(), intercorrencias: txt(3, 2000).optional(), perda_ml: z.number().int().min(0).max(30000).optional(), pecas: txt(3, 1000).optional(), drenos: txt(3, 1000).optional(), pos_operatorio: txt(3, 3000).optional(),
  implantes: z.array(implanteSchema).max(60).default([]), sem_implante: z.boolean().default(false),
}).strict().refine((b) => b.sem_intercorrencias !== !!b.intercorrencias, { message: 'Descreva as intercorrências ou marque que não houve', path: ['intercorrencias'] })
  .refine((b) => !(b.sem_implante && b.implantes.length), { message: 'Há implantes na lista: desmarque "sem implante"', path: ['sem_implante'] });
export const cancelarSchema = z.object({ motivo: txt(5, 300) }).strict();
export const painelSchema = z.object({ de: dia.optional(), ate: dia.optional(), situacao: z.enum(['pendente', 'emitida', 'todas']).default('todas') });
export const modeloSchema = z.object({ nome: txt(3, 120), procedimento_id: uuid.nullable().optional(), achados: txt(3, 4000).nullable().optional(), tecnica: txt(20, 8000), pos_operatorio: txt(3, 3000).nullable().optional() }).strict();
export const buscaSchema = z.object({ termo: z.string().trim().min(2, 'digite ao menos 2 letras ou números').max(60), de: dia.optional(), ate: dia.optional() });

// ---------------------------------------------------------------- leitura

const SQL = `SELECT s.id, s.map_status, s.laterality, s.anesthesia_type, s.opme_required, a.id AS appointment_id, a.protocol, a.start_at, a.end_at, a.started_at, a.finished_at, a.status AS ag_status, a.patient_id, a.professional_id, a.procedure_id, a.branch_id,
    p.name AS paciente, p.medical_record AS prontuario, p.birth_date AS nascimento, pr.name AS procedimento, r.name AS sala, pf.name AS profissional
  FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id LEFT JOIN professionals pf ON pf.id = a.professional_id`;
const FEITA = `(s.map_status IN ('em_sala', 'rpa', 'finalizado') OR a.status IN ('em_atendimento', 'realizado'))`;
const impView = (i: any) => ({ id: i.id as string, item_id: i.inventory_item_id as string | null, nome: i.name as string, fabricante: i.manufacturer as string | null, anvisa: i.anvisa as string | null, lote: i.lot as string | null, serie: i.serial as string | null,
  validade: i.expires_on ? diaIso(i.expires_on, 'UTC') : null, quantidade: i.quantity as number, local: i.site as string | null, vencido: i.expired_ack as boolean, baixou_estoque: i.stock_out as boolean });
const notaView = (d: any, im: any[]) => ({ id: d.id as string, codigo: d.code as string, situacao: (d.cancelled_at ? 'cancelada' : 'valida') as 'valida' | 'cancelada', cirurgia_id: d.surgery_id as string,
  cirurgiao: { id: d.surgeon_id as string, nome: d.surgeon_name as string, conselho: d.surgeon_council as string }, equipe: d.team as { papel: string; nome: string }[], inicio: d.started_at as Date, fim: d.ended_at as Date,
  diagnostico_pre: d.preop_diagnosis as string, diagnostico_pos: d.postop_diagnosis as string, realizado: d.performed as string, achados: d.findings as string | null, tecnica: d.technique as string, intercorrencias: d.complications as string | null,
  perda_ml: d.blood_loss_ml as number | null, pecas: d.specimens as string | null, drenos: d.drains as string | null, pos_operatorio: d.postop as string | null, texto: d.content as string, hash: d.content_sha256 as string,
  verificacao: formatarVerificacao(d.verification_code), emitida_por: d.issued_by as string, emitida_em: d.issued_at as Date, implantes: im.filter((i) => i.note_id === d.id).map(impView),
  cancelamento: d.cancelled_at ? { em: d.cancelled_at as Date, por: d.cancelled_by as string, motivo: d.cancel_reason as string } : null });
const cirView = (s: any) => ({ id: s.id as string, protocolo: s.protocol as string, inicio: s.start_at as Date, sala: s.sala as string, status_mapa: s.map_status as string, procedimento: s.procedimento as string, procedimento_id: s.procedure_id as string,
  lateralidade: s.laterality as string | null, opme: s.opme_required as boolean, profissional: s.profissional as string | null, paciente: { id: s.patient_id as string, nome: s.paciente as string, prontuario: s.prontuario as string } });

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const hoje = hojeEm(ctx.timezone), ate = q.ate ?? hoje, de = q.de ?? somaDias(ate, -30);
  if (de > ate) throw new AppError(400, 'VALIDACAO', 'A data inicial vem antes da final');
  const { rows } = await db.query(`SELECT x.*, n.id AS nota_id, n.code AS nota_codigo, n.issued_at AS nota_em, n.surgeon_name, (SELECT count(*)::int FROM surgical_implants i WHERE i.note_id = n.id) AS implantes,
      EXISTS (SELECT 1 FROM surgical_notes c WHERE c.surgery_id = x.id AND c.cancelled_at IS NOT NULL) AS tem_cancelada
      FROM (${SQL} WHERE s.map_status <> 'suspenso' AND a.status NOT IN ('cancelado', 'reagendado', 'faltou') AND ${FEITA} AND (a.start_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date) x
      LEFT JOIN surgical_notes n ON n.surgery_id = x.id AND n.cancelled_at IS NULL
     ORDER BY (n.id IS NOT NULL), x.start_at DESC LIMIT 300`, [de, ate, ctx.timezone]);
  const itens = rows.map((s: any) => ({ ...cirView(s), nota: s.nota_id ? { id: s.nota_id as string, codigo: s.nota_codigo as string, em: s.nota_em as Date, cirurgiao: s.surgeon_name as string, implantes: s.implantes as number } : null, tem_cancelada: s.tem_cancelada as boolean }));
  const pend = itens.filter((i) => !i.nota);
  return { de, ate, resumo: { cirurgias: itens.length, pendentes: pend.length, pendentes_24h: pend.filter((i) => Date.now() - new Date(i.inicio).getTime() > 864e5).length, implantes: itens.reduce((t, i) => t + (i.nota?.implantes ?? 0), 0) },
    itens: itens.filter((i) => q.situacao === 'todas' || (q.situacao === 'pendente') === !i.nota) };
}
async function cirurgia(db: Db, id: string, trava = false) {
  const { rows: [s] } = await db.query(`${SQL.replace('FROM surgeries', `, ${FEITA} AS feita FROM surgeries`)} WHERE s.id = $1 ${trava ? 'FOR UPDATE OF s' : ''}`, [id]);
  if (!s) throw notFound('Cirurgia');
  return s;
}
const equipeDe = async (db: Db, id: string) => (await db.query(`SELECT st.role, st.professional_id, pf.name FROM surgery_team st JOIN professionals pf ON pf.id = st.professional_id WHERE st.surgery_id = $1
  ORDER BY array_position(ARRAY['cirurgiao','auxiliar','anestesista','instrumentador','enfermeiro'], st.role), pf.name`, [id])).rows as { role: string; professional_id: string; name: string }[];
const comNotas = async (db: Db, id: string) => {
  const { rows: n } = await db.query(`SELECT * FROM surgical_notes WHERE surgery_id = $1 ORDER BY issued_at DESC, code DESC`, [id]);
  const { rows: im } = n.length ? await db.query(`SELECT * FROM surgical_implants WHERE surgery_id = $1 ORDER BY name, lot, serial`, [id]) : { rows: [] as any[] };
  return n.map((d: any) => notaView(d, im));
};
/** A cirurgia pronta para descrever: horários da sala, equipe, modelos do procedimento, itens de OPME com os lotes e as descrições anteriores. */
export async function ver(db: Db, id: string) {
  const s = await cirurgia(db, id), equipe = await equipeDe(db, id), notas = await comNotas(db, id);
  const { rows: [an] } = await db.query(`SELECT technique, started_at, ended_at FROM anesthesia_records WHERE surgery_id = $1`, [id]);
  const { rows: itens } = await db.query(`SELECT i.id, i.name AS nome, i.unit AS unidade, (SELECT x.saldo::float FROM inventory_saldo(i.id, $1) x) AS saldo, coalesce((SELECT json_agg(json_build_object('lote', l.lot, 'validade', l.expires_on) ORDER BY l.expires_on) FROM inventory_lots l
      WHERE l.inventory_item_id = i.id AND l.quantity > 0 AND l.lot IS NOT NULL AND l.branch_id = $1), '[]') AS lotes FROM inventory_items i WHERE i.category = 'opme' ORDER BY i.name LIMIT 300`, [s.branch_id]);
  return { ...cirView(s), feita: s.feita as boolean, equipe: equipe.map((e) => ({ papel: PAPEL[e.role] ?? e.role, nome: e.name })), cirurgiao_id: equipe.find((e) => e.role === 'cirurgiao')?.professional_id ?? s.professional_id as string | null,
    sala_inicio: (s.started_at ?? s.start_at) as Date, sala_fim: (s.finished_at ?? null) as Date | null, anestesia: (an?.technique ?? s.anesthesia_type ?? null) as string | null, itens_opme: itens, modelos: (await modelos(db)).modelos.filter((m) => !m.procedimento_id || m.procedimento_id === s.procedure_id),
    nota: notas.find((n) => n.situacao === 'valida') ?? null, anteriores: notas.filter((n) => n.situacao === 'cancelada') };
}

// ---------------------------------------------------------------- emitir e cancelar

const isoBR = (d: string) => d.split('-').reverse().join('/');
const quando = (d: Date | string, tz: string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
type Implante = z.infer<typeof implanteSchema>;
const linhaImplante = (i: Implante, vencido: boolean) => `${i.quantidade} × ${i.nome}${[i.fabricante, i.anvisa && `registro Anvisa ${i.anvisa}`, i.lote && `lote ${i.lote}`, i.serie && `série ${i.serie}`, i.validade && `validade ${isoBR(i.validade)}`, i.local && `em ${i.local}`].filter(Boolean).map((x) => `, ${x}`).join('')}${vencido ? ' (VENCIDO na data da cirurgia)' : ''}`;

export async function emitir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof emitirSchema>) {
  const s = await cirurgia(db, id, true), tz = ctx.timezone;
  if (s.map_status === 'suspenso' || ['cancelado', 'reagendado', 'faltou'].includes(s.ag_status)) throw new AppError(422, 'CIRURGIA_SUSPENSA', 'A cirurgia não foi feita: não há o que descrever');
  if (!s.feita) throw new AppError(422, 'CIRURGIA_NAO_INICIADA', 'A cirurgia ainda não começou: registre a entrada do paciente na sala antes');
  const ini = new Date(b.inicio), fim = new Date(b.fim);
  if (ini >= fim) throw new AppError(422, 'HORARIO_INVALIDO', 'O fim da cirurgia vem depois do início');
  if (fim.getTime() > Date.now() + 5 * 60_000) throw new AppError(422, 'HORARIO_FUTURO', 'O fim da cirurgia não pode estar no futuro');
  if (fim.getTime() - ini.getTime() > 24 * 3600_000 || Math.abs(ini.getTime() - new Date(s.start_at).getTime()) > 24 * 3600_000) throw new AppError(422, 'HORARIO_INVALIDO', 'Confira os horários: não batem com o dia da cirurgia');
  const { rows: [m] } = await db.query(`SELECT name, council, kind FROM professionals WHERE id = $1 AND active`, [b.cirurgiao_id]);
  if (!m || !MEDICOS.includes(m.kind)) throw new AppError(422, 'CIRURGIAO_INVALIDO', 'Informe um médico ativo como cirurgião');
  if (!m.council) throw new AppError(422, 'SEM_CONSELHO', `Cadastre o CRM de ${m.name} (Cadastro → Profissionais) antes de emitir a descrição`);
  if (s.opme_required && !b.implantes.length && !b.sem_implante) throw new AppError(422, 'IMPLANTE_ESPERADO', 'A cirurgia foi marcada com OPME: registre os implantes ou confirme que nenhum foi usado');
  const diaCir = diaIso(ini, tz), venceu = (i: Implante) => !!i.validade && i.validade < diaCir, vencido = b.implantes.find((i) => venceu(i) && !i.vencido_ciente);
  if (vencido) throw new AppError(422, 'IMPLANTE_VENCIDO', `${vencido.nome} estava vencido no dia da cirurgia (${isoBR(vencido.validade!)}). Confira a validade; se foi usado assim, confirme`);
  const series = b.implantes.filter((i) => i.serie).map((i) => `${i.nome}|${i.serie}`.toUpperCase());
  if (new Set(series).size !== series.length) throw new AppError(422, 'SERIE_REPETIDA', 'O mesmo número de série aparece duas vezes na lista');
  if (series.length) {
    const { rows: [outro] } = await db.query(`SELECT i.name, i.serial, p.medical_record FROM surgical_implants i JOIN surgical_notes n ON n.id = i.note_id AND n.cancelled_at IS NULL JOIN patients p ON p.id = i.patient_id
        WHERE i.surgery_id <> $1 AND upper(i.name || '|' || i.serial) = ANY($2) LIMIT 1`, [id, series]);
    if (outro) throw new AppError(422, 'SERIE_EM_OUTRO_PACIENTE', `${outro.name}, série ${outro.serial}, já está registrado em outra cirurgia (prontuário ${outro.medical_record}): confira a etiqueta`);
  }

  const equipe = (await equipeDe(db, id)).filter((e) => e.professional_id !== b.cirurgiao_id).map((e) => ({ papel: PAPEL[e.role] ?? e.role, nome: e.name }));
  const { rows: [an] } = await db.query(`SELECT technique FROM anesthesia_records WHERE surgery_id = $1`, [id]), anestesia = an?.technique ?? s.anesthesia_type;
  const p = (rotulo: string, v?: string | null) => (v ? `\n\n${rotulo}: ${v}` : '');
  const texto = `Descrição cirúrgica de ${s.paciente}, prontuário ${s.prontuario}. Cirurgia ${s.protocol}, sala ${s.sala}, de ${quando(ini, tz)} a ${quando(fim, tz)}.`
    + `\n\nCirurgião: ${m.name} (${m.council})${equipe.length ? `\nEquipe: ${equipe.map((e) => `${e.nome} (${e.papel.toLowerCase()})`).join('; ')}` : ''}`
    + p('Procedimento agendado', `${s.procedimento}${LADO[s.laterality] ? `, lateralidade ${LADO[s.laterality]}` : ''}`) + p('Anestesia', anestesia) + p('Diagnóstico pré-operatório', b.diagnostico_pre) + p('Diagnóstico pós-operatório', b.diagnostico_pos)
    + p('Procedimento realizado', b.realizado) + p('Achados', b.achados) + p('Técnica', b.tecnica) + p('Intercorrências', b.intercorrencias ?? 'não houve') + p('Perda sanguínea estimada', b.perda_ml === undefined ? null : `${b.perda_ml} ml`)
    + p('Peças enviadas', b.pecas) + p('Drenos e cateteres', b.drenos) + (b.implantes.length ? `\n\nImplantes:\n${b.implantes.map((i) => `- ${linhaImplante(i, venceu(i))}`).join('\n')}` : p('Implantes', 'nenhum')) + p('Pós-operatório', b.pos_operatorio);

  const ano = hojeEm(tz).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `cir_${ano}`]);
  const code = `CIR-${ano}-${String(n.value).padStart(6, '0')}`, hash = sha(JSON.stringify({ code, hospital: ctx.tenantName, cirurgiao: [m.name, m.council], prontuario: s.prontuario, texto }));
  let d: any;
  try {
    ({ rows: [d] } = await db.query(`INSERT INTO surgical_notes (tenant_id, code, surgery_id, patient_id, surgeon_id, surgeon_name, surgeon_council, team, started_at, ended_at, preop_diagnosis, postop_diagnosis, performed, findings, technique, complications,
        blood_loss_ml, specimens, drains, postop, content, content_sha256, verification_code, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
      [ctx.tenantId, code, id, s.patient_id, b.cirurgiao_id, m.name, m.council, JSON.stringify(equipe), ini, fim, b.diagnostico_pre, b.diagnostico_pos, b.realizado, b.achados ?? null, b.tecnica, b.intercorrencias ?? null,
       b.perda_ml ?? null, b.pecas ?? null, b.drenos ?? null, b.pos_operatorio ?? null, texto, hash, codigoVerificacao(), ator(ctx)]));
  } catch (e: any) {
    if (e?.code === '23505' && String(e.constraint).includes('uma_valida')) throw new AppError(409, 'JA_EMITIDA', 'Esta cirurgia já tem descrição: para corrigir, cancele a atual e emita outra');
    throw e;
  }
  // estoque: a descrição refeita só baixa o que passar do que as canceladas já baixaram
  const { rows: ja } = await db.query(`SELECT inventory_item_id AS item, max(q)::int AS q FROM (SELECT note_id, inventory_item_id, sum(quantity) AS q FROM surgical_implants WHERE surgery_id = $1 AND stock_out GROUP BY 1, 2) x GROUP BY 1`, [id]);
  const baixar = new Map<string, number>();
  for (const i of b.implantes) {
    if (i.item_id && !(await db.query(`SELECT 1 FROM inventory_items WHERE id = $1 AND category = 'opme'`, [i.item_id])).rowCount) throw new AppError(422, 'ITEM_INVALIDO', `${i.nome}: o item escolhido não é um OPME do estoque`);
    await db.query(`INSERT INTO surgical_implants (tenant_id, note_id, surgery_id, patient_id, inventory_item_id, name, manufacturer, anvisa, lot, serial, expires_on, quantity, site, expired_ack, stock_out) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [ctx.tenantId, d.id, id, s.patient_id, i.item_id ?? null, i.nome, i.fabricante ?? null, i.anvisa ?? null, i.lote ?? null, i.serie ?? null, i.validade ?? null, i.quantidade, i.local ?? null, venceu(i), i.baixar_estoque]);
    if (i.baixar_estoque) baixar.set(i.item_id!, (baixar.get(i.item_id!) ?? 0) + i.quantidade);
  }
  for (const [item, q] of baixar) { const falta = q - (ja.find((x: any) => x.item === item)?.q ?? 0); if (falta > 0) await saida(db, ctx, item, falta, `Implante na cirurgia ${s.protocol} (${code})`, s.branch_id); }
  await audit(db, ctx, { entity: 'surgical_note', entityId: d.id, action: 'emissao', diff: { codigo: code, protocolo: s.protocol, implantes: b.implantes.length, vencidos: b.implantes.filter(venceu).length, intercorrencias: !b.sem_intercorrencias } });
  return ver(db, id);
}
export async function cancelar(db: Db, ctx: Ctx, notaId: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [d] } = await db.query(`SELECT surgery_id, cancelled_at FROM surgical_notes WHERE id = $1 FOR UPDATE`, [notaId]);
  if (!d) throw notFound('Descrição cirúrgica');
  if (d.cancelled_at) throw new AppError(409, 'JA_CANCELADA', 'A descrição já foi cancelada');
  await db.query(`UPDATE surgical_notes SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [notaId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'surgical_note', entityId: notaId, action: 'cancelamento', oldStatus: 'valida', newStatus: 'cancelada', reason: b.motivo });
  return ver(db, d.surgery_id);
}

// ---------------------------------------------------------------- modelos

export async function modelos(db: Db) {
  const { rows } = await db.query(`SELECT m.id, m.name AS nome, m.procedure_id AS procedimento_id, pr.name AS procedimento, m.findings AS achados, m.technique AS tecnica, m.postop AS pos_operatorio, m.updated_by AS por, m.updated_at AS em
      FROM surgical_note_templates m LEFT JOIN procedures pr ON pr.id = m.procedure_id WHERE m.active ORDER BY (m.procedure_id IS NULL), lower(m.name)`);
  return { modelos: rows as { id: string; nome: string; procedimento_id: string | null; procedimento: string | null; achados: string | null; tecnica: string; pos_operatorio: string | null; por: string; em: Date }[] };
}
export async function salvarModelo(db: Db, ctx: Ctx, id: string | null, b: z.infer<typeof modeloSchema>) {
  if (b.procedimento_id && !(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND active AND appointment_type = 'cirurgia'`, [b.procedimento_id])).rowCount) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'Escolha um procedimento cirúrgico ativo');
  const v = [b.nome, b.procedimento_id ?? null, b.achados ?? null, b.tecnica, b.pos_operatorio ?? null, ator(ctx)];
  const { rows: [m] } = await (id ? db.query(`UPDATE surgical_note_templates SET name = $1, procedure_id = $2, findings = $3, technique = $4, postop = $5, updated_by = $6, updated_at = now() WHERE id = $7 AND active RETURNING id`, [...v, id])
    : db.query(`INSERT INTO surgical_note_templates (name, procedure_id, findings, technique, postop, updated_by, tenant_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [...v, ctx.tenantId]))
    .catch((e: any) => { if (e?.code === '23505') throw new AppError(409, 'MODELO_REPETIDO', 'Já existe um modelo com esse nome'); throw e; });
  if (!m) throw notFound('Modelo');
  await audit(db, ctx, { entity: 'surgical_note_template', entityId: m.id, action: id ? 'alteracao' : 'inclusao', diff: { nome: b.nome } });
  return modelos(db);
}
export async function retirarModelo(db: Db, ctx: Ctx, id: string) {
  const { rowCount } = await db.query(`UPDATE surgical_note_templates SET active = false, updated_by = $2, updated_at = now() WHERE id = $1 AND active`, [id, ator(ctx)]);
  if (!rowCount) throw notFound('Modelo');
  await audit(db, ctx, { entity: 'surgical_note_template', entityId: id, action: 'exclusao' });
  return modelos(db);
}

// ---------------------------------------------------------------- recolhimento

const VALE = `(n.cancelled_at IS NULL OR (NOT EXISTS (SELECT 1 FROM surgical_notes v WHERE v.surgery_id = i.surgery_id AND v.cancelled_at IS NULL)
  AND n.id = (SELECT u.id FROM surgical_notes u WHERE u.surgery_id = i.surgery_id ORDER BY u.issued_at DESC, u.code DESC LIMIT 1)))`;
export async function buscar(db: Db, ctx: Ctx, q: z.infer<typeof buscaSchema>) {
  if (q.de && q.ate && q.de > q.ate) throw new AppError(400, 'VALIDACAO', 'A data inicial vem antes da final');
  const { rows } = await db.query(`SELECT i.*, n.code, n.started_at, n.surgeon_name, n.cancelled_at, p.name AS paciente, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, a.protocol
      FROM surgical_implants i JOIN surgical_notes n ON n.id = i.note_id JOIN patients p ON p.id = i.patient_id JOIN surgeries s ON s.id = i.surgery_id JOIN appointments a ON a.id = s.appointment_id
     WHERE ${VALE} AND ($2::date IS NULL OR (n.started_at AT TIME ZONE $4)::date >= $2::date) AND ($3::date IS NULL OR (n.started_at AT TIME ZONE $4)::date <= $3::date)
       AND (position(upper($1) IN upper(coalesce(i.lot, ''))) > 0 OR position(upper($1) IN upper(coalesce(i.serial, ''))) > 0 OR position(upper($1) IN upper(i.name)) > 0 OR position(upper($1) IN upper(coalesce(i.manufacturer, ''))) > 0
            OR (length(regexp_replace($1, '\\D', '', 'g')) >= 5 AND position(regexp_replace($1, '\\D', '', 'g') IN coalesce(i.anvisa, '')) > 0))
     ORDER BY (upper(i.lot) = upper($1) OR upper(i.serial) = upper($1)) DESC NULLS LAST, n.started_at DESC, p.name LIMIT 1001`, [q.termo, q.de ?? null, q.ate ?? null, ctx.timezone]);
  const itens = rows.slice(0, 1000).map((i: any) => ({ ...impView(i), exato: [i.lot, i.serial].some((x) => x && x.toUpperCase() === q.termo.toUpperCase()), paciente: { id: i.patient_id as string, nome: i.paciente as string, prontuario: i.prontuario as string, telefone: i.telefone as string | null },
    cirurgia: { id: i.surgery_id as string, protocolo: i.protocol as string, em: i.started_at as Date, cirurgiao: i.surgeon_name as string, descricao: i.code as string, em_correcao: !!i.cancelled_at } }));
  await audit(db, ctx, { entity: 'surgical_implant', entityId: '-', action: 'busca_recolhimento', diff: { termo: q.termo, encontrados: itens.length } });
  return { termo: q.termo, pacientes: new Set(itens.map((i) => i.paciente.id)).size, incompleta: rows.length > 1000, itens };
}
/** Planilha dos encontrados. A célula que começa com =, +, - ou @ ganha um apóstrofo: o Excel não a executa. */
export async function buscarCsv(db: Db, ctx: Ctx, q: z.infer<typeof buscaSchema>) {
  const r = await buscar(db, ctx, q), c = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const cab = ['Paciente', 'Prontuário', 'Telefone', 'Implante', 'Fabricante', 'Registro Anvisa', 'Lote', 'Série', 'Validade', 'Quantidade', 'Local', 'Data da cirurgia', 'Cirurgião', 'Protocolo', 'Descrição'];
  return `\ufeff${[cab, ...r.itens.map((i) => [i.paciente.nome, i.paciente.prontuario, i.paciente.telefone, i.nome, i.fabricante, i.anvisa, i.lote, i.serie, i.validade && isoBR(i.validade), i.quantidade, i.local, quando(i.cirurgia.em, ctx.timezone), i.cirurgia.cirurgiao, i.cirurgia.protocolo, i.cirurgia.descricao])].map((l) => l.map(c).join(';')).join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- impressão e conferência

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export async function imprimir(db: Db, ctx: Ctx, notaId: string, url: string) {
  const { rows: [d] } = await db.query(`SELECT * FROM surgical_notes WHERE id = $1`, [notaId]);
  if (!d) throw notFound('Descrição cirúrgica');
  const n = notaView(d, []);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Descrição cirúrgica ${esc(n.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}.muted{color:#5f6b76}.card{border:1px solid #f3b2b2;background:#fdecec;border-radius:12px;padding:10px 14px;margin:10px 0}${ESTILO_IMPRESSO}.texto{white-space:pre-line;overflow-wrap:anywhere}</style></head>
<body><div class="doc">${n.cancelamento ? `<div class="card erro">Descrição CANCELADA em ${esc(quando(n.cancelamento.em, ctx.timezone))}: ${esc(n.cancelamento.motivo)}</div>` : ''}<p class="muted">${esc(ctx.tenantName)}</p><h1>Descrição cirúrgica</h1>
<p class="texto">${esc(n.texto)}</p><p>${esc(quando(n.emitida_em, ctx.timezone))}.</p><div class="assinatura"><div class="linha-ass"></div>${esc(n.cirurgiao.nome)}<br>${esc(n.cirurgiao.conselho)}<div class="muted">assinatura e carimbo</div></div>
<p class="muted small">Descrição ${esc(n.codigo)} · código de verificação <b>${esc(n.verificacao)}</b> · confira em ${esc(`${url}/${n.verificacao}`)}</p></div><p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P). Hash do conteúdo: ${esc(n.hash)}</p></body></html>`;
}
export async function localizar(db: Db, codigo: string) {
  const c = codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(c)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM surgical_note_lookup($1)`, [c]);
  return (r ?? null) as { surgical_note_id: string; tenant_id: string } | null;
}
/** Quem recebe confere que a descrição existe, a data e o cirurgião; sem o procedimento, os implantes nem o texto. */
export async function conferencia(db: Db, id: string, tenantId: string) {
  const { rows: [d] } = await db.query(`SELECT n.*, p.name AS paciente, t.name AS hospital, t.timezone FROM surgical_notes n JOIN patients p ON p.id = n.patient_id JOIN tenants t ON t.id = $2 WHERE n.id = $1`, [id, tenantId]);
  if (!d) throw notFound('Descrição cirúrgica');
  return { hospital: d.hospital as string, tz: d.timezone as string, codigo: d.code as string, cancelada_em: d.cancelled_at as Date | null, operado_em: d.started_at as Date, paciente: abreviar(d.paciente), cirurgiao: { nome: d.surgeon_name as string, conselho: d.surgeon_council as string },
    emitida_em: d.issued_at as Date, hash: d.content_sha256 as string };
}
