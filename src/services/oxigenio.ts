/**
 * Oxigênio no exame (ADR-252).
 *  - A equipe marca o paciente em oxigenoterapia (fluxo em L/min e dispositivo); um cadastro ativo por paciente; só
 *    desativado. O admin marca as salas com ponto de oxigênio (rooms.oxygen_point).
 *  - A regra vale quando o hospital tem ao menos uma sala com ponto marcado: o paciente em oxigênio só é marcado em sala
 *    com ponto (OXIGENIO_SEM_PONTO, em todos os canais) e a busca não oferece as outras salas (filtro único da busca).
 *  - Marcação: aviso para a equipe (fluxo, dispositivo, levar o cilindro de transporte).
 *  - Painel do dia: os exames dos pacientes em oxigênio, com a sala.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const DISPOSITIVOS: Record<string, string> = { cateter: 'cateter nasal', mascara: 'máscara', concentrador: 'concentrador portátil' };
const fluxo = (n: number) => String(Number(n)).replace('.', ',');

export const marcarSchema = z.object({
  paciente_id: z.string().uuid(), fluxo_lpm: z.number().min(0.5).max(15), dispositivo: z.enum(['cateter', 'mascara', 'concentrador']),
}).strict();
export const salaSchema = z.object({ ponto_oxigenio: z.boolean() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Condição da busca (filtroBusca): r a sala, $3 o paciente. */
export const CONDICAO_BUSCA = `($3::uuid IS NOT NULL AND NOT r.oxygen_point
   AND EXISTS (SELECT 1 FROM patient_oxygen o WHERE o.patient_id = $3::uuid AND o.active)
   AND EXISTS (SELECT 1 FROM rooms rx WHERE rx.oxygen_point AND rx.active))`;

export async function pacientes(db: Db) {
  const { rows } = await db.query(
    `SELECT o.*, p.name, p.medical_record FROM patient_oxygen o JOIN patients p ON p.id = o.patient_id WHERE o.active ORDER BY p.name LIMIT 300`);
  const { rows: salas } = await db.query(`SELECT id, name, floor, oxygen_point FROM rooms WHERE active ORDER BY name LIMIT 300`);
  return { itens: rows.map((o: any) => ({ id: o.id, paciente: { id: o.patient_id, nome: o.name, prontuario: o.medical_record },
      fluxo_lpm: Number(o.flow_lpm), dispositivo: o.device, criado: { em: o.created_at, por: o.created_by } })),
    salas: salas.map((s: any) => ({ id: s.id, nome: s.name, andar: s.floor, ponto_oxigenio: s.oxygen_point })),
    regra_ativa: salas.some((s: any) => s.oxygen_point) };
}

export async function marcar(db: Db, ctx: Ctx, b: z.infer<typeof marcarSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const { rows: [dup] } = await db.query(`SELECT id FROM patient_oxygen WHERE patient_id = $1 AND active`, [b.paciente_id]);
  if (dup) throw new AppError(409, 'OXIGENIO_EXISTENTE', 'O paciente já está marcado em oxigenoterapia: desmarque antes de mudar o fluxo', { id: dup.id });
  const { rows: [o] } = await db.query(
    `INSERT INTO patient_oxygen (tenant_id, patient_id, flow_lpm, device, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.fluxo_lpm, b.dispositivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_oxygen', entityId: o.id, action: 'criacao', diff: b });
  return { id: o.id as string, ...b, ativo: true };
}

export async function desmarcar(db: Db, ctx: Ctx, id: string) {
  const { rows: [o] } = await db.query(`SELECT id, active FROM patient_oxygen WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw notFound('Paciente em oxigênio');
  if (!o.active) return { id, ativo: false, ja_desmarcado: true };
  await db.query(`UPDATE patient_oxygen SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient_oxygen', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function definirSala(db: Db, ctx: Ctx, id: string, b: z.infer<typeof salaSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, oxygen_point FROM rooms WHERE id = $1 FOR UPDATE`, [id]);
  if (!s) throw notFound('Sala');
  if (s.oxygen_point !== b.ponto_oxigenio) {
    await db.query(`UPDATE rooms SET oxygen_point = $2 WHERE id = $1`, [id, b.ponto_oxigenio]);
    await audit(db, ctx, { entity: 'room', entityId: id, action: 'ponto_oxigenio', diff: { de: s.oxygen_point, para: b.ponto_oxigenio } });
  }
  return { id, ponto_oxigenio: b.ponto_oxigenio };
}

async function cadastro(db: Db, patientId: string) {
  const { rows: [o] } = await db.query(`SELECT flow_lpm, device FROM patient_oxygen WHERE patient_id = $1 AND active`, [patientId]);
  return o as { flow_lpm: string; device: string } | undefined;
}

/** Na marcação (antes do INSERT). */
export async function verificar(db: Db, a: { patientId: string; roomId: string }) {
  const o = await cadastro(db, a.patientId);
  if (!o) return;
  const { rows: [r] } = await db.query(
    `SELECT (SELECT oxygen_point FROM rooms WHERE id = $1) AS ponto, EXISTS (SELECT 1 FROM rooms WHERE oxygen_point AND active) AS regra`, [a.roomId]);
  if (r.regra && !r.ponto)
    throw new AppError(422, 'OXIGENIO_SEM_PONTO', `O paciente usa oxigênio (${fluxo(Number(o.flow_lpm))} L/min): escolha um horário em sala com ponto de oxigênio`);
}

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string }) {
  const o = await cadastro(db, a.patientId);
  if (!o) return null;
  return `Oxigênio: o paciente usa ${fluxo(Number(o.flow_lpm))} L/min por ${DISPOSITIVOS[o.device]}; tenha o cilindro de transporte e confira o ponto de oxigênio da sala.`;
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame, r.name AS sala, r.oxygen_point,
            o.flow_lpm, o.device
       FROM appointments a JOIN patient_oxygen o ON o.patient_id = a.patient_id AND o.active
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id LEFT JOIN rooms r ON r.id = a.room_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, fluxo_lpm: Number(r.flow_lpm), dispositivo: r.device,
    sala: r.sala, ponto_oxigenio: r.oxygen_point === true }));
  return { data: dia, resumo: { exames: itens.length, sem_ponto: itens.filter((i) => !i.ponto_oxigenio).length }, itens };
}
