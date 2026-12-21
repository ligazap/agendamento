/**
 * Bário antes da TC (ADR-264).
 *  - O admin marca os procedimentos com contraste de bário (esofagograma, trânsito intestinal, enema opaco) e
 *    configura os dias de espera (1 a 10) e as modalidades que o bário atrapalha (tomografia, ultrassom,
 *    ressonância); uma configuração ativa, só desativada. Sem ela, a regra não vale.
 *  - Na marcação: exame da modalidade afetada menos de N dias depois de um exame com bário do paciente → 409
 *    BARIO_RECENTE; exame com bário menos de N dias antes de um exame afetado já marcado → 409 BARIO_ANTES_DO_EXAME
 *    (o exame afetado vem antes). A busca não oferece esses horários (filtro único da busca). Aviso na marcação.
 *  - Painel: exames com bário (dos últimos N dias e dos próximos 30) e a data em que o paciente fica liberado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const ATIVOS = `('agendado','confirmado','em_atendimento')`;
const MODALIDADES = ['tomografia', 'ultrassom', 'ressonancia'] as const;
const NOMES: Record<string, string> = { tomografia: 'tomografia', ultrassom: 'ultrassom', ressonancia: 'ressonância' };

export const configSchema = z.object({ dias_espera: z.number().int().min(1).max(10), modalidades: z.array(z.enum(MODALIDADES)).min(1).max(3) }).strict();
export const usaSchema = z.object({ usa_bario: z.boolean() }).strict();

/** Exame com bário do paciente `pac` antes de `t` (dentro da espera). */
const BARIO_ANTES = (t: string, pac: string, ign: string) => `EXISTS (SELECT 1 FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.uses_barium
   WHERE a2.patient_id = ${pac} AND a2.status IN ('agendado','confirmado','em_atendimento','realizado') AND a2.id IS DISTINCT FROM ${ign}
     AND a2.start_at <= ${t} AND a2.start_at > ${t} - make_interval(days => g.wait_days))`;
/** Exame afetado do paciente `pac` depois de `t` (dentro da espera). */
const AFETADO_DEPOIS = (t: string, pac: string, ign: string) => `EXISTS (SELECT 1 FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = ANY(g.modalities)
   WHERE a2.patient_id = ${pac} AND a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM ${ign}
     AND a2.start_at >= ${t} AND a2.start_at < ${t} + make_interval(days => g.wait_days))`;

/** Condição da busca (filtroBusca): c.start_at, $3 paciente, $7 procedimento. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM barium_settings g JOIN procedures px ON px.id = $7 WHERE g.active
   AND ((px.exam_modality = ANY(g.modalities) AND ${BARIO_ANTES('c.start_at', '$3::uuid', 'NULL::uuid')})
     OR (px.uses_barium AND ${AFETADO_DEPOIS('c.start_at', '$3::uuid', 'NULL::uuid')}))))`;

async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, wait_days, modalities FROM barium_settings WHERE active LIMIT 1`);
  return c as { id: string; wait_days: number; modalities: string[] } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM barium_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  const { rows: ps } = await db.query(
    `SELECT id, code, name, exam_modality, uses_barium FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY uses_barium DESC, name LIMIT 300`);
  return {
    itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, dias_espera: c.wait_days, modalidades: c.modalities, criada: { em: c.created_at, por: c.created_by } })),
    procedimentos: ps.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality, usa_bario: p.uses_barium })),
  };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await config(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const mods = [...new Set(b.modalidades)];
  const { rows: [c] } = await db.query(`INSERT INTO barium_settings (tenant_id, wait_days, modalities, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.dias_espera, mods, ator(ctx)]);
  await audit(db, ctx, { entity: 'barium_setting', entityId: c.id, action: 'criacao', diff: { dias_espera: b.dias_espera, modalidades: mods } });
  return { id: c.id as string, dias_espera: b.dias_espera, modalidades: mods, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM barium_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração do bário');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE barium_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'barium_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function definirProcedimento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof usaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, appointment_type::text AS tipo, uses_barium FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'O bário vale só para exames');
  if (p.uses_barium !== b.usa_bario) {
    await db.query(`UPDATE procedures SET uses_barium = $2 WHERE id = $1`, [id, b.usa_bario]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'usa_bario', diff: { de: p.uses_barium, para: b.usa_bario } });
  }
  return { id, usa_bario: b.usa_bario };
}

const dia = (d: Date, tz: string) => d.toLocaleDateString('sv-SE', { timeZone: tz });

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; start: Date; ignoreId?: string | null }) {
  const { rows: [r] } = await db.query(
    `SELECT g.wait_days, g.modalities, px.uses_barium,
            (SELECT max(a2.start_at) FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.uses_barium
              WHERE px.exam_modality = ANY(g.modalities) AND a2.patient_id = $2 AND a2.status IN ('agendado','confirmado','em_atendimento','realizado')
                AND a2.id IS DISTINCT FROM $4 AND a2.start_at <= $3 AND a2.start_at > $3 - make_interval(days => g.wait_days)) AS bario,
            (SELECT min(a2.start_at) FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = ANY(g.modalities)
              WHERE px.uses_barium AND a2.patient_id = $2 AND a2.status IN ${ATIVOS} AND a2.id IS DISTINCT FROM $4
                AND a2.start_at >= $3 AND a2.start_at < $3 + make_interval(days => g.wait_days)) AS afetado
       FROM barium_settings g JOIN procedures px ON px.id = $1 WHERE g.active`,
    [a.procedureId, a.patientId, a.start, a.ignoreId ?? null]);
  if (!r) return;
  const mods = r.modalities.map((m: string) => NOMES[m]).join(', ');
  if (r.bario) {
    const libera = dia(new Date(new Date(r.bario).getTime() + r.wait_days * 86400000), ctx.timezone);
    throw new AppError(409, 'BARIO_RECENTE', `Exame com bário em ${dia(new Date(r.bario), ctx.timezone)}: ${mods} só a partir de ${libera}`,
      { exame_bario: r.bario, liberado_em: libera, dias_espera: r.wait_days });
  }
  if (r.afetado) throw new AppError(409, 'BARIO_ANTES_DO_EXAME', `O paciente tem ${mods} em ${dia(new Date(r.afetado), ctx.timezone)}: o exame com bário fica para depois (${r.wait_days} dias de espera)`,
    { exame_afetado: r.afetado, dias_espera: r.wait_days });
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { procedureId: string }) {
  const { rows: [r] } = await db.query(`SELECT g.wait_days, g.modalities FROM barium_settings g JOIN procedures px ON px.id = $1 AND px.uses_barium WHERE g.active`, [a.procedureId]);
  if (!r) return null;
  return `Contraste de bário: ${r.modalities.map((m: string) => NOMES[m]).join(', ')} só ${r.wait_days} dia(s) depois deste exame; se precisar, faça antes.`;
}

export async function painel(db: Db, ctx: Ctx) {
  const cfg = await config(db);
  if (!cfg) return { config: null, resumo: { exames: 0, com_conflito: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, pr.name AS exame, p.name, p.medical_record,
            (SELECT count(*)::int FROM appointments a2 JOIN procedures p2 ON p2.id = a2.procedure_id AND p2.exam_modality = ANY($1)
              WHERE a2.patient_id = a.patient_id AND a2.status IN ${ATIVOS} AND a2.start_at >= a.start_at AND a2.start_at < a.start_at + make_interval(days => $2)) AS conflitos
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.uses_barium JOIN patients p ON p.id = a.patient_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento','realizado')
        AND a.start_at > now() - make_interval(days => $2) AND a.start_at < now() + interval '30 days'
      ORDER BY a.start_at LIMIT 300`, [cfg.modalities, cfg.wait_days]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, liberado_em: dia(new Date(new Date(r.start_at).getTime() + cfg.wait_days * 86400000), ctx.timezone),
    conflitos: r.conflitos }));
  return { config: { dias_espera: cfg.wait_days, modalidades: cfg.modalities }, resumo: { exames: itens.length, com_conflito: itens.filter((i) => i.conflitos > 0).length }, itens };
}
