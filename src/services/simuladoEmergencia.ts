/**
 * Simulado de emergência radiológica (ADR-314).
 *  - A equipe registra o simulado do plano de emergência: cenário (derramamento, contaminação pessoal, fonte perdida,
 *    incêndio na sala quente, exposição acidental ou outro), data (não futura), participantes, coordenador e achados,
 *    com as ações corretivas (descrição, responsável e prazo). Só inserção.
 *  - Ação corretiva: só a conclusão, uma vez (409 ACAO_CONCLUIDA); vencida se aberta depois do prazo.
 *  - Situação: o plano pede um simulado a cada 365 dias; sem simulado no período, vencido.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PERIODICIDADE_DIAS = 365;
export const CENARIOS: Record<string, string> = { derramamento: 'Derramamento de radiofármaco', contaminacao_pessoal: 'Contaminação pessoal', fonte_perdida: 'Fonte perdida',
  incendio_sala_quente: 'Incêndio na sala quente', exposicao_acidental: 'Exposição acidental', outro: 'Outro' };

const acao = z.object({ descricao: z.string().trim().min(3).max(300), responsavel: z.string().trim().min(3).max(120), prazo: data }).strict();
export const simuladoSchema = z.object({ cenario: z.enum(['derramamento', 'contaminacao_pessoal', 'fonte_perdida', 'incendio_sala_quente', 'exposicao_acidental', 'outro']),
  data, participantes: z.number().int().min(1).max(500), coordenador: z.string().trim().min(3).max(120), achados: z.string().trim().min(3).max(1000),
  acoes: z.array(acao).max(20).default([]) }).strict();
export const acaoSchema = acao;

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

async function inserirAcao(db: Db, ctx: Ctx, drillId: string, a: z.infer<typeof acao>) {
  const { rows: [r] } = await db.query(`INSERT INTO drill_actions (tenant_id, drill_id, description, owner, due_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, drillId, a.descricao, a.responsavel, a.prazo, ator(ctx)]);
  await audit(db, ctx, { entity: 'drill_action', entityId: r.id, action: 'criacao', diff: { simulado: drillId, ...a } });
  return r.id as string;
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof simuladoSchema>) {
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data do simulado não pode ser futura');
  const { rows: [s] } = await db.query(
    `INSERT INTO emergency_drills (tenant_id, scenario, drilled_on, participants, coordinator, findings, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.cenario, b.data, b.participantes, b.coordenador, b.achados, ator(ctx)]);
  await audit(db, ctx, { entity: 'emergency_drill', entityId: s.id, action: 'registro', diff: { cenario: b.cenario, data: b.data, participantes: b.participantes } });
  const acoes = [];
  for (const a of b.acoes) acoes.push(await inserirAcao(db, ctx, s.id, a));
  return { id: s.id as string, ...b, acoes_ids: acoes };
}

export async function adicionarAcao(db: Db, ctx: Ctx, drillId: string, b: z.infer<typeof acao>) {
  const { rows: [s] } = await db.query(`SELECT id FROM emergency_drills WHERE id = $1`, [drillId]);
  if (!s) throw notFound('Simulado');
  return { id: await inserirAcao(db, ctx, drillId, b), simulado_id: drillId, ...b };
}

export async function concluirAcao(db: Db, ctx: Ctx, id: string) {
  const { rows: [a] } = await db.query(`SELECT id, done_at FROM drill_actions WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Ação');
  if (a.done_at) throw new AppError(409, 'ACAO_CONCLUIDA', 'A ação já foi concluída');
  await db.query(`UPDATE drill_actions SET done_at = now(), done_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'drill_action', entityId: id, action: 'conclusao' });
  return { id, concluida: true };
}

export async function painel(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `SELECT s.*, s.drilled_on::text AS dia, (now() AT TIME ZONE $1)::date - s.drilled_on AS idade,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'descricao', a.description, 'responsavel', a.owner, 'prazo', a.due_on, 'concluida_em', a.done_at,
                      'vencida', a.done_at IS NULL AND a.due_on < (now() AT TIME ZONE $1)::date) ORDER BY a.due_on), '[]') FROM drill_actions a WHERE a.drill_id = s.id) AS acoes
       FROM emergency_drills s ORDER BY s.drilled_on DESC, s.recorded_at DESC LIMIT 100`, [ctx.timezone]);
  const itens = rows.map((r: any) => ({ id: r.id, cenario: r.scenario, cenario_nome: CENARIOS[r.scenario], data: r.dia, participantes: r.participants, coordenador: r.coordinator,
    achados: r.findings, acoes: r.acoes }));
  const ultimo = rows[0];
  const acoes = itens.flatMap((i) => i.acoes as any[]);
  const abertas = acoes.filter((a) => !a.concluida_em);
  return { periodicidade_dias: PERIODICIDADE_DIAS, cenarios: Object.entries(CENARIOS).map(([id, nome]) => ({ id, nome })),
    situacao: !ultimo || Number(ultimo.idade) > PERIODICIDADE_DIAS ? 'vencido' : 'em_dia', ultimo_simulado: ultimo ? ultimo.dia : null,
    proximo_ate: ultimo ? new Date(new Date(`${ultimo.dia}T12:00:00Z`).getTime() + PERIODICIDADE_DIAS * 86400000).toISOString().slice(0, 10) : null,
    resumo: { simulados: itens.length, acoes_abertas: abertas.length, acoes_vencidas: abertas.filter((a) => a.vencida).length }, itens };
}
