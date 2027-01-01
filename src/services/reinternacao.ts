/**
 * Reinternação em 30 dias (ADR-733).
 *  - Internação é o leito ocupado, do registro da entrada ao da alta. Nova internação do mesmo paciente em até 30 dias da alta é reinternação.
 *  - Volta em menos de 4 horas é troca de leito ou de atendimento: continua a mesma internação. Alta por óbito não entra na conta.
 *  - A taxa é do mês da alta. Enquanto os 30 dias não passam, o mês está em formação.
 *  - A equipe diz se foi planejada, ligada à internação anterior ou sem relação. Até alguém analisar, conta como não planejada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { audit } from './audit.js';
import { hojeEm } from './dia.js';
import { somaDias } from './atestados.js';
import { anterior, periodo, producaoSchema } from './producaoProfissional.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { DIAS: 30, MESMA_H: 4, ANALISAR_DIAS: 90, PRAZO_DIAS: 7 } as const;
export const TIPOS = { planejada: 'Planejada', relacionada: 'Ligada à internação anterior', sem_relacao: 'Sem relação' } as const;
export const CAUSAS = { infeccao: 'Infecção', complicacao_cirurgica: 'Complicação da cirurgia', toxicidade: 'Efeito do tratamento oncológico', progressao: 'Avanço da doença', alta_cedo: 'Alta antes da hora', sem_seguimento: 'Faltou retorno ou acompanhamento', remedio: 'Problema com remédio', outra: 'Outra' } as const;
export const MOTIVO_ENTRADA = { cirurgia: 'Cirurgia', medicacao: 'Medicação ou infusão', consulta: 'Clínica', exame: 'Exame ou procedimento' } as const;
export const mesSchema = producaoSchema;
export const analiseSchema = z.object({ tipo: z.enum(['planejada', 'relacionada', 'sem_relacao']), causa: z.enum(Object.keys(CAUSAS) as [keyof typeof CAUSAS, ...(keyof typeof CAUSAS)[]]).optional(), evitavel: z.enum(['sim', 'nao', 'incerto']).optional(), nota: z.string().trim().min(3).max(1000).optional() }).strict()
  .refine((b) => (b.tipo === 'relacionada') === (!!b.causa && !!b.evitavel) && (b.tipo === 'relacionada' || (!b.causa && !b.evitavel)), { message: 'Na ligada à anterior, informe a causa e se era evitável', path: ['causa'] })
  .refine((b) => b.causa !== 'outra' || !!b.nota, { message: 'Descreva a causa', path: ['nota'] });

/** Internações com a anterior do mesmo paciente. O recorte por unidade fica para quem usa. */
export const INTERNACOES = `SELECT e.*, lag(e.id) OVER w AS ant_id, lag(e.saida) OVER w AS ant_saida, lead(e.entrada) OVER w AS prox_entrada, lead(e.id) OVER w AS prox_id
  FROM (SELECT br.id, a.id AS appointment_id, a.protocol, a.patient_id, a.type::text AS tipo, a.procedure_id, a.professional_id, b.branch_id, b.code AS leito, x.entrada, x.saida
    FROM (SELECT l.entity_id, min(l.created_at) FILTER (WHERE l.action = 'internacao') AS entrada, max(l.created_at) FILTER (WHERE l.action = 'liberacao' AND l.old_status = 'ocupado') AS saida
            FROM audit_logs l WHERE l.entity = 'bed_reservation' AND l.action IN ('internacao', 'liberacao') GROUP BY l.entity_id) x
    JOIN bed_reservations br ON br.id::text = x.entity_id JOIN beds b ON b.id = br.bed_id JOIN appointments a ON a.id = br.appointment_id WHERE x.entrada IS NOT NULL) e
  WINDOW w AS (PARTITION BY e.patient_id ORDER BY e.entrada, e.id)`;
const VOLTOU = (de: string, ate: string) => `(${de} > ${ate} + interval '${REGRAS.MESMA_H} hours' AND ${de} <= ${ate} + interval '${REGRAS.DIAS} days')`;
const ULTIMA = (id: string) => `(SELECT v.* FROM readmission_reviews v WHERE v.reservation_id = ${id} ORDER BY v.created_at DESC LIMIT 1)`;
/** Reinternações: a internação nova com a anterior e a última análise. */
const LISTA = `SELECT i.id, i.entrada, i.saida, i.leito, i.ant_id, i.ant_saida, i.protocol, i.tipo, p.name, p.medical_record, pr.name AS procedimento, o.tipo AS ant_tipo, op.name AS ant_procedimento, opf.name AS ant_medico, ae.entrada AS ant_entrada, v.kind, v.cause, v.avoidable, v.note, v.created_by, v.created_at
  FROM (${INTERNACOES}) i JOIN patients p ON p.id = i.patient_id JOIN procedures pr ON pr.id = i.procedure_id
  JOIN LATERAL (SELECT a.type::text AS tipo, a.procedure_id, a.professional_id, b.branch_id FROM bed_reservations br JOIN beds b ON b.id = br.bed_id JOIN appointments a ON a.id = br.appointment_id WHERE br.id = i.ant_id) o ON true
  JOIN LATERAL (SELECT min(l.created_at) AS entrada FROM audit_logs l WHERE l.entity = 'bed_reservation' AND l.entity_id = i.ant_id::text AND l.action = 'internacao') ae ON true
  JOIN procedures op ON op.id = o.procedure_id LEFT JOIN professionals opf ON opf.id = o.professional_id LEFT JOIN LATERAL ${ULTIMA('i.id')} v ON true
  WHERE ${VOLTOU('i.entrada', 'i.ant_saida')} AND in_branch(o.branch_id)`;
const DIA = 864e5, dias = (a: Date, b: Date) => Math.floor((+new Date(b) - +new Date(a)) / DIA);
const tipoNome = (t: string) => MOTIVO_ENTRADA[t as keyof typeof MOTIVO_ENTRADA] ?? 'Outro';
const view = (r: any) => ({ id: r.id as string, atendimento: r.protocol as string, paciente: { nome: r.name as string, prontuario: r.medical_record as string }, entrada: r.entrada as Date, leito: r.leito as string, internado: !r.saida, procedimento: r.procedimento as string, dias: dias(r.ant_saida, r.entrada),
  anterior: { entrada: r.ant_entrada as Date, alta: r.ant_saida as Date, tipo: tipoNome(r.ant_tipo), procedimento: r.ant_procedimento as string, medico: r.ant_medico as string | null },
  atrasada: !r.kind && Date.now() - +new Date(r.entrada) > REGRAS.PRAZO_DIAS * DIA,
  analise: r.kind ? { tipo: r.kind as keyof typeof TIPOS, tipo_nome: TIPOS[r.kind as keyof typeof TIPOS], causa: r.cause ? CAUSAS[r.cause as keyof typeof CAUSAS] : null, evitavel: r.avoidable as string | null, nota: r.note as string | null, por: r.created_by as string, em: r.created_at as Date } : null });

const r1 = (v: number) => Math.round(v * 10) / 10, pct = (n: number, d: number) => (d > 0 ? r1((n / d) * 100) : null);

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof mesSchema>) {
  const hoje = hojeEm(ctx.timezone), mes = q.mes ?? anterior(hoje.slice(0, 7)), p = periodo(ctx, mes), fecha = somaDias(p.ate, REGRAS.DIAS);
  let ini = mes; const lista = [ini]; while (lista.length < 6) lista.unshift(ini = anterior(ini));
  // altas que contam: as que não continuaram em outro leito e não foram por óbito
  const { rows } = await db.query(`SELECT to_char(i.saida AT TIME ZONE $3, 'YYYY-MM') AS mes, i.tipo, count(*)::int AS altas, count(*) FILTER (WHERE x.voltou)::int AS voltaram, count(*) FILTER (WHERE x.voltou AND v.kind = 'planejada')::int AS planejadas, count(*) FILTER (WHERE x.voltou AND v.avoidable = 'sim')::int AS evitaveis,
        count(*) FILTER (WHERE x.voltou AND v.kind IS NULL)::int AS sem_analise
      FROM (${INTERNACOES}) i CROSS JOIN LATERAL (SELECT coalesce(${VOLTOU('i.prox_entrada', 'i.saida')}, false) AS voltou) x LEFT JOIN LATERAL ${ULTIMA('i.prox_id')} v ON x.voltou
     WHERE (i.saida AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date AND in_branch(i.branch_id) AND NOT coalesce(i.prox_entrada <= i.saida + interval '${REGRAS.MESMA_H} hours', false)
       AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = i.patient_id AND d.revoked_at IS NULL AND d.death_date <= (i.saida AT TIME ZONE $3)::date) GROUP BY 1, 2`, [`${ini}-01`, p.ate, ctx.timezone]);
  const soma = (l: any[]) => { const s = (c: string) => l.reduce((t, x) => t + x[c], 0), altas = s('altas'), voltaram = s('voltaram'), nao = voltaram - s('planejadas'); return { altas, voltaram, planejadas: s('planejadas'), nao_planejadas: nao, evitaveis: s('evitaveis'), sem_analise: s('sem_analise'), taxa_pct: pct(voltaram, altas), nao_planejada_pct: pct(nao, altas) }; };
  const meses = lista.map((m) => ({ mes: m, ...soma(rows.filter((r: any) => r.mes === m)), em_formacao: somaDias(m === hoje.slice(0, 7) ? hoje : periodo(ctx, m).ate, REGRAS.DIAS) >= hoje })), doMes = rows.filter((r: any) => r.mes === mes);
  const { rows: vs } = await db.query(`${LISTA} AND (i.ant_saida AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date ORDER BY i.entrada DESC LIMIT 200`, [p.de, p.ate, ctx.timezone]);
  const { rows: ab } = await db.query(`${LISTA} AND v.kind IS NULL AND i.entrada > now() - interval '${REGRAS.ANALISAR_DIAS} days' ORDER BY i.entrada LIMIT 200`);
  const { rows: fora } = await db.query(`SELECT c.created_at, p.name, p.medical_record, pr.name AS procedimento, coalesce(a.started_at, a.start_at) AS cirurgia_em FROM postop_calls c JOIN surgeries s ON s.id = c.surgery_id JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
      WHERE c.readmitted_elsewhere AND (c.created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date AND in_branch(a.branch_id) ORDER BY c.created_at DESC LIMIT 50`, [p.de, p.ate, ctx.timezone]);
  const voltas = vs.map(view), causas = new Map<string, number>(); for (const x of voltas) if (x.analise?.causa) causas.set(x.analise.causa, (causas.get(x.analise.causa) ?? 0) + 1);
  return { mes, em_formacao: fecha >= hoje, fecha_em: fecha, resumo: soma(doMes), meses, por_tipo: [...new Set(doMes.map((r: any) => r.tipo as string))].map((t) => ({ tipo: tipoNome(t), ...soma(doMes.filter((r: any) => r.tipo === t)) })).sort((a, b) => b.altas - a.altas),
    causas: [...causas].map(([causa, n]) => ({ causa, n })).sort((a, b) => b.n - a.n), analisar: ab.map(view), voltas,
    fora: fora.map((f: any) => ({ soube_em: f.created_at as Date, paciente: { nome: f.name as string, prontuario: f.medical_record as string }, procedimento: f.procedimento as string, cirurgia_em: f.cirurgia_em as Date })), tipos: TIPOS, nomes_causas: CAUSAS, regras: REGRAS };
}
export async function analisar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof analiseSchema>) {
  const { rows: [r] } = await db.query(`${LISTA} AND i.id = $1`, [id]);
  if (!r) throw new AppError(404, 'NAO_ENCONTRADO', 'Reinternação não encontrada');
  const { rows: [v] } = await db.query(`INSERT INTO readmission_reviews (tenant_id, reservation_id, previous_id, kind, cause, avoidable, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ctx.tenantId, id, r.ant_id, b.tipo, b.causa ?? null, b.evitavel ?? null, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'readmission', entityId: v.id, action: 'analise', oldStatus: r.kind ?? undefined, newStatus: b.tipo, diff: { reserva: id, causa: b.causa ?? null, evitavel: b.evitavel ?? null } });
  return view((await db.query(`${LISTA} AND i.id = $1`, [id])).rows[0]);
}
/** Na internação: avisa que o paciente teve alta há poucos dias. */
export async function aoInternar(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT i.ant_saida, i.entrada FROM (${INTERNACOES}) i WHERE i.id = $1 AND ${VOLTOU('i.entrada', 'i.ant_saida')}`, [id]);
  return r ? { dias: dias(r.ant_saida, r.entrada), alta_em: r.ant_saida as Date } : null;
}
/** Meu dia: reinternações sem análise; o destaque é a que passou de 7 dias. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE x.entrada < now() - interval '${REGRAS.PRAZO_DIAS} days')::int AS extra FROM (${LISTA} AND v.kind IS NULL AND i.entrada > now() - interval '${REGRAS.ANALISAR_DIAS} days') x`;
