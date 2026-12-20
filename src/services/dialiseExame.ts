/**
 * Paciente em diálise (ADR-253).
 *  - O admin define o horário de início de cada turno da hemodiálise e a margem antes e depois (0 a 180 min); uma
 *    configuração ativa, só desativada. Sem ela, a regra não vale.
 *  - Paciente com programa de hemodiálise ativo (ADR-051): nos dias da escala (seg-qua-sex ou ter-qui-sáb), o exame não
 *    pode cruzar o turno dele (início − margem até o fim da sessão + margem): DIALISE_NO_HORARIO, em todos os canais, e
 *    a busca não oferece esses horários (filtro único da busca).
 *  - Exame com contraste (preparo com contraste): aviso com a próxima sessão, para a nefrologia programar a diálise
 *    depois do contraste (gadolínio na ressonância; iodado nos demais).
 *  - Painel: os exames dos pacientes em diálise nos próximos dias, com o turno e a próxima sessão.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DIAS: Record<string, number[]> = { seg_qua_sex: [1, 3, 5], ter_qui_sab: [2, 4, 6] };
const NOMES = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];

export const configSchema = z.object({
  turno1: z.string().regex(HORA, 'use HH:MM'), turno2: z.string().regex(HORA, 'use HH:MM'), turno3: z.string().regex(HORA, 'use HH:MM'),
  margem_min: z.number().int().min(0).max(180),
}).strict().refine((b) => b.turno1 < b.turno2 && b.turno2 < b.turno3, { message: 'Os turnos precisam estar em ordem', path: ['turno2'] });
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(60).optional() });

/** Início do turno do programa `dp` com a configuração `g`. */
const TURNO = `(CASE dp.shift WHEN 1 THEN g.shift1_start WHEN 2 THEN g.shift2_start ELSE g.shift3_start END)`;
/** O exame que começa em `ini` (timestamptz) e dura `min` minutos cruza o turno de `dp` (no fuso `tz`). */
const CRUZA = (ini: string, min: string, tz: string) => `(extract(isodow FROM (${ini} AT TIME ZONE ${tz}))::int = ANY(CASE dp.schedule WHEN 'seg_qua_sex' THEN ARRAY[1,3,5] ELSE ARRAY[2,4,6] END)
   AND tsrange((${ini} AT TIME ZONE ${tz}), (${ini} AT TIME ZONE ${tz}) + make_interval(mins => ${min}))
       && tsrange(((${ini} AT TIME ZONE ${tz})::date + ${TURNO}) - make_interval(mins => g.margin_minutes),
                  ((${ini} AT TIME ZONE ${tz})::date + ${TURNO}) + make_interval(mins => dp.duration_min + g.margin_minutes)))`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM dialysis_patients dp JOIN dialysis_exam_settings g ON g.active JOIN procedures px ON px.id = $7
   WHERE dp.patient_id = $3::uuid AND dp.status = 'ativo' AND ${CRUZA('c.start_at', 'px.duration_minutes', '$4')}))`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM dialysis_exam_settings WHERE active LIMIT 1`);
  return c;
}
const hm = (t: string) => String(t).slice(0, 5);

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM dialysis_exam_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, turno1: hm(c.shift1_start), turno2: hm(c.shift2_start), turno3: hm(c.shift3_start),
    margem_min: c.margin_minutes, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO dialysis_exam_settings (tenant_id, shift1_start, shift2_start, shift3_start, margin_minutes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.turno1, b.turno2, b.turno3, b.margem_min, ator(ctx)]);
  await audit(db, ctx, { entity: 'dialysis_exam_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM dialysis_exam_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do paciente em diálise');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE dialysis_exam_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'dialysis_exam_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT dp.shift, dp.schedule, ${TURNO} AS inicio FROM dialysis_patients dp JOIN dialysis_exam_settings g ON g.active JOIN procedures px ON px.id = $2
      WHERE dp.patient_id = $1 AND dp.status = 'ativo' AND ${CRUZA('$3::timestamptz', 'px.duration_minutes', '$4')}`,
    [a.patientId, a.procedureId, a.start, ctx.timezone]);
  if (r) throw new AppError(422, 'DIALISE_NO_HORARIO', `O paciente faz hemodiálise neste dia, no turno ${r.shift} (${hm(r.inicio)}): escolha um horário fora da sessão`,
    { turno: r.shift, inicio: hm(r.inicio), escala: r.schedule });
}

/** Próxima sessão a partir do dia local `dia` (inclusive), depois da hora `hora` naquele dia. */
function proxima(dia: string, hora: string, escala: string, turno: string) {
  const d = new Date(`${dia}T12:00:00Z`);
  for (let i = 0; i < 8; i++) {
    const dow = ((d.getUTCDay() + 6) % 7) + 1;
    if (DIAS[escala].includes(dow) && (i > 0 || turno >= hora)) return { data: d.toISOString().slice(0, 10), dia_semana: NOMES[dow] };
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return null;
}

/** Na marcação (depois do INSERT): aviso do exame com contraste. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { patientId: string; preparoId: string | null; modalidade: string | null; start: Date }) {
  if (!a.preparoId) return null;
  const { rows: [r] } = await db.query(
    `SELECT dp.shift, dp.schedule, ${TURNO} AS inicio FROM dialysis_patients dp JOIN dialysis_exam_settings g ON g.active JOIN preparos pp ON pp.id = $2 AND pp.requires_contrast
      WHERE dp.patient_id = $1 AND dp.status = 'ativo'`, [a.patientId, a.preparoId]);
  if (!r) return null;
  const local = a.start.toLocaleString('sv-SE', { timeZone: ctx.timezone });
  const px = proxima(local.slice(0, 10), local.slice(11, 16), r.schedule, hm(r.inicio));
  const tipo = a.modalidade === 'ressonancia' ? 'gadolínio' : 'contraste iodado';
  return `Paciente em hemodiálise (turno ${r.shift}): exame com ${tipo}; combine com a nefrologia a sessão depois do exame${px ? ` (próxima sessão: ${px.dia_semana}, ${px.data.split('-').reverse().join('/')}, ${hm(r.inicio)})` : ''}.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const cfg = await config(db);
  const dias = q.dias ?? 14;
  if (!cfg) return { configuracao: null, resumo: { exames: 0, com_contraste: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, pp.requires_contrast, dp.shift, dp.schedule, dp.code
       FROM appointments a JOIN dialysis_patients dp ON dp.patient_id = a.patient_id AND dp.status = 'ativo'
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN preparos pp ON pp.id = pr.preparo_id JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() AND a.start_at < now() + make_interval(days => $1::int)
      ORDER BY a.start_at LIMIT 300`, [dias]);
  const turno = (n: number) => hm(n === 1 ? cfg.shift1_start : n === 2 ? cfg.shift2_start : cfg.shift3_start);
  const itens = rows.map((r: any) => {
    const local = new Date(r.start_at).toLocaleString('sv-SE', { timeZone: ctx.timezone });
    return { id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
      programa: r.code, turno: r.shift, turno_inicio: turno(r.shift), escala: r.schedule, contraste: r.requires_contrast === true,
      proxima_sessao: proxima(local.slice(0, 10), local.slice(11, 16), r.schedule, turno(r.shift)) };
  });
  return { configuracao: { turno1: hm(cfg.shift1_start), turno2: hm(cfg.shift2_start), turno3: hm(cfg.shift3_start), margem_min: cfg.margin_minutes },
    resumo: { exames: itens.length, com_contraste: itens.filter((i) => i.contraste).length }, itens };
}
