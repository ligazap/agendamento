/**
 * Extintores e brigada de incêndio (ADR-342), conforme a NBR 12962, a NBR 14276 e as instruções do Corpo de Bombeiros.
 *  - Extintores (admin): código (único entre os ativos), local, agente e capacidade; só desativados.
 *  - Serviços: inspeção mensal (lacre, manômetro, sinalização e acesso; não conforme exige a observação), recarga
 *    anual e teste hidrostático a cada 5 anos. Só inserção.
 *  - Brigada: treinamento de cada colaborador (nível e carga horária; vale 1 ano, o banco confere) e o simulado de
 *    abandono (anual), com participantes, tempo de evacuação e achados. Só inserção.
 *  - Painel: extintores com o vencimento de cada rotina; brigadistas com o treinamento em dia ou vencido; o último
 *    simulado e se passou de 1 ano.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const ROTINAS: Record<string, { nome: string; dias: number }> = { inspecao: { nome: 'Inspeção mensal', dias: 30 }, recarga: { nome: 'Recarga', dias: 365 },
  teste_hidrostatico: { nome: 'Teste hidrostático', dias: 1825 } };
export const AGENTES: Record<string, string> = { agua: 'Água (A)', pqs_bc: 'Pó BC', pqs_abc: 'Pó ABC', co2: 'CO2 (BC)', espuma: 'Espuma (AB)' };
const ITENS_INSPECAO = ['lacre', 'manometro', 'sinalizacao', 'acesso'] as const;

export const extintorSchema = z.object({ codigo: z.string().trim().min(2).max(30), local: z.string().trim().min(2).max(120), agente: z.enum(Object.keys(AGENTES) as [string, ...string[]]),
  capacidade_kg: z.number().min(1).max(100) }).strict();
export const desativarSchema = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
export const servicoSchema = z.object({ tipo: z.enum(['inspecao', 'recarga', 'teste_hidrostatico']), data: data.optional(),
  itens: z.object({ lacre: z.boolean(), manometro: z.boolean(), sinalizacao: z.boolean(), acesso: z.boolean() }).strict().optional(),
  observacao: z.string().trim().min(3).max(300).optional() }).strict();
export const treinoSchema = z.object({ colaborador_id: z.string().uuid(), data, horas: z.number().min(4).max(40), nivel: z.enum(['basico', 'intermediario', 'avancado']) }).strict();
export const simuladoSchema = z.object({ data, cenario: z.string().trim().min(3).max(200), participantes: z.number().int().min(1).max(5000), evacuacao_min: z.number().positive().max(240),
  achados: z.string().trim().min(3).max(500).optional() }).strict();

export async function cadastrar(db: Db, ctx: Ctx, b: z.infer<typeof extintorSchema>) {
  const { rows: [d] } = await db.query(`SELECT id FROM fire_extinguishers WHERE active AND upper(btrim(code)) = upper(btrim($1))`, [b.codigo]);
  if (d) throw new AppError(409, 'CODIGO_EXISTE', 'Já existe um extintor ativo com esse código', { id: d.id });
  const { rows: [r] } = await db.query(`INSERT INTO fire_extinguishers (tenant_id, code, location, agent, capacity_kg, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.codigo.toUpperCase(), b.local, b.agente, b.capacidade_kg, ator(ctx)]);
  await audit(db, ctx, { entity: 'fire_extinguisher', entityId: r.id, action: 'cadastro', diff: b });
  return { id: r.id as string, ...b };
}

export async function desativar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desativarSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, active FROM fire_extinguishers WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Extintor');
  if (!e.active) throw new AppError(409, 'EXTINTOR_INATIVO', 'O extintor já foi desativado');
  await db.query(`UPDATE fire_extinguishers SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'fire_extinguisher', entityId: id, action: 'desativacao', reason: b.motivo });
  return { id, ativo: false };
}

export async function servico(db: Db, ctx: Ctx, id: string, b: z.infer<typeof servicoSchema>) {
  const { rows: [e] } = await db.query(`SELECT id, active FROM fire_extinguishers WHERE id = $1`, [id]);
  if (!e) throw notFound('Extintor');
  if (!e.active) throw new AppError(422, 'EXTINTOR_INATIVO', 'Extintor desativado');
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  if ((b.tipo === 'inspecao') !== !!b.itens) throw new AppError(400, 'VALIDACAO', 'Os itens são informados só (e sempre) na inspeção');
  const falhas = b.itens ? ITENS_INSPECAO.filter((k) => !b.itens![k]) : [];
  if (falhas.length && !b.observacao) throw new AppError(422, 'OBSERVACAO_OBRIGATORIA', 'Inspeção com falha: descreva a providência', { falhas });
  const { rows: [r] } = await db.query(
    `INSERT INTO extinguisher_services (tenant_id, extinguisher_id, kind, done_on, conforming, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, id, b.tipo, dia, !falhas.length, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'extinguisher_service', entityId: r.id, action: falhas.length ? `${b.tipo}_nao_conforme` : b.tipo, diff: { extintor: id, ...b } });
  return { id: r.id as string, extintor_id: id, tipo: b.tipo, data: dia, conforme: !falhas.length, falhas };
}

export async function treinar(db: Db, ctx: Ctx, b: z.infer<typeof treinoSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, name FROM staff_members WHERE id = $1 AND active`, [b.colaborador_id]);
  if (!s) throw notFound('Colaborador');
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [r] } = await db.query(
    `INSERT INTO brigade_trainings (tenant_id, staff_id, trained_on, hours, level, valid_until, recorded_by) VALUES ($1,$2,$3::date,$4,$5,$3::date + 365,$6) RETURNING id, valid_until::text AS validade`,
    [ctx.tenantId, b.colaborador_id, b.data, b.horas, b.nivel, ator(ctx)]);
  await audit(db, ctx, { entity: 'brigade_training', entityId: r.id, action: 'treinamento', diff: b });
  return { id: r.id as string, colaborador: s.name, validade: r.validade };
}

export async function simulado(db: Db, ctx: Ctx, b: z.infer<typeof simuladoSchema>) {
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [r] } = await db.query(
    `INSERT INTO fire_drills (tenant_id, held_on, scenario, participants, evacuation_minutes, findings, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, b.data, b.cenario, b.participantes, b.evacuacao_min, b.achados ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'fire_drill', entityId: r.id, action: 'simulado', diff: b });
  return { id: r.id as string, ...b };
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows } = await db.query(
    `SELECT e.*, coalesce((SELECT json_object_agg(k.kind, k.ultimo) FROM (SELECT kind, max(done_on)::text AS ultimo FROM extinguisher_services s WHERE s.extinguisher_id = e.id GROUP BY kind) k), '{}') AS ultimos,
            (SELECT conforming FROM extinguisher_services s WHERE s.extinguisher_id = e.id AND s.kind = 'inspecao' ORDER BY done_on DESC, recorded_at DESC LIMIT 1) AS ultima_conforme
       FROM fire_extinguishers e WHERE e.active ORDER BY e.code LIMIT 2000`);
  const extintores = rows.map((e: any) => {
    const rotinas = Object.entries(ROTINAS).map(([k, r]) => {
      const ult = e.ultimos[k] ?? null; const prox = ult ? somaDias(ult, r.dias) : null;
      return { id: k, nome: r.nome, ultima: ult, proxima: prox, situacao: !ult ? 'nunca' : prox! < h ? 'vencida' : prox! <= somaDias(h, 7) ? 'a_vencer' : 'em_dia' };
    });
    return { id: e.id, codigo: e.code, local: e.location, agente: e.agent, agente_nome: AGENTES[e.agent], capacidade_kg: Number(e.capacity_kg), rotinas,
      ultima_inspecao_conforme: e.ultima_conforme, pendente: rotinas.some((r) => r.situacao === 'vencida' || r.situacao === 'nunca') || e.ultima_conforme === false };
  });
  const { rows: brig } = await db.query(
    `SELECT DISTINCT ON (t.staff_id) t.staff_id, m.name, m.sector, t.level, t.trained_on::text AS data, t.valid_until::text AS validade
       FROM brigade_trainings t JOIN staff_members m ON m.id = t.staff_id WHERE m.active ORDER BY t.staff_id, t.trained_on DESC`);
  const brigadistas = brig.map((b: any) => ({ colaborador_id: b.staff_id, nome: b.name, setor: b.sector, nivel: b.level, treinado_em: b.data, validade: b.validade, em_dia: b.validade >= h }))
    .sort((a: any, b: any) => Number(a.em_dia) - Number(b.em_dia) || a.nome.localeCompare(b.nome));
  const { rows: [sim] } = await db.query(`SELECT held_on::text AS data, scenario AS cenario, participants AS participantes, evacuation_minutes::float AS evacuacao_min, findings AS achados FROM fire_drills ORDER BY held_on DESC LIMIT 1`);
  return { agentes: AGENTES, resumo: { extintores: extintores.length, extintores_pendentes: extintores.filter((e) => e.pendente).length,
      brigadistas_em_dia: brigadistas.filter((b) => b.em_dia).length, brigadistas_vencidos: brigadistas.filter((b) => !b.em_dia).length,
      simulado_vencido: !sim || somaDias(sim.data, 365) < h }, ultimo_simulado: sim ?? null, extintores, brigadistas };
}
