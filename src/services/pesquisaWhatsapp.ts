/**
 * Pesquisa de satisfação (NPS) pelo WhatsApp (ADR-653).
 *  - Regra do hospital: N horas depois do atendimento realizado (1 a 720) e os tipos de atendimento. O envio é do
 *    worker (pg_cron no Supabase): enqueue_satisfaction_surveys() manda appointment.survey só com consentimento de
 *    pesquisa (LGPD), telefone e sem pesquisa já registrada; deduplicado em notification_log (kind 'survey').
 *  - Captura: o paciente responde a nota pelo WhatsApp (pedidoConversa, assunto 'pesquisa', referência = protocolo).
 *    A nota 0–10 e o comentário vão para satisfaction_surveys (reusa ouvidoria.registrarPesquisa, canal 'whatsapp').
 *  - Uma regra ativa por hospital; só é desativada. Sem a regra, nada é enviado (NPS por WhatsApp fica desligado).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import * as ouvidoria from './ouvidoria.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const TIPO = z.enum(['consulta', 'exame', 'cirurgia', 'medicacao']);
export const regraSchema = z.object({
  horas_apos: z.number().int().min(1).max(720),
  tipos: z.array(TIPO).min(1).max(4).default(['consulta', 'exame']),
}).strict();

const viewRegra = (r: any) => r && ({ id: r.id as string, horas_apos: r.hours_after as number, tipos: r.types as string[], ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });

export async function config(db: Db) {
  const { rows } = await db.query(`SELECT * FROM satisfaction_survey_rules ORDER BY active DESC, created_at DESC LIMIT 20`);
  return { regra: viewRegra(rows.find((r: any) => r.active)) ?? null, historico: rows.filter((r: any) => !r.active).map(viewRegra) };
}

/** Nova regra: a atual (se houver) é desativada na mesma transação. */
export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const tipos = [...new Set(b.tipos)];
  const { rows: [atual] } = await db.query(`SELECT id FROM satisfaction_survey_rules WHERE active FOR UPDATE`);
  if (atual) await db.query(`UPDATE satisfaction_survey_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [atual.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO satisfaction_survey_rules (tenant_id, hours_after, types, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.horas_apos, tipos, ator(ctx)]);
  await audit(db, ctx, { entity: 'satisfaction_survey_rule', entityId: r.id, action: 'inclusao', diff: { ...b, tipos, substitui: atual?.id ?? null } });
  return config(db);
}

export async function desativar(db: Db, ctx: Ctx) {
  const { rows: [r] } = await db.query(`SELECT id FROM satisfaction_survey_rules WHERE active FOR UPDATE`);
  if (!r) throw new AppError(409, 'JA_DESATIVADO', 'A pesquisa por WhatsApp já está desligada');
  await db.query(`UPDATE satisfaction_survey_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [r.id, ator(ctx)]);
  await audit(db, ctx, { entity: 'satisfaction_survey_rule', entityId: r.id, action: 'desativacao' });
  return config(db);
}

const AGRADECE = 'Obrigado pela sua resposta! Ela ajuda a melhorar o atendimento.';

/** Resposta do paciente à pesquisa (pela conversa do WhatsApp): extrai a nota 0–10 e grava. Nunca falha por regra. */
export async function registrarNota(db: Db, ctx: Ctx, referencia: string | undefined, texto: string) {
  const m = texto.match(/\b(10|[0-9])\b/);
  if (!referencia) return { resultado: 'sem_referencia', mensagem_whatsapp: AGRADECE };
  if (!m) return { resultado: 'sem_nota',
    mensagem_whatsapp: 'Para registrar, responda com um número de *0 a 10* (10 = recomendo muito). Obrigado!' };
  const nota = Number(m[1]);
  const comentario = texto.replace(m[0], '').trim().slice(0, 2000) || undefined;
  try {
    const r = await ouvidoria.registrarPesquisa(db, ctx, { atendimento: referencia, nota, comentario, canal: 'whatsapp' });
    return { resultado: 'registrada', nota: r.nota, classificacao: r.classificacao, mensagem_whatsapp: AGRADECE };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.code === 'PESQUISA_JA_RESPONDIDA') return { resultado: 'ja_respondida', mensagem_whatsapp: 'Já recebemos a sua avaliação deste atendimento. Obrigado!' };
    if (e.status === 404 || e.code === 'ATENDIMENTO_NAO_REALIZADO') return { resultado: 'nao_encontrada', mensagem_whatsapp: AGRADECE };
    throw e;
  }
}
