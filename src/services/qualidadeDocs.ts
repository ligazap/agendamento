/**
 * Documentos da qualidade e reuniões de comissões (ADR-430 a ADR-439).
 *  - Documento controlado (POP, protocolo, manual, política, formulário) com código POP-001 por tipo, setor e prazo de revisão.
 *  - Versões: rascunho (qualquer pessoa da equipe escreve) → vigente (o admin aprova; quem escreveu não aprova) → obsoleta.
 *    O texto aprovado fica congelado (SHA-256 conferido no banco).
 *  - Leitura obrigatória: a equipe confirma a leitura da versão vigente; o admin vê quem leu.
 *  - Revisão periódica: a versão vigente vence após N meses; vencidas e a vencer em 30 dias aparecem no resumo.
 *  - Reuniões de comissões: pauta, participantes, ata (congelada ao encerrar) e encaminhamentos com responsável e prazo.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';

const quem = (ctx: Ctx) => `${ctx.actorType}:${ctx.actorId}`;
const nome = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const esc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const PREFIXO = { pop: 'POP', protocolo: 'PRT', manual: 'MAN', politica: 'POL', formulario: 'FOR' } as const;
const AVISO_REVISAO_DIAS = 30;

// ------------------------------------------------------------------ documentos e versões (ADR-430, ADR-431)
export const documentoSchema = z.object({
  tipo: z.enum(['pop', 'protocolo', 'manual', 'politica', 'formulario']), titulo: texto(3, 160), setor: texto(2, 80),
  revisao_meses: z.number().int().min(6).max(60).default(24), texto: texto(20, 50000),
}).strict();
export async function criarDocumento(db: Db, ctx: Ctx, b: z.infer<typeof documentoSchema>) {
  const p = PREFIXO[b.tipo];
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1 || $2))`, [ctx.tenantId, p]);
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int + 1 AS n FROM quality_documents WHERE kind = $1`, [b.tipo]);
  if (n > 999) throw new AppError(409, 'LIMITE_DE_CODIGOS', 'Limite de 999 documentos deste tipo');
  const codigo = `${p}-${String(n).padStart(3, '0')}`;
  const { rows: [d] } = await db.query(
    `INSERT INTO quality_documents (tenant_id, code, kind, title, sector, review_months, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, codigo, b.tipo, b.titulo, b.setor, b.revisao_meses, nome(ctx)]);
  const { rows: [v] } = await db.query(
    `INSERT INTO quality_document_versions (tenant_id, document_id, version, content, content_sha256, change_note, written_by_id, written_by)
     VALUES ($1,$2,1,$3,$4,'Primeira versão',$5,$6) RETURNING id`, [ctx.tenantId, d.id, b.texto, sha(b.texto), quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'quality_document', entityId: d.id, action: 'criar_documento_qualidade', diff: { codigo, tipo: b.tipo } });
  return { id: d.id as string, codigo, versao_id: v.id as string };
}

export const versaoSchema = z.object({ texto: texto(20, 50000), mudanca: texto(3, 500) }).strict();
export async function novaVersao(db: Db, ctx: Ctx, docId: string, b: z.infer<typeof versaoSchema>) {
  const { rows: [d] } = await db.query(`SELECT active FROM quality_documents WHERE id = $1 FOR UPDATE`, [docId]);
  if (!d || !d.active) throw new AppError(404, 'DOCUMENTO_NAO_ENCONTRADO', 'Documento não encontrado');
  const { rows: [r] } = await db.query(`SELECT id FROM quality_document_versions WHERE document_id = $1 AND status = 'rascunho'`, [docId]);
  if (r) throw new AppError(409, 'RASCUNHO_EXISTENTE', 'Já há um rascunho em andamento: edite-o ou descarte-o antes');
  const { rows: [v] } = await db.query(
    `INSERT INTO quality_document_versions (tenant_id, document_id, version, content, content_sha256, change_note, written_by_id, written_by)
     VALUES ($1,$2,(SELECT max(version) + 1 FROM quality_document_versions WHERE document_id = $2),$3,$4,$5,$6,$7) RETURNING id, version`,
    [ctx.tenantId, docId, b.texto, sha(b.texto), b.mudanca, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'quality_document', entityId: docId, action: 'nova_versao_documento', diff: { versao: v.version } });
  return { versao_id: v.id as string, versao: v.version as number };
}

async function versao(db: Db, id: string) {
  const { rows: [v] } = await db.query(
    `SELECT v.*, d.review_months, d.active FROM quality_document_versions v JOIN quality_documents d ON d.id = v.document_id WHERE v.id = $1 FOR UPDATE OF v`, [id]);
  if (!v || !v.active) throw new AppError(404, 'VERSAO_NAO_ENCONTRADA', 'Versão não encontrada');
  return v;
}
export async function editarRascunho(db: Db, ctx: Ctx, id: string, b: z.infer<typeof versaoSchema>) {
  const v = await versao(db, id);
  if (v.status !== 'rascunho') throw new AppError(409, 'VERSAO_CONGELADA', 'Só o rascunho pode ser editado; a versão aprovada é congelada');
  if (v.written_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_SEU_RASCUNHO', 'Só quem escreveu (ou o admin) edita o rascunho');
  await db.query(`UPDATE quality_document_versions SET content = $2, content_sha256 = $3, change_note = $4 WHERE id = $1`, [id, b.texto, sha(b.texto), b.mudanca]);
  await audit(db, ctx, { entity: 'quality_document', entityId: v.document_id, action: 'editar_rascunho_documento', diff: { versao: v.version } });
  return { ok: true };
}
export async function descartarRascunho(db: Db, ctx: Ctx, id: string) {
  const v = await versao(db, id);
  if (v.status !== 'rascunho') throw new AppError(409, 'VERSAO_CONGELADA', 'Só o rascunho pode ser descartado');
  if (v.written_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_SEU_RASCUNHO', 'Só quem escreveu (ou o admin) descarta o rascunho');
  await db.query(`UPDATE quality_document_versions SET status = 'descartada' WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'quality_document', entityId: v.document_id, action: 'descartar_rascunho_documento', diff: { versao: v.version } });
  return { ok: true };
}
export async function aprovarVersao(db: Db, ctx: Ctx, id: string) {
  const v = await versao(db, id);
  if (v.status !== 'rascunho') throw new AppError(409, 'VERSAO_NAO_E_RASCUNHO', 'Só um rascunho pode ser aprovado');
  if (v.written_by_id === quem(ctx)) throw new AppError(409, 'MESMO_AUTOR', 'Quem escreveu a versão não pode aprová-la; peça a outro administrador');
  const { rows: [vig] } = await db.query(`SELECT content_sha256 FROM quality_document_versions WHERE document_id = $1 AND status = 'vigente'`, [v.document_id]);
  if (vig && vig.content_sha256 === v.content_sha256) throw new AppError(400, 'TEXTO_IGUAL', 'O rascunho tem o mesmo texto da versão vigente');
  const { rows: [{ venc }] } = await db.query(`SELECT ((now() AT TIME ZONE $1)::date + make_interval(months => $2))::date::text AS venc`, [ctx.timezone, v.review_months]);
  await db.query(`UPDATE quality_document_versions SET status = 'obsoleta' WHERE document_id = $1 AND status = 'vigente'`, [v.document_id]);
  await db.query(`UPDATE quality_document_versions SET status = 'vigente', approved_by_id = $2, approved_by = $3, approved_at = now(), review_due = $4 WHERE id = $1`,
    [id, quem(ctx), nome(ctx), venc]);
  await audit(db, ctx, { entity: 'quality_document', entityId: v.document_id, action: 'aprovar_versao_documento', oldStatus: 'rascunho', newStatus: 'vigente', diff: { versao: v.version, revisar_ate: venc } });
  return { ok: true, revisar_ate: venc };
}

// ------------------------------------------------------------------ lista, busca e leitura (ADR-432, ADR-433, ADR-438)
export const listaSchema = z.object({ busca: z.string().trim().max(80).optional(), situacao: z.enum(['todos', 'nao_lidos', 'rascunhos', 'revisao']).default('todos') });
export async function documentos(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const busca = q.busca && q.busca.length >= 2 ? `%${esc(q.busca)}%` : null;
  const { rows } = await db.query(
    `SELECT d.id, d.code AS codigo, d.kind AS tipo, d.title AS titulo, d.sector AS setor, d.review_months AS revisao_meses, d.active AS ativo,
            vg.id AS vigente_id, vg.version AS vigente_versao, vg.approved_at AS aprovada_em, vg.approved_by AS aprovada_por, vg.review_due::text AS revisar_ate,
            (vg.review_due - (now() AT TIME ZONE $1)::date) AS dias_revisao,
            rs.id AS rascunho_id, rs.version AS rascunho_versao, rs.written_by AS rascunho_por, rs.written_by_id = $2 AS rascunho_meu, rs.change_note AS rascunho_mudanca,
            EXISTS (SELECT 1 FROM quality_document_reads r WHERE r.version_id = vg.id AND r.reader_id = $2) AS lido,
            (SELECT count(*)::int FROM quality_document_reads r WHERE r.version_id = vg.id) AS leituras
       FROM quality_documents d
       LEFT JOIN quality_document_versions vg ON vg.document_id = d.id AND vg.status = 'vigente'
       LEFT JOIN quality_document_versions rs ON rs.document_id = d.id AND rs.status = 'rascunho'
      WHERE (d.active OR $3) AND ($4::text IS NULL OR d.code ILIKE $4 OR d.title ILIKE $4 OR d.sector ILIKE $4 OR vg.content ILIKE $4)
      ORDER BY d.code`, [ctx.timezone, quem(ctx), ctx.role === 'admin', busca]);
  const docs = rows.map((d) => ({ ...d, revisao: d.vigente_id === null ? null : d.dias_revisao < 0 ? 'vencida' : d.dias_revisao <= AVISO_REVISAO_DIAS ? 'a_vencer' : 'em_dia' }));
  const filtro = { todos: () => true, nao_lidos: (d: any) => d.vigente_id && !d.lido && d.ativo, rascunhos: (d: any) => d.rascunho_id, revisao: (d: any) => d.revisao === 'vencida' || d.revisao === 'a_vencer' }[q.situacao];
  return { documentos: docs.filter(filtro) };
}
export async function lerVersao(db: Db, ctx: Ctx, id: string) {
  const { rows: [v] } = await db.query(
    `SELECT v.id, v.version AS versao, v.content AS texto, v.content_sha256 AS hash, v.change_note AS mudanca, v.status AS situacao, v.written_by AS escrita_por, v.written_at AS escrita_em,
            v.approved_by AS aprovada_por, v.approved_at AS aprovada_em, v.review_due::text AS revisar_ate, v.written_by_id = $2 AS minha, d.code AS codigo, d.title AS titulo, d.id AS documento_id,
            EXISTS (SELECT 1 FROM quality_document_reads r WHERE r.version_id = v.id AND r.reader_id = $2) AS lido
       FROM quality_document_versions v JOIN quality_documents d ON d.id = v.document_id WHERE v.id = $1`, [id, quem(ctx)]);
  if (!v) throw new AppError(404, 'VERSAO_NAO_ENCONTRADA', 'Versão não encontrada');
  const { rows: historico } = await db.query(
    `SELECT id, version AS versao, status AS situacao, change_note AS mudanca, written_by AS escrita_por, approved_by AS aprovada_por, approved_at AS aprovada_em
       FROM quality_document_versions WHERE document_id = $1 AND status <> 'descartada' ORDER BY version DESC`, [v.documento_id]);
  return { ...v, historico };
}
export async function confirmarLeitura(db: Db, ctx: Ctx, id: string) {
  const v = await versao(db, id);
  if (v.status !== 'vigente') throw new AppError(409, 'VERSAO_NAO_VIGENTE', 'Confirme a leitura da versão vigente');
  const { rowCount } = await db.query(
    `INSERT INTO quality_document_reads (tenant_id, version_id, reader_id, reader_name) VALUES ($1,$2,$3,$4) ON CONFLICT (version_id, reader_id) DO NOTHING`,
    [ctx.tenantId, id, quem(ctx), nome(ctx)]);
  if (!rowCount) throw new AppError(409, 'LEITURA_JA_CONFIRMADA', 'Você já confirmou a leitura desta versão');
  await audit(db, ctx, { entity: 'quality_document', entityId: v.document_id, action: 'confirmar_leitura_documento', diff: { versao: v.version } });
  return { ok: true };
}
export async function leituras(db: Db, id: string) {
  const { rows } = await db.query(`SELECT reader_name AS nome, read_at AS em FROM quality_document_reads WHERE version_id = $1 ORDER BY read_at`, [id]);
  return { leituras: rows };
}
export const docPatchSchema = z.object({ titulo: texto(3, 160).optional(), setor: texto(2, 80).optional(), revisao_meses: z.number().int().min(6).max(60).optional(), ativo: z.boolean().optional() })
  .strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');
export async function editarDocumento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof docPatchSchema>) {
  const { rows: [r] } = await db.query(
    `UPDATE quality_documents SET title = COALESCE($2, title), sector = COALESCE($3, sector), review_months = COALESCE($4, review_months), active = COALESCE($5, active)
      WHERE id = $1 RETURNING id`, [id, b.titulo ?? null, b.setor ?? null, b.revisao_meses ?? null, b.ativo ?? null]);
  if (!r) throw new AppError(404, 'DOCUMENTO_NAO_ENCONTRADO', 'Documento não encontrado');
  await audit(db, ctx, { entity: 'quality_document', entityId: id, action: 'editar_documento_qualidade', diff: b });
  return { ok: true };
}

// ------------------------------------------------------------------ reuniões de comissões (ADR-434 a ADR-437)
export const reuniaoSchema = z.object({
  comissao: texto(3, 80), data, pauta: texto(5, 2000), participantes: z.array(texto(3, 120)).min(1).max(60),
}).strict();
export async function criarReuniao(db: Db, ctx: Ctx, b: z.infer<typeof reuniaoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO committee_meetings (tenant_id, committee, held_on, agenda, attendees, created_by_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.comissao, b.data, b.pauta, b.participantes, quem(ctx), nome(ctx)]);
  await audit(db, ctx, { entity: 'committee_meeting', entityId: r.id, action: 'criar_reuniao', diff: { comissao: b.comissao, data: b.data } });
  return { id: r.id as string };
}
async function reuniao(db: Db, ctx: Ctx, id: string, aberta = true) {
  const { rows: [m] } = await db.query(`SELECT * FROM committee_meetings WHERE id = $1 FOR UPDATE`, [id]);
  if (!m) throw new AppError(404, 'REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada');
  if (aberta && m.status !== 'aberta') throw new AppError(409, 'ATA_ENCERRADA', 'A ata já foi encerrada e não pode mudar');
  if (aberta && m.created_by_id !== quem(ctx) && ctx.role !== 'admin') throw new AppError(403, 'NAO_E_O_SECRETARIO', 'Só quem abriu a reunião (ou o admin) altera a ata');
  return m;
}
export const ataSchema = z.object({ ata: texto(0, 20000).optional(), pauta: texto(5, 2000).optional(), participantes: z.array(texto(3, 120)).min(1).max(60).optional() })
  .strict().refine((b) => Object.keys(b).length > 0, 'nada para alterar');
export async function editarAta(db: Db, ctx: Ctx, id: string, b: z.infer<typeof ataSchema>) {
  await reuniao(db, ctx, id);
  await db.query(`UPDATE committee_meetings SET minutes = COALESCE($2, minutes), agenda = COALESCE($3, agenda), attendees = COALESCE($4, attendees) WHERE id = $1`,
    [id, b.ata ?? null, b.pauta ?? null, b.participantes ?? null]);
  await audit(db, ctx, { entity: 'committee_meeting', entityId: id, action: 'editar_ata' });
  return { ok: true };
}
export async function encerrarAta(db: Db, ctx: Ctx, id: string) {
  const m = await reuniao(db, ctx, id);
  const ata = (m.minutes ?? '').trim();
  if (ata.length < 20) throw new AppError(400, 'ATA_CURTA', 'Escreva a ata (ao menos 20 caracteres) antes de encerrar');
  const hash = sha(ata);
  await db.query(`UPDATE committee_meetings SET minutes = $2, status = 'encerrada', closed_by = $3, closed_at = now(), minutes_sha256 = $4 WHERE id = $1`, [id, ata, nome(ctx), hash]);
  await audit(db, ctx, { entity: 'committee_meeting', entityId: id, action: 'encerrar_ata', oldStatus: 'aberta', newStatus: 'encerrada', diff: { hash } });
  return { ok: true, hash };
}
export const encaminhamentoSchema = z.object({ oque: texto(5, 500), responsavel: texto(3, 120), prazo: data }).strict();
export async function criarEncaminhamento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminhamentoSchema>) {
  const m = await reuniao(db, ctx, id);
  if (b.prazo < String(m.held_on)) throw new AppError(400, 'PRAZO_ANTES_DA_REUNIAO', 'O prazo não pode ser antes da reunião');
  const { rows: [r] } = await db.query(
    `INSERT INTO meeting_actions (tenant_id, meeting_id, what, owner, due_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, id, b.oque, b.responsavel, b.prazo, nome(ctx)]);
  await audit(db, ctx, { entity: 'meeting_action', entityId: r.id, action: 'criar_encaminhamento', diff: { reuniao: id, prazo: b.prazo } });
  return { id: r.id as string };
}
export const fecharEncSchema = z.object({ situacao: z.enum(['concluido', 'cancelado']), nota: texto(3, 1000) }).strict();
export async function fecharEncaminhamento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fecharEncSchema>) {
  const { rows: [a] } = await db.query(`SELECT a.status, m.created_by_id FROM meeting_actions a JOIN committee_meetings m ON m.id = a.meeting_id WHERE a.id = $1 FOR UPDATE OF a`, [id]);
  if (!a) throw new AppError(404, 'ENCAMINHAMENTO_NAO_ENCONTRADO', 'Encaminhamento não encontrado');
  if (a.status !== 'pendente') throw new AppError(409, 'ENCAMINHAMENTO_ENCERRADO', 'O encaminhamento já foi encerrado');
  if (b.situacao === 'cancelado' && a.created_by_id !== quem(ctx) && ctx.role !== 'admin')
    throw new AppError(403, 'NAO_E_O_SECRETARIO', 'Só quem abriu a reunião (ou o admin) cancela um encaminhamento');
  await db.query(`UPDATE meeting_actions SET status = $2, done_note = $3, done_by = $4, done_at = now() WHERE id = $1`, [id, b.situacao, b.nota, nome(ctx)]);
  await audit(db, ctx, { entity: 'meeting_action', entityId: id, action: b.situacao === 'concluido' ? 'concluir_encaminhamento' : 'cancelar_encaminhamento', oldStatus: 'pendente', newStatus: b.situacao });
  return { ok: true };
}
export const listaReunioesSchema = z.object({ comissao: z.string().trim().max(80).optional() });
export async function reunioes(db: Db, ctx: Ctx, q: z.infer<typeof listaReunioesSchema>) {
  const { rows } = await db.query(
    `SELECT id, committee AS comissao, held_on::text AS data, agenda AS pauta, attendees AS participantes, minutes AS ata, status AS situacao, created_by AS secretario,
            created_by_id = $1 AS minha, closed_by AS encerrada_por, closed_at AS encerrada_em, minutes_sha256 AS hash
       FROM committee_meetings WHERE ($2::text IS NULL OR committee ILIKE $2) ORDER BY held_on DESC, created_at DESC LIMIT 60`,
    [quem(ctx), q.comissao && q.comissao.length >= 2 ? `%${esc(q.comissao)}%` : null]);
  const { rows: acoes } = await db.query(
    `SELECT id, meeting_id, what AS oque, owner AS responsavel, due_on::text AS prazo, status AS situacao, done_note AS nota, done_by AS por, done_at AS em,
            status = 'pendente' AND due_on < (now() AT TIME ZONE $2)::date AS atrasado
       FROM meeting_actions WHERE meeting_id = ANY($1::uuid[]) ORDER BY due_on`, [rows.map((r) => r.id), ctx.timezone]);
  return { reunioes: rows.map((r) => ({ ...r, encaminhamentos: acoes.filter((a) => a.meeting_id === r.id).map(({ meeting_id: _m, ...a }) => a) })) };
}
export async function encaminhamentosPendentes(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT a.id, a.what AS oque, a.owner AS responsavel, a.due_on::text AS prazo, m.committee AS comissao, m.held_on::text AS reuniao,
            a.due_on < (now() AT TIME ZONE $1)::date AS atrasado
       FROM meeting_actions a JOIN committee_meetings m ON m.id = a.meeting_id WHERE a.status = 'pendente' ORDER BY a.due_on LIMIT 200`, [ctx.timezone]);
  return { encaminhamentos: rows };
}

// ------------------------------------------------------------------ resumo (ADR-439)
export async function resumo(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(
    `WITH vig AS (SELECT v.id, v.review_due FROM quality_document_versions v JOIN quality_documents d ON d.id = v.document_id WHERE d.active AND v.status = 'vigente'),
          hoje AS (SELECT (now() AT TIME ZONE $1)::date AS d)
     SELECT (SELECT count(*) FROM vig)::int AS documentos_vigentes,
            (SELECT count(*) FROM vig, hoje WHERE review_due < hoje.d)::int AS revisao_vencida,
            (SELECT count(*) FROM vig, hoje WHERE review_due BETWEEN hoje.d AND hoje.d + ${AVISO_REVISAO_DIAS})::int AS revisao_a_vencer,
            (SELECT count(*) FROM vig WHERE NOT EXISTS (SELECT 1 FROM quality_document_reads r WHERE r.version_id = vig.id AND r.reader_id = $2))::int AS para_eu_ler,
            (SELECT count(*) FROM quality_document_versions v JOIN quality_documents d ON d.id = v.document_id WHERE d.active AND v.status = 'rascunho')::int AS rascunhos,
            (SELECT count(*) FROM committee_meetings WHERE status = 'aberta')::int AS atas_abertas,
            (SELECT count(*) FROM meeting_actions WHERE status = 'pendente')::int AS encaminhamentos_pendentes,
            (SELECT count(*) FROM meeting_actions, hoje WHERE status = 'pendente' AND due_on < hoje.d)::int AS encaminhamentos_atrasados`, [ctx.timezone, quem(ctx)]);
  return { ...r, atencao: r.revisao_vencida + r.encaminhamentos_atrasados + r.para_eu_ler };
}
