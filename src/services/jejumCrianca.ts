/**
 * Jejum da criança (ADR-274).
 *  - O admin define a idade máxima (1 a 17 anos) e a hora-limite (06:00 a 14:00) do exame em jejum da criança; uma
 *    configuração ativa, só desativada. Mais estrita que a hora-limite geral do jejum (ADR-225).
 *  - Vale para procedimento com preparo de jejum (fasting_hours > 0) e paciente com idade, na data do exame, abaixo da
 *    máxima (nascimento em patients_data). Sem data de nascimento a regra não se aplica.
 *  - A busca não oferece o horário depois da hora-limite; a marcação recusa (422 JEJUM_CRIANCA_HORARIO); aviso na
 *    marcação; painel dos exames em jejum de crianças nos próximos 14 dias.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hm = (t: string) => String(t).slice(0, 5);

export const configSchema = z.object({
  idade_maxima: z.number().int().min(1).max(17),
  hora_limite: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora no formato HH:MM'),
}).strict().refine((b) => b.hora_limite >= '06:00' && b.hora_limite <= '14:00', { message: 'hora-limite entre 06:00 e 14:00', path: ['hora_limite'] });

/** Idade (anos) do paciente `pac` na data `dia`. */
const IDADE = (pac: string, dia: string) => `(SELECT extract(year FROM age(${dia}, pd.birth_date))::int FROM patients_data pd WHERE pd.id = ${pac} AND pd.birth_date IS NOT NULL)`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM pediatric_fasting_settings k JOIN procedures px ON px.id = $7
   JOIN preparos pp ON pp.id = px.preparo_id AND coalesce(pp.fasting_hours, 0) > 0
  WHERE k.active AND ${IDADE('$3::uuid', '(c.start_at AT TIME ZONE $4)::date')} < k.max_age_years
    AND (c.start_at AT TIME ZONE $4)::time > k.latest_start))`;

export async function configuracao(db: Db) {
  const { rows } = await db.query(`SELECT * FROM pediatric_fasting_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((k: any) => ({ id: k.id, ativa: k.active, idade_maxima: k.max_age_years, hora_limite: hm(k.latest_start),
    criada: { em: k.created_at, por: k.created_by }, desativada: k.deactivated_at ? { em: k.deactivated_at, por: k.deactivated_by } : null })) };
}

export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM pediatric_fasting_settings WHERE active`);
  if (dup) throw new AppError(409, 'CONFIGURACAO_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [k] } = await db.query(`INSERT INTO pediatric_fasting_settings (tenant_id, max_age_years, latest_start, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.idade_maxima, b.hora_limite, ator(ctx)]);
  await audit(db, ctx, { entity: 'pediatric_fasting_setting', entityId: k.id, action: 'criacao', diff: b });
  return { id: k.id as string, ...b, ativa: true };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [k] } = await db.query(`SELECT id, active FROM pediatric_fasting_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!k) throw notFound('Configuração do jejum da criança');
  if (!k.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE pediatric_fasting_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pediatric_fasting_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

async function regra(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT k.max_age_years, k.latest_start::text AS limite, pp.fasting_hours, ${IDADE('$2::uuid', '($3::timestamptz AT TIME ZONE $4)::date')} AS idade,
            to_char($3::timestamptz AT TIME ZONE $4, 'HH24:MI') AS hora
       FROM pediatric_fasting_settings k JOIN procedures px ON px.id = $1 JOIN preparos pp ON pp.id = px.preparo_id AND coalesce(pp.fasting_hours, 0) > 0
      WHERE k.active`, [a.procedureId, a.patientId, a.start, ctx.timezone]);
  return r && r.idade != null && r.idade < r.max_age_years ? r : null;
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const r = await regra(db, ctx, a);
  if (r && r.hora > hm(r.limite)) throw new AppError(422, 'JEJUM_CRIANCA_HORARIO',
    `Criança de ${r.idade} ano(s) em jejum de ${r.fasting_hours}h: o exame começa até ${hm(r.limite)}`, { idade: r.idade, hora_limite: hm(r.limite), horario: r.hora });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const r = await regra(db, ctx, a);
  return r ? `Jejum da criança (${r.idade} ano(s)): ${r.fasting_hours}h de jejum; oriente o responsável a manter água até onde o preparo permite e trazer lanche para depois do exame.` : null;
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows: [k] } = await db.query(`SELECT max_age_years, latest_start::text AS limite FROM pediatric_fasting_settings WHERE active LIMIT 1`);
  if (!k) return { configuracao: null, resumo: { exames: 0, fora_do_horario: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record, pp.fasting_hours,
            ${IDADE('a.patient_id', '(a.start_at AT TIME ZONE $1)::date')} AS idade, to_char(a.start_at AT TIME ZONE $1, 'HH24:MI') AS hora
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id AND coalesce(pp.fasting_hours, 0) > 0
       JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() - interval '1 day' AND a.start_at < now() + interval '14 days'
        AND ${IDADE('a.patient_id', '(a.start_at AT TIME ZONE $1)::date')} < $2
      ORDER BY a.start_at LIMIT 300`, [ctx.timezone, k.max_age_years]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, hora: r.hora, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, idade: r.idade, jejum_horas: r.fasting_hours, fora_do_horario: r.hora > hm(k.limite) }));
  return { configuracao: { idade_maxima: k.max_age_years, hora_limite: hm(k.limite) },
    resumo: { exames: itens.length, fora_do_horario: itens.filter((i) => i.fora_do_horario).length }, itens };
}
