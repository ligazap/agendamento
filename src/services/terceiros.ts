/**
 * Prestadores terceirizados, obras com avaliação de risco (ICRA) e capelania (ADR-481 a ADR-490).
 *  - Terceirizados: empresa com contrato vigente (admin cadastra); trabalhador com ASO e treinamento NR-32 válidos;
 *    a portaria só registra a entrada com contrato, ASO e NR-32 em dia, um acesso aberto por trabalhador.
 *  - Obras: classe ICRA pela matriz tipo da obra (A a D) x grupo de risco da área; medidas exigidas por classe;
 *    classes III e IV só começam com a liberação da CCIH (admin); inspeção com as medidas; falha suspende a obra.
 *  - Capelania: pedido com consentimento do paciente, um aberto por paciente, prazo de 2 h (urgente) ou 24 h (rotina);
 *    registro do apoio prestado, sem conteúdo da conversa nem dado clínico.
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

// ------------------------------------------------------------------ terceirizados (ADR-481 a ADR-483)
export const SERVICOS = ['limpeza', 'manutencao', 'obras', 'seguranca', 'alimentacao', 'engenharia_clinica', 'ti', 'outro'] as const;
const soDigitos = (s: string) => s.replace(/\D/g, '');
/** CNPJ com os dois dígitos verificadores. */
export function cnpjValido(c: string) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...base].reduce((s, d, i) => s + Number(d) * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(c.slice(0, 12));
  return d1 === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}
export const empresaSchema = z.object({ nome: texto(3, 120), cnpj: texto(14, 18), servico: z.enum(SERVICOS), contrato_ate: data }).strict();
export async function cadastrarEmpresa(db: Db, ctx: Ctx, b: z.infer<typeof empresaSchema>) {
  const cnpj = soDigitos(b.cnpj);
  if (!cnpjValido(cnpj)) throw new AppError(400, 'CNPJ_INVALIDO', 'CNPJ inválido');
  if (b.contrato_ate < await hojeDe(db, ctx)) throw new AppError(400, 'CONTRATO_VENCIDO', 'O contrato já está vencido');
  const { rows: [ja] } = await db.query(`SELECT name FROM contractor_companies WHERE cnpj = $1`, [cnpj]);
  if (ja) throw new AppError(409, 'EMPRESA_EXISTENTE', `CNPJ já cadastrado (${ja.name})`);
  const { rows: [r] } = await db.query(
    `INSERT INTO contractor_companies (tenant_id, name, cnpj, service, contract_until, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.nome, cnpj, b.servico, b.contrato_ate, nome(ctx)]);
  await audit(db, ctx, { entity: 'contractor_company', entityId: r.id, action: 'cadastrar_empresa', diff: { servico: b.servico, contrato_ate: b.contrato_ate } });
  return { id: r.id as string };
}
export const contratoSchema = z.object({ contrato_ate: data }).strict();
export async function renovarContrato(db: Db, ctx: Ctx, id: string, b: z.infer<typeof contratoSchema>) {
  if (b.contrato_ate < await hojeDe(db, ctx)) throw new AppError(400, 'CONTRATO_VENCIDO', 'A nova data já passou');
  const { rows: [r] } = await db.query(`UPDATE contractor_companies SET contract_until = $2 WHERE id = $1 AND active RETURNING id`, [id, b.contrato_ate]);
  if (!r) throw new AppError(404, 'EMPRESA_NAO_ENCONTRADA', 'Empresa ativa não encontrada');
  await audit(db, ctx, { entity: 'contractor_company', entityId: id, action: 'renovar_contrato', diff: b });
  return { ok: true };
}
export const trabalhadorSchema = z.object({ empresa_id: z.string().uuid(), nome: texto(3, 120), doc_final: z.string().regex(/^[0-9A-Za-z]{4}$/, '4 últimos caracteres do documento'),
  funcao: texto(2, 60), aso_ate: data, nr32_ate: data }).strict();
export async function cadastrarTrabalhador(db: Db, ctx: Ctx, b: z.infer<typeof trabalhadorSchema>) {
  const hoje = await hojeDe(db, ctx);
  if (b.aso_ate < hoje) throw new AppError(400, 'ASO_VENCIDO', 'O ASO já está vencido');
  if (b.nr32_ate < hoje) throw new AppError(400, 'NR32_VENCIDO', 'O treinamento NR-32 já está vencido');
  const { rows: [e] } = await db.query(`SELECT id FROM contractor_companies WHERE id = $1 AND active`, [b.empresa_id]);
  if (!e) throw new AppError(404, 'EMPRESA_NAO_ENCONTRADA', 'Empresa ativa não encontrada');
  const { rows: [ja] } = await db.query(`SELECT 1 FROM contractor_workers WHERE company_id = $1 AND lower(name) = lower($2) AND doc_last4 = $3 AND active`, [b.empresa_id, b.nome, b.doc_final]);
  if (ja) throw new AppError(409, 'TRABALHADOR_EXISTENTE', `${b.nome} já está cadastrado(a) nesta empresa`);
  const { rows: [r] } = await db.query(
    `INSERT INTO contractor_workers (tenant_id, company_id, name, doc_last4, job, aso_until, nr32_until, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, b.empresa_id, b.nome, b.doc_final, b.funcao, b.aso_ate, b.nr32_ate, nome(ctx)]);
  await audit(db, ctx, { entity: 'contractor_worker', entityId: r.id, action: 'cadastrar_trabalhador', diff: { empresa_id: b.empresa_id, aso_ate: b.aso_ate, nr32_ate: b.nr32_ate } });
  return { id: r.id as string };
}
export const documentosSchema = z.object({ aso_ate: data.optional(), nr32_ate: data.optional() }).strict()
  .refine((x) => x.aso_ate || x.nr32_ate, 'Informe o ASO ou o NR-32');
export async function atualizarDocumentos(db: Db, ctx: Ctx, id: string, b: z.infer<typeof documentosSchema>) {
  const hoje = await hojeDe(db, ctx);
  if ((b.aso_ate && b.aso_ate < hoje) || (b.nr32_ate && b.nr32_ate < hoje)) throw new AppError(400, 'DOCUMENTO_VENCIDO', 'A nova validade já passou');
  const { rows: [r] } = await db.query(
    `UPDATE contractor_workers SET aso_until = coalesce($2::date, aso_until), nr32_until = coalesce($3::date, nr32_until) WHERE id = $1 AND active RETURNING id`,
    [id, b.aso_ate ?? null, b.nr32_ate ?? null]);
  if (!r) throw new AppError(404, 'TRABALHADOR_NAO_ENCONTRADO', 'Trabalhador ativo não encontrado');
  await audit(db, ctx, { entity: 'contractor_worker', entityId: id, action: 'atualizar_documentos', diff: b });
  return { ok: true };
}
export const inativarSchema = z.object({ motivo: texto(3, 200) }).strict();
export async function inativarTrabalhador(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inativarSchema>) {
  const { rows: [aberto] } = await db.query(`SELECT 1 FROM contractor_access WHERE worker_id = $1 AND exited_at IS NULL`, [id]);
  if (aberto) throw new AppError(409, 'TRABALHADOR_DENTRO', 'Registre a saída antes de inativar');
  const { rows: [r] } = await db.query(`UPDATE contractor_workers SET active = false WHERE id = $1 AND active RETURNING id`, [id]);
  if (!r) throw new AppError(409, 'TRABALHADOR_INATIVO', 'Trabalhador não encontrado ou já inativo');
  await audit(db, ctx, { entity: 'contractor_worker', entityId: id, action: 'inativar_trabalhador', reason: b.motivo });
  return { ok: true };
}
export async function terceiros(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: empresas } = await db.query(
    `SELECT id, name AS nome, cnpj, service AS servico, contract_until::text AS contrato_ate, (contract_until - $1::date) AS dias_contrato
       FROM contractor_companies WHERE active ORDER BY lower(name)`, [hoje]);
  const { rows: trabalhadores } = await db.query(
    `SELECT w.id, w.company_id AS empresa_id, c.name AS empresa, w.name AS nome, w.doc_last4 AS doc_final, w.job AS funcao,
            w.aso_until::text AS aso_ate, w.nr32_until::text AS nr32_ate, (least(w.aso_until, w.nr32_until) - $1::date) AS dias_docs,
            c.contract_until < $1::date AS contrato_vencido,
            (SELECT json_build_object('id', a.id, 'area', a.area, 'entrada', a.entered_at) FROM contractor_access a WHERE a.worker_id = w.id AND a.exited_at IS NULL) AS dentro
       FROM contractor_workers w JOIN contractor_companies c ON c.id = w.company_id
      WHERE w.active AND c.active ORDER BY lower(c.name), lower(w.name)`, [hoje]);
  const sit = (d: number) => (d < 0 ? 'vencido' : d <= 30 ? 'a_vencer' : 'em_dia');
  return {
    empresas: empresas.map((e) => ({ ...e, contrato: sit(e.dias_contrato) })),
    trabalhadores: trabalhadores.map((t) => ({ ...t, documentos: sit(t.dias_docs), liberado: t.dias_docs >= 0 && !t.contrato_vencido })),
  };
}
export const entradaSchema = z.object({ area: texto(2, 80) }).strict();
export async function registrarEntrada(db: Db, ctx: Ctx, id: string, b: z.infer<typeof entradaSchema>) {
  const hoje = await hojeDe(db, ctx);
  const { rows: [w] } = await db.query(
    `SELECT w.name, w.active, w.aso_until::text AS aso, w.nr32_until::text AS nr32, c.contract_until::text AS contrato, c.active AS empresa_ativa, c.name AS empresa
       FROM contractor_workers w JOIN contractor_companies c ON c.id = w.company_id WHERE w.id = $1`, [id]);
  if (!w) throw new AppError(404, 'TRABALHADOR_NAO_ENCONTRADO', 'Trabalhador não encontrado');
  if (!w.active || !w.empresa_ativa) throw new AppError(409, 'TRABALHADOR_INATIVO', `${w.name} não está ativo(a)`);
  if (w.contrato < hoje) throw new AppError(409, 'CONTRATO_VENCIDO', `O contrato de ${w.empresa} venceu: entrada não liberada`);
  if (w.aso < hoje) throw new AppError(409, 'ASO_VENCIDO', `ASO de ${w.name} vencido: entrada não liberada`);
  if (w.nr32 < hoje) throw new AppError(409, 'NR32_VENCIDO', `Treinamento NR-32 de ${w.name} vencido: entrada não liberada`);
  const { rows: [aberto] } = await db.query(`SELECT area FROM contractor_access WHERE worker_id = $1 AND exited_at IS NULL`, [id]);
  if (aberto) throw new AppError(409, 'JA_DENTRO', `${w.name} já está dentro (${aberto.area})`);
  const { rows: [r] } = await db.query(`INSERT INTO contractor_access (tenant_id, worker_id, area, entered_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, id, b.area, nome(ctx)]);
  await audit(db, ctx, { entity: 'contractor_worker', entityId: id, action: 'entrada_terceiro', diff: { area: b.area } });
  return { id: r.id as string, nome: w.name as string, empresa: w.empresa as string };
}
export async function registrarSaida(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`UPDATE contractor_access SET exited_at = now(), exited_by = $2 WHERE worker_id = $1 AND exited_at IS NULL RETURNING id`, [id, nome(ctx)]);
  if (!r) throw new AppError(409, 'NAO_ESTA_DENTRO', 'Não há entrada aberta para este trabalhador');
  await audit(db, ctx, { entity: 'contractor_worker', entityId: id, action: 'saida_terceiro' });
  return { ok: true };
}

// ------------------------------------------------------------------ obras e ICRA (ADR-484 a ADR-486)
export const TIPOS_OBRA = ['A', 'B', 'C', 'D'] as const;
export const GRUPOS_RISCO = ['baixo', 'medio', 'alto', 'altissimo'] as const;
/** Matriz ICRA (classe III/IV da matriz original vira IV: o lado seguro). Linhas: grupo de risco; colunas: tipo A a D. */
const MATRIZ: Record<(typeof GRUPOS_RISCO)[number], string[]> = {
  baixo: ['I', 'II', 'II', 'IV'], medio: ['I', 'II', 'III', 'IV'], alto: ['I', 'II', 'IV', 'IV'], altissimo: ['II', 'IV', 'IV', 'IV'],
};
const MEDIDAS: Record<string, string[]> = {
  I: ['minimizar_poeira', 'recolocar_forro'],
  II: ['minimizar_poeira', 'recolocar_forro', 'umidificar_superficies', 'vedar_portas_dutos', 'tapete_adesivo'],
  III: ['minimizar_poeira', 'recolocar_forro', 'umidificar_superficies', 'vedar_portas_dutos', 'tapete_adesivo', 'barreira_rigida', 'pressao_negativa', 'entulho_coberto'],
  IV: ['minimizar_poeira', 'recolocar_forro', 'umidificar_superficies', 'vedar_portas_dutos', 'tapete_adesivo', 'barreira_rigida', 'pressao_negativa', 'entulho_coberto', 'antecamara', 'troca_roupa_equipe'],
};
export function classeIcra(tipo: (typeof TIPOS_OBRA)[number], grupo: (typeof GRUPOS_RISCO)[number]) {
  const classe = MATRIZ[grupo][TIPOS_OBRA.indexOf(tipo)];
  return { classe, medidas: MEDIDAS[classe], exige_ccih: classe === 'III' || classe === 'IV' };
}
export const obraSchema = z.object({ titulo: texto(5, 120), local: texto(2, 80), tipo: z.enum(TIPOS_OBRA), grupo_risco: z.enum(GRUPOS_RISCO),
  empresa_id: z.string().uuid().optional(), inicio_previsto: data, fim_previsto: data }).strict();
export async function abrirObra(db: Db, ctx: Ctx, b: z.infer<typeof obraSchema>) {
  const hoje = await hojeDe(db, ctx);
  if (b.inicio_previsto < hoje) throw new AppError(400, 'DATA_NO_PASSADO', 'O início previsto não pode ser no passado');
  if (b.fim_previsto < b.inicio_previsto) throw new AppError(400, 'PERIODO_INVALIDO', 'O fim previsto precisa ser depois do início');
  if (b.empresa_id) {
    const { rows: [e] } = await db.query(`SELECT 1 FROM contractor_companies WHERE id = $1 AND active`, [b.empresa_id]);
    if (!e) throw new AppError(404, 'EMPRESA_NAO_ENCONTRADA', 'Empresa ativa não encontrada');
  }
  const { classe, medidas, exige_ccih } = classeIcra(b.tipo, b.grupo_risco);
  const code = await codigo(db, ctx, 'OB');
  const { rows: [r] } = await db.query(
    `INSERT INTO works (tenant_id, code, title, location, work_type, risk_group, icra_class, measures, company_id, planned_start, planned_end, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [ctx.tenantId, code, b.titulo, b.local, b.tipo, b.grupo_risco, classe, medidas, b.empresa_id ?? null, b.inicio_previsto, b.fim_previsto, exige_ccih ? 'planejada' : 'liberada', nome(ctx)]);
  await audit(db, ctx, { entity: 'work', entityId: r.id, action: 'abrir_obra', diff: { codigo: code, classe, tipo: b.tipo, grupo_risco: b.grupo_risco } });
  return { id: r.id as string, codigo: code, classe, medidas, exige_ccih };
}
export const notaSchema = z.object({ obs: texto(5, 300) }).strict();
async function obra(db: Db, id: string) {
  const { rows: [o] } = await db.query(
    `SELECT w.*, c.contract_until::text AS contrato, c.active AS empresa_ativa FROM works w LEFT JOIN contractor_companies c ON c.id = w.company_id WHERE w.id = $1 FOR UPDATE OF w`, [id]);
  if (!o) throw new AppError(404, 'OBRA_NAO_ENCONTRADA', 'Obra não encontrada');
  return o;
}
export async function liberarObra(db: Db, ctx: Ctx, id: string, b: z.infer<typeof notaSchema>) {
  const o = await obra(db, id);
  if (o.status !== 'planejada') throw new AppError(409, 'SITUACAO_INVALIDA', 'Só a obra planejada aguarda a liberação da CCIH');
  await db.query(`UPDATE works SET status = 'liberada', approved_by = $2, approved_at = now(), status_note = $3 WHERE id = $1`, [id, nome(ctx), b.obs]);
  await audit(db, ctx, { entity: 'work', entityId: id, action: 'liberar_obra_ccih', reason: b.obs });
  return { ok: true };
}
export async function iniciarObra(db: Db, ctx: Ctx, id: string) {
  const o = await obra(db, id);
  if (o.status === 'planejada') throw new AppError(409, 'AGUARDA_CCIH', `Obra classe ${o.icra_class}: precisa da liberação da CCIH antes de começar`);
  if (o.status !== 'liberada') throw new AppError(409, 'SITUACAO_INVALIDA', 'A obra não está liberada para começar');
  if (o.company_id && (!o.empresa_ativa || o.contrato < await hojeDe(db, ctx))) throw new AppError(409, 'CONTRATO_VENCIDO', 'O contrato da empresa da obra está vencido');
  await db.query(`UPDATE works SET status = 'em_andamento', started_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'work', entityId: id, action: 'iniciar_obra' });
  return { ok: true };
}
export const inspecaoSchema = z.object({ conferidas: z.record(z.string(), z.boolean()), obs: texto(5, 300).optional() }).strict();
export async function inspecionar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inspecaoSchema>) {
  const o = await obra(db, id);
  if (!['em_andamento', 'suspensa'].includes(o.status)) throw new AppError(409, 'SITUACAO_INVALIDA', 'Só a obra em andamento ou suspensa é inspecionada');
  const faltam = (o.measures as string[]).filter((m) => !(m in b.conferidas));
  if (faltam.length) throw new AppError(400, 'MEDIDAS_INCOMPLETAS', `Confira todas as medidas da classe ${o.icra_class}: falta ${faltam.join(', ')}`);
  const falhas = (o.measures as string[]).filter((m) => !b.conferidas[m]);
  const ok = falhas.length === 0;
  if (!ok && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Descreva o que está fora do padrão');
  const checks = Object.fromEntries((o.measures as string[]).map((m) => [m, !!b.conferidas[m]]));
  await db.query(`INSERT INTO work_inspections (tenant_id, work_id, checks, ok, note, inspected_by) VALUES ($1,$2,$3,$4,$5,$6)`,
    [ctx.tenantId, id, JSON.stringify(checks), ok, b.obs ?? null, nome(ctx)]);
  let situacao = o.status as string;
  if (!ok && o.status === 'em_andamento') {
    situacao = 'suspensa';
    await db.query(`UPDATE works SET status = 'suspensa', status_note = $2 WHERE id = $1`, [id, `Inspeção: ${b.obs}`.slice(0, 300)]);
  }
  await audit(db, ctx, { entity: 'work', entityId: id, action: ok ? 'inspecao_ok' : 'inspecao_falha', diff: { falhas } });
  return { ok, falhas, situacao };
}
export async function retomarObra(db: Db, ctx: Ctx, id: string, b: z.infer<typeof notaSchema>) {
  const o = await obra(db, id);
  if (o.status !== 'suspensa') throw new AppError(409, 'SITUACAO_INVALIDA', 'Só a obra suspensa é retomada');
  const { rows: [u] } = await db.query(`SELECT ok FROM work_inspections WHERE work_id = $1 ORDER BY inspected_at DESC LIMIT 1`, [id]);
  if (!u?.ok) throw new AppError(409, 'INSPECAO_PENDENTE', 'Faça uma inspeção com todas as medidas em ordem antes de retomar');
  await db.query(`UPDATE works SET status = 'em_andamento', status_note = $2 WHERE id = $1`, [id, b.obs]);
  await audit(db, ctx, { entity: 'work', entityId: id, action: 'retomar_obra', reason: b.obs });
  return { ok: true };
}
export const encerrarObraSchema = z.object({ acao: z.enum(['concluir', 'cancelar']), obs: texto(5, 300) }).strict();
export async function encerrarObra(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarObraSchema>) {
  const o = await obra(db, id);
  if (b.acao === 'concluir' && !['em_andamento', 'suspensa'].includes(o.status)) throw new AppError(409, 'SITUACAO_INVALIDA', 'Só a obra começada é concluída');
  if (b.acao === 'cancelar' && !['planejada', 'liberada'].includes(o.status)) throw new AppError(409, 'SITUACAO_INVALIDA', 'Só a obra que não começou é cancelada');
  await db.query(`UPDATE works SET status = $2, finished_at = CASE WHEN $2 = 'concluida' THEN now() ELSE finished_at END, status_note = $3 WHERE id = $1`,
    [id, b.acao === 'concluir' ? 'concluida' : 'cancelada', b.obs]);
  await audit(db, ctx, { entity: 'work', entityId: id, action: b.acao === 'concluir' ? 'concluir_obra' : 'cancelar_obra', reason: b.obs });
  return { ok: true };
}
export async function obras(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows } = await db.query(
    `SELECT w.id, w.code AS codigo, w.title AS titulo, w.location AS local, w.work_type AS tipo, w.risk_group AS grupo_risco, w.icra_class AS classe, w.measures AS medidas,
            c.name AS empresa, w.planned_start::text AS inicio_previsto, w.planned_end::text AS fim_previsto, w.status AS situacao, w.status_note AS obs,
            w.approved_by AS liberada_por, w.planned_end < $1::date AND w.status IN ('em_andamento','suspensa') AS atrasada,
            (SELECT json_build_object('em', i.inspected_at, 'ok', i.ok, 'por', i.inspected_by) FROM work_inspections i WHERE i.work_id = w.id ORDER BY i.inspected_at DESC LIMIT 1) AS ultima_inspecao,
            EXISTS (SELECT 1 FROM work_inspections i WHERE i.work_id = w.id AND (i.inspected_at AT TIME ZONE $2)::date = $1::date) AS inspecionada_hoje
       FROM works w LEFT JOIN contractor_companies c ON c.id = w.company_id
      WHERE w.status NOT IN ('concluida','cancelada') OR w.finished_at > now() - interval '30 days' OR w.created_at > now() - interval '30 days'
      ORDER BY CASE w.status WHEN 'suspensa' THEN 0 WHEN 'em_andamento' THEN 1 WHEN 'planejada' THEN 2 WHEN 'liberada' THEN 3 ELSE 4 END, w.planned_start`, [hoje, ctx.timezone]);
  return { obras: rows };
}

// ------------------------------------------------------------------ capelania (ADR-487 a ADR-489)
export const PRAZO_HORAS = { urgente: 2, rotina: 24 } as const;
export const APOIOS = ['escuta', 'oracao', 'sacramento', 'apoio_familia', 'encaminhamento_lider'] as const;
export const pedidoSchema = z.object({ paciente_id: z.string().uuid(), local: texto(2, 80), credo: texto(2, 60).optional(),
  pedido_por: z.enum(['paciente', 'familiar', 'equipe']), consentimento: z.boolean(), prioridade: z.enum(['rotina', 'urgente']) }).strict();
export async function pedirCapelania(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  if (!b.consentimento) throw new AppError(400, 'CONSENTIMENTO_OBRIGATORIO', 'A visita da capelania só é marcada com o consentimento do paciente (ou do responsável, se ele não puder responder)');
  const { rows: [p] } = await db.query(`SELECT name FROM patients_data WHERE id = $1`, [b.paciente_id]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  const { rows: [ja] } = await db.query(`SELECT code FROM chaplaincy_requests WHERE patient_id = $1 AND status = 'aberto'`, [b.paciente_id]);
  if (ja) throw new AppError(409, 'PEDIDO_ABERTO', `Já há um pedido aberto para este paciente (${ja.code})`);
  const code = await codigo(db, ctx, 'CP');
  const { rows: [r] } = await db.query(
    `INSERT INTO chaplaincy_requests (tenant_id, code, patient_id, location, faith, requested_by, consent, priority, due_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,true,$7, now() + make_interval(hours => $8), $9) RETURNING id, due_at`,
    [ctx.tenantId, code, b.paciente_id, b.local, b.credo ?? null, b.pedido_por, b.prioridade, PRAZO_HORAS[b.prioridade], nome(ctx)]);
  await audit(db, ctx, { entity: 'chaplaincy_request', entityId: r.id, action: 'pedir_capelania', diff: { codigo: code, prioridade: b.prioridade, pedido_por: b.pedido_por } });
  return { id: r.id as string, codigo: code, prazo: r.due_at };
}
export const fecharPedidoSchema = z.object({ acao: z.enum(['atender', 'recusado', 'cancelar']), apoio: z.array(z.enum(APOIOS)).min(1).max(5).optional(), obs: texto(3, 300).optional() }).strict();
export async function fecharPedido(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fecharPedidoSchema>) {
  if (b.acao === 'atender' && !b.apoio) throw new AppError(400, 'APOIO_OBRIGATORIO', 'Marque o apoio prestado (escuta, oração, sacramento...)');
  if (b.acao !== 'atender' && !b.obs) throw new AppError(400, 'OBS_OBRIGATORIA', 'Informe o motivo');
  const status = { atender: 'atendido', recusado: 'recusado', cancelar: 'cancelado' }[b.acao];
  const { rows: [r] } = await db.query(
    `UPDATE chaplaincy_requests SET status = $2, support = $3, closing_note = $4, closed_by = $5, closed_at = now()
      WHERE id = $1 AND status = 'aberto' RETURNING closed_at > due_at AS fora_do_prazo`,
    [id, status, b.acao === 'atender' ? [...new Set(b.apoio)] : null, b.obs ?? null, nome(ctx)]);
  if (!r) throw new AppError(409, 'PEDIDO_FECHADO', 'Pedido não encontrado ou já fechado');
  await audit(db, ctx, { entity: 'chaplaincy_request', entityId: id, action: `capelania_${status}`, diff: { apoio: b.apoio ?? null, fora_do_prazo: r.fora_do_prazo } });
  return { ok: true, fora_do_prazo: r.fora_do_prazo as boolean };
}
export async function capelania(db: Db) {
  const { rows: abertos } = await db.query(
    `SELECT r.id, r.code AS codigo, p.name AS paciente, r.location AS local, r.faith AS credo, r.requested_by AS pedido_por, r.priority AS prioridade,
            r.due_at AS prazo, r.due_at < now() AS atrasado, r.created_at AS em
       FROM chaplaincy_requests r JOIN patients_data p ON p.id = r.patient_id WHERE r.status = 'aberto'
      ORDER BY r.due_at`);
  const { rows: recentes } = await db.query(
    `SELECT r.code AS codigo, p.name AS paciente, r.status AS situacao, r.support AS apoio, r.closed_at AS em, r.closed_at > r.due_at AS fora_do_prazo
       FROM chaplaincy_requests r JOIN patients_data p ON p.id = r.patient_id WHERE r.status <> 'aberto' AND r.closed_at > now() - interval '7 days'
      ORDER BY r.closed_at DESC LIMIT 20`);
  const { rows: [ind] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'atendido')::int AS atendidos_30d,
            count(*) FILTER (WHERE status = 'atendido' AND closed_at <= due_at)::int AS no_prazo_30d,
            round(avg(extract(epoch FROM closed_at - created_at) / 3600.0) FILTER (WHERE status = 'atendido'), 1)::float AS horas_medias
       FROM chaplaincy_requests WHERE created_at > now() - interval '30 days'`);
  return { abertos, recentes, indicadores: { ...ind, pct_no_prazo: ind.atendidos_30d ? Math.round((ind.no_prazo_30d / ind.atendidos_30d) * 100) : null } };
}

// ------------------------------------------------------------------ resumo e contador (ADR-490)
export async function resumo(db: Db, ctx: Ctx) {
  const hoje = await hojeDe(db, ctx);
  const { rows: [r] } = await db.query(
    `SELECT (SELECT count(*)::int FROM contractor_access WHERE exited_at IS NULL) AS terceiros_dentro,
            (SELECT count(*)::int FROM contractor_workers w JOIN contractor_companies c ON c.id = w.company_id
              WHERE w.active AND c.active AND least(w.aso_until, w.nr32_until) < $1::date) AS documentos_vencidos,
            (SELECT count(*)::int FROM contractor_workers w JOIN contractor_companies c ON c.id = w.company_id
              WHERE w.active AND c.active AND least(w.aso_until, w.nr32_until) BETWEEN $1::date AND $1::date + 30) AS documentos_a_vencer,
            (SELECT count(*)::int FROM contractor_companies WHERE active AND contract_until BETWEEN $1::date AND $1::date + 30) AS contratos_a_vencer,
            (SELECT count(*)::int FROM works WHERE status = 'em_andamento') AS obras_em_andamento,
            (SELECT count(*)::int FROM works WHERE status = 'suspensa') AS obras_suspensas,
            (SELECT count(*)::int FROM works WHERE status = 'planejada') AS obras_aguardando_ccih,
            (SELECT count(*)::int FROM works w WHERE w.status = 'em_andamento' AND NOT EXISTS (
               SELECT 1 FROM work_inspections i WHERE i.work_id = w.id AND (i.inspected_at AT TIME ZONE $2)::date = $1::date)) AS obras_sem_inspecao_hoje,
            (SELECT count(*)::int FROM chaplaincy_requests WHERE status = 'aberto') AS capelania_abertos,
            (SELECT count(*)::int FROM chaplaincy_requests WHERE status = 'aberto' AND due_at < now()) AS capelania_atrasados`, [hoje, ctx.timezone]);
  return { ...r, atencao: r.obras_suspensas + r.capelania_atrasados + r.documentos_vencidos };
}
