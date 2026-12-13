/**
 * Motivos de cancelamento (ADR-164).
 *  - Lista padronizada por hospital (código, nome e categoria: paciente, hospital, clínico, convênio, outro), criada e
 *    desativada pelo administrador; uma lista padrão pode ser carregada de uma vez.
 *  - No cancelamento, a equipe (e quem integra) escolhe o motivo; o texto livre continua. O agendamento guarda o motivo,
 *    o canal (recepção, WhatsApp, portal, sistema) e a hora do cancelamento.
 *  - Relatório do período: por motivo, categoria, canal e antecedência (horas entre o cancelamento e o horário).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { canalDe } from '../lib/canal.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS = { paciente: 'Do paciente', hospital: 'Do hospital', clinico: 'Clínico', convenio: 'Do convênio', outro: 'Outro' } as const;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const motivoSchema = z.object({
  codigo: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,30}$/, 'use letras minúsculas, números e _'),
  nome: z.string().trim().min(3).max(80),
  categoria: z.enum(['paciente', 'hospital', 'clinico', 'convenio', 'outro']),
}).strict();
export const relatorioSchema = z.object({ de: dia.optional(), ate: dia.optional() });

export const PADRAO: [string, string, keyof typeof CATEGORIAS][] = [
  ['melhorou', 'Paciente melhorou / não precisa mais', 'paciente'], ['compromisso', 'Compromisso pessoal ou de trabalho', 'paciente'],
  ['transporte', 'Sem transporte', 'paciente'], ['financeiro', 'Motivo financeiro', 'paciente'], ['outro_servico', 'Atendido em outro serviço', 'paciente'],
  ['internado', 'Paciente internado', 'clinico'], ['obito', 'Óbito', 'clinico'], ['mudanca_conduta', 'Mudança de conduta médica', 'clinico'],
  ['profissional_ausente', 'Ausência do profissional', 'hospital'], ['equipamento', 'Equipamento indisponível', 'hospital'],
  ['erro_agendamento', 'Erro de agendamento', 'hospital'], ['autorizacao_negada', 'Autorização negada pelo convênio', 'convenio'],
];

const view = (r: any) => ({ id: r.id as string, codigo: r.code as string, nome: r.name as string, categoria: r.category as string,
  categoria_nome: CATEGORIAS[r.category as keyof typeof CATEGORIAS], ativo: r.active as boolean,
  criado: { em: r.created_at as Date, por: r.created_by as string } });

export async function lista(db: Db) {
  const { rows } = await db.query(`SELECT * FROM cancellation_reasons ORDER BY active DESC, category, name`);
  return { motivos: rows.map(view), categorias: Object.entries(CATEGORIAS).map(([codigo, nome]) => ({ codigo, nome })) };
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof motivoSchema>) {
  const { rows: [r] } = await db.query(
    `INSERT INTO cancellation_reasons (tenant_id, code, name, category, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
    [ctx.tenantId, b.codigo, b.nome, b.categoria, ator(ctx)]);
  if (!r) throw new AppError(409, 'CODIGO_EXISTENTE', `Já há um motivo com o código ${b.codigo}`);
  await audit(db, ctx, { entity: 'cancellation_reason', entityId: r.id, action: 'criacao', diff: b });
  return view(r);
}

/** Carrega a lista padrão (os códigos que já existem ficam como estão). */
export async function carregarPadrao(db: Db, ctx: Ctx) {
  const { rows } = await db.query(
    `INSERT INTO cancellation_reasons (tenant_id, code, name, category, created_by)
     SELECT $1, x.c, x.n, x.k, $2 FROM unnest($3::text[], $4::text[], $5::text[]) AS x(c, n, k) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, ator(ctx), PADRAO.map((p) => p[0]), PADRAO.map((p) => p[1]), PADRAO.map((p) => p[2])]);
  if (rows.length) await audit(db, ctx, { entity: 'cancellation_reason', entityId: 'padrao', action: 'carga_padrao', diff: { criados: rows.length } });
  return { criados: rows.length, ...(await lista(db)) };
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM cancellation_reasons WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Motivo de cancelamento');
  if (!r.active) throw new AppError(409, 'MOTIVO_INATIVO', 'O motivo já foi desativado');
  const { rows: [x] } = await db.query(
    `UPDATE cancellation_reasons SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1 RETURNING *`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancellation_reason', entityId: id, action: 'desativacao' });
  return view(x);
}

/** Motivo ativo escolhido no cancelamento (422 se não existe ou está inativo). */
export async function validar(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT id, name, category FROM cancellation_reasons WHERE id = $1 AND active`, [id]);
  if (!r) throw new AppError(422, 'MOTIVO_INVALIDO', 'Motivo de cancelamento inexistente ou inativo');
  return r as { id: string; name: string; category: string };
}

/** Grava no agendamento cancelado o motivo padronizado, o canal e a hora. */
export async function registrar(db: Db, ctx: Ctx, appointmentId: string, motivoId: string | null) {
  await db.query(`UPDATE appointments SET cancel_reason_id = $2, canceled_at = now(), cancel_channel = $3 WHERE id = $1`,
    [appointmentId, motivoId, canalDe(ctx)]);
}

const FAIXAS = [['menos_24h', 'Menos de 24 h', 0, 24], ['1_3_dias', '1 a 3 dias', 24, 72], ['3_7_dias', '3 a 7 dias', 72, 168], ['mais_7_dias', 'Mais de 7 dias', 168, null]] as const;

export async function relatorio(db: Db, ctx: Ctx, q: z.infer<typeof relatorioSchema>) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const ate = q.ate ?? hoje;
  const de = q.de ?? new Date(Date.parse(`${ate}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (de > ate) throw new AppError(400, 'VALIDACAO', 'de deve ser anterior a ate');
  const { rows } = await db.query(
    `SELECT a.cancel_reason_id, r.code, r.name, r.category, a.cancel_channel, a.type::text AS tipo,
            extract(epoch FROM a.start_at - a.canceled_at) / 3600 AS horas
       FROM appointments a LEFT JOIN cancellation_reasons r ON r.id = a.cancel_reason_id
      WHERE a.status = 'cancelado' AND a.canceled_at IS NOT NULL
        AND (a.canceled_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`, [de, ate, ctx.timezone]);
  const total = rows.length;
  const pct = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
  const conta = <K extends string>(f: (r: any) => K) => { const m = new Map<K, number>(); for (const r of rows) m.set(f(r), (m.get(f(r)) ?? 0) + 1); return m; };
  const porMotivo = new Map<string, { codigo: string | null; nome: string; categoria: string | null; n: number }>();
  for (const r of rows) {
    const k = r.cancel_reason_id ?? '-';
    const x = porMotivo.get(k) ?? { codigo: r.code ?? null, nome: r.name ?? 'Sem motivo padronizado', categoria: r.category ?? null, n: 0 };
    x.n++; porMotivo.set(k, x);
  }
  const cat = conta((r) => (r.category ?? 'sem_motivo') as string), can = conta((r) => (r.cancel_channel ?? 'recepcao') as string);
  const faixa = conta((r) => {
    const h = Number(r.horas);
    return (FAIXAS.find(([, , a, b]) => h >= a && (b === null || h < b)) ?? FAIXAS[0])[0] as string;
  });
  return {
    periodo: { de, ate }, total,
    sem_motivo: { quantidade: porMotivo.get('-')?.n ?? 0, pct: pct(porMotivo.get('-')?.n ?? 0) },
    por_motivo: [...porMotivo.values()].sort((a, b) => b.n - a.n).map((x) => ({ codigo: x.codigo, nome: x.nome, categoria: x.categoria, quantidade: x.n, pct: pct(x.n) })),
    por_categoria: [...cat].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ categoria: c, nome: CATEGORIAS[c as keyof typeof CATEGORIAS] ?? 'Sem motivo padronizado', quantidade: n, pct: pct(n) })),
    por_canal: [...can].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ canal: c, quantidade: n, pct: pct(n) })),
    por_antecedencia: FAIXAS.map(([c, nome]) => ({ faixa: c, nome, quantidade: faixa.get(c) ?? 0, pct: pct(faixa.get(c) ?? 0) })),
  };
}
