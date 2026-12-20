/**
 * Diabético no jejum (ADR-232).
 *  - Paciente com diabetes ativo na lista de problemas do prontuário (CID-10 E10 a E14), em exame cujo preparo pede
 *    jejum: o início fica até a hora-limite da configuração ativa do hospital (ex.: 09:00), para não prolongar o jejum
 *    de quem usa insulina ou hipoglicemiante. Sem configuração ativa, a regra não vale.
 *  - Busca: não oferece horário depois da hora (filtro único da busca). Marcação: 422 DIABETICO_JEJUM_TARDE, em todos os
 *    canais. No horário: aviso para orientar a medicação com o médico e um lanche depois do exame.
 *  - Configuração: o admin cria; muda criando outra (a anterior só é desativada).
 *  - Painel do dia: diabéticos com exame em jejum e a hora de cada um.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const DIABETES = `pb.status = 'ativo' AND pb.cid10 ~ '^E1[0-4]'`;

export const configSchema = z.object({ hora_limite: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM') }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $4 fuso, $5 preparo. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND $5::uuid IS NOT NULL
   AND (c.start_at AT TIME ZONE $4)::time > (SELECT s.latest_start FROM diabetic_fasting_settings s WHERE s.active LIMIT 1)
   AND EXISTS (SELECT 1 FROM preparos pp WHERE pp.id = $5 AND pp.fasting_hours > 0)
   AND EXISTS (SELECT 1 FROM patient_problems pb WHERE pb.patient_id = $3 AND ${DIABETES}))`;

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM diabetic_fasting_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, hora_limite: String(c.latest_start).slice(0, 5),
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  if (b.hora_limite < '06:00' || b.hora_limite > '14:00') throw new AppError(422, 'HORA_INVALIDA', 'Use uma hora entre 06:00 e 14:00');
  const { rows: [dup] } = await db.query(`SELECT id FROM diabetic_fasting_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO diabetic_fasting_settings (tenant_id, latest_start, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, b.hora_limite, ator(ctx)]);
  await audit(db, ctx, { entity: 'diabetic_fasting_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, hora_limite: b.hora_limite, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM diabetic_fasting_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do diabético no jejum');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE diabetic_fasting_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'diabetic_fasting_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação (paciente já conhecido): recusa depois da hora; no horário, devolve o aviso. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; preparoId: string | null; start: Date }) {
  if (!a.preparoId) return null;
  const { rows: [r] } = await db.query(
    `SELECT (SELECT s.latest_start::text FROM diabetic_fasting_settings s WHERE s.active LIMIT 1) AS limite,
            ($3::timestamptz AT TIME ZONE $4)::time::text AS hora,
            (SELECT string_agg(pb.cid10 || ' ' || pb.description, '; ') FROM patient_problems pb WHERE pb.patient_id = $2 AND ${DIABETES}) AS diabetes
       FROM preparos pp WHERE pp.id = $1 AND pp.fasting_hours > 0`, [a.preparoId, a.patientId, a.start, ctx.timezone]);
  if (!r?.diabetes) return null;
  if (r.limite && r.hora > r.limite)
    throw new AppError(422, 'DIABETICO_JEJUM_TARDE', `Paciente diabético em exame com jejum: marque com início até as ${r.limite.slice(0, 5)}`,
      { hora_limite: r.limite.slice(0, 5), diabetes: r.diabetes });
  return 'Paciente diabético em jejum: oriente a insulina ou o hipoglicemiante conforme o médico e um lanche logo depois do exame.';
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows: [cfg] } = await db.query(`SELECT latest_start::text AS limite FROM diabetic_fasting_settings WHERE active LIMIT 1`);
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, pp.fasting_hours,
            (a.start_at AT TIME ZONE $2)::time::text AS hora,
            (SELECT string_agg(pb.cid10 || ' ' || pb.description, '; ') FROM patient_problems pb WHERE pb.patient_id = a.patient_id AND ${DIABETES}) AS diabetes
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id AND pp.fasting_hours > 0
       JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
        AND EXISTS (SELECT 1 FROM patient_problems pb WHERE pb.patient_id = a.patient_id AND ${DIABETES})
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const lim = cfg?.limite ?? null;
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    jejum_horas: r.fasting_hours, paciente: { nome: r.name, prontuario: r.medical_record }, diabetes: r.diabetes,
    situacao: lim && r.hora > lim ? 'depois_do_limite' : 'no_horario' }));
  return { data: dia, hora_limite: lim ? lim.slice(0, 5) : null,
    resumo: { total: itens.length, depois_do_limite: itens.filter((i) => i.situacao === 'depois_do_limite').length }, itens };
}
