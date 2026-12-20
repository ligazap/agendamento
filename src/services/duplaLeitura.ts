/**
 * Dupla leitura do exame (ADR-262).
 *  - O admin marca os procedimentos que pedem dupla leitura (procedures.requires_double_reading; ex.: mamografia de rastreio).
 *  - No exame realizado, dois radiologistas diferentes registram a leitura (BI-RADS 0 a 6). Concordantes: liberado.
 *    Discordantes: uma leitura de consenso decide. Só inserção.
 *  - A liberação do laudo de exame marcado exige leituras concordantes ou o consenso (422 DUPLA_LEITURA_PENDENTE,
 *    422 DUPLA_LEITURA_DISCORDANTE).
 *  - Painel: os exames marcados ainda sem laudo liberado, com as leituras.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS = ['birads_0', 'birads_1', 'birads_2', 'birads_3', 'birads_4', 'birads_5', 'birads_6'] as const;

export const exigeSchema = z.object({ exige_dupla_leitura: z.boolean() }).strict();
export const leituraSchema = z.object({
  leitor: z.string().trim().min(3).max(120), categoria: z.enum(CATEGORIAS), consenso: z.boolean().default(false),
  observacao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const painelSchema = z.object({ situacao: z.enum(['abertas', 'todas']).default('abertas') });

type Leitura = { leitor: string; categoria: string; consenso: boolean; por: string; em: string };
/** Situação das leituras. */
export function situacao(ls: Leitura[]) {
  const c = ls.find((l) => l.consenso);
  if (c) return { situacao: 'consenso', categoria: c.categoria };
  const n = ls.filter((l) => !l.consenso);
  if (n.length < 2) return { situacao: 'pendente', categoria: null };
  return n[0].categoria === n[1].categoria ? { situacao: 'concordante', categoria: n[0].categoria } : { situacao: 'discordante', categoria: null };
}

const LEITURAS = `coalesce((SELECT jsonb_agg(jsonb_build_object('leitor', l.reader, 'categoria', l.category, 'consenso', l.consensus, 'observacao', l.notes,
   'por', l.recorded_by, 'em', l.recorded_at) ORDER BY l.recorded_at) FROM report_readings l WHERE l.appointment_id = a.id), '[]')`;
const LIBERADO = `EXISTS (SELECT 1 FROM exam_reports er WHERE er.appointment_id = a.id AND er.status IN ('liberado','entregue'))`;

async function estado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.status::text AS status, pr.requires_double_reading AS exige, ${LEITURAS} AS leituras, ${LIBERADO} AS liberado
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId]);
  return r as { id: string; status: string; exige: boolean; leituras: Leitura[]; liberado: boolean } | undefined;
}

export async function procedimentos(db: Db) {
  const { rows } = await db.query(
    `SELECT id, code, name, exam_modality, requires_double_reading FROM procedures WHERE active AND appointment_type = 'exame' ORDER BY requires_double_reading DESC, name LIMIT 300`);
  return { itens: rows.map((p: any) => ({ id: p.id, codigo: p.code, nome: p.name, modalidade: p.exam_modality, exige_dupla_leitura: p.requires_double_reading })) };
}

export async function definir(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exigeSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, appointment_type::text AS tipo, requires_double_reading FROM procedures WHERE id = $1 FOR UPDATE`, [id]);
  if (!p) throw notFound('Procedimento');
  if (p.tipo !== 'exame') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A dupla leitura vale só para exames');
  if (p.requires_double_reading !== b.exige_dupla_leitura) {
    await db.query(`UPDATE procedures SET requires_double_reading = $2 WHERE id = $1`, [id, b.exige_dupla_leitura]);
    await audit(db, ctx, { entity: 'procedure', entityId: id, action: 'exige_dupla_leitura', diff: { de: p.requires_double_reading, para: b.exige_dupla_leitura } });
  }
  return { id, nome: p.name, exige_dupla_leitura: b.exige_dupla_leitura };
}

export async function registrar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof leituraSchema>) {
  await db.query(`SELECT id FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  const e = await estado(db, appointmentId);
  if (!e) throw notFound('Agendamento');
  if (!e.exige) throw new AppError(422, 'DUPLA_LEITURA_NAO_EXIGIDA', 'Este exame não pede dupla leitura');
  if (e.status !== 'realizado') throw new AppError(422, 'EXAME_NAO_REALIZADO', 'A leitura é registrada no exame realizado');
  if (e.liberado) throw new AppError(409, 'LAUDO_JA_LIBERADO', 'O laudo deste exame já foi liberado');
  const s = situacao(e.leituras);
  if (b.consenso) {
    if (s.situacao !== 'discordante') throw new AppError(422, 'CONSENSO_SEM_DISCORDANCIA', 'O consenso só decide leituras discordantes', { situacao: s.situacao });
  } else {
    if (s.situacao !== 'pendente') throw new AppError(409, 'LEITURAS_COMPLETAS', 'As duas leituras já foram registradas', { situacao: s.situacao });
    if (e.leituras.some((l) => l.leitor.trim().toLowerCase() === b.leitor.trim().toLowerCase()))
      throw new AppError(409, 'LEITOR_REPETIDO', 'A segunda leitura é de outro radiologista');
  }
  const { rows: [l] } = await db.query(
    `INSERT INTO report_readings (tenant_id, appointment_id, reader, category, consensus, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, b.leitor, b.categoria, b.consenso, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_reading', entityId: l.id, action: 'registro', diff: { agendamento_id: appointmentId, ...b } });
  const depois = situacao([...e.leituras, { leitor: b.leitor, categoria: b.categoria, consenso: b.consenso, por: ator(ctx), em: new Date().toISOString() }]);
  return { id: l.id as string, agendamento_id: appointmentId, ...b, ...depois };
}

/** Na liberação do laudo. */
export async function exigirNaLiberacao(db: Db, appointmentId: string) {
  const e = await estado(db, appointmentId);
  if (!e?.exige) return;
  const s = situacao(e.leituras);
  if (s.situacao === 'pendente') throw new AppError(422, 'DUPLA_LEITURA_PENDENTE', 'Este exame pede dupla leitura: registre as duas leituras antes de liberar o laudo');
  if (s.situacao === 'discordante') throw new AppError(422, 'DUPLA_LEITURA_DISCORDANTE', 'As leituras discordam: registre o consenso antes de liberar o laudo');
}

export async function painel(db: Db, q: z.infer<typeof painelSchema>) {
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, p.name, p.medical_record, pr.name AS exame, ${LEITURAS} AS leituras, ${LIBERADO} AS liberado
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.requires_double_reading JOIN patients p ON p.id = a.patient_id
      WHERE a.status = 'realizado' AND ($1 = 'todas' OR NOT ${LIBERADO}) ORDER BY a.start_at LIMIT 300`, [q.situacao]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, exame: r.exame, paciente: { nome: r.name, prontuario: r.medical_record },
    leituras: r.leituras, liberado: r.liberado, ...situacao(r.leituras) }));
  const conta = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { situacao: q.situacao, resumo: { exames: itens.length, pendentes: conta('pendente'), discordantes: conta('discordante') }, itens };
}
