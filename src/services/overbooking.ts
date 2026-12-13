/**
 * Overbooking pelo risco de falta (ADR-148).
 *  - Regra por profissional: até N encaixes extras por turno (manhã, tarde), só sobre uma consulta não confirmada com escore
 *    de risco de falta (ADR-143) a partir do mínimo, e só se a taxa de faltas do profissional nos últimos 90 dias passar do
 *    mínimo.
 *  - O overbooking é um encaixe no mesmo horário e sala da consulta de referência, pelo núcleo da agenda; guarda a
 *    referência, o escore e o turno, e não se altera. Uma referência por overbooking ativo.
 *  - Resultado (consulta já passou): a referência faltou e o extra veio = vaga aproveitada; os dois vieram = sobrecarga.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { createAppointment } from './appointments.js';
import { risco, SQL as SQL_RISCO } from './confirmacao.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const turnoDe = (x: Date, tz: string) => (Number(new Date(x).toLocaleTimeString('sv-SE', { timeZone: tz, hour: '2-digit' })) < 12 ? 'manha' : 'tarde') as 'manha' | 'tarde';
const ATIVO = ['agendado', 'confirmado', 'em_atendimento', 'realizado'];

export const regraSchema = z.object({
  profissional_id: z.string().uuid(),
  max_por_turno: z.number().int().min(1).max(5),
  escore_minimo: z.number().int().min(2).max(20).default(4),
  taxa_falta_minima: z.number().min(0).max(100).default(15),
}).strict();
export const encaixeSchema = z.object({
  referencia_id: z.string().uuid(),
  paciente: z.object({ prontuario: z.string().trim().min(1).max(40) }),
  motivo: z.string().trim().min(5).max(300).optional(),
  convenio_id: z.string().uuid().optional(),
  plano_id: z.string().uuid().optional(),
  aceita_particular: z.boolean().default(false),
}).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Taxa de faltas das consultas de cada profissional nos últimos 90 dias (realizadas + faltas). */
async function taxas(db: Db, profs: string[]) {
  if (!profs.length) return new Map<string, { faltas: number; total: number; pct: number | null }>();
  const { rows } = await db.query(
    `SELECT professional_id, count(*) FILTER (WHERE status = 'faltou')::int AS faltas, count(*)::int AS total FROM appointments
      WHERE professional_id = ANY($1) AND type = 'consulta' AND status IN ('realizado','faltou') AND start_at > now() - interval '90 days' AND start_at < now()
      GROUP BY professional_id`, [profs]);
  return new Map(profs.map((p) => {
    const r = rows.find((x: any) => x.professional_id === p);
    return [p, { faltas: r?.faltas ?? 0, total: r?.total ?? 0, pct: r?.total ? Math.round((r.faltas / r.total) * 1000) / 10 : null }];
  }));
}

const regraView = (r: any) => ({ id: r.id as string, profissional: { id: r.professional_id as string, nome: r.profissional as string },
  max_por_turno: r.max_per_shift as number, escore_minimo: r.min_risk_points as number, taxa_falta_minima: Number(r.min_noshow_pct), ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string }, desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL_REGRA = `SELECT r.*, pf.name AS profissional FROM overbooking_rules r JOIN professionals pf ON pf.id = r.professional_id`;

export async function criarRegra(db: Db, ctx: Ctx, b: z.infer<typeof regraSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw new AppError(404, 'PROFISSIONAL_NAO_ENCONTRADO', 'Profissional não encontrado');
  const { rows: [dup] } = await db.query(`SELECT id FROM overbooking_rules WHERE professional_id = $1 AND active`, [b.profissional_id]);
  if (dup) throw new AppError(409, 'REGRA_ATIVA', 'O profissional já tem regra ativa: desative-a para criar outra');
  const { rows: [r] } = await db.query(
    `INSERT INTO overbooking_rules (tenant_id, professional_id, max_per_shift, min_risk_points, min_noshow_pct, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.profissional_id, b.max_por_turno, b.escore_minimo, b.taxa_falta_minima, ator(ctx)]);
  await audit(db, ctx, { entity: 'overbooking_rule', entityId: r.id, action: 'criacao', diff: { max_por_turno: b.max_por_turno, escore_minimo: b.escore_minimo, taxa_falta_minima: b.taxa_falta_minima } });
  const { rows: [v] } = await db.query(`${SQL_REGRA} WHERE r.id = $1`, [r.id]);
  return regraView(v);
}

export async function desativarRegra(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM overbooking_rules WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Regra de overbooking');
  if (!r.active) throw new AppError(409, 'REGRA_INATIVA', 'A regra já foi desativada');
  await db.query(`UPDATE overbooking_rules SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'overbooking_rule', entityId: id, action: 'desativacao' });
  const { rows: [v] } = await db.query(`${SQL_REGRA} WHERE r.id = $1`, [id]);
  return regraView(v);
}

/** Overbookings ativos (o extra não foi cancelado) por profissional, dia e turno. */
async function usados(db: Db, ctx: Ctx, profs: string[], de: string, ate: string) {
  if (!profs.length) return [];
  const { rows } = await db.query(
    `SELECT b.anchor_id, b.shift, x.professional_id, (x.start_at AT TIME ZONE $4)::date::text AS dia FROM overbooking_bookings b JOIN appointments x ON x.id = b.appointment_id
      WHERE x.professional_id = ANY($1) AND x.status = ANY($5) AND x.start_at >= ($2::date)::timestamp AT TIME ZONE $4 AND x.start_at < ($3::date + 1)::timestamp AT TIME ZONE $4`,
    [profs, de, ate, ctx.timezone, ATIVO]);
  return rows as { anchor_id: string; shift: string; professional_id: string; dia: string }[];
}

/** Sugestões do dia: consultas não confirmadas de alto risco dos profissionais com regra, e a folga de cada turno. */
export async function sugestoes(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? addD(hojeDe(ctx), 1);
  const { rows: regras } = await db.query(`${SQL_REGRA} WHERE r.active ORDER BY pf.name`);
  const profs = regras.map((r: any) => r.professional_id);
  const tx = await taxas(db, profs);
  const uso = await usados(db, ctx, profs, dia, dia);
  const { rows: ags } = profs.length ? await db.query(
    `SELECT r.*, a2.professional_id, a2.room_id FROM (${SQL_RISCO}
        WHERE a.professional_id = ANY($1) AND a.type = 'consulta' AND a.subtype <> 'encaixe' AND a.status = 'agendado' AND a.start_at > now()
          AND a.start_at >= ($2::date)::timestamp AT TIME ZONE $3 AND a.start_at < ($2::date + 1)::timestamp AT TIME ZONE $3) r
       JOIN appointments a2 ON a2.id = r.id ORDER BY r.start_at`, [profs, dia, ctx.timezone]) : { rows: [] };
  const lista = regras.map((r: any) => {
    const t = tx.get(r.professional_id)!;
    const elegivel = t.pct !== null && t.pct >= Number(r.min_noshow_pct);
    const meus = uso.filter((u) => u.professional_id === r.professional_id);
    const turnos = Object.fromEntries((['manha', 'tarde'] as const).map((s) => [s, { usados: meus.filter((u) => u.shift === s).length, limite: r.max_per_shift as number }]));
    const candidatos = ags.filter((a: any) => a.professional_id === r.professional_id).map((a: any) => {
      const rk = risco(a);
      const turno = turnoDe(a.start_at, ctx.timezone);
      return { id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, turno,
        inicio_local: new Date(a.start_at).toLocaleTimeString('pt-BR', { timeZone: ctx.timezone, hour: '2-digit', minute: '2-digit' }),
        paciente: { nome: a.paciente as string, prontuario: a.medical_record as string }, procedimento: a.procedimento as string, risco: rk,
        ja_usada: meus.some((u) => u.anchor_id === a.id) };
    }).filter((c: any) => c.risco.pontos >= r.min_risk_points);
    for (const c of candidatos) (c as any).disponivel = elegivel && !c.ja_usada && turnos[c.turno].usados < turnos[c.turno].limite;
    return { regra: regraView(r), taxa_falta: t, elegivel, turnos, candidatos };
  });
  return { data: dia, profissionais: lista };
}

export async function encaixar(db: Db, ctx: Ctx, b: z.infer<typeof encaixeSchema>) {
  const { rows: [a] } = await db.query(`SELECT * FROM appointments WHERE id = $1`, [b.referencia_id]);
  if (!a) throw new AppError(404, 'REFERENCIA_NAO_ENCONTRADA', 'Agendamento de referência não encontrado');
  if (a.type !== 'consulta' || a.subtype === 'encaixe' || !a.professional_id) throw new AppError(422, 'REFERENCIA_INVALIDA', 'A referência precisa ser uma consulta da grade com profissional');
  if (a.status === 'confirmado') throw new AppError(409, 'REFERENCIA_CONFIRMADA', 'O paciente da referência confirmou presença');
  if (a.status !== 'agendado' || new Date(a.start_at) <= new Date()) throw new AppError(422, 'REFERENCIA_INVALIDA', `A referência ${a.protocol} não é futura e pendente`);
  const { rows: [r] } = await db.query(`SELECT * FROM overbooking_rules WHERE professional_id = $1 AND active FOR UPDATE`, [a.professional_id]);
  if (!r) throw new AppError(422, 'SEM_REGRA', 'O profissional não tem regra de overbooking');
  const t = (await taxas(db, [a.professional_id])).get(a.professional_id)!;
  if (t.pct === null || t.pct < Number(r.min_noshow_pct))
    throw new AppError(422, 'TAXA_FALTA_BAIXA', `Taxa de faltas do profissional em 90 dias: ${t.pct === null ? 'sem histórico' : `${t.pct}%`} (mínimo ${Number(r.min_noshow_pct)}%)`);
  const { rows: [x] } = await db.query(`${SQL_RISCO} WHERE a.id = $1`, [a.id]);
  const rk = risco(x);
  if (rk.pontos < r.min_risk_points) throw new AppError(422, 'RISCO_BAIXO', `Escore da referência ${rk.pontos} (mínimo ${r.min_risk_points})`);
  const dia = new Date(a.start_at).toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const turno = turnoDe(a.start_at, ctx.timezone);
  const uso = await usados(db, ctx, [a.professional_id], dia, dia);
  if (uso.some((u) => u.anchor_id === a.id)) throw new AppError(409, 'REFERENCIA_JA_USADA', `Já há overbooking sobre ${a.protocol}`);
  if (uso.filter((u) => u.shift === turno).length >= r.max_per_shift)
    throw new AppError(409, 'LIMITE_DO_TURNO', `Limite de ${r.max_per_shift} overbooking(s) no turno da ${turno === 'manha' ? 'manhã' : 'tarde'} atingido`);
  const ap = await createAppointment(db, ctx, { procedimento_id: a.procedure_id, inicio: new Date(a.start_at).toISOString(), profissional_id: a.professional_id,
    sala_id: a.room_id, subtipo: 'encaixe', paciente: { prontuario: b.paciente.prontuario }, convenio_id: b.convenio_id, plano_id: b.plano_id,
    aceita_particular: b.aceita_particular, encaixe_motivo: `Overbooking sobre ${a.protocol} (risco de falta ${rk.pontos})${b.motivo ? `: ${b.motivo}` : ''}` });
  const { rows: [o] } = await db.query(
    `INSERT INTO overbooking_bookings (tenant_id, rule_id, appointment_id, anchor_id, anchor_risk, shift, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, r.id, ap.id, a.id, Math.min(rk.pontos, 20), turno, ator(ctx)]);
  await audit(db, ctx, { entity: 'overbooking_booking', entityId: o.id, action: 'encaixe', diff: { referencia: a.protocol, agendamento: ap.protocolo, risco: rk.pontos, turno } });
  return { id: o.id as string, agendamento: { id: ap.id, protocolo: ap.protocolo, inicio: ap.inicio }, referencia: { id: a.id as string, protocolo: a.protocol as string },
    risco: rk, turno };
}

const RESULTADO = { aproveitado: 'vaga aproveitada', sobrecarga: 'sobrecarga (os dois vieram)', extra_faltou: 'o extra faltou', cancelado: 'cancelado', pendente: 'aguardando' } as const;
/** Painel: regras, sugestões do dia e o resultado dos overbookings dos últimos 30 dias. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const sug = await sugestoes(db, ctx, q);
  const { rows } = await db.query(
    `SELECT b.id, b.anchor_risk, b.shift, b.created_at, b.created_by, x.protocol AS extra, x.status AS extra_status, x.start_at, an.protocol AS referencia, an.status AS ref_status,
            pf.name AS profissional, p.name AS paciente
       FROM overbooking_bookings b JOIN appointments x ON x.id = b.appointment_id JOIN appointments an ON an.id = b.anchor_id
       JOIN professionals pf ON pf.id = x.professional_id JOIN patients p ON p.id = x.patient_id
      WHERE x.start_at > now() - interval '30 days' ORDER BY x.start_at DESC LIMIT 200`);
  const hist = rows.map((h: any) => {
    const res = ['cancelado', 'reagendado'].includes(h.extra_status) ? 'cancelado' : h.extra_status === 'faltou' ? 'extra_faltou'
      : h.extra_status === 'realizado' && h.ref_status === 'faltou' ? 'aproveitado' : h.extra_status === 'realizado' && h.ref_status === 'realizado' ? 'sobrecarga' : 'pendente';
    return { id: h.id as string, inicio: h.start_at as Date, profissional: h.profissional as string, paciente: h.paciente as string, extra: h.extra as string,
      referencia: h.referencia as string, risco: h.anchor_risk as number, turno: h.shift as string, resultado: res, resultado_nome: RESULTADO[res as keyof typeof RESULTADO] };
  });
  const fechados = hist.filter((h) => ['aproveitado', 'sobrecarga', 'extra_faltou'].includes(h.resultado));
  return { ...sug, contagem: { regras: sug.profissionais.length, candidatos: sug.profissionais.reduce((s, p) => s + p.candidatos.filter((c: any) => c.disponivel).length, 0),
    overbookings_30_dias: hist.filter((h) => h.resultado !== 'cancelado').length, aproveitados: hist.filter((h) => h.resultado === 'aproveitado').length,
    sobrecargas: hist.filter((h) => h.resultado === 'sobrecarga').length,
    acerto_pct: fechados.length ? Math.round((hist.filter((h) => h.resultado === 'aproveitado').length / fechados.length) * 100) : null }, historico: hist };
}
