/**
 * Abertura da grade do profissional (ADR-605) e secretária por médico (ADR-606).
 *  - A grade são os blocos de `schedule_templates` (um por dia da semana) que a busca de horários, o bot, o portal e o
 *    encaixe já usam. O assistente cria os blocos de uma vez (mesmo grupo), com prévia dos horários e das sobreposições
 *    (mesmo médico no mesmo horário, ou a sala já ocupada por outro médico) antes de salvar.
 *  - Editar um bloco, encerrar a vigência ou copiar a grade de outro médico não mexe nos agendamentos já marcados: a
 *    resposta lista quem ficou fora da nova grade, para a remarcação em lote (ADR-142).
 *  - Quem altera: o admin, ou o usuário da recepção que o admin vinculou ao médico (a secretária). A grade do mutirão
 *    (ADR-168) continua na tela do mutirão.
 *  - Até 3 turnos por dia numa abertura só (ex.: 08–12 e 14–18), um bloco por dia e turno no mesmo grupo (ADR-611).
 *  - Dia extra: um dia avulso (um sábado, um feriado trabalhado) é um bloco com a vigência de um dia só (ADR-612).
 *  - Bloco de teleconsulta: a consulta marcada nele já nasce teleconsulta, com o link do paciente (ADR-613).
 *  - Ocupação por médico: vagas da grade x marcados nas próximas semanas, por dia (ADR-614).
 *  - Grade quinzenal: o bloco vale a cada 2, 3 ou 4 semanas, contadas da semana do início da vigência (ADR-615).
 *  - Histórico da grade por médico ou equipamento, a partir da auditoria (ADR-617).
 *  - Grade de equipamento: os exames sem médico (tomógrafo, ultrassom) no mesmo assistente; só o admin altera (ADR-618).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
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
/** Grade de equipamento (ADR-618): só o admin. */
async function podeEditarRecurso(db: Db, ctx: Ctx, r: { profissional_id: string | null; equipamento_id: string | null }) {
  if (r.profissional_id) return podeEditar(db, ctx, r.profissional_id);
  if (ctx.role !== 'admin') throw new AppError(403, 'SO_ADMIN', 'Só o admin altera a grade de um equipamento');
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
const faixaOk = (b: { inicio: string; fim: string; intervalo_minutos: number }) => min(b.fim) - min(b.inicio) >= b.intervalo_minutos;
const turnoSchema = z.object({ inicio: hora, fim: hora }).strict();
/** Os turnos do dia: `turnos` (até 3, ADR-611) ou o par inicio/fim de antes. */
const turnosDe = (b: { turnos?: { inicio: string; fim: string }[]; inicio?: string; fim?: string }) =>
  (b.turnos?.length ? b.turnos : b.inicio && b.fim ? [{ inicio: b.inicio, fim: b.fim }] : []).slice().sort((x, y) => x.inicio.localeCompare(y.inicio));
export const gradeSchema = z.object({
  profissional_id: uuid.optional(), equipamento_id: uuid.optional(), tipo: z.enum(['consulta', 'exame']).default('consulta'),
  a_cada_semanas: z.number().int().min(1).max(4).default(1),
  dias: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  dia_extra: dia.optional(),
  vigencia_de: dia.optional(), vigencia_ate: dia.nullable().optional(),
  nome: z.string().trim().min(3).max(120).optional(),
  sala_id: uuid,
  inicio: hora.optional(), fim: hora.optional(),
  turnos: z.array(turnoSchema).min(1).max(3).optional(),
  intervalo_minutos: z.number().int().min(5).max(240),
  procedimento_ids: z.array(uuid).max(50).nullable().optional(),
  permite_bot: z.boolean().default(true),
  teleconsulta: z.boolean().default(false),
  avisar_fila: z.boolean().default(true),
}).strict()
  .refine((b) => !!b.profissional_id !== !!b.equipamento_id, { message: 'Escolha o médico ou o equipamento', path: ['profissional_id'] })
  .refine((b) => !b.equipamento_id || b.tipo === 'exame', { message: 'A grade de equipamento é de exames', path: ['tipo'] })
  .refine((b) => !b.dia_extra || b.a_cada_semanas === 1, { message: 'O dia extra não se repete', path: ['a_cada_semanas'] })
  .refine((b) => !!b.dias?.length !== !!b.dia_extra, { message: 'Informe os dias da semana ou um dia extra', path: ['dias'] })
  .refine((b) => !b.dia_extra || (!b.vigencia_de && !b.vigencia_ate), { message: 'O dia extra já é a vigência', path: ['vigencia_de'] })
  .refine((b) => !(b.turnos && (b.inicio || b.fim)), { message: 'Use os turnos ou o par início/fim', path: ['turnos'] })
  .refine((b) => turnosDe(b).length > 0, { message: 'Informe o horário (início e fim)', path: ['inicio'] })
  .refine((b) => turnosDe(b).every((t) => t.inicio < t.fim), { message: 'O fim deve ser depois do início', path: ['fim'] })
  .refine((b) => turnosDe(b).every((t) => faixaOk({ ...t, intervalo_minutos: b.intervalo_minutos })), { message: 'O período não comporta nenhum horário com esse intervalo', path: ['intervalo_minutos'] })
  .refine((b) => turnosDe(b).every((t, i, a) => i === 0 || a[i - 1].fim <= t.inicio), { message: 'Os turnos não podem se sobrepor', path: ['turnos'] })
  .refine((b) => !b.teleconsulta || b.tipo === 'consulta', { message: 'Teleconsulta é só para consultas', path: ['teleconsulta'] })
  .refine((b) => !b.vigencia_ate || !b.vigencia_de || b.vigencia_de <= b.vigencia_ate, { message: 'O fim da vigência deve ser depois do início', path: ['vigencia_ate'] });
export const editarSchema = z.object({
  inicio: hora.optional(), fim: hora.optional(), intervalo_minutos: z.number().int().min(5).max(240).optional(),
  sala_id: uuid.optional(), procedimento_ids: z.array(uuid).max(50).nullable().optional(), permite_bot: z.boolean().optional(),
  teleconsulta: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Informe o que mudar');
export const encerrarSchema = z.object({ ate: dia, grupo: z.boolean().default(false) }).strict();
export const copiarSchema = z.object({
  de_profissional_id: uuid, para_profissional_id: uuid, sala_id: uuid.optional(), vigencia_de: dia.optional(), vigencia_ate: dia.nullable().optional(),
}).strict().refine((b) => b.de_profissional_id !== b.para_profissional_id, { message: 'Escolha outro médico', path: ['para_profissional_id'] });
export const listaSchema = z.object({ profissional_id: uuid.optional(), equipamento_id: uuid.optional(), encerradas: z.enum(['sim', 'nao']).default('nao') });
export const historicoSchema = z.object({ profissional_id: uuid.optional(), equipamento_id: uuid.optional(), limite: z.coerce.number().int().min(1).max(500).default(100) })
  .refine((q) => !!q.profissional_id !== !!q.equipamento_id, 'Informe o médico ou o equipamento');

type Bloco = { profissional_id: string | null; equipamento_id?: string | null; sala_id: string; tipo: string; dia: number; inicio: string; fim: string; intervalo_minutos: number;
  procedimento_ids: string[] | null; permite_bot: boolean; de: string; ate: string | null; teleconsulta?: boolean; semanas?: number };
const isoDow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() || 7;

async function profissional(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, specialty_id FROM professionals WHERE id = $1 AND active`, [id]);
  if (!p) throw notFound('Profissional');
  return p as { id: string; name: string; specialty_id: string | null };
}
async function equipamento(db: Db, id: string) {
  const { rows: [e] } = await db.query(`SELECT id, name, room_id, modality FROM equipments WHERE id = $1 AND active`, [id]);
  if (!e) throw notFound('Equipamento');
  return e as { id: string; name: string; room_id: string; modality: string };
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

/** Blocos ativos que se sobrepõem: o mesmo médico (ou equipamento) no mesmo horário, ou a sala com outro recurso.
 *  Dois blocos quinzenais em semanas alternadas não se sobrepõem (ADR-615): confere as datas do próximo ano. */
async function sobreposicoes(db: Db, blocos: Bloco[], ignorar: string[] = []) {
  const out: { motivo: 'profissional' | 'sala'; dia: number; dia_nome: string; inicio: string; fim: string; grade: string; profissional: string | null; sala: string }[] = [];
  for (const b of blocos) {
    const { rows } = await db.query(
      `SELECT t.name, t.professional_id, t.equipment_id, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim,
              coalesce(pf.name, e.name) AS prof, r.name AS sala
         FROM schedule_templates t JOIN rooms r ON r.id = t.room_id LEFT JOIN professionals pf ON pf.id = t.professional_id
         LEFT JOIN equipments e ON e.id = t.equipment_id
        WHERE t.active AND t.weekday = $1 AND t.start_time < $4::time AND t.end_time > $3::time
          AND t.valid_from <= coalesce($6::date, 'infinity') AND coalesce(t.valid_until, 'infinity') >= $5::date
          AND (t.professional_id = $2 OR ($9::uuid IS NOT NULL AND t.equipment_id = $9 AND t.professional_id IS NULL)
               OR (t.room_id = $7 AND t.professional_id IS DISTINCT FROM $2 AND ($9::uuid IS NULL OR t.equipment_id IS DISTINCT FROM $9 OR t.professional_id IS NOT NULL)))
          AND NOT (t.id = ANY($8::uuid[]))
          AND ($10::smallint = 1 AND t.week_interval = 1 OR EXISTS (
                SELECT 1 FROM generate_series(greatest($5::date, t.valid_from), least(coalesce($6::date, 'infinity'), coalesce(t.valid_until, 'infinity'), $5::date + 371), interval '1 day') g(d)
                 WHERE extract(isodow FROM g.d) = $1 AND grade_semana_ok($5::date, $10::smallint, g.d::date) AND grade_semana_ok(t.valid_from, t.week_interval, g.d::date)))
        ORDER BY t.start_time LIMIT 20`,
      [b.dia, b.profissional_id, b.inicio, b.fim, b.de, b.ate, b.sala_id, ignorar, b.equipamento_id ?? null, b.semanas ?? 1]);
    for (const r of rows) {
      const mesmo = b.profissional_id ? r.professional_id === b.profissional_id : !r.professional_id && r.equipment_id === b.equipamento_id;
      out.push({ motivo: mesmo ? 'profissional' : 'sala', dia: b.dia, dia_nome: DIAS[b.dia], inicio: r.ini, fim: r.fim, grade: r.name, profissional: r.prof, sala: r.sala });
    }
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
  const de = b.dia_extra ?? b.vigencia_de ?? hoje;
  const ate = b.dia_extra ?? b.vigencia_ate ?? null;
  if (de < hoje) throw new AppError(422, 'VIGENCIA_PASSADA', b.dia_extra ? 'O dia extra é hoje ou depois' : 'A grade começa hoje ou depois');
  if (ate && ate < de) throw new AppError(422, 'VALIDACAO', 'O fim da vigência deve ser depois do início');
  const eq = b.equipamento_id ? await equipamento(db, b.equipamento_id) : null;
  const pf = eq ? { id: null as string | null, name: eq.name, specialty_id: null as string | null } : await profissional(db, b.profissional_id!);
  const [sala, procs] = [await salaAtiva(db, b.sala_id), await procedimentos(db, b.procedimento_ids, b.tipo)];
  const dias = b.dia_extra ? [isoDow(b.dia_extra)] : [...new Set(b.dias)].sort();
  const turnos = turnosDe(b);
  const blocos: Bloco[] = dias.flatMap((d) => turnos.map((t) => ({ profissional_id: pf.id, equipamento_id: eq?.id ?? null, sala_id: sala.id, tipo: b.tipo, dia: d, inicio: t.inicio, fim: t.fim,
    intervalo_minutos: b.intervalo_minutos, procedimento_ids: procs?.map((p) => p.id) ?? null, permite_bot: b.permite_bot, de, ate, teleconsulta: b.teleconsulta,
    semanas: b.a_cada_semanas })));
  return { pf, sala, procs, blocos, de, ate, turnos };
}

export async function previa(db: Db, ctx: Ctx, b: z.infer<typeof gradeSchema>) {
  const { pf, sala, procs, blocos, de, ate, turnos } = await montar(db, ctx, b);
  const h = turnos.flatMap((t) => horarios(t.inicio, t.fim, b.intervalo_minutos));
  const conflitos = await sobreposicoes(db, blocos);
  const dias = [...new Set(blocos.map((x) => x.dia))];
  return {
    profissional: { id: pf.id, nome: pf.name }, equipamento: b.equipamento_id ? { id: b.equipamento_id, nome: pf.name } : null,
    sala: { id: sala.id, nome: sala.name }, tipo: b.tipo, teleconsulta: b.teleconsulta, a_cada_semanas: b.a_cada_semanas,
    procedimentos: procs ? procs.map((p) => ({ id: p.id, nome: p.name })) : null,
    vigencia: { de, ate }, dia_extra: b.dia_extra ?? null,
    turnos,
    dias: dias.map((d) => ({ dia: d, nome: DIAS[d], horarios: h, total: h.length })),
    por_semana: h.length * dias.length,
    // quinzenal (ADR-615): as próximas datas em que o bloco vale
    proximas_datas: b.dia_extra ? [b.dia_extra] : proximasDatas(de, ate, dias, b.a_cada_semanas, 6),
    conflitos: conflitos.map((c) => ({ ...c, mensagem: motivoTxt(c) })),
    pode_salvar: conflitos.length === 0,
  };
}

/** As próximas `n` datas (a partir de `de`) em que um bloco dos `dias` vale, a cada `semanas`. */
function proximasDatas(de: string, ate: string | null, dias: number[], semanas: number, n: number) {
  const out: string[] = [];
  for (let i = 0; i < 400 && out.length < n; i++) {
    const d = somaDias(de, i);
    if (ate && d > ate) break;
    if (dias.includes(isoDow(d)) && Math.floor(i / 7) % semanas === 0) out.push(d);
  }
  return out;
}
async function inserir(db: Db, ctx: Ctx, blocos: Bloco[], nome: string, grupo: string, specialty: string | null) {
  const ids: string[] = [];
  for (const x of blocos) {
    const { rows: [t] } = await db.query(
      `INSERT INTO schedule_templates (tenant_id, name, appointment_type, professional_id, specialty_id, room_id, procedure_ids, weekday,
                                       start_time, end_time, slot_minutes, allow_bot, valid_from, valid_until, grid_group, created_by, telehealth,
                                       equipment_id, week_interval)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [ctx.tenantId, nome, x.tipo, x.profissional_id, specialty, x.sala_id, x.procedimento_ids, x.dia, x.inicio, x.fim,
       x.intervalo_minutos, x.permite_bot, x.de, x.ate, grupo, ator(ctx), !!x.teleconsulta, x.equipamento_id ?? null, x.semanas ?? 1]);
    ids.push(t.id);
  }
  return ids;
}
const conflitoErro = (c: Awaited<ReturnType<typeof sobreposicoes>>) =>
  new AppError(409, 'GRADE_SOBREPOSTA', `${motivoTxt(c[0])}${c.length > 1 ? ` (e mais ${c.length - 1})` : ''}. Ajuste o horário ou encerre a grade anterior.`);

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof gradeSchema>) {
  await podeEditarRecurso(db, ctx, { profissional_id: b.profissional_id ?? null, equipamento_id: b.equipamento_id ?? null });
  const { pf, sala, blocos } = await montar(db, ctx, b);
  const c = await sobreposicoes(db, blocos);
  if (c.length) throw conflitoErro(c);
  const { rows: [{ g }] } = await db.query(`SELECT gen_random_uuid() AS g`);
  const nome = b.nome ?? `${pf.name} - ${b.dia_extra ? `dia extra ${b.dia_extra.split('-').reverse().join('/')}` : sala.name}`;
  const ids = await inserir(db, ctx, blocos, nome.slice(0, 120), g, pf.specialty_id);
  await audit(db, ctx, { entity: 'schedule_grid', entityId: g, action: b.dia_extra ? 'dia_extra_grade' : 'abertura_grade',
    diff: { profissional: pf.name, sala: sala.name, dias: [...new Set(blocos.map((x) => DIAS[x.dia]))], turnos: turnosDe(b), intervalo: b.intervalo_minutos,
            de: blocos[0].de, ate: blocos[0].ate, ...(b.teleconsulta ? { teleconsulta: true } : {}), ...(b.a_cada_semanas > 1 ? { a_cada_semanas: b.a_cada_semanas } : {}),
            ...(b.equipamento_id ? { equipamento: pf.name } : {}) } });
  // Avisar a fila de espera (ADR-622): quem aguarda esse médico/especialidade (ou os exames do equipamento) recebe o aviso de novos horários.
  const avisados = b.avisar_fila ? await avisarFila(db, ctx, { professional_id: pf.id ?? null, specialty_id: pf.specialty_id ?? null, equipment_id: b.equipamento_id ?? null, procedure_ids: blocos[0].procedimento_ids ?? [] }) : 0;
  const filtro = b.equipamento_id ? { equipamento_id: b.equipamento_id } : { profissional_id: pf.id! };
  return { grupo: g, avisados, blocos: (await listar(db, ctx, { ...filtro, encerradas: 'nao' })).blocos.filter((x) => ids.includes(x.id)) };
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows } = await db.query(
    `SELECT t.*, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim, pf.name AS prof, r.name AS sala, e.name AS equip,
            EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id) AS mutirao,
            (SELECT json_agg(json_build_object('id', p.id, 'nome', p.name) ORDER BY p.name) FROM procedures p WHERE p.id = ANY(t.procedure_ids)) AS procs
       FROM schedule_templates t JOIN rooms r ON r.id = t.room_id LEFT JOIN professionals pf ON pf.id = t.professional_id
       LEFT JOIN equipments e ON e.id = t.equipment_id
      WHERE (t.professional_id IS NOT NULL OR t.equipment_id IS NOT NULL) AND in_branch(r.branch_id)
        AND ($1::uuid IS NULL OR t.professional_id = $1) AND ($4::uuid IS NULL OR (t.equipment_id = $4 AND t.professional_id IS NULL))
        AND ($2 OR (t.active AND coalesce(t.valid_until, 'infinity') >= $3::date))
      ORDER BY t.professional_id IS NULL, coalesce(pf.name, e.name), t.weekday, t.start_time LIMIT 1000`,
    [q.profissional_id ?? null, q.encerradas === 'sim', hoje, q.equipamento_id ?? null]);
  const ed = await editaveis(db, ctx);
  const pode = (p: string | null) => ed === 'todos' || (!!p && ed.includes(p));
  const blocos = rows.map((t: any) => {
    const situacao = !t.active ? 'inativa' : t.valid_until && t.valid_until < hoje ? 'encerrada' : t.valid_from > hoje ? 'futura' : 'vigente';
    const extra = !!t.valid_until && t.valid_until === t.valid_from;
    return { id: t.id as string, grupo: (t.grid_group ?? null) as string | null, nome: t.name as string, tipo: t.appointment_type as string,
      profissional: t.professional_id ? { id: t.professional_id as string, nome: t.prof as string } : null,
      equipamento: !t.professional_id && t.equipment_id ? { id: t.equipment_id as string, nome: t.equip as string } : null,
      recurso: (t.prof ?? t.equip) as string, a_cada_semanas: t.week_interval as number,
      sala: { id: t.room_id as string, nome: t.sala as string },
      dia: t.weekday as number, dia_nome: DIAS[t.weekday], dia_extra: extra ? t.valid_from as string : null, teleconsulta: t.telehealth as boolean, inicio: t.ini as string, fim: t.fim as string, intervalo_minutos: t.slot_minutes as number,
      horarios_por_dia: horarios(t.ini, t.fim, t.slot_minutes).length,
      procedimentos: (t.procs ?? null) as { id: string; nome: string }[] | null, permite_bot: t.allow_bot as boolean,
      vigencia: { de: t.valid_from as string, ate: (t.valid_until ?? null) as string | null }, situacao, mutirao: t.mutirao as boolean,
      criado_por: (t.created_by ?? null) as string | null, alterado: t.updated_at ? { em: t.updated_at as Date, por: t.updated_by as string } : null,
      pode_editar: !t.mutirao && situacao !== 'inativa' && situacao !== 'encerrada' && pode(t.professional_id) };
  });
  const equipamentos = ctx.role === 'admin' ? (await db.query(`SELECT e.id, e.name AS nome, e.modality AS modalidade, e.room_id AS sala_id FROM equipments e WHERE e.active AND room_in_branch(e.room_id) ORDER BY e.name`)).rows : [];
  return { blocos, editaveis: ed, equipamentos };
}

async function bloco(db: Db, id: string) {
  const { rows: [t] } = await db.query(
    `SELECT t.*, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim,
            EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id) AS mutirao
       FROM schedule_templates t WHERE t.id = $1 FOR UPDATE`, [id]);
  if (!t || (!t.professional_id && !t.equipment_id)) throw notFound('Bloco da grade');
  if (t.mutirao) throw new AppError(409, 'GRADE_DO_MUTIRAO', 'Esta grade é de um mutirão: altere na tela do mutirão');
  return t;
}
/** Agendamentos ativos e futuros do médico naquele dia da semana, dentro da faixa antiga e fora da nova. */
async function foraDaGrade(db: Db, ctx: Ctx, t: any, nova: { inicio: string; fim: string } | null, aPartirDe: string | null) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, p.name AS paciente, pr.name AS servico
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE (a.professional_id = $1 OR ($1::uuid IS NULL AND a.equipment_id = $11)) AND a.status IN ('agendado','confirmado') AND a.start_at >= now()
        AND grade_semana_ok($4::date, $12::smallint, (a.start_at AT TIME ZONE $2)::date)
        AND extract(isodow FROM a.start_at AT TIME ZONE $2) = $3
        AND (a.start_at AT TIME ZONE $2)::date >= greatest($4::date, coalesce($8::date, $4::date))
        AND ($5::date IS NULL OR (a.start_at AT TIME ZONE $2)::date <= $5::date)
        AND (a.start_at AT TIME ZONE $2)::time >= $6::time AND (a.start_at AT TIME ZONE $2)::time < $7::time
        AND ($9::time IS NULL OR (a.start_at AT TIME ZONE $2)::time < $9::time OR (a.start_at AT TIME ZONE $2)::time >= $10::time)
      ORDER BY a.start_at LIMIT 300`,
    [t.professional_id, ctx.timezone, t.weekday, t.valid_from, t.valid_until, t.ini, t.fim, aPartirDe, nova?.inicio ?? null, nova?.fim ?? null, t.equipment_id, t.week_interval]);
  return rows.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, paciente: a.paciente as string, servico: a.servico as string }));
}

export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  const t = await bloco(db, id);
  await podeEditarRecurso(db, ctx, { profissional_id: t.professional_id, equipamento_id: t.equipment_id });
  const hoje = diaIso(new Date(), ctx.timezone);
  if (!t.active || (t.valid_until && t.valid_until < hoje)) throw new AppError(409, 'GRADE_ENCERRADA', 'Este bloco da grade já foi encerrado');
  const n = { inicio: b.inicio ?? t.ini, fim: b.fim ?? t.fim, intervalo_minutos: b.intervalo_minutos ?? t.slot_minutes, sala_id: b.sala_id ?? t.room_id,
    procedimento_ids: b.procedimento_ids === undefined ? t.procedure_ids : b.procedimento_ids, permite_bot: b.permite_bot ?? t.allow_bot,
    teleconsulta: b.teleconsulta ?? t.telehealth };
  if (n.teleconsulta && t.appointment_type !== 'consulta') throw new AppError(422, 'SO_CONSULTA', 'Teleconsulta é só para consultas');
  if (n.inicio >= n.fim) throw new AppError(400, 'VALIDACAO', 'O fim deve ser depois do início');
  if (!faixaOk(n)) throw new AppError(400, 'VALIDACAO', 'O período não comporta nenhum horário com esse intervalo');
  if (b.sala_id) await salaAtiva(db, b.sala_id);
  const procs = b.procedimento_ids === undefined ? undefined : await procedimentos(db, b.procedimento_ids, t.appointment_type);
  const c = await sobreposicoes(db, [{ profissional_id: t.professional_id, equipamento_id: t.professional_id ? null : t.equipment_id, semanas: t.week_interval, sala_id: n.sala_id, tipo: t.appointment_type, dia: t.weekday, inicio: n.inicio, fim: n.fim,
    intervalo_minutos: n.intervalo_minutos, procedimento_ids: n.procedimento_ids, permite_bot: n.permite_bot, de: t.valid_from > hoje ? t.valid_from : hoje, ate: t.valid_until }], [id]);
  if (c.length) throw conflitoErro(c);
  const fora = await foraDaGrade(db, ctx, t, { inicio: n.inicio, fim: n.fim }, null);
  await db.query(
    `UPDATE schedule_templates SET start_time = $2, end_time = $3, slot_minutes = $4, room_id = $5, procedure_ids = $6, allow_bot = $7,
            updated_at = now(), updated_by = $8, telehealth = $9 WHERE id = $1`,
    [id, n.inicio, n.fim, n.intervalo_minutos, n.sala_id, procs === undefined ? t.procedure_ids : procs?.map((p) => p.id) ?? null, n.permite_bot, ator(ctx), n.teleconsulta]);
  await audit(db, ctx, { entity: 'schedule_template', entityId: id, action: 'alteracao_grade',
    diff: { antes: { inicio: t.ini, fim: t.fim, intervalo: t.slot_minutes, sala_id: t.room_id, teleconsulta: t.telehealth },
            depois: { inicio: n.inicio, fim: n.fim, intervalo: n.intervalo_minutos, sala_id: n.sala_id, teleconsulta: n.teleconsulta }, fora_da_grade: fora.length } });
  const bl = (await listar(db, ctx, t.professional_id ? { profissional_id: t.professional_id, encerradas: 'nao' } : { equipamento_id: t.equipment_id, encerradas: 'nao' })).blocos.find((x) => x.id === id)!;
  return { bloco: bl, fora_da_grade: fora };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const t0 = await bloco(db, id);
  await podeEditarRecurso(db, ctx, { profissional_id: t0.professional_id, equipamento_id: t0.equipment_id });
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
        AND (t.valid_until IS NULL OR t.valid_until <> t.valid_from)
        AND NOT EXISTS (SELECT 1 FROM task_forces f WHERE f.template_id = t.id)
      ORDER BY t.weekday, t.start_time`, [origem.id, de]);
  if (!rows.length) throw new AppError(422, 'SEM_GRADE', `${origem.name} não tem grade vigente para copiar`);
  const blocos: Bloco[] = rows.map((t: any) => ({ profissional_id: destino.id, sala_id: sala?.id ?? t.room_id, tipo: t.appointment_type, dia: t.weekday,
    inicio: t.ini, fim: t.fim, intervalo_minutos: t.slot_minutes, procedimento_ids: t.procedure_ids, permite_bot: t.allow_bot, de, ate: b.vigencia_ate ?? null,
    teleconsulta: t.telehealth, semanas: t.week_interval }));
  const c = await sobreposicoes(db, blocos);
  if (c.length) throw conflitoErro(c);
  const { rows: [{ g }] } = await db.query(`SELECT gen_random_uuid() AS g`);
  const ids = await inserir(db, ctx, blocos, `${destino.name} (cópia de ${origem.name})`.slice(0, 120), g, destino.specialty_id);
  await audit(db, ctx, { entity: 'schedule_grid', entityId: g, action: 'copia_grade', diff: { de: origem.name, para: destino.name, blocos: ids.length, vigencia_de: de } });
  return { grupo: g, blocos: (await listar(db, ctx, { profissional_id: destino.id, encerradas: 'nao' })).blocos.filter((x) => ids.includes(x.id)) };
}

// ------------------------------------------------------------------ histórico da grade (ADR-617)
const ACOES: Record<string, string> = {
  abertura_grade: 'Abriu a grade', dia_extra_grade: 'Abriu um dia extra', copia_grade: 'Copiou a grade', alteracao_grade: 'Alterou um bloco',
  fim_grade: 'Encerrou a grade', delegacao_agenda: 'Vinculou a secretária', fim_delegacao_agenda: 'Encerrou o vínculo da secretária',
};
const resumoAcao = (a: string, d: any) => {
  const turnos = (t: any) => (Array.isArray(t) ? t.map((x: any) => `${x.inicio}–${x.fim}`).join(' e ') : '');
  switch (a) {
    case 'abertura_grade': case 'dia_extra_grade':
      return [d?.dias?.join(', '), turnos(d?.turnos), d?.intervalo ? `a cada ${d.intervalo} min` : '', d?.sala, d?.ate && d.ate === d.de ? `em ${d.de}` : d?.de ? `desde ${d.de}` : '',
        d?.a_cada_semanas > 1 ? `a cada ${d.a_cada_semanas} semanas` : '', d?.teleconsulta ? 'teleconsulta' : ''].filter(Boolean).join(' · ');
    case 'copia_grade': return `de ${d?.de} para ${d?.para} (${d?.blocos} bloco(s)) desde ${d?.vigencia_de}`;
    case 'alteracao_grade': return `${d?.antes?.inicio}–${d?.antes?.fim} → ${d?.depois?.inicio}–${d?.depois?.fim}${d?.antes?.teleconsulta !== d?.depois?.teleconsulta && d?.depois?.teleconsulta !== undefined ? ` · teleconsulta: ${d.depois.teleconsulta ? 'sim' : 'não'}` : ''}${d?.fora_da_grade ? ` · ${d.fora_da_grade} fora da grade` : ''}`;
    case 'fim_grade': return `até ${d?.ate} (${d?.blocos} bloco(s))${d?.fora_da_grade ? ` · ${d.fora_da_grade} fora da grade` : ''}`;
    case 'delegacao_agenda': case 'fim_delegacao_agenda': return d?.usuario ?? '';
    default: return '';
  }
};
export async function historico(db: Db, ctx: Ctx, q: z.infer<typeof historicoSchema>) {
  const { rows } = await db.query(
    `SELECT l.created_at, l.action, l.actor_name, l.entity, l.diff
       FROM audit_logs l
      WHERE (l.entity = 'schedule_template' AND EXISTS (SELECT 1 FROM schedule_templates t WHERE t.id::text = l.entity_id
                                                         AND (t.professional_id = $1 OR ($1::uuid IS NULL AND t.professional_id IS NULL AND t.equipment_id = $2))))
         OR (l.entity = 'schedule_grid' AND EXISTS (SELECT 1 FROM schedule_templates t WHERE t.grid_group::text = l.entity_id
                                                     AND (t.professional_id = $1 OR ($1::uuid IS NULL AND t.professional_id IS NULL AND t.equipment_id = $2))))
         OR ($1::uuid IS NOT NULL AND l.entity = 'agenda_delegate' AND EXISTS (SELECT 1 FROM agenda_delegates d WHERE d.id::text = l.entity_id AND d.professional_id = $1))
      ORDER BY l.created_at DESC, l.id DESC LIMIT $3`, [q.profissional_id ?? null, q.equipamento_id ?? null, q.limite]);
  return { eventos: rows.map((l: any) => ({ em: l.created_at as Date, acao: l.action as string, acao_nome: ACOES[l.action] ?? l.action, por: l.actor_name as string | null,
    resumo: resumoAcao(l.action, l.diff) })) };
}

// ------------------------------------------------------------------ teleconsulta na grade (ADR-613)
/** O horário (médico, sala, início) cai num bloco de teleconsulta da grade? */
export async function blocoTeleconsulta(db: Db, ctx: Pick<Ctx, 'timezone'>, profissionalId: string | null, salaId: string, inicio: Date) {
  if (!profissionalId) return false;
  const { rowCount } = await db.query(
    `SELECT 1 FROM schedule_templates t
      WHERE t.telehealth AND t.active AND t.professional_id = $1 AND t.room_id = $2
        AND extract(isodow FROM $3::timestamptz AT TIME ZONE $4) = t.weekday
        AND ($3::timestamptz AT TIME ZONE $4)::date BETWEEN t.valid_from AND coalesce(t.valid_until, 'infinity')
        AND grade_semana_ok(t.valid_from, t.week_interval, ($3::timestamptz AT TIME ZONE $4)::date)
        AND ($3::timestamptz AT TIME ZONE $4)::time >= t.start_time AND ($3::timestamptz AT TIME ZONE $4)::time < t.end_time
      LIMIT 1`, [profissionalId, salaId, inicio, ctx.timezone]);
  return !!rowCount;
}

// ------------------------------------------------------------------ ocupação por médico (ADR-614)
export const ocupacaoSchema = z.object({ profissional_id: uuid.optional(), equipamento_id: uuid.optional(), semanas: z.coerce.number().int().min(1).max(8).default(4) });
const LOTADA = 90, OCIOSA = 40;
/** Por recurso (médico ou equipamento) e dia: vagas que a grade abre (pelo intervalo) e consultas/exames marcados nelas.
 *  Bloqueios de agenda (do profissional, da sala ou do equipamento) tiram as vagas do dia (ADR-614, ADR-623). */
export async function ocupacao(db: Db, ctx: Ctx, q: z.infer<typeof ocupacaoSchema>) {
  const de = diaIso(new Date(), ctx.timezone);
  const ate = somaDias(de, q.semanas * 7 - 1);
  const { rows } = await db.query(
    `WITH tpl AS (
       SELECT t.*, CASE WHEN t.professional_id IS NOT NULL THEN 'medico' ELSE 'equipamento' END AS rec_tipo,
              coalesce(t.professional_id, t.equipment_id) AS rec_id
         FROM schedule_templates t
        WHERE t.active AND room_in_branch(t.room_id) AND (t.professional_id IS NOT NULL OR t.equipment_id IS NOT NULL) AND t.appointment_type IN ('consulta','exame')
          AND ($3::uuid IS NULL OR t.professional_id = $3) AND ($5::uuid IS NULL OR t.equipment_id = $5)
          AND ($3::uuid IS NULL OR t.equipment_id IS NULL) AND ($5::uuid IS NULL OR t.professional_id IS NULL)
     ),
     vagas AS (
       SELECT tpl.rec_tipo, tpl.rec_id, d.day::date AS dia,
              sum(floor(extract(epoch FROM (tpl.end_time - tpl.start_time)) / 60 / tpl.slot_minutes))::int AS vagas
         FROM tpl JOIN generate_series($1::date, $2::date, interval '1 day') d(day)
           ON extract(isodow FROM d.day) = tpl.weekday AND d.day::date BETWEEN tpl.valid_from AND coalesce(tpl.valid_until, 'infinity')
          AND grade_semana_ok(tpl.valid_from, tpl.week_interval, d.day::date)
        WHERE NOT EXISTS (SELECT 1 FROM schedule_blocks b
                           WHERE (b.professional_id = tpl.professional_id OR b.room_id = tpl.room_id OR b.equipment_id = tpl.equipment_id)
                             AND b.period @> tstzrange((d.day::date + tpl.start_time) AT TIME ZONE $4, (d.day::date + tpl.end_time) AT TIME ZONE $4))
        GROUP BY 1, 2, 3
     ),
     marc AS (
       SELECT CASE WHEN a.professional_id IS NOT NULL THEN 'medico' ELSE 'equipamento' END AS rec_tipo,
              coalesce(a.professional_id, a.equipment_id) AS rec_id, (a.start_at AT TIME ZONE $4)::date AS dia, count(*)::int AS marcados
         FROM appointments a
        WHERE in_branch(a.branch_id) AND a.type IN ('consulta','exame') AND a.status NOT IN ('cancelado','reagendado')
          AND (a.professional_id IS NOT NULL OR a.equipment_id IS NOT NULL)
          AND a.start_at >= ($1::date AT TIME ZONE $4) AND a.start_at < (($2::date + 1) AT TIME ZONE $4)
          AND ($3::uuid IS NULL OR a.professional_id = $3) AND ($5::uuid IS NULL OR a.equipment_id = $5)
        GROUP BY 1, 2, 3
     )
     SELECT v.rec_tipo, v.rec_id, coalesce(pf.name, e.name) AS nome, to_char(v.dia, 'YYYY-MM-DD') AS dia, v.vagas, coalesce(m.marcados, 0) AS marcados
       FROM vagas v
       LEFT JOIN professionals pf ON pf.id = v.rec_id AND v.rec_tipo = 'medico'
       LEFT JOIN equipments e ON e.id = v.rec_id AND v.rec_tipo = 'equipamento'
       LEFT JOIN marc m ON m.rec_tipo = v.rec_tipo AND m.rec_id = v.rec_id AND m.dia = v.dia
      WHERE v.vagas > 0
      ORDER BY v.rec_tipo, nome, v.dia`, [de, ate, q.profissional_id ?? null, ctx.timezone, q.equipamento_id ?? null]);
  const pct = (m: number, v: number) => (v ? Math.min(100, Math.round((m / v) * 100)) : 0);
  type Dia = { dia: string; dia_nome: string; vagas: number; marcados: number; livres: number; pct: number };
  type Rec = { id: string; nome: string; tipo: string; dias: Dia[] };
  const porRec = new Map<string, Rec>();
  for (const r of rows) {
    const key = `${r.rec_tipo}:${r.rec_id}`;
    const p = porRec.get(key) ?? { id: r.rec_id as string, nome: r.nome as string, tipo: r.rec_tipo as string, dias: [] as Dia[] };
    p.dias.push({ dia: r.dia, dia_nome: DIAS[isoDow(r.dia)], vagas: r.vagas, marcados: Math.min(r.marcados, r.vagas), livres: Math.max(0, r.vagas - r.marcados), pct: pct(r.marcados, r.vagas) });
    porRec.set(key, p);
  }
  const montarRec = (p: Rec) => {
    const vagas = p.dias.reduce((s, d) => s + d.vagas, 0), marcados = p.dias.reduce((s, d) => s + d.marcados, 0);
    const semanas = Array.from({ length: q.semanas }, (_, i) => {
      const ini = somaDias(de, i * 7), fim = somaDias(de, i * 7 + 6);
      const ds = p.dias.filter((d) => d.dia >= ini && d.dia <= fim);
      const v = ds.reduce((s, d) => s + d.vagas, 0), m = ds.reduce((s, d) => s + d.marcados, 0);
      return { de: ini, ate: fim, vagas: v, marcados: m, pct: pct(m, v) };
    });
    const p0 = pct(marcados, vagas);
    return { id: p.id, nome: p.nome, tipo: p.tipo, dias: p.dias, vagas, marcados, livres: vagas - marcados, pct: p0, semanas,
      situacao: p0 >= LOTADA ? 'lotada' : p0 < OCIOSA ? 'ociosa' : 'equilibrada',
      primeira_vaga: p.dias.find((d) => d.livres > 0)?.dia ?? null };
  };
  const todos = [...porRec.values()].map(montarRec);
  const profissionais = todos.filter((p) => p.tipo === 'medico');
  const equipamentos = todos.filter((p) => p.tipo === 'equipamento');
  return { de, ate, semanas: q.semanas, limites: { lotada: LOTADA, ociosa: OCIOSA }, profissionais, equipamentos,
    resumo: { lotadas: todos.filter((p) => p.situacao === 'lotada').length, ociosas: todos.filter((p) => p.situacao === 'ociosa').length } };
}

/** Painel de grades ociosas (ADR-625): médicos e equipamentos com ocupação abaixo do mínimo nas próximas semanas. */
export async function gradesOciosas(db: Db, ctx: Ctx, q: z.infer<typeof ocupacaoSchema>) {
  const o = await ocupacao(db, ctx, q);
  const ociosas = [...o.profissionais, ...o.equipamentos].filter((p) => p.situacao === 'ociosa').sort((a, b) => a.pct - b.pct);
  return { de: o.de, ate: o.ate, semanas: o.semanas, limites: o.limites, ociosas };
}

/** Quadro de horários (ADR-624): a escala do mês por especialidade — quem atende em cada dia da semana e horário, para imprimir. */
export const quadroSchema = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM'), especialidade_id: uuid.optional() });
export async function quadroHorarios(db: Db, ctx: Ctx, q: z.infer<typeof quadroSchema>) {
  const [y, m] = q.mes.split('-').map(Number);
  const de = `${q.mes}-01`;
  const ultimo = `${q.mes}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const { rows } = await db.query(
    `SELECT t.weekday, to_char(t.start_time, 'HH24:MI') AS ini, to_char(t.end_time, 'HH24:MI') AS fim,
            coalesce(pf.name, e.name) AS recurso, (t.professional_id IS NULL) AS equipamento,
            s.name AS especialidade, r.name AS sala, t.week_interval AS semanas
       FROM schedule_templates t JOIN rooms r ON r.id = t.room_id
       LEFT JOIN professionals pf ON pf.id = t.professional_id
       LEFT JOIN equipments e ON e.id = t.equipment_id
       LEFT JOIN specialties s ON s.id = t.specialty_id
      WHERE t.active AND in_branch(r.branch_id) AND (t.professional_id IS NOT NULL OR t.equipment_id IS NOT NULL) AND t.appointment_type IN ('consulta','exame')
        AND t.valid_from <= $2::date AND coalesce(t.valid_until, 'infinity') >= $1::date
        AND ($3::uuid IS NULL OR t.specialty_id = $3)
      ORDER BY t.weekday, t.start_time, recurso`,
    [de, ultimo, q.especialidade_id ?? null]);
  const dias = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dia: d, nome: DIAS[d], blocos: rows.filter((r: any) => r.weekday === d).map((r: any) => ({
    inicio: r.ini as string, fim: r.fim as string, recurso: r.recurso as string, equipamento: r.equipamento as boolean,
    especialidade: (r.especialidade ?? null) as string | null, sala: r.sala as string, quinzenal: r.semanas > 1 ? (r.semanas as number) : null })) }));
  return { mes: q.mes, de, ate: ultimo, dias };
}

/** Avisa a fila de espera (ADR-622) quando abre grade/dia extra: quem aguarda o médico/especialidade (ou os exames do equipamento). Não consome a fila. */
export async function avisarFila(db: Db, ctx: Ctx, g: { professional_id: string | null; specialty_id: string | null; equipment_id: string | null; procedure_ids: string[] }) {
  const procs = g.procedure_ids ?? [];
  const { rows } = await db.query(
    `SELECT w.id, p.name, p.phone_whatsapp FROM waitlist w JOIN patients p ON p.id = w.patient_id
      WHERE w.status = 'aguardando'
        AND ( (cardinality($1::uuid[]) > 0 AND w.procedure_id = ANY($1::uuid[]))
              OR (w.procedure_id IS NULL AND $2::uuid IS NOT NULL AND w.specialty_id IS NOT DISTINCT FROM $2) )
        AND ($3::uuid IS NULL OR w.professional_id IS NULL OR w.professional_id = $3)
        AND (w.notified_at IS NULL OR w.notified_at < now() - interval '3 days')
      ORDER BY CASE w.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, w.created_at
      LIMIT 20 FOR UPDATE OF w SKIP LOCKED`,
    [procs, g.specialty_id, g.professional_id]);
  for (const w of rows) {
    await db.query(`UPDATE waitlist SET notified_at = now() WHERE id = $1`, [w.id]);
    await enqueue(db, ctx.tenantId, 'waitlist.grade_opened', {
      waitlist_id: w.id, paciente: { nome: w.name, telefone: w.phone_whatsapp },
      grade: { profissional_id: g.professional_id, especialidade_id: g.specialty_id, equipamento_id: g.equipment_id, procedimentos: procs },
      acao_sugerida: 'Avisar o paciente que abriram novos horários; consultar GET /api/v1/availability e agendar com waitlist_id.' });
  }
  if (rows.length) await audit(db, ctx, { entity: 'waitlist', entityId: g.professional_id ?? g.equipment_id ?? '-', action: 'aviso_fila_grade', diff: { avisados: rows.length } });
  return rows.length;
}
