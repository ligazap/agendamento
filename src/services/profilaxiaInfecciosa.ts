/**
 * Profilaxia anti-infecciosa: pneumocistose (PJP) e herpes (HSV/VZV) (ADR-139).
 *  - Fatores de risco (NCCN Prevention and Treatment of Cancer-Related Infections, ESMO): corticoide ≥ 20 mg de prednisona
 *    por ≥ 4 semanas, temozolomida com radioterapia, idelalisibe e LLA → PJP; inibidor de proteassoma → herpes; análogo de
 *    purina, bendamustina, alemtuzumabe, TMO ou CAR-T → os dois.
 *  - O sistema indica e compara com o prescrito; sem o agente indicado, exige justificativa.
 *  - Prescrição de QT com droga de risco: sem avaliação válida nos últimos 180 dias avisa; com a profilaxia indicada não
 *    prescrita, avisa a justificativa; prescrita, mostra.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const FATORES = {
  corticoide_prolongado: { nome: 'Corticoide ≥ 20 mg/dia de prednisona por ≥ 4 semanas', pjp: true, hsv: false },
  analogo_purina: { nome: 'Análogo de purina (fludarabina, cladribina)', pjp: true, hsv: true },
  bendamustina: { nome: 'Bendamustina', pjp: true, hsv: true },
  inibidor_proteassoma: { nome: 'Inibidor de proteassoma (bortezomibe, carfilzomibe)', pjp: false, hsv: true },
  alemtuzumabe: { nome: 'Alemtuzumabe', pjp: true, hsv: true },
  temozolomida_rt: { nome: 'Temozolomida com radioterapia', pjp: true, hsv: false },
  idelalisibe: { nome: 'Idelalisibe', pjp: true, hsv: false },
  lla: { nome: 'Leucemia linfoblástica aguda em tratamento', pjp: true, hsv: false },
  tmo_car_t: { nome: 'Transplante de medula ou CAR-T', pjp: true, hsv: true },
} as const;
type Fator = keyof typeof FATORES;
export const AGENTES_PJP = { smx_tmp: 'SMX-TMP 800/160 mg 3×/semana', dapsona: 'Dapsona 100 mg/dia', atovaquona: 'Atovaquona 1.500 mg/dia', pentamidina: 'Pentamidina inalatória mensal' } as const;
export const AGENTES_HSV = { aciclovir: 'Aciclovir 400 mg 2×/dia', valaciclovir: 'Valaciclovir 500 mg 2×/dia' } as const;
/** Drogas da prescrição de QT que são fator de risco. */
const DROGAS: [RegExp, Fator][] = [[/fludarabin|cladribin|pentostatin/i, 'analogo_purina'], [/bendamustin/i, 'bendamustina'],
  [/bortezomib|carfilzomib|ixazomib/i, 'inibidor_proteassoma'], [/alemtuzumab/i, 'alemtuzumabe'], [/temozolomid/i, 'temozolomida_rt'], [/idelalisib/i, 'idelalisibe']];

export const planoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  data: data,
  fatores: z.array(z.enum(Object.keys(FATORES) as [Fator])).min(1).max(9),
  pjp: z.enum(Object.keys(AGENTES_PJP) as [keyof typeof AGENTES_PJP]).optional(),
  hsv: z.enum(Object.keys(AGENTES_HSV) as [keyof typeof AGENTES_HSV]).optional(),
  ate: data.optional(),
  justificativa: z.string().trim().min(5).max(500).optional(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export function indicar(fatores: Fator[]) {
  return { pjp: fatores.some((f) => FATORES[f].pjp), hsv: fatores.some((f) => FATORES[f].hsv) };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `pai_${ano}`]);
  return `PAI-${ano}-${String(c.value).padStart(6, '0')}`;
}

const faltas = (a: any) => [a.pjp_indicated && !a.pjp_agent ? 'pneumocistose' : null, a.hsv_indicated && !a.hsv_agent ? 'herpes' : null].filter(Boolean) as string[];
const view = (a: any) => ({
  id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
  data: a.assessed_on as string, fatores: (a.factors as Fator[]).map((f) => ({ codigo: f, nome: FATORES[f]?.nome ?? f })),
  indicada: { pjp: a.pjp_indicated as boolean, hsv: a.hsv_indicated as boolean },
  pjp: a.pjp_agent ? { agente: a.pjp_agent as string, nome: AGENTES_PJP[a.pjp_agent as keyof typeof AGENTES_PJP] } : null,
  hsv: a.hsv_agent ? { agente: a.hsv_agent as string, nome: AGENTES_HSV[a.hsv_agent as keyof typeof AGENTES_HSV] } : null,
  ate: a.until_on as string | null, aderente: a.adherent as boolean, faltam: faltas(a), justificativa: a.justification as string | null,
  observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
  invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
});
const SQL = `SELECT f.*, p.name AS paciente, p.medical_record FROM infection_prophylaxis_plans f JOIN patients p ON p.id = f.patient_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE f.id = $1`, [id]);
  if (!a) throw notFound('Profilaxia anti-infecciosa');
  return view(a);
}

export async function registrar(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da avaliação não pode ser futura');
  if (b.ate && b.ate < b.data) throw new AppError(422, 'DATA_INVALIDA', 'O fim previsto vem depois da avaliação');
  const fatores = [...new Set(b.fatores)];
  const ind = indicar(fatores);
  const falta = [ind.pjp && !b.pjp ? 'pneumocistose' : null, ind.hsv && !b.hsv ? 'herpes' : null].filter(Boolean);
  if (falta.length && !b.justificativa)
    throw new AppError(422, 'JUSTIFICATIVA_OBRIGATORIA', `Profilaxia de ${falta.join(' e ')} indicada e não prescrita: justifique`);
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO infection_prophylaxis_plans (tenant_id, code, patient_id, assessed_on, factors, pjp_indicated, hsv_indicated, pjp_agent, hsv_agent, until_on, adherent, justification, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.data, fatores, ind.pjp, ind.hsv, b.pjp ?? null, b.hsv ?? null, b.ate ?? null, !falta.length, falta.length ? b.justificativa : null, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'infection_prophylaxis', entityId: r.id, action: 'registro', newStatus: falta.length ? 'justificada' : 'aderente',
    reason: falta.length ? b.justificativa : undefined, diff: { codigo: cod, fatores, pjp: b.pjp ?? null, hsv: b.hsv ?? null } });
  return ver(db, r.id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM infection_prophylaxis_plans WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Profilaxia anti-infecciosa');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A avaliação já foi invalidada');
  await db.query(`UPDATE infection_prophylaxis_plans SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'infection_prophylaxis', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE f.patient_id = $1 ORDER BY f.assessed_on DESC, f.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, avaliacoes: rows.map(view) };
}

/** Painel: a avaliação válida mais recente de cada paciente (180 dias), as sem profilaxia indicada primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (f.patient_id) f.*, p.name AS paciente, p.medical_record FROM infection_prophylaxis_plans f JOIN patients p ON p.id = f.patient_id
       WHERE f.invalidated_at IS NULL AND f.assessed_on > ${HOJE_SQL} - 180 ORDER BY f.patient_id, f.assessed_on DESC, f.recorded_at DESC) x
      ORDER BY x.adherent, x.assessed_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { pacientes: lista.length, pjp: lista.filter((a) => a.pjp).length, hsv: lista.filter((a) => a.hsv).length, sem_indicada: lista.filter((a) => !a.aderente).length },
    avaliacoes: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta, só com droga de risco). */
export async function alertasPrescricao(db: Db, patientId: string, drogas: string[]) {
  const fatores = [...new Set(drogas.flatMap((d) => DROGAS.filter(([re]) => re.test(d)).map(([, f]) => f)))];
  if (!fatores.length) return [] as string[];
  const ind = indicar(fatores);
  const precisa = [ind.pjp ? 'pneumocistose' : null, ind.hsv ? 'herpes' : null].filter(Boolean).join(' e ');
  const { rows: [a] } = await db.query(
    `SELECT code, pjp_agent, hsv_agent, justification FROM infection_prophylaxis_plans
      WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 180 AND (until_on IS NULL OR until_on >= ${HOJE_SQL})
      ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  const nomes = drogas.filter((d) => DROGAS.some(([re]) => re.test(d))).join(', ');
  if (!a) return [`${nomes}: profilaxia de ${precisa} não avaliada nos últimos 180 dias`];
  const out: string[] = [];
  const falta = [ind.pjp && !a.pjp_agent ? 'pneumocistose' : null, ind.hsv && !a.hsv_agent ? 'herpes' : null].filter(Boolean);
  if (falta.length) out.push(`${nomes}: profilaxia de ${falta.join(' e ')} não prescrita (${a.code}${a.justification ? `: ${a.justification}` : ''})`);
  const em = [a.pjp_agent ? AGENTES_PJP[a.pjp_agent as keyof typeof AGENTES_PJP] : null, a.hsv_agent ? AGENTES_HSV[a.hsv_agent as keyof typeof AGENTES_HSV] : null].filter(Boolean);
  if (em.length) out.push(`Profilaxia anti-infecciosa (${a.code}): ${em.join(' e ')}`);
  return out;
}
