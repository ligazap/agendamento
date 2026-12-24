/**
 * Necrotério, elevadores e intérpretes (ADR-491 a ADR-500).
 *  - Necrotério: entrada só com óbito registrado, pulseiras conferidas e testemunha (outra pessoa); gaveta e paciente
 *    únicos entre os guardados; liberação à funerária (declaração de óbito, funerária, documento do responsável) ou ao
 *    IML/SVO (guia ou ofício); tempo de permanência.
 *  - Elevadores: cadastro (admin), manutenção preventiva mensal e inspeção anual; ocorrência para o elevador (pessoa
 *    presa é urgente); resolver a última ocorrência devolve à operação; o admin interdita e só libera com manutenção ok
 *    registrada depois da interdição.
 *  - Intérpretes: pedido de Libras ou idioma por paciente, horário e modalidade; confirmação com o intérprete;
 *    consentimento e alta só com intérprete profissional ou da equipe (nunca familiar nem voluntário); registro.
 *  - Resumo e contador.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
async function hojeDe(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS hoje`, [ctx.timezone]);
  return r.hoje as string;
}
async function codigo(db: Db, ctx: Ctx, prefixo: string) {
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_codigo`]);
  return `${prefixo}-${String(k.value).padStart(6, '0')}`;
}

// ------------------------------------------------------------------ necrotério (ADR-491 a ADR-493)
export const ALERTA_HORAS_CORPO = 24;
export const entradaCorpoSchema = z.object({ paciente_id: z.string().uuid(), gaveta: texto(1, 20), pulseiras_conferidas: z.boolean(),
  testemunha: texto(3, 120), pertences: texto(3, 300).optional() }).strict();
export async function receberCorpo(db: Db, ctx: Ctx, b: z.infer<typeof entradaCorpoSchema>) {
  if (!b.pulseiras_conferidas) throw new AppError(400, 'IDENTIFICACAO_OBRIGATORIA', 'Confira as duas pulseiras de identificação (nome e prontuário) antes de guardar');
  if (b.testemunha.toLowerCase() === String(ctx.actorName).toLowerCase()) throw new AppError(400, 'TESTEMUNHA_PROPRIA', 'A conferência é feita por duas pessoas: a testemunha é outra');
  const { rows: [p] } = await db.query(`SELECT name FROM patients_data WHERE id = $1`, [b.paciente_id]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows: [o] } = await db.query(`SELECT id FROM patient_deaths WHERE patient_id = $1 AND revoked_at IS NULL`, [b.paciente_id]);
  if (!o) throw new AppError(409, 'OBITO_NAO_REGISTRADO', 'Registre o óbito do paciente antes de encaminhar ao necrotério');
  const { rows: [ja] } = await db.query(`SELECT code FROM morgue_entries WHERE patient_id = $1 AND status = 'guardado'`, [b.paciente_id]);
  if (ja) throw new AppError(409, 'CORPO_JA_GUARDADO', `Já está no necrotério (${ja.code})`);
  const { rows: [g] } = await db.query(`SELECT code FROM morgue_entries WHERE lower(slot) = lower($1) AND status = 'guardado'`, [b.gaveta]);
  if (g) throw new AppError(409, 'GAVETA_OCUPADA', `A gaveta ${b.gaveta} está ocupada (${g.code})`);
  const code = await codigo(db, ctx, 'NC');
  const { rows: [r] } = await db.query(
    `INSERT INTO morgue_entries (tenant_id, code, patient_id, death_id, slot, tags_checked, received_by, witness, belongings_note)
     VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, code, b.paciente_id, o.id, b.gaveta, nome(ctx), b.testemunha, b.pertences ?? null]);
  await audit(db, ctx, { entity: 'morgue_entry', entityId: r.id, action: 'receber_corpo', diff: { codigo: code, gaveta: b.gaveta } });
  return { id: r.id as string, codigo: code };
}
export const liberarCorpoSchema = z.object({
  destino: z.enum(['funeraria', 'iml', 'svo']), conferido_nome_prontuario: z.boolean(),
  responsavel: texto(3, 120), relacao: z.enum(['conjuge', 'filho', 'pai_mae', 'irmao', 'outro_familiar', 'responsavel_legal', 'agente_funerario', 'agente_publico']),
  doc_final: z.string().regex(/^[0-9A-Za-z]{4}$/, '4 últimos caracteres do documento').optional(),
  funeraria: texto(3, 120).optional(), declaracao_obito: z.string().regex(/^\d{6,12}$/, 'número da declaração de óbito').optional(), guia: texto(3, 40).optional(),
}).strict();
export async function liberarCorpo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarCorpoSchema>) {
  if (!b.conferido_nome_prontuario) throw new AppError(400, 'IDENTIFICACAO_OBRIGATORIA', 'Confira nome e prontuário da pulseira com o documento antes de liberar');
  if (b.destino === 'funeraria' && (!b.declaracao_obito || !b.funeraria || !b.doc_final)) throw new AppError(400, 'DOCUMENTOS_OBRIGATORIOS', 'Para a funerária: número da declaração de óbito, funerária e documento de quem retira');
  if (b.destino !== 'funeraria' && !b.guia) throw new AppError(400, 'GUIA_OBRIGATORIA', 'Para o IML ou o SVO: número da guia ou do ofício');
  const { rows: [r] } = await db.query(
    `UPDATE morgue_entries SET status = 'liberado', destination = $2, released_to = $3, released_relation = $4, released_doc = $5, funeral_home = $6,
            death_cert = $7, official_guide = $8, released_by = $9, released_at = now()
      WHERE id = $1 AND status = 'guardado' RETURNING code, round(extract(epoch FROM now() - entered_at) / 3600.0, 1)::float AS horas`,
    [id, b.destino, b.responsavel, b.relacao, b.doc_final ?? null, b.destino === 'funeraria' ? b.funeraria : null,
      b.destino === 'funeraria' ? b.declaracao_obito : null, b.destino === 'funeraria' ? null : b.guia, nome(ctx)]);
  if (!r) throw new AppError(409, 'CORPO_JA_LIBERADO', 'Registro não encontrado ou já liberado');
  await audit(db, ctx, { entity: 'morgue_entry', entityId: id, action: 'liberar_corpo', diff: { destino: b.destino, relacao: b.relacao, horas: r.horas } });
  return { ok: true, horas: r.horas as number };
}
export async function necroterio(db: Db) {
  const { rows: guardados } = await db.query(
    `SELECT m.id, m.code AS codigo, p.name AS paciente, p.medical_record AS prontuario, m.slot AS gaveta, m.witness AS testemunha, m.received_by AS recebido_por,
            m.belongings_note AS pertences, m.entered_at AS entrada, d.death_date::text AS data_obito,
            round(extract(epoch FROM now() - m.entered_at) / 3600.0, 1)::float AS horas, now() - m.entered_at > make_interval(hours => $1) AS demorado
       FROM morgue_entries m JOIN patients_data p ON p.id = m.patient_id JOIN patient_deaths d ON d.id = m.death_id
      WHERE m.status = 'guardado' ORDER BY m.entered_at`, [ALERTA_HORAS_CORPO]);
  const { rows: liberados } = await db.query(
    `SELECT m.code AS codigo, p.name AS paciente, m.destination AS destino, m.funeral_home AS funeraria, m.released_to AS responsavel, m.released_at AS em
       FROM morgue_entries m JOIN patients_data p ON p.id = m.patient_id WHERE m.status = 'liberado' AND m.released_at > now() - interval '7 days'
      ORDER BY m.released_at DESC LIMIT 20`);
  return { guardados, liberados };
}

// ------------------------------------------------------------------ elevadores (ADR-494 a ADR-496)
export const PRAZO_PREVENTIVA = 30;
export const PRAZO_INSPECAO = 365;
export const elevadorSchema = z.object({ codigo: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9-]{2,12}$/, 'código de 2 a 12 letras, números ou hífen')),
  local: texto(2, 80), tipo: z.enum(['social', 'maca', 'carga']) }).strict();
export async function cadastrarElevador(db: Db, ctx: Ctx, b: z.infer<typeof elevadorSchema>) {
  const { rows: [ja] } = await db.query(`SELECT 1 FROM elevators WHERE code = $1`, [b.codigo]);
  if (ja) throw new AppError(409, 'ELEVADOR_EXISTENTE', `Já existe o elevador ${b.codigo}`);
  const { rows: [r] } = await db.query(`INSERT INTO elevators (tenant_id, code, location, kind, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.codigo, b.local, b.tipo, nome(ctx)]);
  await audit(db, ctx, { entity: 'elevator', entityId: r.id, action: 'cadastrar_elevador', diff: b });
  return { id: r.id as string };
}
async function elevador(db: Db, id: string) {
  const { rows: [e] } = await db.query(`SELECT * FROM elevators WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw new AppError(404, 'ELEVADOR_NAO_ENCONTRADO', 'Elevador não encontrado');
  return e;
}
export const manutencaoSchema = z.object({ tipo: z.enum(['preventiva', 'corretiva', 'inspecao_anual']), data: data, empresa_id: z.string().uuid().optional(),
  tecnico: texto(3, 120), ok: z.boolean(), obs: texto(5, 300).optional() }).strict();
export async function registrarManutencao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof manutencaoSchema>) {
  const e = await elevador(db, id);
  const hoje = await hojeDe(db, ctx);
  if (b.data > hoje) throw new AppError(400, 'DATA_FUTURA', 'A manutenção é registrada depois de feita');
  if (!b.ok && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Descreva a pendência encontrada');
  if (b.empresa_id) {
    const { rows: [c] } = await db.query(`SELECT 1 FROM contractor_companies WHERE id = $1 AND active`, [b.empresa_id]);
    if (!c) throw new AppError(404, 'EMPRESA_NAO_ENCONTRADA', 'Empresa ativa não encontrada');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO elevator_maintenance (tenant_id, elevator_id, kind, done_on, company_id, technician, ok, note, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, id, b.tipo, b.data, b.empresa_id ?? null, b.tecnico, b.ok, b.obs ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'elevator', entityId: id, action: 'registrar_manutencao', diff: { tipo: b.tipo, data: b.data, ok: b.ok } });
  return { id: r.id as string, situacao: e.status as string };
}
export const ocorrenciaSchema = z.object({ tipo: z.enum(['pessoa_presa', 'parado', 'falha_porta', 'desnivelamento', 'ruido', 'outro']), obs: texto(3, 300).optional() }).strict();
const PARAM = ['pessoa_presa', 'parado', 'falha_porta', 'desnivelamento'];
export async function abrirOcorrencia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ocorrenciaSchema>) {
  const e = await elevador(db, id);
  if (b.tipo === 'outro' && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Descreva a ocorrência');
  const { rows: [r] } = await db.query(`INSERT INTO elevator_incidents (tenant_id, elevator_id, kind, note, opened_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, id, b.tipo, b.obs ?? null, nome(ctx)]);
  let situacao = e.status as string;
  if (PARAM.includes(b.tipo) && e.status === 'operando') {
    situacao = 'parado';
    await db.query(`UPDATE elevators SET status = 'parado', status_note = NULL, status_at = now() WHERE id = $1`, [id]);
  }
  await audit(db, ctx, { entity: 'elevator', entityId: id, action: 'abrir_ocorrencia', diff: { tipo: b.tipo } });
  return { id: r.id as string, situacao, urgente: b.tipo === 'pessoa_presa' };
}
export const resolverSchema = z.object({ solucao: texto(5, 300) }).strict();
export async function resolverOcorrencia(db: Db, ctx: Ctx, ocorrenciaId: string, b: z.infer<typeof resolverSchema>) {
  const { rows: [o] } = await db.query(
    `UPDATE elevator_incidents SET resolved_by = $2, resolved_at = now(), resolution = $3 WHERE id = $1 AND resolved_at IS NULL
     RETURNING elevator_id, round(extract(epoch FROM now() - opened_at) / 60.0)::int AS minutos`, [ocorrenciaId, nome(ctx), b.solucao]);
  if (!o) throw new AppError(409, 'OCORRENCIA_FECHADA', 'Ocorrência não encontrada ou já resolvida');
  const e = await elevador(db, o.elevator_id);
  const { rows: [abertas] } = await db.query(`SELECT count(*)::int AS n FROM elevator_incidents WHERE elevator_id = $1 AND resolved_at IS NULL AND kind = ANY($2)`, [e.id, PARAM]);
  let situacao = e.status as string;
  if (e.status === 'parado' && abertas.n === 0) {
    situacao = 'operando';
    await db.query(`UPDATE elevators SET status = 'operando', status_note = NULL, status_at = now() WHERE id = $1`, [e.id]);
  }
  await audit(db, ctx, { entity: 'elevator', entityId: e.id, action: 'resolver_ocorrencia', diff: { minutos: o.minutos } });
  return { ok: true, situacao, minutos: o.minutos as number };
}
export const interdicaoSchema = z.object({ acao: z.enum(['interditar', 'liberar']), motivo: texto(5, 300) }).strict();
export async function interditar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof interdicaoSchema>) {
  const e = await elevador(db, id);
  if (b.acao === 'interditar') {
    if (e.status === 'interditado') throw new AppError(409, 'JA_INTERDITADO', 'O elevador já está interditado');
    await db.query(`UPDATE elevators SET status = 'interditado', status_note = $2, status_at = now() WHERE id = $1`, [id, b.motivo]);
  } else {
    if (e.status !== 'interditado') throw new AppError(409, 'NAO_INTERDITADO', 'O elevador não está interditado');
    const { rows: [m] } = await db.query(`SELECT 1 FROM elevator_maintenance WHERE elevator_id = $1 AND ok AND recorded_at > $2 AND kind IN ('corretiva','preventiva','inspecao_anual')`, [id, e.status_at]);
    if (!m) throw new AppError(409, 'MANUTENCAO_PENDENTE', 'Registre a manutenção sem pendência feita depois da interdição antes de liberar');
    const { rows: [abertas] } = await db.query(`SELECT count(*)::int AS n FROM elevator_incidents WHERE elevator_id = $1 AND resolved_at IS NULL AND kind = ANY($2)`, [id, PARAM]);
    await db.query(`UPDATE elevators SET status = $2, status_note = NULL, status_at = now() WHERE id = $1`, [id, abertas.n ? 'parado' : 'operando']);
  }
  await audit(db, ctx, { entity: 'elevator', entityId: id, action: b.acao === 'interditar' ? 'interditar_elevador' : 'liberar_elevador', reason: b.motivo });
  return { ok: true };
}
export async function elevadores(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows } = await db.query(
    `SELECT e.id, e.code AS codigo, e.location AS local, e.kind AS tipo, e.status AS situacao, e.status_note AS obs, e.status_at AS desde,
            (SELECT max(done_on)::text FROM elevator_maintenance m WHERE m.elevator_id = e.id AND m.kind = 'preventiva') AS ultima_preventiva,
            (SELECT max(done_on)::text FROM elevator_maintenance m WHERE m.elevator_id = e.id AND m.kind = 'inspecao_anual') AS ultima_inspecao,
            coalesce((SELECT json_agg(json_build_object('id', i.id, 'tipo', i.kind, 'obs', i.note, 'em', i.opened_at, 'por', i.opened_by) ORDER BY i.opened_at)
               FROM elevator_incidents i WHERE i.elevator_id = e.id AND i.resolved_at IS NULL), '[]') AS ocorrencias
       FROM elevators e ORDER BY e.code`);
  const dias = (d: string | null) => (d ? Math.round((Date.parse(hoje) - Date.parse(d)) / 86400000) : null);
  return {
    elevadores: rows.map((e) => {
      const dp = dias(e.ultima_preventiva); const di = dias(e.ultima_inspecao);
      return { ...e, preventiva_vencida: dp === null || dp > PRAZO_PREVENTIVA, inspecao_vencida: di === null || di > PRAZO_INSPECAO,
        pessoa_presa: e.ocorrencias.some((o: any) => o.tipo === 'pessoa_presa') };
    }),
  };
}
export async function historicoElevador(db: Db, id: string) {
  await elevador(db, id);
  const { rows: manutencoes } = await db.query(
    `SELECT m.kind AS tipo, m.done_on::text AS data, c.name AS empresa, m.technician AS tecnico, m.ok, m.note AS obs
       FROM elevator_maintenance m LEFT JOIN contractor_companies c ON c.id = m.company_id WHERE m.elevator_id = $1 ORDER BY m.done_on DESC, m.recorded_at DESC LIMIT 30`, [id]);
  const { rows: ocorrencias } = await db.query(
    `SELECT kind AS tipo, note AS obs, opened_at AS em, resolved_at AS resolvida_em, resolution AS solucao FROM elevator_incidents WHERE elevator_id = $1 ORDER BY opened_at DESC LIMIT 30`, [id]);
  return { manutencoes, ocorrencias };
}

// ------------------------------------------------------------------ intérpretes (ADR-497 a ADR-499)
export const IDIOMAS = ['libras', 'ingles', 'espanhol', 'frances', 'italiano', 'arabe', 'chines', 'guarani', 'outro'] as const;
export const interpreteSchema = z.object({ paciente_id: z.string().uuid(), idioma: z.enum(IDIOMAS), idioma_outro: texto(3, 40).optional(),
  modalidade: z.enum(['presencial', 'video', 'telefone']), contexto: z.enum(['consulta', 'exame', 'internacao', 'consentimento', 'alta', 'outro']),
  quando: z.string().datetime({ offset: true }), local: texto(2, 80) }).strict();
export async function pedirInterprete(db: Db, ctx: Ctx, b: z.infer<typeof interpreteSchema>) {
  if ((b.idioma === 'outro') !== !!b.idioma_outro) throw new AppError(400, 'IDIOMA_OUTRO', b.idioma === 'outro' ? 'Informe qual idioma' : 'Escolha "outro" para informar o idioma');
  if (Date.parse(b.quando) < Date.now() - 15 * 60_000) throw new AppError(400, 'DATA_NO_PASSADO', 'O horário já passou');
  if (Date.parse(b.quando) > Date.now() + 90 * 86400_000) throw new AppError(400, 'DATA_DISTANTE', 'Peça o intérprete com até 90 dias de antecedência');
  const { rows: [p] } = await db.query(`SELECT name FROM patients_data WHERE id = $1`, [b.paciente_id]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows: [ja] } = await db.query(
    `SELECT code FROM interpreter_requests WHERE patient_id = $1 AND status IN ('aberto','confirmado') AND abs(extract(epoch FROM scheduled_for - $2::timestamptz)) < 3600`, [b.paciente_id, b.quando]);
  if (ja) throw new AppError(409, 'PEDIDO_EXISTENTE', `Já há um pedido para este paciente neste horário (${ja.code})`);
  const code = await codigo(db, ctx, 'IT');
  const { rows: [r] } = await db.query(
    `INSERT INTO interpreter_requests (tenant_id, code, patient_id, language, language_other, modality, context, scheduled_for, location, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, code, b.paciente_id, b.idioma, b.idioma_outro ?? null, b.modalidade, b.contexto, b.quando, b.local, nome(ctx)]);
  await audit(db, ctx, { entity: 'interpreter_request', entityId: r.id, action: 'pedir_interprete', diff: { codigo: code, idioma: b.idioma, contexto: b.contexto } });
  return { id: r.id as string, codigo: code };
}
export const confirmarSchema = z.object({ interprete: texto(3, 120), tipo: z.enum(['profissional', 'equipe_bilingue', 'voluntario', 'familiar']) }).strict();
export async function confirmarInterprete(db: Db, ctx: Ctx, id: string, b: z.infer<typeof confirmarSchema>) {
  const { rows: [q] } = await db.query(`SELECT status, context FROM interpreter_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw new AppError(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado');
  if (!['aberto', 'confirmado'].includes(q.status)) throw new AppError(409, 'PEDIDO_FECHADO', 'O pedido já foi fechado');
  if (['consentimento', 'alta'].includes(q.context) && !['profissional', 'equipe_bilingue'].includes(b.tipo))
    throw new AppError(409, 'INTERPRETE_INADEQUADO', 'Consentimento e alta exigem intérprete profissional ou da equipe: familiar e voluntário não servem');
  await db.query(`UPDATE interpreter_requests SET status = 'confirmado', interpreter = $2, interpreter_kind = $3, confirmed_by = $4 WHERE id = $1`, [id, b.interprete, b.tipo, nome(ctx)]);
  await audit(db, ctx, { entity: 'interpreter_request', entityId: id, action: 'confirmar_interprete', diff: { tipo: b.tipo } });
  return { ok: true };
}
export const fecharInterpreteSchema = z.object({ acao: z.enum(['realizado', 'nao_realizado', 'cancelar']), minutos: z.number().int().min(5).max(480).optional(), obs: texto(3, 300).optional() }).strict();
export async function fecharInterprete(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fecharInterpreteSchema>) {
  const { rows: [q] } = await db.query(`SELECT status FROM interpreter_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!q) throw new AppError(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado');
  if (!['aberto', 'confirmado'].includes(q.status)) throw new AppError(409, 'PEDIDO_FECHADO', 'O pedido já foi fechado');
  if (b.acao === 'realizado') {
    if (q.status !== 'confirmado') throw new AppError(409, 'SEM_INTERPRETE', 'Confirme o intérprete antes de registrar o atendimento');
    if (!b.minutos) throw new AppError(400, 'MINUTOS_OBRIGATORIOS', 'Informe a duração em minutos');
  } else if (!b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Informe o motivo');
  const status = { realizado: 'realizado', nao_realizado: 'nao_realizado', cancelar: 'cancelado' }[b.acao];
  await db.query(`UPDATE interpreter_requests SET status = $2, minutes = $3, closing_note = $4, closed_by = $5, closed_at = now() WHERE id = $1`,
    [id, status, b.acao === 'realizado' ? b.minutos : null, b.obs ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'interpreter_request', entityId: id, action: `interprete_${status}`, diff: { minutos: b.minutos ?? null } });
  return { ok: true };
}
export async function interpretes(db: Db) {
  const { rows: pendentes } = await db.query(
    `SELECT r.id, r.code AS codigo, p.name AS paciente, r.language AS idioma, r.language_other AS idioma_outro, r.modality AS modalidade, r.context AS contexto,
            r.scheduled_for AS quando, r.location AS local, r.status AS situacao, r.interpreter AS interprete, r.interpreter_kind AS tipo,
            r.status = 'aberto' AND r.scheduled_for < now() + interval '2 hours' AS sem_interprete_proximo
       FROM interpreter_requests r JOIN patients_data p ON p.id = r.patient_id WHERE r.status IN ('aberto','confirmado') ORDER BY r.scheduled_for`);
  const { rows: [ind] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'realizado')::int AS realizados_30d, coalesce(sum(minutes), 0)::int AS minutos_30d,
            count(*) FILTER (WHERE status = 'nao_realizado')::int AS nao_realizados_30d,
            (SELECT coalesce(json_object_agg(language, n), '{}') FROM (SELECT language, count(*)::int AS n FROM interpreter_requests
               WHERE created_at > now() - interval '30 days' GROUP BY language) g) AS por_idioma
       FROM interpreter_requests WHERE created_at > now() - interval '30 days'`);
  return { pendentes, indicadores: ind };
}

// ------------------------------------------------------------------ resumo e contador (ADR-500)
export async function resumo(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM morgue_entries WHERE status = 'guardado') AS corpos_guardados,
            (SELECT count(*)::int FROM morgue_entries WHERE status = 'guardado' AND entered_at < now() - make_interval(hours => $3)) AS corpos_demorados,
            (SELECT count(*)::int FROM elevators WHERE status = 'operando') AS elevadores_operando,
            (SELECT count(*)::int FROM elevators WHERE status = 'parado') AS elevadores_parados,
            (SELECT count(*)::int FROM elevators WHERE status = 'interditado') AS elevadores_interditados,
            (SELECT count(*)::int FROM elevator_incidents WHERE resolved_at IS NULL AND kind = 'pessoa_presa') AS pessoas_presas,
            (SELECT count(*)::int FROM elevators e WHERE NOT EXISTS (SELECT 1 FROM elevator_maintenance m WHERE m.elevator_id = e.id AND m.kind = 'preventiva' AND m.done_on >= $1::date - $2::int)) AS preventivas_vencidas,
            (SELECT count(*)::int FROM interpreter_requests WHERE status IN ('aberto','confirmado') AND (scheduled_for AT TIME ZONE $4)::date = $1::date) AS interpretes_hoje,
            (SELECT count(*)::int FROM interpreter_requests WHERE status = 'aberto' AND scheduled_for < now() + interval '2 hours') AS interpretes_sem_confirmacao`,
    [hoje, PRAZO_PREVENTIVA, ALERTA_HORAS_CORPO, ctx.timezone]);
  return { ...r, atencao: r.pessoas_presas + r.elevadores_parados + r.corpos_demorados + r.interpretes_sem_confirmacao };
}
