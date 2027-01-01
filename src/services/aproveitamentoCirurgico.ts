/**
 * Aproveitamento do centro cirúrgico (ADR-732): o mês contra o anterior.
 *  - Tempo de sala: da entrada (em atendimento) à saída (recuperação; sem ela, a última fase da cirurgia segura ou o fim). Cirurgia sem saída confiável
 *    entra na ocupação pelo tempo previsto e fica fora das medidas de tempo. A tela diz quantas foram medidas.
 *  - Primeira cirurgia do dia em cada sala, troca entre cirurgias seguidas (até 90 min: acima disso é horário vago), hora além da grade e previsto x real.
 *  - Suspensa: cancelada, remarcada ou falta a partir da véspera. Quem saiu do mapa antes disso não conta.
 *  - O motivo do atraso e da suspensão é da equipe: o sistema mostra o que falta explicar.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { GRADE_SQL } from './gestao.js';
import { periodo, producaoSchema } from './producaoProfissional.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { TOLERANCIA_MIN: 15, TROCA_MAX_MIN: 90, AMOSTRA: 5, DIFERENCA: 0.2, SALA_MAX_H: 16 } as const;
export const MOTIVOS = { nao_veio: 'Paciente não veio ou atrasou', condicao: 'Condição clínica do paciente', jejum: 'Jejum ou preparo', exames: 'Exame ou avaliação faltando', equipe: 'Equipe cirúrgica', anestesia: 'Anestesia', sala: 'Sala ocupada ou em limpeza',
  material: 'Material, instrumental ou prótese', leito: 'Falta de leito ou UTI', convenio: 'Autorização do convênio', emergencia: 'Emergência passou na frente', desistiu: 'Paciente desistiu', outro: 'Outro' } as const;
export const mesSchema = producaoSchema;
export const motivoSchema = z.object({ tipo: z.enum(['atraso', 'suspensao']), motivo: z.enum(Object.keys(MOTIVOS) as [keyof typeof MOTIVOS, ...(keyof typeof MOTIVOS)[]]), nota: z.string().trim().min(3).max(500).optional() }).strict()
  .refine((b) => b.motivo !== 'outro' || !!b.nota, { message: 'Descreva o motivo', path: ['nota'] });

const r1 = (v: number) => Math.round(v * 10) / 10, pct = (n: number, d: number) => (d > 0 ? r1((n / d) * 100) : null);
const quantil = (l: number[], q: number) => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b), i = (s.length - 1) * q, b = Math.floor(i); return Math.round(s[b] + ((s[b + 1] ?? s[b]) - s[b]) * (i - b)); };
const mediana = (l: number[]) => quantil(l, 0.5);
const SAIU = `('cancelado', 'reagendado', 'faltou')`;
/** Cirurgias do intervalo. $1 a $3: início, fim e fuso. */
const SQL = `SELECT s.id, a.protocol, a.status::text AS status, a.start_at, a.started_at, s.estimated_room_minutes AS previsto, a.room_id, r.name AS sala, p.name AS paciente, p.medical_record AS prontuario, pr.id AS proc_id, pr.name AS procedimento, pf.id AS prof_id, pf.name AS cirurgiao,
    (a.start_at AT TIME ZONE $3)::date::text AS dia, coalesce(x.rpa, x.saida, a.finished_at) AS saiu, u.em AS mudou, a.cancel_reason,
    t.fim AS fim_grade, da.motivo AS atraso_motivo, da.nota AS atraso_nota, ds.motivo AS susp_motivo, ds.nota AS susp_nota
  FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN rooms r ON r.id = a.room_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
  CROSS JOIN LATERAL (SELECT (SELECT max(l.created_at) FROM audit_logs l WHERE l.entity = 'surgery' AND l.entity_id = s.id::text AND l.action = 'rpa') AS rpa, (SELECT max(c.done_at) FROM safe_surgery_checks c WHERE c.surgery_id = s.id AND c.phase = 'sign_out') AS saida) x
  LEFT JOIN LATERAL (SELECT max(l.created_at) AS em FROM audit_logs l WHERE a.status IN ${SAIU} AND l.entity = 'appointment' AND l.entity_id = a.id::text AND l.action = a.status::text) u ON true
  LEFT JOIN LATERAL (SELECT max(((a.start_at AT TIME ZONE $3)::date + g.end_time) AT TIME ZONE $3) AS fim FROM schedule_templates g WHERE g.room_id = a.room_id AND g.active AND g.appointment_type = 'cirurgia' AND g.weekday = extract(isodow FROM (a.start_at AT TIME ZONE $3)::date)
      AND (a.start_at AT TIME ZONE $3)::date >= g.valid_from AND (g.valid_until IS NULL OR (a.start_at AT TIME ZONE $3)::date <= g.valid_until) AND grade_semana_ok(g.valid_from, g.week_interval, (a.start_at AT TIME ZONE $3)::date)) t ON true
  LEFT JOIN LATERAL (SELECT d.reason AS motivo, d.note AS nota FROM surgery_delays d WHERE d.surgery_id = s.id AND d.kind = 'atraso' ORDER BY d.created_at DESC LIMIT 1) da ON true
  LEFT JOIN LATERAL (SELECT d.reason AS motivo, d.note AS nota FROM surgery_delays d WHERE d.surgery_id = s.id AND d.kind = 'suspensao' ORDER BY d.created_at DESC LIMIT 1) ds ON true
  WHERE (a.start_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date AND in_branch(a.branch_id)
    AND (a.status = 'realizado' OR (a.status IN ${SAIU} AND u.em >= ((a.start_at AT TIME ZONE $3)::date - 1)::timestamp AT TIME ZONE $3))`;

const MIN = 60_000;
async function numeros(db: Db, tz: string, de: string, ate: string) {
  const args = [de, ate, tz], { rows } = await db.query(SQL, args);
  const { rows: grade } = await db.query(`SELECT rm.id, rm.name AS sala, ${GRADE_SQL('rm')} AND t.appointment_type = 'cirurgia' AND in_branch(rm.branch_id) GROUP BY rm.id, rm.name`, args);
  const todas = rows.map((r: any) => { const ini = r.started_at ? +new Date(r.started_at) : null, fim = r.saiu ? +new Date(r.saiu) : null, real = ini && fim && fim > ini && fim - ini <= REGRAS.SALA_MAX_H * 60 * MIN ? Math.round((fim - ini) / MIN) : null;
    return { ...r, ini, fim: real == null ? null : fim, real, atraso: ini ? Math.round((ini - +new Date(r.start_at)) / MIN) : null }; });
  const feitas = todas.filter((x: any) => x.status === 'realizado'), suspensas = todas.filter((x: any) => x.status !== 'realizado'), salaDia = new Map<string, any[]>();
  for (const c of feitas.filter((x: any) => x.ini).sort((a: any, b: any) => a.ini - b.ini)) { const k = `${c.room_id}|${c.dia}`; salaDia.set(k, [...(salaDia.get(k) ?? []), c]); }
  const primeiras: any[] = [], trocas: { sala: string; min: number }[] = [];
  let extra = 0;
  for (const l of salaDia.values()) {
    if (Math.abs(l[0].atraso) <= 12 * 60) primeiras.push(l[0]);   // registro feito em outro dia não mede pontualidade
    for (let i = 1; i < l.length; i++) { const m = l[i - 1].fim ? Math.round((l[i].ini - l[i - 1].fim) / MIN) : -1; if (m >= 0 && m <= REGRAS.TROCA_MAX_MIN) trocas.push({ sala: l[i].room_id, min: m }); }
    const ultimo = Math.max(...l.map((x) => x.fim ?? 0)), g = l[0].fim_grade ? +new Date(l[0].fim_grade) : null; if (g && ultimo > g) extra += Math.round((ultimo - g) / MIN);
  }
  const medidas = feitas.filter((x: any) => x.real != null), uso = (l: any[]) => l.reduce((s, x) => s + (x.real ?? x.previsto), 0), minGrade = grade.reduce((s: number, g: any) => s + Number(g.minutos), 0);
  const tarde = primeiras.filter((x) => x.atraso > REGRAS.TOLERANCIA_MIN);
  const resumo = { realizadas: feitas.length, medidas: medidas.length, grade_min: Math.round(minGrade), uso_min: uso(feitas), ocupacao_pct: pct(uso(feitas), minGrade), primeiras: primeiras.length, primeiras_no_horario_pct: pct(primeiras.length - tarde.length, primeiras.length),
    atraso_primeira_min: mediana(primeiras.map((x) => Math.max(0, x.atraso))), troca_min: mediana(trocas.map((t) => t.min)), trocas: trocas.length, suspensas: suspensas.length, suspensao_pct: pct(suspensas.length, feitas.length + suspensas.length), hora_extra_min: extra };
  return { resumo, feitas, medidas, suspensas, primeiras, tarde, trocas, grade, uso };
}

const linha = (c: any, tipo: 'atraso' | 'suspensao') => ({ id: c.id as string, tipo, atendimento: c.protocol as string, inicio: c.start_at as Date, sala: c.sala as string, paciente: { nome: c.paciente as string, prontuario: c.prontuario as string }, procedimento: c.procedimento as string, cirurgiao: c.cirurgiao as string | null,
  minutos: tipo === 'atraso' ? (c.atraso as number) : null, situacao: c.status as string, informado: tipo === 'suspensao' ? (c.cancel_reason as string | null) : null,
  motivo: ((tipo === 'atraso' ? c.atraso_motivo : c.susp_motivo) ?? null) as keyof typeof MOTIVOS | null, nota: ((tipo === 'atraso' ? c.atraso_nota : c.susp_nota) ?? null) as string | null });
const grupos = <T>(l: T[], k: (x: T) => string | null) => { const m = new Map<string, T[]>(); for (const x of l) { const c = k(x); if (c) m.set(c, [...(m.get(c) ?? []), x]); } return [...m.values()]; };

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof mesSchema>) {
  const p = periodo(ctx, q.mes), n = await numeros(db, ctx.timezone, p.de, p.ate), a = await numeros(db, ctx.timezone, p.de_anterior, p.ate_anterior);
  const nomes = new Map<string, string>([...n.grade.map((g: any) => [g.id, g.sala] as const), ...n.feitas.map((c: any) => [c.room_id, c.sala] as const)]);
  const salas = [...nomes].map(([id, sala]) => { const f = n.feitas.filter((x: any) => x.room_id === id), g = Number(n.grade.find((x: any) => x.id === id)?.minutos ?? 0), pr = n.primeiras.filter((x) => x.room_id === id);
    return { sala, realizadas: f.length, grade_min: Math.round(g), uso_min: n.uso(f), ocupacao_pct: pct(n.uso(f), g), atraso_primeira_min: mediana(pr.map((x) => Math.max(0, x.atraso))), troca_min: mediana(n.trocas.filter((t) => t.sala === id).map((t) => t.min)) }; }).sort((x, y) => x.sala.localeCompare(y.sala, 'pt-BR'));
  const compara = (l: any[]) => { const m = l.filter((x) => x.real != null), real = mediana(m.map((x) => x.real)), prev = mediana(m.map((x) => x.previsto)); return { realizadas: l.length, medidas: m.length, previsto_min: prev, real_min: real,
    ajustar: m.length >= REGRAS.AMOSTRA && !!prev && Math.abs(real! - prev) / prev >= REGRAS.DIFERENCA ? Math.max(5, Math.round(real! / 5) * 5) : null }; };
  const porProc = grupos(n.feitas, (x: any) => x.proc_id).map((l) => ({ procedimento: l[0].procedimento as string, ...compara(l) })).sort((x, y) => y.realizadas - x.realizadas).slice(0, 30);
  const porCir = grupos(n.feitas, (x: any) => x.prof_id).map((l) => ({ cirurgiao: l[0].cirurgiao as string, ...compara(l), suspensas: n.suspensas.filter((s: any) => s.prof_id === l[0].prof_id).length })).sort((x, y) => y.realizadas - x.realizadas).slice(0, 40);
  const explicar = [...n.tarde.map((c) => linha(c, 'atraso')), ...n.suspensas.map((c: any) => linha(c, 'suspensao'))].sort((x, y) => Number(!!x.motivo) - Number(!!y.motivo) || +new Date(y.inicio) - +new Date(x.inicio));
  const conta = (t: string) => grupos(explicar.filter((x) => x.tipo === t && x.motivo), (x) => x.motivo).map((l) => ({ motivo: MOTIVOS[l[0].motivo!], n: l.length })).sort((x, y) => y.n - x.n);
  return { periodo: p, atual: n.resumo, anterior: a.resumo, salas, procedimentos: porProc, cirurgioes: porCir, ocorrencias: explicar.slice(0, 200), sem_motivo: explicar.filter((x) => !x.motivo).length, motivos: { atraso: conta('atraso'), suspensao: conta('suspensao') }, nomes: MOTIVOS, regras: REGRAS };
}
export async function registrarMotivo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [s] } = await db.query(`SELECT a.status::text AS status, a.started_at IS NOT NULL AND a.started_at > a.start_at AS atrasou FROM surgeries s JOIN appointments a ON a.id = s.appointment_id WHERE s.id = $1`, [id]);
  if (!s) throw notFound('Cirurgia');
  if (b.tipo === 'suspensao' && !['cancelado', 'reagendado', 'faltou'].includes(s.status)) throw new AppError(422, 'NAO_FOI_SUSPENSA', 'Esta cirurgia não foi suspensa');
  if (b.tipo === 'atraso' && !s.atrasou) throw new AppError(422, 'NAO_ATRASOU', 'Esta cirurgia não começou atrasada');
  const { rows: [r] } = await db.query(`INSERT INTO surgery_delays (tenant_id, surgery_id, kind, reason, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [ctx.tenantId, id, b.tipo, b.motivo, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'surgery_delay', entityId: r.id, action: b.tipo, reason: b.nota, diff: { cirurgia: id, motivo: b.motivo } });
  return { id: r.id as string, tipo: b.tipo, motivo: b.motivo, motivo_nome: MOTIVOS[b.motivo] };
}
