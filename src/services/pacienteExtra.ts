/**
 * Paciente, leva ADR-534 a 545 (migration 245).
 *  - Unificar cadastros (ADR-534): o duplicado aponta para o certo e sai das buscas; as linhas de toda tabela com patient_id
 *    passam para o certo (patient_merge), menos as que não podem mudar (documento assinado, registro único), que ficam no
 *    antigo e aparecem na ficha do certo. Campos vazios do certo são completados com os do duplicado. Só o admin, com motivo.
 *  - Foto (ADR-535) e documentos digitalizados (ADR-536): arquivo no banco (bytea), com hash; retirar não apaga.
 *  - Pré-cadastro por link (ADR-537): o token só existe no link (o banco guarda o hash); o paciente preenche uma vez; a
 *    recepção confere e grava no cadastro (novo ou existente).
 *  - Alertas (ADR-538), elegibilidade do convênio (ADR-540), linha do tempo (ADR-542), produtividade da recepção (ADR-544)
 *    e cadastros incompletos dos próximos dias (ADR-545).
 */
import { emCarencia } from './carencias.js';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { createPatient, patientCreateSchema as createSchema, patientCreateShape, getPatient, updatePatient, patientUpdateSchema as updateSchema } from './patientAdmin.js';
import { getProcedure } from './catalog.js';
import { evaluateCoverage } from './financial.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const motivo = z.string().trim().min(10, 'Escreva o motivo (10 letras ou mais)').max(500);

/** O cadastro e os que foram unificados nele (para mostrar o que ficou nos antigos). */
export async function idsUnificados(db: Db, id: string): Promise<string[]> {
  const { rows } = await db.query(`SELECT id FROM patients_data WHERE merged_into = $1`, [id]);
  return [id, ...rows.map((r: any) => r.id as string)];
}
async function ativo(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT merged_into FROM patients_data WHERE id = $1`, [id]);
  if (!r) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  if (r.merged_into) throw new AppError(409, 'PACIENTE_UNIFICADO', 'Este cadastro foi unificado em outro: use o cadastro certo');
}

// ------------------------------------------------------------------ unificar cadastros (ADR-534)
export const unificarSchema = z.object({ duplicado_id: z.string().uuid(), motivo }).strict();
const COMPLETAR = ['social_name', 'sex', 'mother_name', 'race_color', 'address_zip', 'address_street', 'address_number', 'address_complement',
  'address_district', 'address_city', 'address_state', 'phone2', 'emergency_name', 'emergency_phone', 'emergency_relation', 'accommodation'];
export async function unificar(db: Db, ctx: Ctx, certoId: string, b: z.infer<typeof unificarSchema>) {
  if (certoId === b.duplicado_id) throw new AppError(422, 'MESMO_CADASTRO', 'Escolha dois cadastros diferentes');
  const { rows } = await db.query(`SELECT id, merged_into FROM patients_data WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[certoId, b.duplicado_id]]);
  if (rows.length !== 2) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado');
  if (rows.some((r: any) => r.merged_into)) throw new AppError(409, 'PACIENTE_UNIFICADO', 'Um dos cadastros já foi unificado');
  const [certo, dup] = [await getPatient(db, certoId), await getPatient(db, b.duplicado_id)];
  const { rows: [m] } = await db.query(`SELECT patient_merge($1, $2) AS r`, [b.duplicado_id, certoId]);
  // campos vazios do certo recebem os do duplicado (CPF, telefone e convênio ficam como estão: são os do certo)
  await db.query(`UPDATE patients_data c SET ${COMPLETAR.map((k) => `${k} = coalesce(c.${k}, d.${k})`).join(', ')}
    FROM patients_data d WHERE c.id = $1 AND d.id = $2`, [certoId, b.duplicado_id]);
  await db.query(`UPDATE patients_data SET merged_into = $1, merged_at = now() WHERE id = $2`, [certoId, b.duplicado_id]);
  await db.query(`INSERT INTO patient_merges (tenant_id, source_id, target_id, reason, moved, kept, merged_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.tenantId, b.duplicado_id, certoId, b.motivo, m.r.movido, m.r.ficou, ator(ctx)]);
  const movidos = Object.values(m.r.movido as Record<string, number>).reduce((a, n) => a + n, 0);
  await audit(db, ctx, { entity: 'patient', entityId: b.duplicado_id, action: 'unificacao', newStatus: 'unificado', reason: b.motivo,
    diff: { unificado_em: certoId, prontuario_certo: certo.prontuario, prontuario_duplicado: dup.prontuario, movidos, ficaram: Object.keys(m.r.ficou) } });
  await audit(db, ctx, { entity: 'patient', entityId: certoId, action: 'unificacao_recebida', reason: b.motivo, diff: { duplicado: b.duplicado_id, movidos } });
  return { paciente: await getPatient(db, certoId), duplicado: { id: dup.id, prontuario: dup.prontuario }, movidos, tabelas: m.r.movido, ficaram: m.r.ficou };
}

// ------------------------------------------------------------------ foto (ADR-535)
const MIMES_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;
const assinatura = (buf: Buffer, mime: string) => (mime === 'image/jpeg' ? buf[0] === 0xff && buf[1] === 0xd8
  : mime === 'image/png' ? buf.subarray(0, 4).toString('hex') === '89504e47'
  : mime === 'image/webp' ? buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP'
  : mime === 'application/pdf' ? buf.subarray(0, 5).toString() === '%PDF-' : false);
const base64 = z.string().max(3_000_000).regex(/^[A-Za-z0-9+/]+=*$/, 'arquivo inválido');
export const fotoSchema = z.object({ mime: z.enum(MIMES_FOTO), conteudo: base64 }).strict();
export async function gravarFoto(db: Db, ctx: Ctx, pacId: string, b: z.infer<typeof fotoSchema>) {
  await ativo(db, pacId);
  const buf = Buffer.from(b.conteudo, 'base64');
  if (buf.length > 300 * 1024) throw new AppError(413, 'FOTO_GRANDE', 'A foto passa de 300 KB: tire de novo ou reduza');
  if (buf.length < 100 || !assinatura(buf, b.mime)) throw new AppError(400, 'ARQUIVO_INVALIDO', 'O arquivo não é uma imagem válida');
  await db.query(`UPDATE patient_photos SET removed_by = $2, removed_at = now() WHERE patient_id = $1 AND removed_at IS NULL`, [pacId, ator(ctx)]);
  const { rows: [r] } = await db.query(`INSERT INTO patient_photos (tenant_id, patient_id, mime, content, sha256, created_by)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`, [ctx.tenantId, pacId, b.mime, buf, sha(buf), ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'foto', diff: { foto_id: r.id, bytes: buf.length } });
  return { id: r.id as string, em: r.created_at as Date };
}
export async function foto(db: Db, pacId: string) {
  const { rows: [r] } = await db.query(`SELECT mime, content, sha256 FROM patient_photos WHERE patient_id = $1 AND removed_at IS NULL
    ORDER BY created_at DESC LIMIT 1`, [pacId]);
  if (!r) throw new AppError(404, 'SEM_FOTO', 'O paciente não tem foto');
  return { mime: r.mime as string, conteudo: r.content as Buffer, sha256: r.sha256 as string };
}
export async function removerFoto(db: Db, ctx: Ctx, pacId: string) {
  const { rowCount } = await db.query(`UPDATE patient_photos SET removed_by = $2, removed_at = now() WHERE patient_id = $1 AND removed_at IS NULL`, [pacId, ator(ctx)]);
  if (!rowCount) throw new AppError(404, 'SEM_FOTO', 'O paciente não tem foto');
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'foto_removida' });
  return { ok: true };
}

// ------------------------------------------------------------------ documentos digitalizados (ADR-536)
export const TIPOS_ANEXO = { documento_identidade: 'Documento de identidade', cpf: 'CPF', carteirinha: 'Carteirinha do convênio',
  comprovante_endereco: 'Comprovante de endereço', pedido_medico: 'Pedido médico', laudo: 'Laudo', exame: 'Exame', termo: 'Termo assinado', outro: 'Outro' } as const;
export const anexoSchema = z.object({
  tipo: z.enum(Object.keys(TIPOS_ANEXO) as [keyof typeof TIPOS_ANEXO]),
  titulo: z.string().trim().min(2).max(120),
  nome_arquivo: z.string().trim().min(1).max(160),
  mime: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  conteudo: base64,
  validade: dia.optional(),
}).strict();
export async function anexar(db: Db, ctx: Ctx, pacId: string, b: z.infer<typeof anexoSchema>) {
  await ativo(db, pacId);
  const buf = Buffer.from(b.conteudo, 'base64');
  if (buf.length > 2 * 1024 * 1024) throw new AppError(413, 'ARQUIVO_GRANDE', 'O arquivo passa de 2 MB: digitalize em resolução menor');
  if (buf.length < 100 || !assinatura(buf, b.mime)) throw new AppError(400, 'ARQUIVO_INVALIDO', 'O arquivo não é um PDF ou imagem válido');
  const { rows: [r] } = await db.query(`INSERT INTO patient_attachments (tenant_id, patient_id, kind, title, file_name, mime, size_bytes, content, sha256, valid_until, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, pacId, b.tipo, b.titulo, b.nome_arquivo.replace(/[\\/:*?"<>|]/g, '_'), b.mime, buf.length, buf, sha(buf), b.validade ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'anexo', diff: { anexo_id: r.id, tipo: b.tipo, bytes: buf.length } });
  return (await anexos(db, pacId)).find((x) => x.id === r.id)!;
}
export async function anexos(db: Db, pacId: string, todos = false) {
  const { rows } = await db.query(`SELECT id, kind, title, file_name, mime, size_bytes, sha256, valid_until::text AS validade, coalesce(valid_until < ${HOJE_SQL}, false) AS vencido, created_by, created_at,
      removed_by, removed_at, removed_reason, patient_id <> $1 AS do_unificado
    FROM patient_attachments WHERE patient_id = ANY($2::uuid[]) ${todos ? '' : 'AND removed_at IS NULL'} ORDER BY created_at DESC`, [pacId, await idsUnificados(db, pacId)]);
  return rows.map((r: any) => ({ id: r.id as string, tipo: r.kind as string, tipo_nome: TIPOS_ANEXO[r.kind as keyof typeof TIPOS_ANEXO], titulo: r.title as string,
    nome_arquivo: r.file_name as string, mime: r.mime as string, bytes: r.size_bytes as number, sha256: r.sha256 as string,
    validade: r.validade as string | null, vencido: r.vencido as boolean, anexado_por: r.created_by as string, anexado_em: r.created_at as Date,
    retirado: r.removed_at ? { por: r.removed_by as string, em: r.removed_at as Date, motivo: r.removed_reason as string } : null, do_cadastro_unificado: r.do_unificado as boolean }));
}
export async function arquivoAnexo(db: Db, pacId: string, anexoId: string) {
  const { rows: [r] } = await db.query(`SELECT file_name, mime, content FROM patient_attachments WHERE id = $1 AND patient_id = ANY($2::uuid[])`,
    [anexoId, await idsUnificados(db, pacId)]);
  if (!r) throw new AppError(404, 'ANEXO_NAO_ENCONTRADO', 'Documento não encontrado');
  return { nome: r.file_name as string, mime: r.mime as string, conteudo: r.content as Buffer };
}
export const retirarAnexoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export async function retirarAnexo(db: Db, ctx: Ctx, pacId: string, anexoId: string, b: z.infer<typeof retirarAnexoSchema>) {
  const { rowCount } = await db.query(`UPDATE patient_attachments SET removed_by = $3, removed_at = now(), removed_reason = $4
    WHERE id = $1 AND patient_id = $2 AND removed_at IS NULL`, [anexoId, pacId, ator(ctx), b.motivo]);
  if (!rowCount) throw new AppError(404, 'ANEXO_NAO_ENCONTRADO', 'Documento não encontrado ou já retirado');
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'anexo_retirado', reason: b.motivo, diff: { anexo_id: anexoId } });
  return { ok: true };
}

// ------------------------------------------------------------------ pré-cadastro por link (ADR-537)
export const preCriarSchema = z.object({ nome: z.string().trim().min(2).max(120), paciente_id: z.string().uuid().optional() }).strict();
export const hashToken = (t: string) => sha(`precadastro:${t}`);
export async function criarPreCadastro(db: Db, ctx: Ctx, b: z.infer<typeof preCriarSchema>, base: string) {
  if (b.paciente_id) await ativo(db, b.paciente_id);
  const token = randomBytes(24).toString('base64url');
  const { rows: [r] } = await db.query(`INSERT INTO patient_preregistrations (tenant_id, token_hash, patient_id, name_hint, expires_at, created_by)
    VALUES ($1,$2,$3,$4, now() + interval '7 days', $5) RETURNING id, expires_at`, [ctx.tenantId, hashToken(token), b.paciente_id ?? null, b.nome, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_preregistration', entityId: r.id, action: 'criacao', reason: b.nome });
  return { id: r.id as string, link: `${base}/portal/cadastro/${token}`, expira_em: r.expires_at as Date };
}
export async function listaPreCadastros(db: Db) {
  const { rows } = await db.query(`SELECT r.id, r.name_hint, r.status, r.expires_at, r.created_by, r.created_at, r.filled_at, r.reviewed_by, r.reviewed_at,
      r.patient_id, p.name AS paciente, r.data
    FROM patient_preregistrations r LEFT JOIN patients p ON p.id = r.patient_id
    WHERE r.status IN ('pendente','preenchido') OR r.created_at > now() - interval '30 days' ORDER BY (r.status = 'preenchido') DESC, r.created_at DESC LIMIT 200`);
  return rows.map((r: any) => ({ id: r.id as string, nome: r.name_hint as string, situacao: r.status === 'pendente' && new Date(r.expires_at) < new Date() ? 'expirado' : r.status,
    expira_em: r.expires_at as Date, criado_por: r.created_by as string, criado_em: r.created_at as Date, preenchido_em: r.filled_at as Date | null,
    conferido_por: r.reviewed_by as string | null, paciente: r.patient_id ? { id: r.patient_id as string, nome: r.paciente as string } : null, dados: r.data ?? null }));
}
/** O que o paciente pode preencher: os mesmos campos do cadastro, menos convênio e prontuário (a recepção confere). */
export const preDadosSchema = z.object({
  nome: z.string().trim().min(3).max(120), nome_social: z.string().trim().max(120).optional(),
  cpf: z.string().trim().max(14).optional(), data_nascimento: dia, sexo: z.enum(['F', 'M']).optional(),
  nome_mae: z.string().trim().max(120).optional(), telefone: z.string().trim().max(20), telefone2: z.string().trim().max(20).optional(),
  email: z.string().trim().max(120).optional(), cep: z.string().trim().max(9).optional(), logradouro: z.string().trim().max(150).optional(),
  numero: z.string().trim().max(15).optional(), complemento: z.string().trim().max(80).optional(), bairro: z.string().trim().max(80).optional(),
  cidade: z.string().trim().max(80).optional(), uf: z.string().trim().max(2).optional(), contato_emergencia: z.string().trim().max(120).optional(),
  parentesco_emergencia: z.string().trim().max(40).optional(), telefone_emergencia: z.string().trim().max(20).optional(),
  convenio_informado: z.string().trim().max(80).optional(), carteirinha: z.string().trim().max(40).optional(),
});
export const conferirPreSchema = z.object({ dados: z.record(z.unknown()), paciente_id: z.string().uuid().optional() }).strict();
export async function conferirPreCadastro(db: Db, ctx: Ctx, id: string, b: z.infer<typeof conferirPreSchema>) {
  const { rows: [r] } = await db.query(`SELECT status, patient_id FROM patient_preregistrations WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw new AppError(404, 'PRE_CADASTRO_NAO_ENCONTRADO', 'Pré-cadastro não encontrado');
  if (r.status !== 'preenchido') throw new AppError(409, 'PRE_CADASTRO_NAO_PREENCHIDO', 'O paciente ainda não preencheu (ou já foi conferido)');
  const alvo = b.paciente_id ?? r.patient_id;
  const campos = new Set(Object.keys(patientCreateShape));   // só os campos do cadastro (o convênio informado é lido pela recepção)
  const limpo = Object.fromEntries(Object.entries(b.dados).filter(([k, v]) => campos.has(k) && v !== '' && v != null));
  const pac = alvo ? await updatePatient(db, ctx, alvo, updateSchema.parse(limpo)) : await createPatient(db, ctx, createSchema.parse(limpo));
  await db.query(`UPDATE patient_preregistrations SET status = 'conferido', patient_id = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1`, [id, pac.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_preregistration', entityId: id, action: 'conferido', diff: { paciente_id: pac.id, novo: !alvo } });
  return { paciente: pac, novo: !alvo };
}
export async function cancelarPreCadastro(db: Db, ctx: Ctx, id: string) {
  const { rowCount } = await db.query(`UPDATE patient_preregistrations SET status = 'cancelado' WHERE id = $1 AND status IN ('pendente','preenchido')`, [id]);
  if (!rowCount) throw new AppError(409, 'PRE_CADASTRO_ENCERRADO', 'O pré-cadastro já foi conferido ou cancelado');
  await audit(db, ctx, { entity: 'patient_preregistration', entityId: id, action: 'cancelado' });
  return { ok: true };
}

// ------------------------------------------------------------------ alertas do paciente (ADR-538)
export const ALERTAS = { interprete: 'Precisa de intérprete', risco_queda: 'Risco de queda', cadeirante: 'Cadeirante', mobilidade_reduzida: 'Mobilidade reduzida',
  deficiencia_auditiva: 'Deficiência auditiva', deficiencia_visual: 'Deficiência visual', autismo: 'Autismo (TEA)', prefere_manha: 'Prefere manhã',
  prefere_tarde: 'Prefere tarde', vip: 'Atenção especial (VIP)', comportamento: 'Atenção ao comportamento', outro: 'Outro' } as const;
export const alertaSchema = z.object({ tipo: z.enum(Object.keys(ALERTAS) as [keyof typeof ALERTAS]), nota: z.string().trim().min(2).max(300).optional() }).strict()
  .refine((b) => b.tipo !== 'outro' || b.nota, { message: 'Descreva o alerta', path: ['nota'] });
export async function alertas(db: Db, pacId: string) {
  const { rows } = await db.query(`SELECT id, kind, note, created_by, created_at FROM patient_flags WHERE patient_id = $1 AND removed_at IS NULL ORDER BY created_at`, [pacId]);
  return rows.map((r: any) => ({ id: r.id as string, tipo: r.kind as string, nome: ALERTAS[r.kind as keyof typeof ALERTAS], nota: r.note as string | null,
    por: r.created_by as string, em: r.created_at as Date }));
}
/** Alertas de vários pacientes de uma vez (agenda, grade do médico). */
export async function alertasDe(db: Db, ids: string[]) {
  if (!ids.length) return {} as Record<string, { tipo: string; nome: string; nota: string | null }[]>;
  const { rows } = await db.query(`SELECT patient_id, kind, note FROM patient_flags WHERE patient_id = ANY($1::uuid[]) AND removed_at IS NULL ORDER BY created_at`, [ids]);
  const out: Record<string, { tipo: string; nome: string; nota: string | null }[]> = {};
  for (const r of rows) (out[r.patient_id] ??= []).push({ tipo: r.kind, nome: ALERTAS[r.kind as keyof typeof ALERTAS], nota: r.note });
  return out;
}
export async function criarAlerta(db: Db, ctx: Ctx, pacId: string, b: z.infer<typeof alertaSchema>) {
  await ativo(db, pacId);
  try {
    const { rows: [r] } = await db.query(`INSERT INTO patient_flags (tenant_id, patient_id, kind, note, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [ctx.tenantId, pacId, b.tipo, b.nota ?? null, ator(ctx)]);
    await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'alerta', reason: b.nota, diff: { alerta_id: r.id, tipo: b.tipo } });
  } catch (e: any) {
    if (e.code === '23505') throw new AppError(409, 'ALERTA_REPETIDO', 'O paciente já tem esse alerta');
    throw e;
  }
  return alertas(db, pacId);
}
export async function retirarAlerta(db: Db, ctx: Ctx, pacId: string, alertaId: string) {
  const { rowCount } = await db.query(`UPDATE patient_flags SET removed_by = $3, removed_at = now() WHERE id = $1 AND patient_id = $2 AND removed_at IS NULL`, [alertaId, pacId, ator(ctx)]);
  if (!rowCount) throw new AppError(404, 'ALERTA_NAO_ENCONTRADO', 'Alerta não encontrado');
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'alerta_retirado', diff: { alerta_id: alertaId } });
  return alertas(db, pacId);
}

// ------------------------------------------------------------------ elegibilidade do convênio (ADR-540)
export const elegSchema = z.object({ data: dia.optional(), procedimento_id: z.string().uuid().optional(), convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional() }).strict();
export async function elegibilidade(db: Db, ctx: Ctx, pacId: string, q: z.infer<typeof elegSchema>) {
  await ativo(db, pacId);
  const { rows: [p] } = await db.query(`SELECT p.insurer_id, p.plan_id, p.card_number, p.card_valid_until::text AS validade,
      i.name AS convenio, i.active AS conv_ativo, pl.name AS plano, (now() AT TIME ZONE $2)::date::text AS hoje
    FROM patients p LEFT JOIN insurers i ON i.id = coalesce($3::uuid, p.insurer_id) LEFT JOIN insurance_plans pl ON pl.id = coalesce($4::uuid, p.plan_id)
    WHERE p.id = $1`, [pacId, ctx.timezone, q.convenio_id ?? null, q.plano_id ?? null]);
  const data = q.data ?? p.hoje;
  const convenioId = q.convenio_id ?? p.insurer_id, planoId = q.plano_id ?? (q.convenio_id ? null : p.plan_id);
  const motivos: { nivel: 'erro' | 'atencao' | 'ok'; texto: string }[] = [];
  const add = (nivel: 'erro' | 'atencao' | 'ok', texto: string) => motivos.push({ nivel, texto });
  if (!convenioId) add('ok', 'Particular: não depende de convênio');
  else {
    if (!p.conv_ativo) add('erro', `O convênio ${p.convenio ?? ''} está inativo no hospital`);
    if (!planoId) add('atencao', 'Plano não informado no cadastro');
    if (!p.card_number) add('atencao', 'Número da carteirinha não informado');
    if (!p.validade) add('atencao', 'Validade da carteirinha não informada');
    else if (p.validade < data) add('erro', `Carteirinha vencida em ${p.validade.split('-').reverse().join('/')}`);
    else {
      const dias = Math.round((Date.parse(p.validade) - Date.parse(data)) / 86400000);
      if (dias <= 30) add('atencao', `A carteirinha vence em ${dias} dia(s), em ${p.validade.split('-').reverse().join('/')}`);
      else add('ok', `Carteirinha válida até ${p.validade.split('-').reverse().join('/')}`);
    }
    const { rows: [cart] } = await db.query(`SELECT 1 FROM patient_attachments WHERE patient_id = $1 AND kind = 'carteirinha' AND removed_at IS NULL
      AND (valid_until IS NULL OR valid_until >= $2::date) LIMIT 1`, [pacId, data]);
    if (!cart) add('atencao', 'Carteirinha não digitalizada (anexe na ficha)');
    if (q.procedimento_id) {
      const proc = await getProcedure(db, q.procedimento_id);
      const cov = await evaluateCoverage(db, { tz: ctx.timezone, procedure: proc, insurerId: convenioId, planId: planoId,
        patient: { insurer_id: convenioId, plan_id: planoId, card_valid_until: p.validade }, startAt: new Date(`${data}T12:00:00Z`) });
      if (!cov.coberto) add('erro', `${proc.name} não é coberto por ${p.convenio}${p.plano ? ` · ${p.plano}` : ''}`);
      else add('ok', `${proc.name} coberto${cov.coparticipacao ? `, com coparticipação de R$ ${cov.coparticipacao.toFixed(2).replace('.', ',')}` : ''}`);
      if (cov.exige_autorizacao) add('atencao', `Exige autorização prévia${cov.prazo_autorizacao_dias ? ` (prazo de ${cov.prazo_autorizacao_dias} dia(s))` : ''}`);
      for (const b of cov.bloqueios) add('erro', b.mensagem);
    }
    // carência do convênio (ADR-563): conta da data de adesão do cadastro
    const tipo = q.procedimento_id ? (await getProcedure(db, q.procedimento_id)).appointment_type : null;
    for (const c of await emCarencia(db, { patientId: pacId, insurerId: convenioId, planId: planoId, tipo, data })) add('erro', c.texto);
  }
  const resultado = motivos.some((m) => m.nivel === 'erro') ? 'inelegivel' : motivos.some((m) => m.nivel === 'atencao') ? 'atencao' : 'elegivel';
  const { rows: [r] } = await db.query(`INSERT INTO eligibility_checks (tenant_id, patient_id, insurer_id, plan_id, procedure_id, service_date, result, reasons, checked_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, checked_at`,
    [ctx.tenantId, pacId, convenioId, planoId, q.procedimento_id ?? null, data, resultado, JSON.stringify(motivos), ator(ctx)]);
  return { id: r.id as string, resultado, data, convenio: convenioId ? [p.convenio, p.plano].filter(Boolean).join(' · ') : 'Particular', motivos, conferido_em: r.checked_at as Date };
}

// ------------------------------------------------------------------ linha do tempo do paciente (ADR-542)
export async function linhaDoTempo(db: Db, ctx: Ctx, pacId: string) {
  const ids = await idsUnificados(db, pacId);
  const { rows } = await db.query(`SELECT * FROM (
      SELECT a.start_at AS em, 'agendamento' AS tipo, pr.name || coalesce(' · ' || pf.name, '') AS titulo, a.status::text AS detalhe, a.id::text AS ref
        FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE a.patient_id = ANY($1::uuid[])
      UNION ALL SELECT issued_at, 'documento', CASE kind WHEN 'atestado' THEN 'Atestado' ELSE 'Declaração de comparecimento' END, code, NULL FROM medical_documents WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT issued_at, 'documento', 'Receita', code, NULL FROM outpatient_prescriptions WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT issued_at, 'documento', 'Encaminhamento', code, NULL FROM referrals WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT issued_at, 'documento', 'Pedido de exames', code, NULL FROM exam_requests WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT created_at, 'anexo', title, kind, id::text FROM patient_attachments WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT created_at, 'alerta', kind, note, NULL FROM patient_flags WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT checked_at, 'elegibilidade', result, NULL, NULL FROM eligibility_checks WHERE patient_id = ANY($1::uuid[])
      UNION ALL SELECT created_at, 'cadastro', action, actor_name, NULL FROM audit_logs
        WHERE entity = 'patient' AND entity_id = ANY($2::text[]) AND action IN ('cadastro','atualizacao_cadastro','unificacao','unificacao_recebida','foto')
    ) t ORDER BY em DESC LIMIT 300`, [ids, ids]);
  const ROT: Record<string, string> = { cadastro: 'Cadastro criado', atualizacao_cadastro: 'Cadastro atualizado', unificacao: 'Cadastro duplicado unificado',
    unificacao_recebida: 'Recebeu um cadastro unificado', foto: 'Foto atualizada', elegivel: 'Elegível', atencao: 'Elegível com atenção', inelegivel: 'Inelegível' };
  void ctx;
  return rows.map((r: any) => ({ em: r.em as Date, tipo: r.tipo as string,
    titulo: r.tipo === 'cadastro' ? ROT[r.titulo] ?? r.titulo : r.tipo === 'alerta' ? `Alerta: ${ALERTAS[r.titulo as keyof typeof ALERTAS] ?? r.titulo}`
      : r.tipo === 'elegibilidade' ? `Elegibilidade: ${ROT[r.titulo] ?? r.titulo}` : r.tipo === 'anexo' ? `Documento anexado: ${r.titulo}` : r.titulo as string,
    detalhe: r.tipo === 'anexo' ? TIPOS_ANEXO[r.detalhe as keyof typeof TIPOS_ANEXO] ?? r.detalhe : (r.detalhe as string | null), ref: r.ref as string | null }));
}

// ------------------------------------------------------------------ produtividade da recepção (ADR-544)
export const prodSchema = z.object({ de: dia, ate: dia }).strict().refine((q) => q.de <= q.ate, 'O início vem antes do fim')
  .refine((q) => (Date.parse(q.ate) - Date.parse(q.de)) / 86400000 <= 92, 'Até 92 dias por consulta');
export async function produtividade(db: Db, ctx: Ctx, q: z.infer<typeof prodSchema>) {
  const { rows } = await db.query(`
    WITH l AS (SELECT l.actor_name, l.entity, l.action, l.entity_id, l.created_at FROM audit_logs l
      WHERE l.created_at >= ($1::date::timestamp AT TIME ZONE $3) AND l.created_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
        AND l.actor_type <> 'sistema' AND l.actor_name IS NOT NULL AND l.actor_name NOT ILIKE '%(bot)%'
        AND ((l.entity = 'appointment' AND l.action IN ('criacao','reagendamento','confirmacao','em_atendimento','cancelado','faltou'))
          OR (l.entity = 'patient' AND l.action IN ('cadastro','atualizacao_cadastro','unificacao'))))
    SELECT l.actor_name AS atendente,
      count(*) FILTER (WHERE entity = 'appointment' AND action = 'criacao')::int AS agendamentos,
      count(*) FILTER (WHERE entity = 'appointment' AND action = 'reagendamento')::int AS remarcacoes,
      count(*) FILTER (WHERE entity = 'appointment' AND action = 'confirmacao')::int AS confirmacoes,
      count(*) FILTER (WHERE entity = 'appointment' AND action = 'em_atendimento')::int AS checkins,
      count(*) FILTER (WHERE entity = 'appointment' AND action = 'cancelado')::int AS cancelamentos,
      count(*) FILTER (WHERE entity = 'patient' AND action = 'cadastro')::int AS cadastros,
      count(*) FILTER (WHERE entity = 'patient' AND action IN ('atualizacao_cadastro','unificacao'))::int AS atualizacoes,
      round(avg(extract(epoch FROM (l.created_at - a.start_at)) / 60) FILTER (WHERE l.action = 'em_atendimento' AND a.start_at IS NOT NULL))::int AS atraso_checkin_min,
      count(DISTINCT (l.created_at AT TIME ZONE $3)::date)::int AS dias
    FROM l LEFT JOIN appointments a ON l.entity = 'appointment' AND l.action = 'em_atendimento' AND a.id::text = l.entity_id
    GROUP BY l.actor_name ORDER BY count(*) DESC LIMIT 100`, [q.de, q.ate, ctx.timezone]);
  const tot = rows.reduce((t: any, r: any) => { for (const k of ['agendamentos', 'remarcacoes', 'confirmacoes', 'checkins', 'cancelamentos', 'cadastros', 'atualizacoes']) t[k] = (t[k] ?? 0) + r[k]; return t; }, {});
  return { de: q.de, ate: q.ate, atendentes: rows, totais: tot };
}

// ------------------------------------------------------------------ cadastros incompletos dos próximos dias (ADR-545)
export const incSchema = z.object({ dias: z.coerce.number().int().min(1).max(30).default(7) });
export async function incompletos(db: Db, ctx: Ctx, q: z.infer<typeof incSchema>) {
  const { rows } = await db.query(`
    SELECT p.id, p.name AS nome, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, min(a.start_at) AS proximo, count(a.id)::int AS agendamentos,
      array_remove(ARRAY[CASE WHEN pd.mother_name IS NULL THEN 'nome da mãe' END, CASE WHEN pd.sex IS NULL THEN 'sexo' END,
        CASE WHEN pd.race_color IS NULL THEN 'raça/cor' END, CASE WHEN pd.address_zip IS NULL OR pd.address_number IS NULL THEN 'endereço' END,
        CASE WHEN p.cpf IS NULL THEN 'CPF' END,
        CASE WHEN p.insurer_id IS NOT NULL AND (p.card_number IS NULL OR p.card_valid_until IS NULL) THEN 'carteirinha' END,
        CASE WHEN p.insurer_id IS NOT NULL AND p.card_valid_until < (min(a.start_at) AT TIME ZONE $2)::date THEN 'carteirinha vencida' END], NULL) AS falta
    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN patients_data pd ON pd.id = p.id
    WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() AND a.start_at < now() + make_interval(days => $1)
    GROUP BY p.id, p.name, p.medical_record, p.phone_whatsapp, p.cpf, p.insurer_id, p.card_number, p.card_valid_until, pd.mother_name, pd.sex, pd.race_color, pd.address_zip, pd.address_number
    ORDER BY min(a.start_at) LIMIT 500`, [q.dias, ctx.timezone]);
  const lista = rows.filter((r: any) => r.falta.length).map((r: any) => ({ id: r.id as string, nome: r.nome as string, prontuario: r.prontuario as string,
    telefone: r.telefone as string | null, proximo: r.proximo as Date, agendamentos: r.agendamentos as number, falta: r.falta as string[] }));
  return { dias: q.dias, total_agendados: rows.length, incompletos: lista };
}
