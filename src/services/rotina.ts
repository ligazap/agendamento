/**
 * Rotina do setor (ADR-400 a ADR-409).
 *  - Checklists de abertura e fechamento: o admin monta (setor, momento, itens); a equipe executa no dia, item a item,
 *    e o item "não conforme" exige observação.
 *  - Livro de ocorrências administrativas: a equipe registra; o admin encerra com a providência.
 *  - Achados e perdidos: registro, entrega a quem retirou ou descarte (admin).
 *  - Chaves: catálogo (admin) e retirada/devolução com o nome de quem está com a chave; uma retirada aberta por chave.
 *  - Resumo do dia para a tela e o contador do menu.
 * Texto livre: a tela pede para não colocar dado clínico.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const HORAS_CHAVE = 12;   // chave fora há mais que isso = atrasada
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);

// ------------------------------------------------------------------ checklists (ADR-400, ADR-401)
export const checklistSchema = z.object({
  setor: texto(2, 80), nome: texto(3, 120), momento: z.enum(['abertura', 'fechamento', 'outro']),
  itens: z.array(texto(2, 160)).min(1).max(40),
}).strict();
export const checklistPatchSchema = z.object({ nome: texto(3, 120).optional(), itens: z.array(texto(2, 160)).min(1).max(40).optional(), ativo: z.boolean().optional() })
  .strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function criarChecklist(db: Db, ctx: Ctx, b: z.infer<typeof checklistSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO sector_checklists (tenant_id, sector, name, moment, items, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.setor, b.nome, b.momento, JSON.stringify(b.itens), nome(ctx)]);
  await audit(db, ctx, { entity: 'sector_checklist', entityId: r.id, action: 'criar_checklist', diff: { setor: b.setor, momento: b.momento, itens: b.itens.length } });
  return { id: r.id as string };
}

export async function editarChecklist(db: Db, ctx: Ctx, id: string, b: z.infer<typeof checklistPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE sector_checklists SET name = COALESCE($2, name), items = COALESCE($3::jsonb, items), active = COALESCE($4, active), updated_by = $5, updated_at = now()
      WHERE id = $1 RETURNING id`, [id, b.nome ?? null, b.itens ? JSON.stringify(b.itens) : null, b.ativo ?? null, nome(ctx)]);
  if (!r) throw new AppError(404, 'CHECKLIST_NAO_ENCONTRADO', 'Checklist não encontrado');
  await audit(db, ctx, { entity: 'sector_checklist', entityId: id, action: 'editar_checklist', diff: { ...b, itens: b.itens?.length } });
  return { ok: true };
}

export async function checklists(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT c.id, c.sector, c.name, c.moment, c.items, c.active,
            (SELECT json_build_object('por', r.done_by, 'em', r.done_at, 'falhas', r.failures) FROM checklist_runs r
              WHERE r.checklist_id = c.id AND r.local_date = (now() AT TIME ZONE $1)::date ORDER BY r.done_at DESC LIMIT 1) AS hoje
       FROM sector_checklists c WHERE c.active OR $2
      ORDER BY c.sector, array_position(ARRAY['abertura','fechamento','outro'], c.moment), c.name`, [ctx.timezone, ctx.role === 'admin']);
  return { checklists: rows.map((r) => ({ id: r.id, setor: r.sector, nome: r.name, momento: r.moment, itens: r.items as string[], ativo: r.active, hoje: r.hoje })) };
}

export const execucaoSchema = z.object({
  resultados: z.array(z.object({ ok: z.boolean(), obs: z.string().trim().max(300).optional() }).strict()).min(1).max(40),
}).strict();
export async function executarChecklist(db: Db, ctx: Ctx, id: string, b: z.infer<typeof execucaoSchema>) {
  const { rows: [c] } = await db.query(`SELECT items, active FROM sector_checklists WHERE id = $1`, [id]);
  if (!c) throw new AppError(404, 'CHECKLIST_NAO_ENCONTRADO', 'Checklist não encontrado');
  if (!c.active) throw new AppError(409, 'CHECKLIST_INATIVO', 'Este checklist foi desativado');
  const itens = c.items as string[];
  if (b.resultados.length !== itens.length) throw new AppError(400, 'ITENS_DIVERGENTES', `O checklist tem ${itens.length} itens; responda todos`);
  const semObs = b.resultados.findIndex((x) => !x.ok && (x.obs ?? '').length < 3);
  if (semObs >= 0) throw new AppError(400, 'OBSERVACAO_OBRIGATORIA', `Descreva o problema do item "${itens[semObs]}"`);
  const resultados = itens.map((t, i) => ({ item: t, ok: b.resultados[i].ok, ...(b.resultados[i].obs ? { obs: b.resultados[i].obs } : {}) }));
  const falhas = resultados.filter((x) => !x.ok).length;
  const { rows: [r] } = await db.query(
    `INSERT INTO checklist_runs (tenant_id, checklist_id, local_date, results, failures, done_by)
     VALUES ($1,$2,(now() AT TIME ZONE $3)::date,$4,$5,$6) RETURNING id, done_at`,
    [ctx.tenantId, id, ctx.timezone, JSON.stringify(resultados), falhas, nome(ctx)]);
  await audit(db, ctx, { entity: 'checklist_run', entityId: r.id, action: 'executar_checklist', diff: { checklist: id, falhas } });
  return { id: r.id as string, falhas, em: r.done_at as Date };
}

export async function execucoes(db: Db, id: string, dias: number) {
  const { rows } = await db.query(
    `SELECT id, local_date AS dia, results AS resultados, failures AS falhas, done_by AS por, done_at AS em FROM checklist_runs
      WHERE checklist_id = $1 AND done_at > now() - make_interval(days => $2) ORDER BY done_at DESC LIMIT 100`, [id, dias]);
  return { execucoes: rows };
}

// ------------------------------------------------------------------ ocorrências (ADR-402, ADR-403)
export const ocorrenciaSchema = z.object({
  setor: texto(2, 80), categoria: z.enum(['equipamento', 'estrutura', 'seguranca', 'atendimento', 'outro']),
  gravidade: z.enum(['baixa', 'media', 'alta']), descricao: texto(10, 2000),
}).strict();
export async function registrarOcorrencia(db: Db, ctx: Ctx, b: z.infer<typeof ocorrenciaSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO occurrence_log (tenant_id, sector, category, severity, description, reported_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, reported_at`,
    [ctx.tenantId, b.setor, b.categoria, b.gravidade, b.descricao, nome(ctx)]);
  await audit(db, ctx, { entity: 'occurrence', entityId: r.id, action: 'registrar_ocorrencia', diff: { setor: b.setor, categoria: b.categoria, gravidade: b.gravidade } });
  return { id: r.id as string };
}
export const listaOcorrenciasSchema = z.object({ situacao: z.enum(['abertas', 'encerradas', 'todas']).default('abertas') });
export async function ocorrencias(db: Db, q: z.infer<typeof listaOcorrenciasSchema>) {
  const { rows } = await db.query(
    `SELECT id, sector AS setor, category AS categoria, severity AS gravidade, description AS descricao, reported_by AS por, reported_at AS em,
            status AS situacao, closed_by, closed_at, closing_note
       FROM occurrence_log
      WHERE ($1 = 'todas' OR ($1 = 'abertas' AND status = 'aberta') OR ($1 = 'encerradas' AND status = 'encerrada' AND closed_at > now() - interval '60 days'))
      ORDER BY status, array_position(ARRAY['alta','media','baixa'], severity), reported_at DESC LIMIT 200`, [q.situacao]);
  return { ocorrencias: rows.map(({ closed_by, closed_at, closing_note, ...o }) => ({ ...o, encerramento: closed_at ? { por: closed_by, em: closed_at, providencia: closing_note } : null })) };
}
export const encerrarOcorrenciaSchema = z.object({ providencia: texto(5, 1000) }).strict();
export async function encerrarOcorrencia(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarOcorrenciaSchema>) {
  const { rows: [o] } = await db.query(`SELECT status FROM occurrence_log WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw new AppError(404, 'OCORRENCIA_NAO_ENCONTRADA', 'Ocorrência não encontrada');
  if (o.status !== 'aberta') throw new AppError(409, 'OCORRENCIA_ENCERRADA', 'A ocorrência já foi encerrada');
  await db.query(`UPDATE occurrence_log SET status = 'encerrada', closed_by = $2, closed_at = now(), closing_note = $3 WHERE id = $1`, [id, nome(ctx), b.providencia]);
  await audit(db, ctx, { entity: 'occurrence', entityId: id, action: 'encerrar_ocorrencia', oldStatus: 'aberta', newStatus: 'encerrada' });
  return { ok: true };
}

// ------------------------------------------------------------------ achados e perdidos (ADR-404, ADR-405)
export const achadoSchema = z.object({ descricao: texto(3, 300), local: texto(2, 120) }).strict();
export async function registrarAchado(db: Db, ctx: Ctx, b: z.infer<typeof achadoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO lost_found (tenant_id, description, place, registered_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.descricao, b.local, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found', entityId: r.id, action: 'registrar_achado' });
  return { id: r.id as string };
}
export const listaAchadosSchema = z.object({ situacao: z.enum(['guardados', 'todos']).default('guardados') });
export async function achados(db: Db, q: z.infer<typeof listaAchadosSchema>) {
  const { rows } = await db.query(
    `SELECT id, description AS descricao, place AS local, found_at AS em, registered_by AS por, status AS situacao, handed_to AS entregue_a,
            closed_by AS baixa_por, closed_at AS baixa_em, closing_note AS nota, (now() - found_at) > interval '90 days' AS antigo
       FROM lost_found WHERE status = 'guardado' OR ($1 AND found_at > now() - interval '180 days')
      ORDER BY status = 'guardado' DESC, found_at DESC LIMIT 300`, [q.situacao === 'todos']);
  return { achados: rows };
}
async function achadoGuardado(db: Db, id: string) {
  const { rows: [a] } = await db.query(`SELECT status FROM lost_found WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw new AppError(404, 'ACHADO_NAO_ENCONTRADO', 'Item não encontrado');
  if (a.status !== 'guardado') throw new AppError(409, 'ACHADO_BAIXADO', `O item já foi ${a.status}`);
}
export const entregaSchema = z.object({ entregue_a: texto(3, 120), nota: z.string().trim().max(300).optional() }).strict();
export async function entregarAchado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof entregaSchema>) {
  await achadoGuardado(db, id);
  await db.query(`UPDATE lost_found SET status = 'devolvido', handed_to = $2, closing_note = $3, closed_by = $4, closed_at = now() WHERE id = $1`,
    [id, b.entregue_a, b.nota || null, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found', entityId: id, action: 'devolver_achado', oldStatus: 'guardado', newStatus: 'devolvido' });
  return { ok: true };
}
export const descarteSchema = z.object({ motivo: texto(5, 300) }).strict();
export async function descartarAchado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof descarteSchema>) {
  await achadoGuardado(db, id);
  await db.query(`UPDATE lost_found SET status = 'descartado', closing_note = $2, closed_by = $3, closed_at = now() WHERE id = $1`, [id, b.motivo, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found', entityId: id, action: 'descartar_achado', oldStatus: 'guardado', newStatus: 'descartado', reason: b.motivo });
  return { ok: true };
}

// ------------------------------------------------------------------ chaves (ADR-406, ADR-407; restritas, prazo e extravio: ADR-503 a 505)
export const chaveSchema = z.object({ chave: texto(2, 80), setor: texto(2, 80), restrita: z.boolean().default(false) }).strict();
export async function criarChave(db: Db, ctx: Ctx, b: z.infer<typeof chaveSchema>) {
  const { rows: [r] } = await db.query(`INSERT INTO key_catalog (tenant_id, label, sector, restricted, updated_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.chave, b.setor, b.restrita, nome(ctx)]);
  await audit(db, ctx, { entity: 'key', entityId: r.id, action: 'criar_chave', diff: b });
  return { id: r.id as string };
}
/** Prazo da retirada: o informado (até 24 h) ou, nas retiradas antigas, o limite padrão de 12 h. */
const PRAZO_SQL = `coalesce(l.due_at, l.taken_at + make_interval(hours => $1))`;
export async function chaves(db: Db) {
  const { rows } = await db.query(
    `SELECT k.id, k.label AS chave, k.sector AS setor, k.restricted AS restrita, k.status AS situacao, k.status_note AS obs,
            coalesce((SELECT json_agg(h.person ORDER BY h.person) FROM key_holders h WHERE h.key_id = k.id AND h.active), '[]') AS autorizados,
            l.holder AS com, l.taken_at AS desde, l.taken_reg_by AS registrado_por, ${PRAZO_SQL} AS ate, (${PRAZO_SQL} < now()) AS atrasada
       FROM key_catalog k LEFT JOIN key_loans l ON l.key_id = k.id AND l.returned_at IS NULL
      WHERE k.active ORDER BY k.sector, k.label`, [HORAS_CHAVE]);
  return { horas_limite: HORAS_CHAVE, chaves: rows.map((r) => ({ id: r.id, chave: r.chave, setor: r.setor, restrita: r.restrita, situacao: r.situacao, obs: r.obs,
    autorizados: r.autorizados, retirada: r.com ? { com: r.com, desde: r.desde, ate: r.ate, registrado_por: r.registrado_por, atrasada: r.atrasada } : null })) };
}
async function chaveAtiva(db: Db, id: string) {
  const { rows: [k] } = await db.query(`SELECT active, restricted, status, label FROM key_catalog WHERE id = $1 FOR UPDATE`, [id]);
  if (!k || !k.active) throw new AppError(404, 'CHAVE_NAO_ENCONTRADA', 'Chave não encontrada');
  return k as { restricted: boolean; status: string; label: string };
}
export const retiradaSchema = z.object({ com: texto(3, 120), doc_final: z.string().regex(/^[0-9A-Za-z]{4}$/, '4 últimos caracteres do documento').optional(),
  horas: z.number().int().min(1).max(24).optional() }).strict();
export async function retirarChave(db: Db, ctx: Ctx, id: string, b: z.infer<typeof retiradaSchema>) {
  const k = await chaveAtiva(db, id);
  if (k.status === 'extraviada') throw new AppError(409, 'CHAVE_EXTRAVIADA', `A chave ${k.label} está extraviada: só volta depois de reposta`);
  const { rows: [aberta] } = await db.query(`SELECT holder FROM key_loans WHERE key_id = $1 AND returned_at IS NULL`, [id]);
  if (aberta) throw new AppError(409, 'CHAVE_EMPRESTADA', `A chave está com ${aberta.holder}; registre a devolução antes`);
  if (k.restricted) {
    const { rows: [ok] } = await db.query(`SELECT 1 FROM key_holders WHERE key_id = $1 AND active AND lower(person) = lower($2)`, [id, b.com]);
    if (!ok) throw new AppError(403, 'NAO_AUTORIZADO', `Chave restrita: ${b.com} não está na lista de quem pode retirar`);
    if (!b.doc_final) throw new AppError(400, 'DOCUMENTO_OBRIGATORIO', 'Chave restrita: confira o documento e informe os 4 últimos caracteres');
  }
  // sem prazo informado vale o limite padrão (due_at nulo → taken_at + 12 h), como nas retiradas antigas
  const { rows: [r] } = await db.query(
    `INSERT INTO key_loans (tenant_id, key_id, holder, taken_reg_by, holder_doc, due_at)
     VALUES ($1,$2,$3,$4,$5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(hours => $6::int) END)
     RETURNING id, coalesce(due_at, taken_at + make_interval(hours => $7)) AS ate`,
    [ctx.tenantId, id, b.com, nome(ctx), b.doc_final ?? null, b.horas ?? null, HORAS_CHAVE]);
  await audit(db, ctx, { entity: 'key', entityId: id, action: 'retirar_chave', diff: { com: b.com, horas: b.horas ?? HORAS_CHAVE } });
  return { id: r.id as string, devolver_ate: r.ate as string };
}
export const devolucaoSchema = z.object({ extraviada: z.boolean().default(false), obs: texto(5, 300).optional() }).strict();
export async function devolverChave(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolucaoSchema> = { extraviada: false }) {
  await chaveAtiva(db, id);
  if (b.extraviada && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Conte como a chave foi perdida');
  const { rows: [r] } = await db.query(
    `UPDATE key_loans l SET returned_at = now(), returned_reg_by = $2, lost = $3, note = $4 WHERE key_id = $1 AND returned_at IS NULL
     RETURNING holder, now() > ${PRAZO_SQL.replace('$1', '$5')} AS atrasada`, [id, nome(ctx), b.extraviada, b.obs ?? null, HORAS_CHAVE]);
  if (!r) throw new AppError(409, 'CHAVE_DISPONIVEL', 'A chave já está disponível');
  if (b.extraviada) await db.query(`UPDATE key_catalog SET status = 'extraviada', status_note = $2, status_at = now() WHERE id = $1`, [id, b.obs]);
  await audit(db, ctx, { entity: 'key', entityId: id, action: b.extraviada ? 'extravio_chave' : 'devolver_chave', diff: { com: r.holder, atrasada: r.atrasada } });
  return { ok: true, atrasada: r.atrasada as boolean, extraviada: b.extraviada };
}
export const autorizadoSchema = z.object({ acao: z.enum(['incluir', 'remover']), pessoa: texto(3, 120) }).strict();
export async function autorizarChave(db: Db, ctx: Ctx, id: string, b: z.infer<typeof autorizadoSchema>) {
  const k = await chaveAtiva(db, id);
  if (!k.restricted) throw new AppError(409, 'CHAVE_COMUM', 'Chave comum: qualquer pessoa identificada pode retirar');
  if (b.acao === 'incluir') {
    const { rows: [ja] } = await db.query(`SELECT 1 FROM key_holders WHERE key_id = $1 AND active AND lower(person) = lower($2)`, [id, b.pessoa]);
    if (ja) throw new AppError(409, 'JA_AUTORIZADO', `${b.pessoa} já pode retirar esta chave`);
    await db.query(`INSERT INTO key_holders (tenant_id, key_id, person, granted_by) VALUES ($1,$2,$3,$4)`, [ctx.tenantId, id, b.pessoa, nome(ctx)]);
  } else {
    const { rowCount } = await db.query(`UPDATE key_holders SET active = false, revoked_by = $3, revoked_at = now() WHERE key_id = $1 AND active AND lower(person) = lower($2)`,
      [id, b.pessoa, nome(ctx)]);
    if (!rowCount) throw new AppError(404, 'NAO_AUTORIZADO', `${b.pessoa} não está na lista desta chave`);
  }
  await audit(db, ctx, { entity: 'key', entityId: id, action: `autorizado_${b.acao}`, diff: { pessoa: b.pessoa } });
  return { ok: true };
}
export const reposicaoSchema = z.object({ obs: texto(5, 300), fechadura_trocada: z.boolean() }).strict();
export async function reporChave(db: Db, ctx: Ctx, id: string, b: z.infer<typeof reposicaoSchema>) {
  const k = await chaveAtiva(db, id);
  if (k.status !== 'extraviada') throw new AppError(409, 'CHAVE_ATIVA', 'A chave não está extraviada');
  if (k.restricted && !b.fechadura_trocada) throw new AppError(400, 'TROCAR_FECHADURA', 'Chave restrita extraviada: troque a fechadura antes de repor (uma cópia perdida abre a porta)');
  await db.query(`UPDATE key_catalog SET status = 'ativa', status_note = NULL, status_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'key', entityId: id, action: 'repor_chave', reason: b.obs, diff: { fechadura_trocada: b.fechadura_trocada } });
  return { ok: true };
}
export async function historicoChave(db: Db, id: string) {
  const { rows } = await db.query(
    `SELECT holder AS com, taken_at AS retirada, taken_reg_by AS retirada_por, returned_at AS devolucao, returned_reg_by AS devolucao_por, lost AS extraviada, note AS obs,
            returned_at > coalesce(due_at, taken_at + make_interval(hours => $2)) AS atrasada
       FROM key_loans WHERE key_id = $1 ORDER BY taken_at DESC LIMIT 30`, [id, HORAS_CHAVE]);
  return { historico: rows };
}

// ------------------------------------------------------------------ resumo do dia (ADR-408, ADR-409)
export async function resumo(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM sector_checklists c WHERE c.active) AS checklists,
            (SELECT count(*)::int FROM sector_checklists c WHERE c.active AND NOT EXISTS (
               SELECT 1 FROM checklist_runs x WHERE x.checklist_id = c.id AND x.local_date = (now() AT TIME ZONE $1)::date)) AS checklists_pendentes,
            (SELECT count(*)::int FROM checklist_runs x WHERE x.local_date = (now() AT TIME ZONE $1)::date AND x.failures > 0) AS checklists_com_falha,
            (SELECT count(*)::int FROM occurrence_log WHERE status = 'aberta') AS ocorrencias_abertas,
            (SELECT count(*)::int FROM occurrence_log WHERE status = 'aberta' AND severity = 'alta') AS ocorrencias_altas,
            (SELECT count(*)::int FROM lost_found WHERE status = 'guardado') AS achados_guardados,
            (SELECT count(*)::int FROM key_loans WHERE returned_at IS NULL) AS chaves_fora,
            (SELECT count(*)::int FROM key_loans WHERE returned_at IS NULL AND coalesce(due_at, taken_at + make_interval(hours => $2)) < now()) AS chaves_atrasadas,
            (SELECT count(*)::int FROM key_catalog WHERE active AND status = 'extraviada') AS chaves_extraviadas`,
    [ctx.timezone, HORAS_CHAVE]);
  return { ...r, atencao: (r.ocorrencias_altas as number) + (r.chaves_atrasadas as number) + (r.chaves_extraviadas as number) };
}
