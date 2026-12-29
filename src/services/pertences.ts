/**
 * Pertences do paciente, achados e perdidos e uniformes da equipe (ADR-460 a ADR-469).
 *  - Pertences (GV-NNNNNN): saco com lacre, lista de itens, valores no cofre com testemunha; o registro não muda
 *    (gatilho); devolução com conferência a quem recebe (valores só ao paciente ou ao responsável legal); após 30 dias
 *    sem retirada, o pertence vai para achados e perdidos.
 *  - Achados e perdidos (AP-NNNNNN): devolução ao dono com a descrição que ele dá e o documento; destino após o prazo,
 *    com regras por categoria (medicamento só descarte; documento, dinheiro e joia só para a autoridade).
 *  - Uniformes: entrega por pessoa (até 5 peças de cada tipo em uso), devolução, baixa por perda ou dano e a ficha da
 *    pessoa para o desligamento.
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
const docFinal = z.string().trim().regex(/^[0-9A-Za-z]{4}$/, 'os 4 últimos caracteres do documento');
const hoje = async (db: Db, ctx: Ctx) => (await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [ctx.timezone])).rows[0].d as string;
const like = (s?: string) => (s && s.length >= 2 ? `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null);
async function codigo(db: Db, ctx: Ctx, prefixo: 'GV' | 'AP') {
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_codigo`]);
  return `${prefixo}-${String(k.value).padStart(6, '0')}`;
}
export const PRAZO_PERTENCE = 30;
export const PRAZO_ACHADO = 90;
export const PRAZO_AUTORIDADE = 30;
export const VALIOSOS = ['documento', 'dinheiro', 'joia', 'eletronico'];

// ------------------------------------------------------------------ pertences (ADR-460 a ADR-462)
export const pertencesSchema = z.object({
  paciente_id: z.string().uuid(), lacre: texto(2, 30), local: texto(2, 80),
  itens: z.array(z.object({ descricao: texto(2, 80), qtd: z.number().int().min(1).max(20) }).strict()).min(1).max(30),
  valores: texto(3, 500).optional(), testemunha: texto(3, 120).optional(),
}).strict();
export async function guardarPertences(db: Db, ctx: Ctx, b: z.infer<typeof pertencesSchema>) {
  if (!!b.valores !== !!b.testemunha) throw new AppError(400, 'TESTEMUNHA_OBRIGATORIA', 'Valores (dinheiro, joias, documentos, cartões) vão ao cofre com uma testemunha');
  if (b.testemunha && b.testemunha.toLowerCase() === String(ctx.actorName).toLowerCase()) throw new AppError(400, 'TESTEMUNHA_PROPRIA', 'A testemunha é outra pessoa, não quem recebe');
  const { rows: [p] } = await db.query(`SELECT name FROM patients_data WHERE id = $1`, [b.paciente_id]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows: [l] } = await db.query(`SELECT code FROM patient_belongings WHERE lower(seal) = lower($1) AND status = 'guardado'`, [b.lacre]);
  if (l) throw new AppError(409, 'LACRE_EM_USO', `O lacre ${b.lacre} já está no registro ${l.code}`);
  const code = await codigo(db, ctx, 'GV');
  const { rows: [r] } = await db.query(
    `INSERT INTO patient_belongings (tenant_id, code, patient_id, seal, storage, items, valuables, witness, received_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, b.paciente_id, b.lacre, b.local, JSON.stringify(b.itens), b.valores ?? null, b.testemunha ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'patient_belonging', entityId: r.id, action: 'guardar_pertences', diff: { codigo: code, itens: b.itens.length, valores: !!b.valores } });
  return { id: r.id as string, codigo: code };
}
export const listaPertencesSchema = z.object({ situacao: z.enum(['guardados', 'todos']).default('guardados'), busca: z.string().trim().max(80).optional() });
export async function pertences(db: Db, ctx: Ctx, q: z.infer<typeof listaPertencesSchema>) {
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT b.id, b.code AS codigo, b.seal AS lacre, b.storage AS local, b.items AS itens, b.valuables AS valores, b.witness AS testemunha,
            b.received_by AS recebido_por, b.received_at AS recebido_em, b.status AS situacao, b.returned_to AS entregue_a, b.returned_relation AS relacao,
            b.divergence AS divergencia, b.closed_at AS encerrado_em, p.name AS paciente, p.medical_record AS prontuario,
            ($3::date - (b.received_at AT TIME ZONE $4)::date) AS dias
       FROM patient_belongings b JOIN patients_data p ON p.id = b.patient_id
      WHERE ($1 = 'todos' OR b.status = 'guardado')
        AND ($2::text IS NULL OR b.code ILIKE $2 OR b.seal ILIKE $2 OR p.name ILIKE $2 OR EXISTS (SELECT 1 FROM patients cp WHERE cp.id = p.id AND cp.cpf = nullif(regexp_replace($2, '\\D', '', 'g'), '')))
      ORDER BY b.status = 'guardado' DESC, b.received_at LIMIT 300`, [q.situacao, like(q.busca), h, ctx.timezone]);
  return { pertences: rows.map((r) => ({ ...r, esquecido: r.situacao === 'guardado' && r.dias >= PRAZO_PERTENCE })), prazo_dias: PRAZO_PERTENCE };
}
export const devolverPertencesSchema = z.object({
  entregue_a: texto(3, 120), relacao: z.enum(['paciente', 'acompanhante', 'responsavel_legal', 'familiar']), doc_final: docFinal,
  conferido: z.literal(true, { errorMap: () => ({ message: 'confira os itens com quem recebe antes de devolver' }) }), divergencia: texto(5, 500).optional(),
}).strict();
export async function devolverPertences(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolverPertencesSchema>) {
  const { rows: [g] } = await db.query(`SELECT code, valuables, status FROM patient_belongings WHERE id = $1 FOR UPDATE`, [id]);
  if (!g) throw new AppError(404, 'PERTENCE_NAO_ENCONTRADO', 'Registro de pertences não encontrado');
  if (g.status !== 'guardado') throw new AppError(409, 'PERTENCE_ENCERRADO', 'Estes pertences já foram devolvidos ou encaminhados');
  if (g.valuables && !['paciente', 'responsavel_legal'].includes(b.relacao)) throw new AppError(409, 'VALORES_SO_TITULAR', 'Com valores no cofre, a devolução é só ao paciente ou ao responsável legal');
  await db.query(
    `UPDATE patient_belongings SET status = 'devolvido', returned_to = $2, returned_relation = $3, returned_doc = $4, divergence = $5, closed_by = $6, closed_at = now() WHERE id = $1`,
    [id, b.entregue_a, b.relacao, b.doc_final.toUpperCase(), b.divergencia ?? null, nome(ctx)]);
  await audit(db, ctx, { entity: 'patient_belonging', entityId: id, action: 'devolver_pertences', oldStatus: 'guardado', newStatus: 'devolvido',
    reason: b.divergencia, diff: { codigo: g.code, relacao: b.relacao, divergencia: !!b.divergencia } });
  return { ok: true };
}
export const encaminharSchema = z.object({ categoria: z.enum(['documento', 'dinheiro', 'joia', 'eletronico', 'oculos', 'chave', 'bolsa', 'roupa', 'medicamento', 'outro']) }).strict();
export async function encaminharAchados(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminharSchema>) {
  const h = await hoje(db, ctx);
  const { rows: [g] } = await db.query(
    `SELECT code, seal, storage, valuables, status, ($2::date - (received_at AT TIME ZONE $3)::date) AS dias FROM patient_belongings WHERE id = $1 FOR UPDATE`, [id, h, ctx.timezone]);
  if (!g) throw new AppError(404, 'PERTENCE_NAO_ENCONTRADO', 'Registro de pertences não encontrado');
  if (g.status !== 'guardado') throw new AppError(409, 'PERTENCE_ENCERRADO', 'Estes pertences já foram devolvidos ou encaminhados');
  if (g.dias < PRAZO_PERTENCE) throw new AppError(409, 'PRAZO_NAO_ATINGIDO', `Os pertences vão para achados e perdidos após ${PRAZO_PERTENCE} dias sem retirada (faltam ${PRAZO_PERTENCE - g.dias})`);
  if (g.valuables && !VALIOSOS.includes(b.categoria)) throw new AppError(400, 'CATEGORIA_VALIOSA', 'Há valores no cofre: use documento, dinheiro, joia ou eletrônico');
  await db.query(`UPDATE patient_belongings SET status = 'achados', closed_by = $2, closed_at = now() WHERE id = $1`, [id, nome(ctx)]);
  const code = await codigo(db, ctx, 'AP');
  const { rows: [r] } = await db.query(
    `INSERT INTO lost_found_items (tenant_id, code, category, description, found_place, found_on, found_by, storage, belonging_id, registered_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, code, b.categoria, `Pertences não retirados ${g.code} (lacre ${g.seal})${g.valuables ? ', com valores no cofre' : ''}`, g.storage, h, nome(ctx), g.storage, id, nome(ctx)]);
  await audit(db, ctx, { entity: 'patient_belonging', entityId: id, action: 'encaminhar_achados', oldStatus: 'guardado', newStatus: 'achados', diff: { achado: code } });
  return { ok: true, achado: { id: r.id as string, codigo: code } };
}

// ------------------------------------------------------------------ achados e perdidos (ADR-463 a ADR-465)
export const achadoSchema = z.object({
  categoria: encaminharSchema.shape.categoria, descricao: texto(5, 300), local_achado: texto(2, 120), achado_em: data, achado_por: texto(3, 120), guardado_em: texto(2, 80),
}).strict();
export async function registrarAchado(db: Db, ctx: Ctx, b: z.infer<typeof achadoSchema>) {
  const h = await hoje(db, ctx);
  if (b.achado_em > h) throw new AppError(400, 'DATA_FUTURA', 'A data do achado não pode ser futura');
  if (Date.parse(h) - Date.parse(b.achado_em) > 30 * 86400_000) throw new AppError(400, 'DATA_ANTIGA', 'Registre o achado em até 30 dias');
  const code = await codigo(db, ctx, 'AP');
  const { rows: [r] } = await db.query(
    `INSERT INTO lost_found_items (tenant_id, code, category, description, found_place, found_on, found_by, storage, registered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, b.categoria, b.descricao, b.local_achado, b.achado_em, b.achado_por, b.guardado_em, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found_item', entityId: r.id, action: 'registrar_achado', diff: { codigo: code, categoria: b.categoria } });
  return { id: r.id as string, codigo: code };
}
export const listaAchadosSchema = z.object({ situacao: z.enum(['guardados', 'todos']).default('guardados'), categoria: encaminharSchema.shape.categoria.optional(), busca: z.string().trim().max(80).optional() });
export async function achados(db: Db, ctx: Ctx, q: z.infer<typeof listaAchadosSchema>) {
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT id, code AS codigo, category AS categoria, description AS descricao, found_place AS local_achado, found_on::text AS achado_em, found_by AS achado_por,
            storage AS guardado_em, status AS situacao, returned_to AS entregue_a, claim AS descricao_dono, close_note AS obs, closed_by AS encerrado_por, closed_at AS encerrado_em,
            belonging_id IS NOT NULL AS de_pertence, ($4::date - found_on) AS dias
       FROM lost_found_items
      WHERE ($1 = 'todos' OR status = 'guardado') AND ($2::text IS NULL OR category = $2) AND ($3::text IS NULL OR code ILIKE $3 OR description ILIKE $3 OR found_place ILIKE $3)
      ORDER BY status = 'guardado' DESC, found_on DESC, code DESC LIMIT 300`, [q.situacao, q.categoria ?? null, like(q.busca), h]);
  return { achados: rows.map((a) => ({ ...a, valioso: VALIOSOS.includes(a.categoria), destinos: a.situacao === 'guardado' ? destinosPossiveis(a.categoria, a.dias) : [] })),
    prazo_dias: PRAZO_ACHADO };
}
type Destino = 'doado' | 'descartado' | 'entregue_autoridade';
function destinosPermitidos(categoria: string): Destino[] {
  if (categoria === 'medicamento') return ['descartado'];
  if (['documento', 'dinheiro', 'joia'].includes(categoria)) return ['entregue_autoridade'];
  return ['doado', 'descartado', 'entregue_autoridade'];
}
const prazoDe = (categoria: string, destino: Destino) => (categoria === 'medicamento' ? 0 : destino === 'entregue_autoridade' ? PRAZO_AUTORIDADE : PRAZO_ACHADO);
const destinosPossiveis = (categoria: string, dias: number) => destinosPermitidos(categoria).filter((d) => dias >= prazoDe(categoria, d));
export const devolverAchadoSchema = z.object({ entregue_a: texto(3, 120), doc_final: docFinal, descricao_dono: texto(10, 300) }).strict();
export async function devolverAchado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof devolverAchadoSchema>) {
  const { rows: [a] } = await db.query(`SELECT code, category, status FROM lost_found_items WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw new AppError(404, 'ACHADO_NAO_ENCONTRADO', 'Achado não encontrado');
  if (a.status !== 'guardado') throw new AppError(409, 'ACHADO_ENCERRADO', 'Este achado já teve destino');
  if (VALIOSOS.includes(a.category) && !['admin', 'recepcao'].includes(ctx.role)) throw new AppError(403, 'SO_RECEPCAO', 'Achado de valor é devolvido pela recepção ou pela administração');
  await db.query(`UPDATE lost_found_items SET status = 'devolvido', returned_to = $2, returned_doc = $3, claim = $4, closed_by = $5, closed_at = now() WHERE id = $1`,
    [id, b.entregue_a, b.doc_final.toUpperCase(), b.descricao_dono, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found_item', entityId: id, action: 'devolver_achado', oldStatus: 'guardado', newStatus: 'devolvido', diff: { codigo: a.code } });
  return { ok: true };
}
export const destinoSchema = z.object({ destino: z.enum(['doado', 'descartado', 'entregue_autoridade']), obs: texto(5, 300) }).strict();
export async function destinarAchado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof destinoSchema>) {
  const h = await hoje(db, ctx);
  const { rows: [a] } = await db.query(`SELECT code, category, status, ($2::date - found_on) AS dias FROM lost_found_items WHERE id = $1 FOR UPDATE`, [id, h]);
  if (!a) throw new AppError(404, 'ACHADO_NAO_ENCONTRADO', 'Achado não encontrado');
  if (a.status !== 'guardado') throw new AppError(409, 'ACHADO_ENCERRADO', 'Este achado já teve destino');
  const permitidos = destinosPermitidos(a.category);
  if (!permitidos.includes(b.destino)) throw new AppError(409, 'DESTINO_PROIBIDO', a.category === 'medicamento' ? 'Medicamento achado só vai para descarte (farmácia)' : 'Documento, dinheiro e joia só são entregues à autoridade');
  const prazo = prazoDe(a.category, b.destino);
  if (a.dias < prazo) throw new AppError(409, 'PRAZO_NAO_ATINGIDO', `Aguarde ${prazo} dias da data do achado (faltam ${prazo - a.dias})`);
  await db.query(`UPDATE lost_found_items SET status = $2, close_note = $3, closed_by = $4, closed_at = now() WHERE id = $1`, [id, b.destino, b.obs, nome(ctx)]);
  await audit(db, ctx, { entity: 'lost_found_item', entityId: id, action: 'destinar_achado', oldStatus: 'guardado', newStatus: b.destino, reason: b.obs });
  return { ok: true };
}

// ------------------------------------------------------------------ uniformes (ADR-466 a ADR-468)
export const PECAS = ['jaleco', 'pijama_cirurgico', 'calca', 'camisa', 'avental', 'sapato', 'touca'] as const;
export const MAX_EM_USO = 5;
export const uniformeSchema = z.object({
  pessoa: texto(3, 120), setor: texto(2, 80), peca: z.enum(PECAS),
  tamanho: z.string().trim().toUpperCase().pipe(z.string().regex(/^(PP|P|M|G|GG|XG|XGG|[0-9]{2})$/, 'tamanho PP a XGG ou numeração')), quantidade: z.number().int().min(1).max(5),
}).strict();
export async function entregarUniforme(db: Db, ctx: Ctx, b: z.infer<typeof uniformeSchema>) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1 || ':uniforme:' || lower($2)))`, [ctx.tenantId, b.pessoa]);
  const { rows: [{ n }] } = await db.query(`SELECT coalesce(sum(quantity), 0)::int AS n FROM staff_uniform_issues WHERE lower(person) = lower($1) AND item = $2 AND status = 'em_uso'`, [b.pessoa, b.peca]);
  if (n + b.quantidade > MAX_EM_USO) throw new AppError(409, 'LIMITE_PECAS', `${b.pessoa} já tem ${n} peça(s) deste tipo em uso; o limite é ${MAX_EM_USO}: devolva ou dê baixa antes`);
  const { rows: [r] } = await db.query(
    `INSERT INTO staff_uniform_issues (tenant_id, person, sector, item, size, quantity, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.pessoa, b.setor, b.peca, b.tamanho, b.quantidade, nome(ctx)]);
  await audit(db, ctx, { entity: 'staff_uniform', entityId: r.id, action: 'entregar_uniforme', diff: { peca: b.peca, quantidade: b.quantidade } });
  return { id: r.id as string };
}
export const encerrarUniformeSchema = z.object({ acao: z.enum(['devolver', 'baixar']), motivo: z.enum(['perda', 'dano', 'desgaste', 'contaminacao']).optional(), obs: texto(0, 300).optional() }).strict();
export async function encerrarUniforme(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarUniformeSchema>) {
  if (b.acao === 'baixar' && !b.motivo) throw new AppError(400, 'MOTIVO_OBRIGATORIO', 'Informe o motivo da baixa: perda, dano, desgaste ou contaminação');
  if (b.acao === 'devolver' && b.motivo) throw new AppError(400, 'MOTIVO_SO_NA_BAIXA', 'Devolução não tem motivo de baixa');
  const st = b.acao === 'devolver' ? 'devolvido' : 'baixado';
  const { rows: [r] } = await db.query(
    `UPDATE staff_uniform_issues SET status = $2, loss_reason = $3, closed_note = $4, closed_by = $5, closed_at = now() WHERE id = $1 AND status = 'em_uso' RETURNING item`,
    [id, st, b.motivo ?? null, b.obs || null, nome(ctx)]);
  if (!r) throw new AppError(409, 'UNIFORME_ENCERRADO', 'Entrega não encontrada ou já encerrada');
  await audit(db, ctx, { entity: 'staff_uniform', entityId: id, action: b.acao === 'devolver' ? 'devolver_uniforme' : 'baixar_uniforme', oldStatus: 'em_uso', newStatus: st, reason: b.motivo });
  return { ok: true };
}
export const listaUniformesSchema = z.object({ busca: z.string().trim().max(80).optional() });
export async function uniformes(db: Db, ctx: Ctx, q: z.infer<typeof listaUniformesSchema>) {
  const h = await hoje(db, ctx);
  const { rows } = await db.query(
    `SELECT id, person AS pessoa, sector AS setor, item AS peca, size AS tamanho, quantity AS quantidade, issued_at AS entregue_em, issued_by AS entregue_por,
            ($2::date - (issued_at AT TIME ZONE $3)::date) AS dias
       FROM staff_uniform_issues WHERE status = 'em_uso' AND ($1::text IS NULL OR person ILIKE $1 OR sector ILIKE $1)
      ORDER BY lower(person), item, issued_at`, [like(q.busca), h, ctx.timezone]);
  const pessoas = new Map<string, any>();
  for (const r of rows) {
    const k = r.pessoa.toLowerCase();
    if (!pessoas.has(k)) pessoas.set(k, { pessoa: r.pessoa, setor: r.setor, pecas: 0, itens: [] });
    const p = pessoas.get(k); p.pecas += r.quantidade; p.itens.push({ ...r, trocar: r.dias >= 365 });
  }
  return { pessoas: [...pessoas.values()] };
}
export async function fichaUniforme(db: Db, pessoa: string) {
  const p = texto(3, 120).parse(pessoa);
  const { rows } = await db.query(
    `SELECT id, item AS peca, size AS tamanho, quantity AS quantidade, issued_at AS entregue_em, status AS situacao, loss_reason AS motivo, closed_at AS encerrado_em
       FROM staff_uniform_issues WHERE lower(person) = lower($1) ORDER BY issued_at DESC LIMIT 100`, [p]);
  const pendentes = rows.filter((r) => r.situacao === 'em_uso');
  return { pessoa: p, pendentes, historico: rows, pode_desligar: pendentes.length === 0, pecas_pendentes: pendentes.reduce((s, r) => s + r.quantidade, 0) };
}

// ------------------------------------------------------------------ resumo (ADR-469)
export async function resumo(db: Db, ctx: Ctx) {
  const h = await hoje(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM patient_belongings WHERE status = 'guardado') AS pertences_guardados,
            (SELECT count(*)::int FROM patient_belongings WHERE status = 'guardado' AND ($1::date - (received_at AT TIME ZONE $2)::date) >= ${PRAZO_PERTENCE}) AS pertences_esquecidos,
            (SELECT count(*)::int FROM lost_found_items WHERE status = 'guardado') AS achados_guardados,
            (SELECT count(*)::int FROM lost_found_items WHERE status = 'guardado' AND category = ANY($3) ) AS achados_valiosos,
            (SELECT count(*)::int FROM lost_found_items WHERE status = 'guardado' AND (category = 'medicamento' OR ($1::date - found_on) >= ${PRAZO_ACHADO}
                OR (category IN ('documento','dinheiro','joia') AND ($1::date - found_on) >= ${PRAZO_AUTORIDADE}))) AS achados_aguardando_destino,
            (SELECT coalesce(sum(quantity), 0)::int FROM staff_uniform_issues WHERE status = 'em_uso') AS pecas_em_uso,
            (SELECT count(DISTINCT lower(person))::int FROM staff_uniform_issues WHERE status = 'em_uso') AS pessoas_com_uniforme,
            (SELECT count(*)::int FROM staff_uniform_issues WHERE status = 'em_uso' AND ($1::date - (issued_at AT TIME ZONE $2)::date) >= 365) AS entregas_para_trocar`,
    [h, ctx.timezone, VALIOSOS]);
  return { ...r, atencao: r.pertences_esquecidos + r.achados_aguardando_destino };
}
