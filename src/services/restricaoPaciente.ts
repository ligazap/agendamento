/**
 * Restrição de idade e sexo (ADR-181).
 *  - Regra por procedimento ou por profissional: idade mínima, máxima (anos completos na data do atendimento) e/ou
 *    sexo aceito (F/M). Uma regra ativa por procedimento ou profissional; só é desativada.
 *  - Bot e portal: fora da regra → 422 RESTRICAO_PACIENTE; sem o dado (nascimento ou sexo) → 422 com `faltando`,
 *    para o LigaZap perguntar e gravar (PUT /patients/:id/sex; o nascimento pelo cadastro).
 *  - Equipe: só com a justificativa (`restricao_dispensa`), que fica nos avisos. Vale também para o encaixe.
 *  - O sexo do paciente (F/M) fica em patients_data.sex, usado só nesta regra.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const SEXOS = { F: 'feminino', M: 'masculino' } as const;
export const criarSchema = z.object({
  procedimento_id: z.string().uuid().optional(),
  profissional_id: z.string().uuid().optional(),
  idade_minima: z.number().int().min(0).max(130).optional(),
  idade_maxima: z.number().int().min(0).max(130).optional(),
  sexo: z.enum(['F', 'M']).optional(),
  motivo: z.string().trim().min(3).max(120),
}).strict()
  .refine((b) => !!b.procedimento_id !== !!b.profissional_id, { message: 'Informe o procedimento ou o profissional (um dos dois)' })
  .refine((b) => b.idade_minima != null || b.idade_maxima != null || !!b.sexo, { message: 'Informe a faixa de idade ou o sexo' })
  .refine((b) => b.idade_minima == null || b.idade_maxima == null || b.idade_minima <= b.idade_maxima, { message: 'Idade mínima acima da máxima' });
export const sexoSchema = z.object({ sexo: z.enum(['F', 'M']) }).strict();

type Regra = { id: string; procedure_id: string | null; professional_id: string | null; min_age: number | null; max_age: number | null;
  sex: 'F' | 'M' | null; reason: string; alvo?: string };
export const descrever = (r: Pick<Regra, 'min_age' | 'max_age' | 'sex'>) => [
  r.sex ? `só ${SEXOS[r.sex]}` : null,
  r.min_age != null && r.max_age != null ? `de ${r.min_age} a ${r.max_age} anos` : r.min_age != null ? `a partir de ${r.min_age} anos`
    : r.max_age != null ? `até ${r.max_age} anos` : null,
].filter(Boolean).join(', ');
const view = (r: any) => ({ id: r.id as string,
  alvo: r.procedure_id ? { tipo: 'procedimento', id: r.procedure_id, nome: r.procedure_name } : { tipo: 'profissional', id: r.professional_id, nome: r.professional_name },
  idade_minima: r.min_age as number | null, idade_maxima: r.max_age as number | null, sexo: r.sex as 'F' | 'M' | null, regra: descrever(r),
  motivo: r.reason as string, ativa: r.active as boolean, criada: { em: r.created_at as Date, por: r.created_by as string },
  desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null });
const SQL = `SELECT b.*, pr.name AS procedure_name, pf.name AS professional_name FROM booking_restrictions b
  LEFT JOIN procedures pr ON pr.id = b.procedure_id LEFT JOIN professionals pf ON pf.id = b.professional_id`;

export async function lista(db: Db) {
  const { rows } = await db.query(`${SQL} ORDER BY b.active DESC, coalesce(pr.name, pf.name) LIMIT 300`);
  return { restricoes: rows.map(view) };
}
async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE b.id = $1`, [id]);
  if (!r) throw notFound('Restrição');
  return view(r);
}
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof criarSchema>) {
  if (b.procedimento_id) {
    const { rows: [p] } = await db.query(`SELECT id FROM procedures WHERE id = $1`, [b.procedimento_id]);
    if (!p) throw notFound('Procedimento');
  } else {
    const { rows: [p] } = await db.query(`SELECT id FROM professionals WHERE id = $1`, [b.profissional_id]);
    if (!p) throw notFound('Profissional');
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO booking_restrictions (tenant_id, procedure_id, professional_id, min_age, max_age, sex, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
    [ctx.tenantId, b.procedimento_id ?? null, b.profissional_id ?? null, b.idade_minima ?? null, b.idade_maxima ?? null, b.sexo ?? null, b.motivo, ator(ctx)]);
  if (!r) throw new AppError(409, 'RESTRICAO_EXISTENTE', 'Já há uma restrição ativa para este procedimento ou profissional: desative a atual antes');
  await audit(db, ctx, { entity: 'booking_restriction', entityId: r.id, action: 'inclusao', diff: b });
  return ver(db, r.id);
}
export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM booking_restrictions WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Restrição');
  if (!r.active) throw new AppError(409, 'JA_DESATIVADO', 'A restrição já está desativada');
  await db.query(`UPDATE booking_restrictions SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'booking_restriction', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Sexo do paciente para as regras de agenda (equipe ou LigaZap, com o que o paciente informou). */
export async function definirSexo(db: Db, ctx: Ctx, patientId: string, b: z.infer<typeof sexoSchema>) {
  const { rows: [p] } = await db.query(`SELECT sex FROM patients_data WHERE id = $1 FOR UPDATE`, [patientId]);
  if (!p) throw notFound('Paciente');
  if (p.sex !== b.sexo) {
    await db.query(`UPDATE patients_data SET sex = $2 WHERE id = $1`, [patientId, b.sexo]);
    await audit(db, ctx, { entity: 'patient', entityId: patientId, action: 'sexo_informado', diff: { de: p.sex, para: b.sexo } });
  }
  return { paciente_id: patientId, sexo: b.sexo };
}

/** Idade em anos completos no dia (AAAA-MM-DD). */
export function idade(nascimento: string, dia: string) {
  const [an, mn, dn] = nascimento.slice(0, 10).split('-').map(Number), [a, m, d] = dia.split('-').map(Number);
  return a - an - (m < mn || (m === mn && d < dn) ? 1 : 0);
}

/** Regras do procedimento e do profissional que o paciente não cumpre (ou cujo dado falta). */
export async function avaliar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; professionalId: string | null; start: Date }) {
  const { rows: rs } = await db.query(
    `SELECT b.id, b.procedure_id, b.professional_id, b.min_age, b.max_age, b.sex, b.reason, coalesce(pr.name, pf.name) AS alvo
       FROM booking_restrictions b LEFT JOIN procedures pr ON pr.id = b.procedure_id LEFT JOIN professionals pf ON pf.id = b.professional_id
      WHERE b.active AND (b.procedure_id = $1 OR ($2::uuid IS NOT NULL AND b.professional_id = $2))`, [a.procedureId, a.professionalId]);
  if (!rs.length) return { violadas: [] as (Regra & { motivo_falha: string })[], faltando: [] as string[] };
  const { rows: [p] } = await db.query(`SELECT birth_date::text AS nasc, sex FROM patients_data WHERE id = $1`, [a.patientId]);
  const dia = a.start.toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const faltando = new Set<string>(), violadas: (Regra & { motivo_falha: string })[] = [];
  for (const r of rs as Regra[]) {
    const precisaIdade = r.min_age != null || r.max_age != null;
    if (precisaIdade && !p?.nasc) { faltando.add('data_nascimento'); continue; }
    if (r.sex && !p?.sex) { faltando.add('sexo'); continue; }
    const id = precisaIdade ? idade(p.nasc, dia) : null;
    if (r.sex && p.sex !== r.sex) violadas.push({ ...r, motivo_falha: `${r.alvo}: atende ${descrever(r)}` });
    else if (id != null && ((r.min_age != null && id < r.min_age) || (r.max_age != null && id > r.max_age)))
      violadas.push({ ...r, motivo_falha: `${r.alvo}: atende ${descrever(r)} (paciente com ${id} anos)` });
  }
  return { violadas, faltando: [...faltando] };
}

/** No agendamento: bot barra (pedindo o dado que falta); equipe só com a justificativa. Devolve os avisos. */
export async function verificar(db: Db, ctx: Ctx, a: { patientId: string; procedureId: string; professionalId: string | null; start: Date; dispensa?: string }) {
  const { violadas, faltando } = await avaliar(db, ctx, a);
  if (!violadas.length && !faltando.length) return [];
  const nomes = { data_nascimento: 'a data de nascimento', sexo: 'o sexo' } as Record<string, string>;
  const txt = violadas.length ? violadas.map((v) => v.motivo_falha).join('; ')
    : `A agenda tem restrição de idade ou sexo: falta ${faltando.map((f) => nomes[f]).join(' e ')} do paciente no cadastro`;
  const det = { restricoes: violadas.map((v) => ({ id: v.id, regra: descrever(v), motivo: v.reason })), faltando };
  if (ctx.isBot) throw new AppError(422, 'RESTRICAO_PACIENTE', violadas.length
    ? `Este atendimento não é indicado para o paciente (${violadas.map((v) => descrever(v)).join('; ')}). Fale com a central de agendamento.`
    : `Para marcar, informe ${faltando.map((f) => nomes[f]).join(' e ')} do paciente.`, det);
  if (!a.dispensa) throw new AppError(422, 'RESTRICAO_PACIENTE', `${txt}. Para marcar mesmo assim, informe a justificativa (restricao_dispensa).`, det);
  return [`${txt}; marcado com justificativa: ${a.dispensa}`];
}
