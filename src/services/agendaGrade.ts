/**
 * Abertura da grade do profissional (ADR-605) e secretária por médico (ADR-606).
 *  - A grade são os blocos de `schedule_templates` (um por dia da semana) que a busca de horários, o bot, o portal e o
 *    encaixe já usam. O assistente cria os blocos de uma vez (mesmo grupo), com prévia dos horários e das sobreposições
 *    (mesmo médico no mesmo horário, ou a sala já ocupada por outro médico) antes de salvar.
 *  - Editar um bloco, encerrar a vigência ou copiar a grade de outro médico não mexe nos agendamentos já marcados: a
 *    resposta lista quem ficou fora da nova grade, para a remarcação em lote (ADR-142).
 *  - Quem altera: o admin, ou o usuário da recepção que o admin vinculou ao médico (a secretária). A grade do mutirão
 *    (ADR-168) continua na tela do mutirão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const uuid = z.string().uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const DIAS = ['', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// ------------------------------------------------------------------ secretária por médico (ADR-606)
/** Admin altera qualquer grade; o usuário da recepção, só a dos médicos a que está vinculado. */
export async function podeEditar(db: Db, ctx: Ctx, profissionalId: string) {
  if (ctx.role === 'admin') return;
  if (ctx.actorType === 'user' && ctx.role === 'recepcao') {
    const { rowCount } = await db.query(
      `SELECT 1 FROM agenda_delegates WHERE user_id = $1 AND professional_id = $2 AND ended_at IS NULL`, [ctx.actorId, profissionalId]);
    if (rowCount) return;
  }
  throw new AppError(403, 'SEM_DELEGACAO', 'Só o admin ou a secretária vinculada a este médico altera a grade dele');
}
/** Médicos cuja grade quem está logado altera: "todos" para o admin. */
async function editaveis(db: Db, ctx: Ctx): Promise<'todos' | string[]> {
  if (ctx.role === 'admin') return 'todos';
  if (ctx.actorType !== 'user' || ctx.role !== 'recepcao') return [];
  const { rows } = await db.query(`SELECT professional_id FROM agenda_delegates WHERE user_id = $1 AND ended_at IS NULL`, [ctx.actorId]);
  return rows.map((r: any) => r.professional_id as string);
}

export const delegarSchema = z.object({ usuario_id: uuid, profissional_id: uuid }).strict();
export async function delegados(db: Db, ctx: Ctx) {
  const so = ctx.role === 'admin' ? null : ctx.actorType === 'user' ? ctx.actorId : '00000000-0000-0000-0000-000000000000';
  const { rows } = await db.query(
    `SELECT d.*, u.name AS usuario, u.email, u.active AS usuario_ativo, pf.name AS profissional
       FROM agenda_delegates d JOIN users u ON u.id = d.user_id JOIN professionals pf ON pf.id = d.professional_id
      WHERE d.ended_at IS NULL AND ($1::uuid IS NULL OR d.user_id = $1) ORDER BY u.name, pf.name LIMIT 500`, [so]);
  return { delegacoes: rows.map((d: any) => ({ id: d.id as string, usuario: { id: d.user_id as string, nome: d.usuario as string, email: d.email as string, ativo: d.usuario_ativo as boolean },
    profissional: { id: d.professional_id as string, nome: d.profissional as string }, criado: { em: d.created_at as Date, por: d.created_by as string } })) };
}
export async function delegar(db: Db, ctx: Ctx, b: z.infer<typeof delegarSchema>) {
  const { rows: [u] } = await db.query(`SELECT id, name, role, active FROM users WHERE id = $1`, [b.usuario_id]);
  if (!u) throw notFound('Usuário');
  if (!u.active || u.role !== 'recepcao') throw new AppError(422, 'USUARIO_INVALIDO', 'A secretária precisa ser um usuário ativo da recepção');
  const { rows: [pf] } = await db.query(`SELECT id, name FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw notFound('Profissional');
  const { rows: [d] } = await db.query(
    `INSERT INTO agenda_delegates (tenant_id, user_id, professional_id, created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id, user_id, professional_id) WHERE ended_at IS NULL DO NOTHING RETURNING id`,
    [ctx.tenantId, u.id, pf.id, ator(ctx)]);
  if (!d) throw new AppError(409, 'JA_DELEGADO', `${u.name} já cuida da agenda de ${pf.name}`);
  await audit(db, ctx, { entity: 'agenda_delegate', entityId: d.id, action: 'delegacao_agenda', diff: { usuario: u.name, profissional: pf.name } });
  return (await delegados(db, ctx)).delegacoes.find((x) => x.id === d.id)!;
}
export async function encerrarDelegacao(db: Db, ctx: Ctx, id: string) {
  const { rows: [d] } = await db.query(
    `UPDATE agenda_delegates SET ended_at = now(), ended_by = $2 WHERE id = $1 AND ended_at IS NULL RETURNING id, user_id, professional_id`, [id, ator(ctx)]);
  if (!d) {
    if ((await db.query(`SELECT 1 FROM agenda_delegates WHERE id = $1`, [id])).rowCount) throw new AppError(409, 'JA_ENCERRADA', 'A delegação já foi encerrada');
    throw notFound('Delegação');
  }
  await audit(db, ctx, { entity: 'agenda_delegate', entityId: id, action: 'fim_delegacao_agenda', diff: { usuario_id: d.user_id, profissional_id: d.professional_id } });
  return { id, encerrada: true };
}

// ------------------------------------------------------------------ grade (ADR-605)
const blocoBase = {
  sala_id: uuid,
  inicio: hora, fim: hora,
  intervalo_minutos: z.number().int().min(5).max(240),
  procedimento_ids: z.array(uuid).max(50).nullable().optional(),
  permite_bot: z.boolean().default(true),
};
const faixaOk = (b: { inicio: string; fim: string; intervalo_minutos: number }) => min(b.fim) - min(b.inicio) >= b.intervalo_minutos;
export const gradeSchema = z.object({
  profissional_id: uuid, tipo: z.enum(['consulta', 'exame']).default('consulta'),
  dias: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  vigencia_de: dia.optional(), vigencia_ate: dia.nullable().optional(),
  nome: z.string().trim().min(3).max(120).optional(),
  ...blocoBase,
}).strict()
  .refine((b) => b.inicio < b.fim, { message: 'O fim deve ser depois do início', path: ['fim'] })
  .refine(faixaOk, { message: 'O período não comporta nenhum horário com esse intervalo', path: ['intervalo_minutos'] })
  .refine((b) => !b.vigencia_ate || !b.vigencia_de || b.vigencia_de <= b.vigencia_ate, { message: 'O fim da vigência deve ser depois do início', path: ['vigencia_ate'] });
export const editarSchema = z.object({
  inicio: hora.optional(), fim: hora.optional(), intervalo_minutos: z.number().int().min(5).max(240).optional(),
  sala_id: uuid.optional(), procedimento_ids: z.array(uuid).max(50).nullable().optional(), permite_bot: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Informe o que mudar');
export const encerrarSchema = z.object({ ate: dia, grupo: z.boolean().default(false) }).strict();
export const copiarSchema = z.object({
  de_profissional_id: uuid, para_profissional_id: uuid, sala_id: uuid.optional(), vigencia_de: dia.optional(), vigencia_ate: dia.nullable().optional(),
}).strict().refine((b) => b.de_profissional_id !== b.para_profissional_id, { message: 'Escolha outro médico', path: ['para_profissional_id'] });
export const listaSchema = z.object({ profissional_id: uuid.optional(), encerradas: z.enum(['sim', 'nao']).default('nao') });

type Bloco = { profissional_id: string; sala_id: string; tipo: string; dia: number; inicio: string; fim: string; intervalo_minutos: number;
  procedimento_ids: string[] | null; permite_bot: boolean; de: string; ate: string | null };

async function profissional(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, specialty_id FROM professionals WHERE id = $1 AND active`, [id]);
  if (!p) throw notFound('Profissional');
  return p as { id: string; name: string; specialty_id: string | null };
}
async function salaAtiva(db: Db, id: string) {
  const { rows: [s] } = await db.query(`SELECT id, name FROM rooms WHERE id = $1 AND active`, [id]);
  if (!s) throw notFound('Sala');
  return s as { id: string; name: string };
}
async function procedimentos(db: Db, ids: string[] | null | undefined, tipo: string) {
  if (!ids?.length) return null;
  const u = [...new Set(ids)];
  const { rows } = await db.query(`SELECT id, name FROM procedures WHERE id = ANY($1::uuid[]) AND active AND appointment_type = $2`, [u, tipo]);
  if (rows.length !== u.length) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', `Algum procedimento não existe, está inativo ou não é de ${tipo}`);
  return rows as { id: string; name: string }[];
}

/** Blocos ativos que se sobrepõem: o mesmo médico no mesmo horário, ou a sala com outro médico. */
async function sobreposicoes(db: Db, blocos: Bloco[], ignorar: string[] = []) {
  const out: { motivo: 'profissional' | 'sala'; dia: number; dia_nome: string; inicio: string; fim: string; grade: string; profissional: string | null; sala: string }[] = [];
  for (const b of blocos) {
    const { rows } = await db.query(
      `SELECT t.name, t.professional_id, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim, pf.name AS prof, r.name AS sala
         FROM schedule_templates t JOIN rooms r ON r.id = t.room_id LEFT JOIN professionals pf ON pf.id = t.professional_id
        WHERE t.active AND t.weekday = $1 AND t.start_time < $4::time AND t.end_time > $3::time
          AND t.valid_from <= coalesce($6::date, 'infinity') AND coalesce(t.valid_until, 'infinity') >= $5::date
          AND (t.professional_id = $2 OR (t.room_id = $7 AND t.professional_id IS DISTINCT FROM $2))
          AND NOT (t.id = ANY($8::uuid[]))
        ORDER BY t.start_time LIMIT 20`,
      [b.dia, b.profissional_id, b.inicio, b.fim, b.de, b.ate, b.sala_id, ignorar]);
    for (const r of rows) out.push({ motivo: r.professional_id === b.profissional_id ? 'profissional' : 'sala', dia: b.dia, dia_nome: DIAS[b.dia],
      inicio: r.ini, fim: r.fim, grade: r.name, profissional: r.prof, sala: r.sala });
  }
  return out;
}
const horarios = (inicio: string, fim: string, intervalo: number) => {
  const h: string[] = [];
  for (let m = min(inicio); m + intervalo <= min(fim); m += intervalo) h.push(hh(m));
  return h;
};
const motivoTxt = (s: Awaited<ReturnType<typeof sobreposicoes>>[number]) => s.motivo === 'profissional'
  ? `${s.profissional} já atende ${s.dia_nome.toLowerCase()} das ${s.inicio} às ${s.fim} (${s.grade})`
  : `A sala ${s.sala} já é de ${s.profissional ?? 'outra grade'} ${s.dia_nome.toLowerCase()} das ${s.inicio} às ${s.fim}`;

async function montar(db: Db, ctx: Ctx, b: z.infer<typeof gradeSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const de = b.vigencia_de ?? hoje;
  if (de < hoje) throw new AppError(422, 'VIGENCIA_PASSADA', 'A grade começa hoje ou depois');
  if (b.vigencia_ate && b.vigencia_ate < de) throw new AppError(422, 'VALIDACAO', 'O fim da vigência deve ser depois do início');
  const [pf, sala, procs] = [await profissional(db, b.profissional_id), await salaAtiva(db, b.sala_id), await procedimentos(db, b.procedimento_ids, b.tipo)];
  const dias = [...new Set(b.dias)].sort();
  const blocos: Bloco[] = dias.map((d) => ({ profissional_id: pf.id, sala_id: sala.id, tipo: b.tipo, dia: d, inicio: b.inicio, fim: b.fim,
    intervalo_minutos: b.intervalo_minutos, procedimento_ids: procs?.map((p) => p.id) ?? null, permite_bot: b.permite_bot, de, ate: b.vigencia_ate ?? null }));
  return { pf, sala, procs, blocos, de };
}

export async function previa(db: Db, ctx: Ctx, b: z.infer<typeof gradeSchema>) {
  const { pf, sala, procs, blocos, de } = await montar(db, ctx, b);
  const h = horarios(b.inicio, b.fim, b.intervalo_minutos);
  const conflitos = await sobreposicoes(db, blocos);
  return {
    profissional: { id: pf.id, nome: pf.name }, sala: { id: sala.id, nome: sala.name }, tipo: b.tipo,
    procedimentos: procs ? procs.map((p) => ({ id: p.id, nome: p.name })) : null,
    vigencia: { de, ate: b.vigencia_ate ?? null },
    dias: blocos.map((x) => ({ dia: x.dia, nome: DIAS[x.dia], horarios: h, total: h.length })),
    por_semana: h.length * blocos.length,
    conflitos: conflitos.map((c) => ({ ...c, mensagem: motivoTxt(c) })),
    pode_salvar: conflitos.length === 0,
  };
}

async function inserir(db: Db, ctx: Ctx, blocos: Bloco[], nome: string, grupo: string, specialty: string | null) {
  const ids: string[] = [];
  for (const x of blocos) {
    const { rows: [t] } = await db.query(
      `INSERT INTO schedule_templates (tenant_id, name, appointment_type, professional_id, specialty_id, room_id, procedure_ids, weekday,
                                       start_time, end_time, slot_minutes, allow_bot, valid_from, valid_until, grid_group, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [ctx.tenantId, nome, x.tipo, x.profissional_id, specialty, x.sala_id, x.procedimento_ids, x.dia, x.inicio, x.fim,
       x.intervalo_minutos, x.permite_bot, x.de, x.ate, grupo, ator(ctx)]);
    ids.push(t.id);
  }
  return ids;
}
const conflitoErro = (c: Awaited<ReturnType<typeof sobreposicoes>>) =>
  new AppError(409, 'GRADE_SOBREPOSTA', `${motivoTxt(c[0])}${c.length > 1 ? ` (e mais ${c.length - 1})` : ''}. Ajuste o horário ou encerre a grade anterior.`);

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof gradeSchema>) {
  await podeEditar(db, ctx, b.profissional_id);
  const { pf, sala, blocos } = await montar(db, ctx, b);
  const c = await sobreposicoes(db, blocos);
  if (c.length) throw conflitoErro(c);
  const { rows: [{ g }] } = await db.query(`SELECT gen_random_uuid() AS g`);
  const ids = await inserir(db, ctx, blocos, b.nome ?? `${pf.name} - ${sala.name}`.slice(0, 120), g, pf.specialty_id);
  await audit(db, ctx, { entity: 'schedule_grid', entityId: g, action: 'abertura_grade',
    diff: { profissional: pf.name, sala: sala.name, dias: blocos.map((x) => DIAS[x.dia]), inicio: b.inicio, fim: b.fim, intervalo: b.intervalo_minutos, de: blocos[0].de, ate: blocos[0].ate } });
  return { grupo: g, blocos: (await listar(db, ctx, { profissional_id: pf.id, encerradas: 'nao' })).blocos.filter((x) => ids.includes(x.id)) };
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `SELECT t.*, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim, pf.name AS prof, r.name AS sala,
            EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id) AS mutirao,
            (SELECT json_agg(json_build_object('id', p.id, 'nome', p.name) ORDER BY p.name) FROM procedures p WHERE p.id = ANY(t.procedure_ids)) AS procs
       FROM schedule_templates t JOIN rooms r ON r.id = t.room_id LEFT JOIN professionals pf ON pf.id = t.professional_id
      WHERE t.professional_id IS NOT NULL AND ($1::uuid IS NULL OR t.professional_id = $1)
        AND ($2 OR (t.active AND coalesce(t.valid_until, 'infinity') >= $3::date))
      ORDER BY pf.name, t.weekday, t.start_time LIMIT 1000`, [q.profissional_id ?? null, q.encerradas === 'sim', hoje]);
  const ed = await editaveis(db, ctx);
  const pode = (p: string) => ed === 'todos' || ed.includes(p);
  const blocos = rows.map((t: any) => {
    const situacao = !t.active ? 'inativa' : t.valid_until && t.valid_until < hoje ? 'encerrada' : t.valid_from > hoje ? 'futura' : 'vigente';
    return { id: t.id as string, grupo: (t.grid_group ?? null) as string | null, nome: t.name as string, tipo: t.appointment_type as string,
      profissional: { id: t.professional_id as string, nome: t.prof as string }, sala: { id: t.room_id as string, nome: t.sala as string },
      dia: t.weekday as number, dia_nome: DIAS[t.weekday], inicio: t.ini as string, fim: t.fim as string, intervalo_minutos: t.slot_minutes as number,
      horarios_por_dia: horarios(t.ini, t.fim, t.slot_minutes).length,
      procedimentos: (t.procs ?? null) as { id: string; nome: string }[] | null, permite_bot: t.allow_bot as boolean,
      vigencia: { de: t.valid_from as string, ate: (t.valid_until ?? null) as string | null }, situacao, mutirao: t.mutirao as boolean,
      criado_por: (t.created_by ?? null) as string | null, alterado: t.updated_at ? { em: t.updated_at as Date, por: t.updated_by as string } : null,
      pode_editar: !t.mutirao && situacao !== 'inativa' && situacao !== 'encerrada' && pode(t.professional_id) };
  });
  return { blocos, editaveis: ed };
}

async function bloco(db: Db, id: string) {
  const { rows: [t] } = await db.query(
    `SELECT t.*, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim,
            EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id) AS mutirao
       FROM schedule_templates t WHERE t.id = $1 FOR UPDATE`, [id]);
  if (!t || !t.professional_id) throw notFound('Bloco da grade');
  if (t.mutirao) throw new AppError(409, 'GRADE_DO_MUTIRAO', 'Esta grade é de um mutirão: altere na tela do mutirão');
  return t;
}
/** Agendamentos ativos e futuros do médico naquele dia da semana, dentro da faixa antiga e fora da nova. */
async function foraDaGrade(db: Db, ctx: Ctx, t: any, nova: { inicio: string; fim: string } | null, aPartirDe: string | null) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, p.name AS paciente, pr.name AS servico
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE a.professional_id = $1 AND a.status IN ('agendado','confirmado') AND a.start_at >= now()
        AND extract(isodow FROM a.start_at AT TIME ZONE $2) = $3
        AND (a.start_at AT TIME ZONE $2)::date >= greatest($4::date, coalesce($8::date, $4::date))
        AND ($5::date IS NULL OR (a.start_at AT TIME ZONE $2)::date <= $5::date)
        AND (a.start_at AT TIME ZONE $2)::time >= $6::time AND (a.start_at AT TIME ZONE $2)::time < $7::time
        AND ($9::time IS NULL OR (a.start_at AT TIME ZONE $2)::time < $9::time OR (a.start_at AT TIME ZONE $2)::time >= $10::time)
      ORDER BY a.start_at LIMIT 300`,
    [t.professional_id, ctx.timezone, t.weekday, t.valid_from, t.valid_until, t.ini, t.fim, aPartirDe, nova?.inicio ?? null, nova?.fim ?? null]);
  return rows.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, paciente: a.paciente as string, servico: a.servico as string }));
}

export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  const t = await bloco(db, id);
  await podeEditar(db, ctx, t.professional_id);
  const hoje = diaIso(new Date(), ctx.timezone);
  if (!t.active || (t.valid_until && t.valid_until < hoje)) throw new AppError(409, 'GRADE_ENCERRADA', 'Este bloco da grade já foi encerrado');
  const n = { inicio: b.inicio ?? t.ini, fim: b.fim ?? t.fim, intervalo_minutos: b.intervalo_minutos ?? t.slot_minutes, sala_id: b.sala_id ?? t.room_id,
    procedimento_ids: b.procedimento_ids === undefined ? t.procedure_ids : b.procedimento_ids, permite_bot: b.permite_bot ?? t.allow_bot };
  if (n.inicio >= n.fim) throw new AppError(400, 'VALIDACAO', 'O fim deve ser depois do início');
  if (!faixaOk(n)) throw new AppError(400, 'VALIDACAO', 'O período não comporta nenhum horário com esse intervalo');
  if (b.sala_id) await salaAtiva(db, b.sala_id);
  const procs = b.procedimento_ids === undefined ? undefined : await procedimentos(db, b.procedimento_ids, t.appointment_type);
  const c = await sobreposicoes(db, [{ profissional_id: t.professional_id, sala_id: n.sala_id, tipo: t.appointment_type, dia: t.weekday, inicio: n.inicio, fim: n.fim,
    intervalo_minutos: n.intervalo_minutos, procedimento_ids: n.procedimento_ids, permite_bot: n.permite_bot, de: t.valid_from > hoje ? t.valid_from : hoje, ate: t.valid_until }], [id]);
  if (c.length) throw conflitoErro(c);
  const fora = await foraDaGrade(db, ctx, t, { inicio: n.inicio, fim: n.fim }, null);
  await db.query(
    `UPDATE schedule_templates SET start_time = $2, end_time = $3, slot_minutes = $4, room_id = $5, procedure_ids = $6, allow_bot = $7,
            updated_at = now(), updated_by = $8 WHERE id = $1`,
    [id, n.inicio, n.fim, n.intervalo_minutos, n.sala_id, procs === undefined ? t.procedure_ids : procs?.map((p) => p.id) ?? null, n.permite_bot, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_template', entityId: id, action: 'alteracao_grade',
    diff: { antes: { inicio: t.ini, fim: t.fim, intervalo: t.slot_minutes, sala_id: t.room_id }, depois: { inicio: n.inicio, fim: n.fim, intervalo: n.intervalo_minutos, sala_id: n.sala_id }, fora_da_grade: fora.length } });
  const bl = (await listar(db, ctx, { profissional_id: t.professional_id, encerradas: 'nao' })).blocos.find((x) => x.id === id)!;
  return { bloco: bl, fora_da_grade: fora };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const t0 = await bloco(db, id);
  await podeEditar(db, ctx, t0.professional_id);
  const hoje = diaIso(new Date(), ctx.timezone);
  if (b.ate < somaDias(hoje, -1)) throw new AppError(422, 'VIGENCIA_PASSADA', 'O último dia da grade é ontem ou depois');
  const ids = b.grupo && t0.grid_group
    ? (await db.query(`SELECT id FROM schedule_templates WHERE grid_group = $1 AND active ORDER BY weekday FOR UPDATE`, [t0.grid_group])).rows.map((r: any) => r.id as string)
    : [id];
  const fora: Awaited<ReturnType<typeof foraDaGrade>> = [];
  let encerrados = 0;
  for (const bid of ids) {
    const t = bid === id ? t0 : await bloco(db, bid);
    if (!t.active || (t.valid_until && t.valid_until <= b.ate)) continue;
    fora.push(...await foraDaGrade(db, ctx, t, null, somaDias(b.ate, 1)));
    // começaria depois do fim: a grade nunca vale, fica inativa
    if (t.valid_from > b.ate) await db.query(`UPDATE schedule_templates SET active = false, updated_at = now(), updated_by = $2 WHERE id = $1`, [bid, ator(ctx)]);
    else await db.query(`UPDATE schedule_templates SET valid_until = $2, updated_at = now(), updated_by = $3 WHERE id = $1`, [bid, b.ate, ator(ctx)]);
    encerrados++;
  }
  if (!encerrados) throw new AppError(409, 'GRADE_ENCERRADA', 'A grade já termina nesse dia ou antes');
  await audit(db, ctx, { entity: 'schedule_template', entityId: id, action: 'fim_grade', diff: { ate: b.ate, blocos: encerrados, fora_da_grade: fora.length } });
  fora.sort((x, y) => new Date(x.inicio).getTime() - new Date(y.inicio).getTime());
  return { encerrados, ate: b.ate, fora_da_grade: fora };
}

export async function copiar(db: Db, ctx: Ctx, b: z.infer<typeof copiarSchema>) {
  await podeEditar(db, ctx, b.para_profissional_id);
  const hoje = diaIso(new Date(), ctx.timezone);
  const de = b.vigencia_de ?? hoje;
  if (de < hoje) throw new AppError(422, 'VIGENCIA_PASSADA', 'A grade começa hoje ou depois');
  if (b.vigencia_ate && b.vigencia_ate < de) throw new AppError(422, 'VALIDACAO', 'O fim da vigência deve ser depois do início');
  const [origem, destino] = [await profissional(db, b.de_profissional_id), await profissional(db, b.para_profissional_id)];
  const sala = b.sala_id ? await salaAtiva(db, b.sala_id) : null;
  const { rows } = await db.query(
    `SELECT t.*, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim FROM schedule_templates t
      WHERE t.professional_id = $1 AND t.active AND coalesce(t.valid_until, 'infinity') >= $2::date
        AND NOT EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id)
      ORDER BY t.weekday, t.start_time`, [origem.id, de]);
  if (!rows.length) throw new AppError(422, 'SEM_GRADE', `${origem.name} não tem grade vigente para copiar`);
  const blocos: Bloco[] = rows.map((t: any) => ({ profissional_id: destino.id, sala_id: sala?.id ?? t.room_id, tipo: t.appointment_type, dia: t.weekday,
    inicio: t.ini, fim: t.fim, intervalo_minutos: t.slot_minutes, procedimento_ids: t.procedure_ids, permite_bot: t.allow_bot, de, ate: b.vigencia_ate ?? null }));
  const c = await sobreposicoes(db, blocos);
  if (c.length) throw conflitoErro(c);
  const { rows: [{ g }] } = await db.query(`SELECT gen_random_uuid() AS g`);
  const ids = await inserir(db, ctx, blocos, `${destino.name} (cópia de ${origem.name})`.slice(0, 120), g, destino.specialty_id);
  await audit(db, ctx, { entity: 'schedule_grid', entityId: g, action: 'copia_grade', diff: { de: origem.name, para: destino.name, blocos: ids.length, vigencia_de: de } });
  return { grupo: g, blocos: (await listar(db, ctx, { profissional_id: destino.id, encerradas: 'nao' })).blocos.filter((x) => ids.includes(x.id)) };
}
