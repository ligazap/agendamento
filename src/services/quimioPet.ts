/**
 * Quimioterapia antes do PET-CT (ADR-251).
 *  - Logo depois de um ciclo de quimioterapia a captação do FDG fica alterada (falso negativo no tumor, medula ativada).
 *    O admin define quantos dias, no mínimo, separam a última sessão (agendamento do tipo medicação) do PET-CT
 *    (7 a 60; uma configuração ativa, só desativada). Sem ela, a regra não vale.
 *  - Marcação do PET-CT com sessão a menos de N dias antes: 422 QUIMIO_RECENTE_PET (com a data liberada), em todos os
 *    canais; a busca não oferece esses horários (filtro único da busca).
 *  - Marcação de sessão de quimioterapia a menos de N dias antes de um PET-CT já marcado: aviso para remarcar o PET-CT.
 *  - Painel: os PET-CT dos próximos dias com a última sessão antes de cada um e o intervalo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento','realizado')`;
const MODALIDADE = 'pet_ct';
const dataBR = (d: Date, tz: string) => d.toLocaleDateString('pt-BR', { timeZone: tz });

export const configSchema = z.object({ dias_minimos: z.number().int().min(7).max(60) }).strict();
export const painelSchema = z.object({ dias: z.coerce.number().int().min(1).max(60).optional() });

/** Última sessão de quimioterapia do paciente `p` antes de `t` (até `t`), nos `g.min_days` dias. */
const ULTIMA = (p: string, t: string, ignorar = 'NULL::uuid') => `(SELECT max(q.start_at) FROM appointments q WHERE q.patient_id = ${p} AND q.type = 'medicacao'
   AND q.status IN ${ATIVOS} AND q.id IS DISTINCT FROM ${ignorar} AND q.start_at <= ${t} AND q.start_at > ${t} - make_interval(days => g.min_days))`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM procedures px JOIN chemo_pet_settings g ON g.active
   WHERE px.id = $7 AND px.exam_modality = '${MODALIDADE}' AND ${ULTIMA('$3::uuid', 'c.start_at')} IS NOT NULL))`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, min_days FROM chemo_pet_settings WHERE active LIMIT 1`);
  return c as { id: string; min_days: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM chemo_pet_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, dias_minimos: c.min_days, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO chemo_pet_settings (tenant_id, min_days, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.dias_minimos, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_pet_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM chemo_pet_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da quimioterapia antes do PET-CT');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE chemo_pet_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'chemo_pet_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

/** Na marcação do PET-CT (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date }) {
  const { rows: [r] } = await db.query(
    `SELECT g.min_days, ${ULTIMA('$2::uuid', '$3::timestamptz')} AS ultima FROM procedures px JOIN chemo_pet_settings g ON g.active
      WHERE px.id = $1 AND px.exam_modality = '${MODALIDADE}'`, [a.procedureId, a.patientId, a.start]);
  if (!r?.ultima) return;
  const libera = new Date(new Date(r.ultima).getTime() + r.min_days * 864e5);
  throw new AppError(422, 'QUIMIO_RECENTE_PET', `Sessão de quimioterapia em ${dataBR(new Date(r.ultima), ctx.timezone)}: o PET-CT só a partir de ${dataBR(libera, ctx.timezone)} (${r.min_days} dias)`,
    { ultima_sessao: r.ultima, liberado_a_partir_de: libera, dias_minimos: r.min_days });
}

/** Na marcação de sessão de quimioterapia (depois do INSERT): aviso se um PET-CT já marcado fica perto demais. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { patientId: string; tipo: string; start: Date }) {
  if (a.tipo !== 'medicacao') return null;
  const cfg = await config(db);
  if (!cfg) return null;
  const { rows: [r] } = await db.query(
    `SELECT a.start_at FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = '${MODALIDADE}'
      WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado') AND a.start_at >= $2 AND a.start_at < $2::timestamptz + make_interval(days => $3::int)
      ORDER BY a.start_at LIMIT 1`, [a.patientId, a.start, cfg.min_days]);
  if (!r) return null;
  return `PET-CT marcado em ${dataBR(new Date(r.start_at), ctx.timezone)} fica a menos de ${cfg.min_days} dias desta quimioterapia: remarque o PET-CT ou confirme com o oncologista.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const cfg = await config(db);
  const dias = q.dias ?? 14;
  if (!cfg) return { dias_minimos: null, resumo: { exames: 0, perto_da_quimio: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            (SELECT max(q.start_at) FROM appointments q WHERE q.patient_id = a.patient_id AND q.type = 'medicacao' AND q.status IN ${ATIVOS} AND q.start_at <= a.start_at) AS ultima
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $1 JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado') AND a.start_at >= now() AND a.start_at < now() + make_interval(days => $2::int)
      ORDER BY a.start_at LIMIT 300`, [MODALIDADE, dias]);
  const itens = rows.map((r: any) => {
    const intervalo = r.ultima ? Math.floor((new Date(r.start_at).getTime() - new Date(r.ultima).getTime()) / 864e5) : null;
    return { id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
      ultima_quimio: r.ultima, intervalo_dias: intervalo, perto: intervalo !== null && intervalo < cfg.min_days };
  });
  return { dias_minimos: cfg.min_days, resumo: { exames: itens.length, perto_da_quimio: itens.filter((i) => i.perto).length }, itens };
}
