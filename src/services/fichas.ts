/**
 * Fichas por especialidade (ADR-698).
 *  - O administrador monta a ficha (números, escolhas, textos, o que é obrigatório). Mudou um campo, sobe a versão.
 *  - Preenchida, a ficha guarda a cópia dos campos daquela versão, é assinada e não se altera: a correção substitui a anterior, com motivo.
 *  - Campo numérico marcado vira gráfico entre as consultas; o id do campo o acompanha entre as versões. Mudou o tipo ou a unidade,
 *    o campo ganha outro id: valores em unidades diferentes nunca entram na mesma linha.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const TIPOS = ['titulo', 'numero', 'escolha', 'varias', 'sim_nao', 'texto', 'texto_longo', 'data'] as const;
const numero = z.number().finite().min(-1_000_000).max(1_000_000);
const campoSchema = z.object({
  id: z.string().regex(/^c[0-9a-f]{8}$/).optional(),
  rotulo: z.string().trim().min(1).max(120),
  tipo: z.enum(TIPOS),
  obrigatorio: z.boolean().default(false),
  opcoes: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  unidade: z.string().trim().max(20).optional(),
  min: numero.optional(), max: numero.optional(),
  grafico: z.boolean().default(false),
}).strict().superRefine((c, x) => {
  const erro = (message: string) => x.addIssue({ code: 'custom', message: `${c.rotulo}: ${message}` });
  if (['escolha', 'varias'].includes(c.tipo)) {
    if ((c.opcoes?.length ?? 0) < 2) erro('informe pelo menos duas opções');
    else if (new Set(c.opcoes!.map((o) => o.toLowerCase())).size !== c.opcoes!.length) erro('há opção repetida');
  }
  if (c.min != null && c.max != null && c.min > c.max) erro('o mínimo é maior que o máximo');
});
export type Campo = z.infer<typeof campoSchema> & { id: string };
export const fichaSchema = z.object({
  nome: z.string().trim().min(2).max(80),
  especialidade_id: z.string().uuid().nullable().optional(),
  campos: z.array(campoSchema).min(1).max(60)
    .refine((cs) => cs.some((c) => c.tipo !== 'titulo'), 'A ficha precisa de pelo menos um campo para preencher')
    .refine((cs) => new Set(cs.map((c) => c.rotulo.toLowerCase())).size === cs.length, 'Há dois campos com o mesmo nome')
    .refine((cs) => { const ids = cs.flatMap((c) => c.id ?? []); return new Set(ids).size === ids.length; }, 'Campo repetido'),
});
export const situacaoSchema = z.object({ ativa: z.boolean() });
export const preencherSchema = z.object({
  ficha_id: z.string().uuid(),
  versao: z.number().int().min(1),
  prontuario: z.string().trim().min(1).max(40),
  atendimento: z.string().trim().min(3).max(40).optional(),
  profissional_id: z.string().uuid(),
  respostas: z.record(z.unknown()),
  substitui: z.object({ id: z.string().uuid(), motivo: z.string().trim().min(3).max(300) }).optional(),
});
export const listaSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
async function codigo(db: Db, ctx: Ctx, prefixo: string) {
  const ano = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone }).slice(0, 4);
  const { rows: [k] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_${ano}`]);
  return `${prefixo}-${ano}-${String(k.value).padStart(6, '0')}`;
}

/** Só guarda o que vale para o tipo do campo; o id antigo só continua se tipo e unidade forem os mesmos. */
function normalizar(novos: z.infer<typeof campoSchema>[], antigos: Campo[]): Campo[] {
  return novos.map((c) => {
    const ant = antigos.find((a) => a.id === c.id);
    const num = c.tipo === 'numero';
    const mesma = ant && ant.tipo === c.tipo && (ant.unidade || '') === (num ? c.unidade || '' : '');
    return {
      id: mesma ? ant.id : `c${randomBytes(4).toString('hex')}`, rotulo: c.rotulo, tipo: c.tipo,
      obrigatorio: c.tipo !== 'titulo' && c.obrigatorio, grafico: num && c.grafico,
      ...(['escolha', 'varias'].includes(c.tipo) ? { opcoes: c.opcoes } : {}),
      ...(num ? { ...(c.unidade ? { unidade: c.unidade } : {}), ...(c.min != null ? { min: c.min } : {}), ...(c.max != null ? { max: c.max } : {}) } : {}),
    };
  });
}

const SQL = `SELECT f.*, e.name AS especialidade, e.code AS especialidade_codigo, (SELECT count(*)::int FROM clinical_form_entries x WHERE x.form_id = f.id) AS usos
               FROM clinical_forms f LEFT JOIN specialties e ON e.id = f.specialty_id`;
const fichaView = (f: any) => ({
  id: f.id as string, codigo: f.code as string, nome: f.name as string, versao: f.version as number, ativa: f.active as boolean, campos: f.fields as Campo[],
  especialidade: f.specialty_id ? { id: f.specialty_id as string, codigo: f.especialidade_codigo as string, nome: f.especialidade as string } : null, usos: f.usos as number,
  alterada: { por: (f.updated_by ?? f.created_by) as string, em: (f.updated_at ?? f.created_at) as Date },
});

export async function listar(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY f.active DESC, f.name`);
  const { rows: esp } = await db.query(`SELECT id, name AS nome FROM specialties ORDER BY name`);
  return { fichas: rows.map(fichaView), especialidades: esp as { id: string; nome: string }[] };
}
async function ver(db: Db, id: string) {
  const { rows: [f] } = await db.query(`${SQL} WHERE f.id = $1`, [id]);
  if (!f) throw notFound('Ficha');
  return fichaView(f);
}
async function conferirNome(db: Db, nome: string, espId: string | null, id: string | null) {
  const { rowCount } = await db.query(`SELECT 1 FROM clinical_forms WHERE active AND lower(name) = lower($1) AND id IS DISTINCT FROM $2::uuid`, [nome, id]);
  if (rowCount) throw new AppError(409, 'FICHA_REPETIDA', `Já existe uma ficha ativa chamada ${nome}`);
  if (espId && !(await db.query(`SELECT 1 FROM specialties WHERE id = $1`, [espId])).rowCount) throw notFound('Especialidade');
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof fichaSchema>) {
  await conferirNome(db, b.nome, b.especialidade_id ?? null, null);
  const code = await codigo(db, ctx, 'FES');
  const { rows: [f] } = await db.query(
    `INSERT INTO clinical_forms (tenant_id, code, name, specialty_id, fields, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, code, b.nome, b.especialidade_id ?? null, JSON.stringify(normalizar(b.campos, [])), ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_form', entityId: f.id, action: 'criacao', diff: { codigo: code, nome: b.nome, campos: b.campos.length } });
  return ver(db, f.id);
}
export async function alterar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof fichaSchema>) {
  const { rows: [f] } = await db.query(`SELECT * FROM clinical_forms WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Ficha');
  if (f.active) await conferirNome(db, b.nome, b.especialidade_id ?? null, id);
  const campos = normalizar(b.campos, f.fields);
  await db.query(
    `UPDATE clinical_forms SET name = $2, specialty_id = $3, version = version + (fields IS DISTINCT FROM $4::jsonb)::int, fields = $4::jsonb, updated_by = $5, updated_at = now() WHERE id = $1`,
    [id, b.nome, b.especialidade_id ?? null, JSON.stringify(campos), ator(ctx)]);
  const v = await ver(db, id);
  await audit(db, ctx, { entity: 'clinical_form', entityId: id, action: 'alteracao', diff: { nome: v.nome, versao: { de: f.version, para: v.versao } } });
  return v;
}
export async function situacao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof situacaoSchema>) {
  const f = await ver(db, id);
  if (b.ativa) await conferirNome(db, f.nome, null, id);
  await db.query(`UPDATE clinical_forms SET active = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, b.ativa, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_form', entityId: id, action: b.ativa ? 'reativacao' : 'inativacao', diff: { codigo: f.codigo } });
  return ver(db, id);
}

// ------------------------------------------------------------------ preenchimento
type Resposta = string | number | boolean | string[];
/** Confere cada resposta contra o campo; devolve só o que foi respondido. Todos os erros de uma vez. */
export function conferirRespostas(campos: Campo[], r: Record<string, unknown>) {
  const erros: { campo: string; mensagem: string }[] = [], out: Record<string, Resposta> = {};
  for (const c of campos) {
    if (c.tipo === 'titulo') continue;
    let v = r[c.id];
    if (typeof v === 'string') v = v.trim();
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) { if (c.obrigatorio) erros.push({ campo: c.id, mensagem: `Preencha ${c.rotulo}` }); continue; }
    const ruim = (m: string) => erros.push({ campo: c.id, mensagem: `${c.rotulo}: ${m}` });
    if (c.tipo === 'numero') {
      if (typeof v !== 'number' || !Number.isFinite(v)) { ruim('informe um número'); continue; }
      if (c.min != null && v < c.min) { ruim(`o mínimo é ${String(c.min).replace('.', ',')}`); continue; }
      if (c.max != null && v > c.max) { ruim(`o máximo é ${String(c.max).replace('.', ',')}`); continue; }
    } else if (c.tipo === 'escolha') { if (!c.opcoes!.includes(v as string)) { ruim('escolha uma das opções'); continue; }
    } else if (c.tipo === 'varias') { if (!Array.isArray(v) || !v.every((x) => c.opcoes!.includes(x as string)) || new Set(v).size !== v.length) { ruim('escolha entre as opções'); continue; }
    } else if (c.tipo === 'sim_nao') { if (typeof v !== 'boolean') { ruim('responda sim ou não'); continue; }
    } else if (c.tipo === 'data') {
      const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00Z`) : null;
      if (!d || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== v) { ruim('data inválida'); continue; }
    } else {
      const max = c.tipo === 'texto' ? 300 : 4000;
      if (typeof v !== 'string') { ruim('informe um texto'); continue; }
      if (v.length > max) { ruim(`até ${max} caracteres`); continue; }
    }
    out[c.id] = v as Resposta;
  }
  return { erros, respostas: out };
}

export async function preencher(db: Db, ctx: Ctx, b: z.infer<typeof preencherSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  let agId: string | null = null;
  if (b.atendimento) {
    const { rows: [a] } = await db.query(`SELECT id, patient_id FROM appointments WHERE protocol = upper($1)`, [b.atendimento]);
    if (!a) throw new AppError(404, 'ATENDIMENTO_NAO_ENCONTRADO', `Atendimento ${b.atendimento} não encontrado`);
    if (a.patient_id !== p.id) throw new AppError(422, 'ATENDIMENTO_DE_OUTRO_PACIENTE', 'O atendimento é de outro paciente');
    agId = a.id;
  }
  const { rows: [pf] } = await db.query(`SELECT 1 FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A ficha é assinada por um profissional ativo');

  let ant: any = null;
  if (b.substitui) {
    ({ rows: [ant] } = await db.query(`SELECT * FROM clinical_form_entries WHERE id = $1`, [b.substitui.id]));
    if (!ant || ant.patient_id !== p.id || ant.form_id !== b.ficha_id) throw notFound('Ficha a corrigir');
    if ((await db.query(`SELECT 1 FROM clinical_form_entries WHERE replaces_id = $1`, [ant.id])).rowCount) throw new AppError(409, 'JA_CORRIGIDA', 'Esta ficha já foi corrigida: corrija a mais recente');
    agId ??= ant.appointment_id;
  }
  const f = await ver(db, b.ficha_id);
  // a correção usa os campos com que a ficha foi preenchida; a ficha nova, a versão atual
  const base = ant ? { nome: ant.form_name as string, versao: ant.form_version as number, campos: ant.fields as Campo[] } : f;
  if (!ant && !f.ativa) throw new AppError(409, 'FICHA_INATIVA', 'Esta ficha foi inativada');
  if (b.versao !== base.versao) throw new AppError(409, 'FICHA_MUDOU', 'A ficha foi alterada enquanto você preenchia. Abra de novo para ver os campos atuais');
  const { erros, respostas } = conferirRespostas(base.campos, b.respostas);
  if (erros.length) throw new AppError(422, 'FICHA_INCOMPLETA', erros[0].mensagem + (erros.length > 1 ? ` (e mais ${erros.length - 1})` : ''), { campos: erros });
  if (!Object.keys(respostas).length) throw new AppError(422, 'FICHA_VAZIA', 'Preencha pelo menos um campo');

  const code = await codigo(db, ctx, 'FIC');
  const { rows: [e] } = await db.query(
    `INSERT INTO clinical_form_entries (tenant_id, code, form_id, form_name, form_version, fields, answers, patient_id, appointment_id, professional_id, replaces_id, replace_reason, signed_by, signed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, clock_timestamp()) RETURNING id`,
    [ctx.tenantId, code, f.id, base.nome, base.versao, JSON.stringify(base.campos), JSON.stringify(respostas), p.id, agId, b.profissional_id,
     ant?.id ?? null, b.substitui?.motivo ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_form_entry', entityId: e.id, action: ant ? 'correcao' : 'assinatura', reason: b.substitui?.motivo,
    diff: { codigo: code, ficha: base.nome, versao: base.versao, ...(ant ? { substitui: ant.code } : {}) } });
  return { id: e.id as string, codigo: code };
}

/** Fichas do paciente (as corrigidas vêm marcadas) e as séries dos números com gráfico, da mais antiga para a mais recente. */
export async function doPaciente(db: Db, q: z.infer<typeof listaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(
    `SELECT e.*, pf.name AS profissional, a.protocol AS atendimento, a.start_at, s.code AS corrigida_por, o.code AS substitui_codigo
       FROM clinical_form_entries e JOIN professionals pf ON pf.id = e.professional_id LEFT JOIN appointments a ON a.id = e.appointment_id
       LEFT JOIN clinical_form_entries s ON s.replaces_id = e.id LEFT JOIN clinical_form_entries o ON o.id = e.replaces_id
      WHERE e.patient_id = $1 ORDER BY e.signed_at DESC LIMIT 300`, [p.id]);
  // a correção vale na data da ficha original, não no dia em que foi corrigida
  const porId = new Map(rows.map((r: any) => [r.id, r]));
  const quando = (r: any): Date => { let x = r; while (x.replaces_id && porId.has(x.replaces_id)) x = porId.get(x.replaces_id); return x.start_at ?? x.signed_at; };
  const series = new Map<string, { ficha: string; campo: string; unidade: string | null; pontos: { em: Date; valor: number; codigo: string }[] }>();
  for (const r of rows as any[]) {
    if (r.corrigida_por) continue;
    for (const c of r.fields as Campo[]) {
      const v = r.answers[c.id];
      if (!c.grafico || typeof v !== 'number') continue;
      const k = `${r.form_id}:${c.id}`;
      if (!series.has(k)) series.set(k, { ficha: r.form_name, campo: c.rotulo, unidade: c.unidade ?? null, pontos: [] });
      series.get(k)!.pontos.push({ em: quando(r), valor: v, codigo: r.code });
    }
  }
  return {
    fichas: (rows as any[]).map((r) => ({
      id: r.id as string, codigo: r.code as string, ficha_id: r.form_id as string, nome: r.form_name as string, versao: r.form_version as number, campos: r.fields as Campo[],
      respostas: r.answers as Record<string, Resposta>, em: quando(r), profissional: { id: r.professional_id as string, nome: r.profissional as string }, atendimento: r.atendimento as string | null,
      assinado: { por: r.signed_by as string, em: r.signed_at as Date }, corrigida_por: r.corrigida_por as string | null,
      substitui: r.replaces_id ? { codigo: r.substitui_codigo as string, motivo: r.replace_reason as string } : null })),
    series: [...series.values()].map((s) => ({ ...s, pontos: s.pontos.sort((a, b) => +new Date(a.em) - +new Date(b.em)) })),
  };
}
