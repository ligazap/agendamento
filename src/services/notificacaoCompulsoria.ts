/**
 * Notificação compulsória (ADR-333).
 *  - A equipe registra o caso suspeito: paciente, agravo da lista e o horário da suspeita (não futuro). O prazo vem do
 *    agravo: imediata (24 horas) ou semanal (7 dias); o banco confere.
 *  - Notificação uma vez, com o número do SINAN (trava `so_completa`).
 *  - Painel: pendentes (atrasadas primeiro), as notificadas em 30 dias e a contagem por agravo.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const AGRAVOS: Record<string, { nome: string; imediata: boolean }> = {
  meningite: { nome: 'Meningite', imediata: true }, sarampo: { nome: 'Sarampo', imediata: true }, coqueluche: { nome: 'Coqueluche', imediata: true },
  febre_amarela: { nome: 'Febre amarela', imediata: true }, raiva_humana: { nome: 'Raiva humana', imediata: true }, botulismo: { nome: 'Botulismo', imediata: true },
  colera: { nome: 'Cólera', imediata: true }, srag: { nome: 'Síndrome respiratória aguda grave', imediata: true }, mpox: { nome: 'Mpox', imediata: true },
  violencia_sexual: { nome: 'Violência sexual', imediata: true }, dengue: { nome: 'Dengue', imediata: false }, chikungunya: { nome: 'Chikungunya', imediata: false },
  zika: { nome: 'Zika', imediata: false }, tuberculose: { nome: 'Tuberculose', imediata: false }, hanseniase: { nome: 'Hanseníase', imediata: false },
  sifilis: { nome: 'Sífilis', imediata: false }, hiv_aids: { nome: 'HIV/aids', imediata: false }, hepatites_virais: { nome: 'Hepatites virais', imediata: false },
  violencia: { nome: 'Violência interpessoal ou autoprovocada', imediata: false }, intoxicacao_exogena: { nome: 'Intoxicação exógena', imediata: false },
  acidente_peconhento: { nome: 'Acidente por animal peçonhento', imediata: false }, acidente_biologico: { nome: 'Acidente de trabalho com material biológico', imediata: false },
};

export const suspeitaSchema = z.object({ paciente_id: z.string().uuid(), agravo: z.enum(Object.keys(AGRAVOS) as [string, ...string[]]), suspeita_em: z.string().datetime({ offset: true }).optional() }).strict();
export const notificacaoSchema = z.object({ numero_sinan: z.string().trim().min(3).max(30) }).strict();

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof suspeitaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE id = $1`, [b.paciente_id]);
  if (!p) throw notFound('Paciente');
  const em = b.suspeita_em ? new Date(b.suspeita_em) : new Date();
  if (em.getTime() > Date.now() + 60000) throw new AppError(400, 'VALIDACAO', 'O horário da suspeita não pode ser futuro');
  const a = AGRAVOS[b.agravo];
  const prazo = new Date(em.getTime() + (a.imediata ? 24 * 3600000 : 7 * 86400000));
  const { rows: [r] } = await db.query(
    `INSERT INTO compulsory_notifications (tenant_id, patient_id, disease, immediate, suspected_at, due_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.paciente_id, b.agravo, a.imediata, em.toISOString(), prazo.toISOString(), ator(ctx)]);
  await audit(db, ctx, { entity: 'compulsory_notification', entityId: r.id, action: 'suspeita', diff: b });
  return { id: r.id as string, ...b, agravo_nome: a.nome, imediata: a.imediata, prazo: prazo.toISOString() };
}

export async function notificar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof notificacaoSchema>) {
  const { rows: [n] } = await db.query(`SELECT id, notified_at, due_at < now() AS atrasada FROM compulsory_notifications WHERE id = $1 FOR UPDATE`, [id]);
  if (!n) throw notFound('Notificação');
  if (n.notified_at) throw new AppError(409, 'JA_NOTIFICADA', 'O caso já foi notificado');
  await db.query(`UPDATE compulsory_notifications SET sinan_number = $2, notified_at = now(), notified_by = $3 WHERE id = $1`, [id, b.numero_sinan, ator(ctx)]);
  await audit(db, ctx, { entity: 'compulsory_notification', entityId: id, action: n.atrasada ? 'notificacao_fora_do_prazo' : 'notificacao', diff: b });
  return { id, notificada: true, fora_do_prazo: n.atrasada };
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT n.*, p.name AS paciente, n.notified_at IS NULL AND n.due_at < now() AS atrasada FROM compulsory_notifications n JOIN patients p ON p.id = n.patient_id
      WHERE n.notified_at IS NULL OR n.notified_at >= now() - interval '30 days' ORDER BY n.notified_at IS NOT NULL, n.due_at LIMIT 500`);
  const itens = rows.map((r: any) => ({ id: r.id, paciente_id: r.patient_id, paciente: r.paciente, agravo: r.disease, agravo_nome: AGRAVOS[r.disease]?.nome ?? r.disease, imediata: r.immediate,
    suspeita_em: r.suspected_at, prazo: r.due_at, numero_sinan: r.sinan_number, notificada_em: r.notified_at, atrasada: r.atrasada,
    fora_do_prazo: r.notified_at ? new Date(r.notified_at) > new Date(r.due_at) : null }));
  const por: Record<string, number> = {};
  for (const i of itens) por[i.agravo_nome] = (por[i.agravo_nome] ?? 0) + 1;
  return { agravos: Object.entries(AGRAVOS).map(([id, a]) => ({ id, ...a })), resumo: { pendentes: itens.filter((i) => !i.notificada_em).length, atrasadas: itens.filter((i) => i.atrasada).length,
    notificadas_30d: itens.filter((i) => i.notificada_em).length }, por_agravo: por, itens };
}
