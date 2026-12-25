/**
 * Aviso de vez pelo WhatsApp (ADR-581).
 *  - O hospital liga o aviso e escolhe quantas senhas antes (1 a 10). Quando a fila de uma sala anda (chamada, senha
 *    liberada no guichê ou transferida), cada senha aguardando com essa quantidade ou menos à frente recebe um aviso, uma
 *    vez só (`turn_notified_at`; a transferência zera).
 *  - A ordem é a do "chamar o próximo" (prioridade, horário marcado, chegada); quem ainda está no guichê não conta.
 *  - O LigaZap recebe `queue.turn_near` com `mensagem_whatsapp` (senha e sala, sem procedimento) e o telefone do
 *    paciente; sem WhatsApp no cadastro, não há aviso.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const avisoVezSchema = z.object({ ativo: z.boolean(), senhas_antes: z.number().int().min(1).max(10).default(3) }).strict();

export async function configAvisoVez(db: Db) {
  const { rows: [c] } = await db.query(`SELECT * FROM queue_turn_notice_settings`);
  return { ativo: !!c?.enabled, senhas_antes: (c?.ahead ?? 3) as number, alterado: c ? { em: c.updated_at as Date, por: c.updated_by as string } : null };
}
export async function definirAvisoVez(db: Db, ctx: Ctx, b: z.infer<typeof avisoVezSchema>) {
  await db.query(`INSERT INTO queue_turn_notice_settings (tenant_id, enabled, ahead, updated_by) VALUES ($1,$2,$3,$4)
                  ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, ahead = EXCLUDED.ahead, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [ctx.tenantId, b.ativo, b.senhas_antes, ator(ctx)]);
  await audit(db, ctx, { entity: 'queue_turn_notice', entityId: ctx.tenantId, action: b.ativo ? 'aviso_vez_ligado' : 'aviso_vez_desligado', diff: { senhas_antes: b.senhas_antes } });
  return configAvisoVez(db);
}

/** Depois que a fila da sala anda: avisa quem ficou a N senhas ou menos. Devolve quantos foram avisados. */
export async function avisarVez(db: Db, ctx: Ctx, roomId: string) {
  const { rows: [c] } = await db.query(`SELECT enabled, ahead FROM queue_turn_notice_settings`);
  if (!c?.enabled) return 0;
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT q.id, q.code, q.turn_notified_at, p.name, p.phone_whatsapp AS tel, r.name AS sala,
              row_number() OVER (ORDER BY q.priority DESC, a.start_at, q.arrived_at) - 1 AS a_frente
         FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id JOIN patients p ON p.id = q.patient_id JOIN rooms r ON r.id = q.room_id
        WHERE q.day = $1 AND q.room_id = $2 AND q.status = 'aguardando' AND (q.desk_stage IS NULL OR q.desk_stage = 'liberado')) f
      WHERE f.a_frente < $3 AND f.turn_notified_at IS NULL AND f.tel IS NOT NULL`, [diaIso(new Date(), ctx.timezone), roomId, c.ahead]);
  for (const r of rows as any[]) {
    const frente = Number(r.a_frente);
    const mensagem = `Olá, ${String(r.name).trim().split(/\s+/)[0]}! Sua senha ${r.code} está perto: `
      + (frente === 0 ? 'você é o próximo' : `${frente === 1 ? 'falta 1 pessoa' : `faltam ${frente} pessoas`} antes de você`)
      + ` (${r.sala}). Fique perto da recepção e acompanhe a TV.`;
    await enqueue(db, ctx.tenantId, 'queue.turn_near', { senha: { id: r.id, codigo: r.code, sala: r.sala, a_frente: frente },
      paciente: { nome: r.name, telefone: r.tel }, mensagem_whatsapp: mensagem });
    await db.query(`UPDATE queue_tickets SET turn_notified_at = now() WHERE id = $1`, [r.id]);
    await audit(db, ctx, { entity: 'queue_ticket', entityId: r.id, action: 'aviso_de_vez', diff: { senha: r.code, a_frente: frente } });
  }
  return rows.length;
}
