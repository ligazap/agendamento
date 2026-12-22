/**
 * Saúde ocupacional: ASO e vacinas da equipe (ADR-338), conforme a NR-7 e a NR-32.
 *  - ASO (admin): colaborador, tipo (admissional, periódico, retorno ao trabalho, mudança de função ou demissional), data
 *    (não futura), resultado (apto, apto com restrição — com a restrição — ou inapto) e o médico do trabalho. O próximo
 *    periódico vence em 1 ano (o demissional não tem). Só inserção.
 *  - Vacinas: hepatite B (3 doses), dT (reforço a cada 10 anos), tríplice viral (2 doses), influenza (anual) e covid.
 *    A dose não repete nem pula (dose N exige a N-1 antes). Só inserção.
 *  - Painel: cada colaborador ativo com o ASO (em dia, a vencer em 30 dias, vencido ou sem ASO), as vacinas pendentes e a
 *    última restrição.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const VACINAS: Record<string, { nome: string; doses: number; validade_dias?: number }> = {
  hepatite_b: { nome: 'Hepatite B', doses: 3 }, dt: { nome: 'Dupla adulto (dT)', doses: 1, validade_dias: 3650 }, triplice_viral: { nome: 'Tríplice viral', doses: 2 },
  influenza: { nome: 'Influenza', doses: 1, validade_dias: 365 }, covid: { nome: 'Covid-19', doses: 1, validade_dias: 365 },
};

export const asoSchema = z.object({ colaborador_id: z.string().uuid(), tipo: z.enum(['admissional', 'periodico', 'retorno', 'mudanca_funcao', 'demissional']), data,
  resultado: z.enum(['apto', 'apto_restricao', 'inapto']), restricao: z.string().trim().min(3).max(300).optional(), medico: z.string().trim().min(3).max(120) }).strict();
export const vacinaSchema = z.object({ colaborador_id: z.string().uuid(), vacina: z.enum(Object.keys(VACINAS) as [string, ...string[]]), dose: z.number().int().min(1).max(5), data }).strict();

async function colaborador(db: Db, id: string) {
  const { rows: [s] } = await db.query(`SELECT id, active, admitted_on::text AS adm FROM staff_members WHERE id = $1`, [id]);
  if (!s) throw notFound('Colaborador');
  return s;
}

export async function aso(db: Db, ctx: Ctx, b: z.infer<typeof asoSchema>) {
  const s = await colaborador(db, b.colaborador_id);
  if (!s.active) throw new AppError(422, 'COLABORADOR_INATIVO', 'Colaborador desligado');
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  if ((b.resultado === 'apto_restricao') !== !!b.restricao) throw new AppError(400, 'VALIDACAO', 'A restrição é informada só no apto com restrição');
  const { rows: [r] } = await db.query(
    `INSERT INTO occupational_exams (tenant_id, staff_id, kind, done_on, result, restriction, physician, next_due, recorded_by)
     VALUES ($1,$2,$3,$4::date,$5,$6,$7, CASE WHEN $3 = 'demissional' THEN NULL ELSE $4::date + 365 END, $8) RETURNING id, next_due::text AS proximo`,
    [ctx.tenantId, b.colaborador_id, b.tipo, b.data, b.resultado, b.restricao ?? null, b.medico, ator(ctx)]);
  await audit(db, ctx, { entity: 'occupational_exam', entityId: r.id, action: `aso_${b.tipo}`, diff: b });
  return { id: r.id as string, ...b, proximo: r.proximo, alerta: b.resultado === 'inapto' ? 'Colaborador inapto: afaste da função e comunique o gestor' : null };
}

export async function vacinar(db: Db, ctx: Ctx, b: z.infer<typeof vacinaSchema>) {
  await colaborador(db, b.colaborador_id);
  if (b.data > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const v = VACINAS[b.vacina];
  const { rows: ant } = await db.query(`SELECT dose, given_on::text AS dia FROM staff_vaccinations WHERE staff_id = $1 AND vaccine = $2 ORDER BY given_on`, [b.colaborador_id, b.vacina]);
  if (!v.validade_dias) {
    if (b.dose > v.doses) throw new AppError(400, 'VALIDACAO', `${v.nome} tem ${v.doses} doses`);
    if (ant.some((a: any) => a.dose === b.dose)) throw new AppError(409, 'DOSE_REGISTRADA', `A ${b.dose}ª dose já foi registrada`);
    const prev = ant.find((a: any) => a.dose === b.dose - 1);
    if (b.dose > 1 && !prev) throw new AppError(422, 'DOSE_ANTERIOR', `Registre antes a ${b.dose - 1}ª dose`);
    if (prev && prev.dia >= b.data) throw new AppError(422, 'DOSE_ANTERIOR', 'A dose é depois da anterior');
  } else if (ant.some((a: any) => a.dia === b.data)) throw new AppError(409, 'DOSE_REGISTRADA', 'Dose já registrada nessa data');
  const { rows: [r] } = await db.query(`INSERT INTO staff_vaccinations (tenant_id, staff_id, vaccine, dose, given_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.colaborador_id, b.vacina, b.dose, b.data, ator(ctx)]);
  await audit(db, ctx, { entity: 'staff_vaccination', entityId: r.id, action: 'vacina', diff: b });
  return { id: r.id as string, ...b };
}

export function situacaoVacinas(vacs: { vacina: string; dose: number; dia: string }[], hojeIso: string) {
  const pend: string[] = [];
  for (const [k, v] of Object.entries(VACINAS)) {
    const xs = vacs.filter((x) => x.vacina === k);
    if (v.validade_dias) {
      const ult = xs.map((x) => x.dia).sort().pop();
      if (!ult || (Date.parse(hojeIso) - Date.parse(ult)) / 86400000 > v.validade_dias) pend.push(v.nome);
    } else if (new Set(xs.map((x) => x.dose)).size < v.doses) pend.push(`${v.nome} (${new Set(xs.map((x) => x.dose)).size}/${v.doses})`);
  }
  return pend;
}

export async function painel(db: Db, ctx: Ctx) {
  const h = hoje(ctx);
  const { rows } = await db.query(
    `SELECT m.id, m.name AS nome, m.job_role AS funcao, m.sector AS setor, e.kind, e.done_on::text AS aso_em, e.result, e.restriction, e.next_due::text AS proximo,
            coalesce((SELECT json_agg(json_build_object('vacina', v.vaccine, 'dose', v.dose, 'dia', v.given_on::text)) FROM staff_vaccinations v WHERE v.staff_id = m.id), '[]') AS vacs
       FROM staff_members m LEFT JOIN LATERAL (SELECT * FROM occupational_exams x WHERE x.staff_id = m.id ORDER BY x.done_on DESC, x.recorded_at DESC LIMIT 1) e ON true
      WHERE m.active ORDER BY m.name LIMIT 2000`);
  const itens = rows.map((r: any) => {
    const dias = r.proximo ? Math.round((Date.parse(r.proximo) - Date.parse(h)) / 86400000) : null;
    return { id: r.id, nome: r.nome, funcao: r.funcao, setor: r.setor, ultimo_aso: r.aso_em ? { tipo: r.kind, data: r.aso_em, resultado: r.result, restricao: r.restriction } : null,
      proximo_aso: r.proximo, aso: !r.aso_em ? 'sem_aso' : dias == null || dias < 0 ? 'vencido' : dias <= 30 ? 'a_vencer' : 'em_dia', vacinas_pendentes: situacaoVacinas(r.vacs, h) };
  });
  const n = (s: string) => itens.filter((i) => i.aso === s).length;
  return { vacinas: VACINAS, resumo: { colaboradores: itens.length, aso_em_dia: n('em_dia'), aso_a_vencer: n('a_vencer'), aso_vencido: n('vencido') + n('sem_aso'),
    vacinacao_incompleta: itens.filter((i) => i.vacinas_pendentes.length).length }, itens };
}
