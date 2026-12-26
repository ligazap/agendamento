/**
 * Cotas de vagas por convênio (ADR-146).
 *  - Reserva de parte da agenda de consultas de um profissional para uma categoria: um convênio, o SUS, o particular ou a
 *    primeira consulta; por dia (todos ou um dia da semana) e, se quiser, só para um procedimento.
 *  - Fora da categoria, o agendamento só ocupa a vaga se continuarem livres as vagas ainda reservadas no dia. A partir de
 *    `release_days` antes da data a sobra é liberada para todos.
 *  - Vale na busca de horários (o dia sem vaga para a categoria do paciente some) e no agendamento (409 COTA_RESERVADA).
 *    O encaixe não ocupa vaga da grade e não é afetado.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import type { Procedure } from './catalog.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const addD = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const diaDe = (x: Date, tz: string) => new Date(x).toLocaleDateString('sv-SE', { timeZone: tz });
const br = (d: string) => d.split('-').reverse().join('/');
export const CATEGORIAS = { convenio: 'Convênio', particular: 'Particular', sus: 'SUS', primeira_consulta: 'Primeira consulta', retorno: 'Retorno' } as const;
export const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const cotaSchema = z.object({
  profissional_id: z.string().uuid(),
  procedimento: z.string().trim().min(1).max(40).optional(),
  dia_semana: z.number().int().min(0).max(6).optional(),
  categoria: z.enum(['convenio', 'particular', 'sus', 'primeira_consulta', 'retorno']),
  convenio_id: z.string().uuid().optional(),
  vagas: z.number().int().min(1).max(50),
  liberar_dias_antes: z.number().int().min(0).max(30).default(2),
  observacao: z.string().trim().max(300).optional(),
}).strict().refine((b) => (b.categoria === 'convenio') === !!b.convenio_id, { message: 'Convênio: informe o convenio_id (e só nele)', path: ['convenio_id'] });

/** Categoria do paciente num agendamento: tipo de pagamento, convênio e se é 1ª consulta ou retorno (ADR-628). */
export interface Perfil { tipo: 'convenio' | 'particular' | 'sus'; convenioId: string | null; primeira: boolean; retorno: boolean }
const combina = (r: any, x: Perfil) => (r.category === 'primeira_consulta' ? x.primeira
  : r.category === 'retorno' ? x.retorno
  : r.category === 'convenio' ? x.tipo === 'convenio' && x.convenioId === r.insurer_id : r.category === x.tipo);

/** Perfil a partir da cobertura avaliada (convênio ou particular) e do subtipo. */
export async function perfil(db: Db, cov: { tipo_pagamento: string; convenio?: { id: string } | null }, subtipo: string | null | undefined): Promise<Perfil> {
  let tipo: Perfil['tipo'] = cov.tipo_pagamento === 'convenio' ? 'convenio' : 'particular';
  const id = cov.convenio?.id ?? null;
  if (id) {
    const { rows: [i] } = await db.query(`SELECT kind FROM insurers WHERE id = $1`, [id]);
    if (i?.kind === 'sus') tipo = 'sus';
    else if (i?.kind === 'particular') tipo = 'particular';
  }
  return { tipo, convenioId: tipo === 'convenio' ? id : null, primeira: subtipo === 'primeira_consulta', retorno: subtipo === 'retorno' };
}

async function regras(db: Db, professionalIds: string[], procedureId: string) {
  if (!professionalIds.length) return [];
  const { rows } = await db.query(
    `SELECT q.*, i.name AS convenio FROM schedule_quotas q LEFT JOIN insurers i ON i.id = q.insurer_id
      WHERE q.active AND q.professional_id = ANY($1) AND (q.procedure_id IS NULL OR q.procedure_id = $2)`, [professionalIds, procedureId]);
  return rows;
}
const nomeDa = (r: any) => (r.category === 'convenio' ? r.convenio : CATEGORIAS[r.category as keyof typeof CATEGORIAS]);

/** Ocupação de cada regra: agendamentos ativos ou realizados do profissional que entram na categoria. */
const SQL_USO = `SELECT a.professional_id, a.procedure_id, a.subtype, f.insurer_id, i.kind, (a.start_at AT TIME ZONE $3)::date::text AS dia FROM appointments a
       LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
      WHERE a.professional_id = ANY($1) AND a.status IN ('agendado','confirmado','em_atendimento','realizado') AND a.subtype <> 'encaixe'
        AND a.start_at >= ($2::date)::timestamp AT TIME ZONE $3 AND a.start_at < ($4::date + 1)::timestamp AT TIME ZONE $3 AND a.id IS DISTINCT FROM $5`;
const contar = (regs: any[], ags: any[], professionalId: string, dia: string) => {
  const perfis = ags.filter((a) => a.professional_id === professionalId && a.dia === dia).map((a) => ({ proc: a.procedure_id, p: {
    tipo: (a.kind === 'sus' ? 'sus' : a.insurer_id && a.kind === 'convenio' ? 'convenio' : 'particular') as Perfil['tipo'],
    convenioId: a.kind === 'convenio' ? a.insurer_id : null, primeira: a.subtype === 'primeira_consulta', retorno: a.subtype === 'retorno' } }));
  return regs.map((r) => perfis.filter((x) => (!r.procedure_id || r.procedure_id === x.proc) && combina(r, x.p)).length);
};
async function usadas(db: Db, ctx: Ctx, regs: any[], professionalId: string, dia: string, ignoreId?: string | null) {
  const { rows } = await db.query(SQL_USO, [[professionalId], dia, ctx.timezone, dia, ignoreId ?? null]);
  return contar(regs, rows, professionalId, dia);
}

/** Vagas ainda reservadas no dia para outras categorias (as regras que o perfil não usa, ainda dentro do prazo). */
async function reservadas(db: Db, ctx: Ctx, regs: any[], professionalId: string, dia: string, x: Perfil, ignoreId?: string | null) {
  const dow = new Date(dia + 'T12:00:00Z').getUTCDay();
  const hoje = hojeDe(ctx);
  const doDia = regs.filter((r) => r.professional_id === professionalId && (r.weekday === null || r.weekday === dow) && dia > addD(hoje, r.release_days));
  const alheias = doDia.filter((r) => !combina(r, x));
  if (!alheias.length) return { total: 0, regras: [] as any[] };
  const uso = await usadas(db, ctx, alheias, professionalId, dia, ignoreId);
  const regras = alheias.map((r, i) => ({ r, resta: Math.max(0, r.slots - uso[i]) })).filter((q) => q.resta > 0);
  return { total: regras.reduce((s, q) => s + q.resta, 0), regras };
}

type Livres = (professionalId: string, dia: string) => Promise<number>;

/** Capacidade do dia: quantos horários cabem sem sobreposição (a grade pode oferecer inícios que se sobrepõem). */
export function capacidade(slots: { start_at: Date; end_at: Date }[]) {
  let n = 0, fim = 0;
  for (const s of [...slots].sort((a, b) => +new Date(a.start_at) - +new Date(b.start_at)))
    if (+new Date(s.start_at) >= fim) { n++; fim = +new Date(s.end_at); }
  return n;
}

/** Agendamento: barra a vaga se, ocupada, faltar lugar para as vagas ainda reservadas a outras categorias. */
export async function verificar(db: Db, ctx: Ctx, a: { procedure: Procedure; professionalId: string | null; start: Date; perfil: Perfil; ignoreId?: string | null; livres: Livres }) {
  if (a.procedure.appointment_type !== 'consulta' || !a.professionalId) return;
  const regs = await regras(db, [a.professionalId], a.procedure.id);
  if (!regs.length) return;
  const dia = diaDe(a.start, ctx.timezone);
  const res = await reservadas(db, ctx, regs, a.professionalId, dia, a.perfil, a.ignoreId);
  if (!res.total) return;
  const livres = await a.livres(a.professionalId, dia);
  if (livres - 1 < res.total) {
    const lib = res.regras.map((q) => addD(dia, -q.r.release_days)).sort()[0];
    throw new AppError(409, 'COTA_RESERVADA', `As vagas restantes de ${br(dia)} estão reservadas (${res.regras.map((q) => `${nomeDa(q.r)}: ${q.resta}`).join(', ')}). A sobra é liberada a partir de ${br(lib)}.`,
      { reservadas: res.regras.map((q) => ({ categoria: q.r.category, convenio: q.r.convenio, vagas: q.resta, liberacao: q.r.release_days })) });
  }
}

/** Busca de horários: tira os dias em que o paciente não tem vaga por causa das reservas de outras categorias. */
export async function filtrar<T extends { professional_id: string | null; start_at: Date }>(db: Db, ctx: Ctx, a: { procedure: Procedure; slots: T[]; perfil: Perfil; livres: Livres }) {
  if (a.procedure.appointment_type !== 'consulta' || !a.slots.length) return { slots: a.slots, avisos: [] as string[] };
  const profs = [...new Set(a.slots.map((s) => s.professional_id).filter(Boolean))] as string[];
  const regs = await regras(db, profs, a.procedure.id);
  if (!regs.length) return { slots: a.slots, avisos: [] as string[] };
  const fora = new Set<string>();
  const avisos: string[] = [];
  for (const chave of new Set(a.slots.filter((s) => s.professional_id).map((s) => `${s.professional_id}|${diaDe(s.start_at, ctx.timezone)}`))) {
    const [pf, dia] = chave.split('|');
    const res = await reservadas(db, ctx, regs, pf, dia, a.perfil);
    if (!res.total) continue;
    if ((await a.livres(pf, dia)) - 1 < res.total) { fora.add(chave); avisos.push(`${br(dia)}: vagas reservadas (${res.regras.map((q) => nomeDa(q.r)).join(', ')})`); }
  }
  return { slots: a.slots.filter((s) => !s.professional_id || !fora.has(`${s.professional_id}|${diaDe(s.start_at, ctx.timezone)}`)), avisos };
}

const view = (r: any) => ({
  id: r.id as string, profissional: { id: r.professional_id as string, nome: r.profissional as string },
  procedimento: r.procedure_id ? { id: r.procedure_id as string, codigo: r.procedimento_codigo as string, nome: r.procedimento as string } : null,
  dia_semana: r.weekday as number | null, dia_semana_nome: r.weekday === null ? 'todos os dias' : DIAS[r.weekday],
  categoria: r.category as string, categoria_nome: nomeDa(r), convenio_id: r.insurer_id as string | null,
  vagas: r.slots as number, liberar_dias_antes: r.release_days as number, observacao: r.notes as string | null, ativa: r.active as boolean,
  criada: { em: r.created_at as Date, por: r.created_by as string }, desativada: r.deactivated_at ? { em: r.deactivated_at as Date, por: r.deactivated_by as string } : null,
});
const SQL = `SELECT q.*, pf.name AS profissional, pr.code AS procedimento_codigo, pr.name AS procedimento, i.name AS convenio FROM schedule_quotas q
               JOIN professionals pf ON pf.id = q.professional_id LEFT JOIN procedures pr ON pr.id = q.procedure_id LEFT JOIN insurers i ON i.id = q.insurer_id`;

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof cotaSchema>) {
  const { rows: [pf] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND active`, [b.profissional_id]);
  if (!pf) throw new AppError(404, 'PROFISSIONAL_NAO_ENCONTRADO', 'Profissional não encontrado');
  let procId: string | null = null;
  if (b.procedimento) {
    const { rows: [p] } = await db.query(`SELECT id, appointment_type FROM procedures WHERE code = $1 OR id::text = $1`, [b.procedimento]);
    if (!p) throw new AppError(404, 'PROCEDIMENTO_NAO_ENCONTRADO', `Procedimento ${b.procedimento} não encontrado`);
    if (p.appointment_type !== 'consulta') throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'A cota vale para consultas');
    procId = p.id;
  }
  if (b.convenio_id) {
    const { rows: [i] } = await db.query(`SELECT kind FROM insurers WHERE id = $1 AND active`, [b.convenio_id]);
    if (!i) throw new AppError(404, 'CONVENIO_NAO_ENCONTRADO', 'Convênio não encontrado');
    if (i.kind !== 'convenio') throw new AppError(422, 'CONVENIO_INVALIDO', `Use a categoria ${i.kind === 'sus' ? 'SUS' : 'particular'} para este pagador`);
  }
  const { rows: [dup] } = await db.query(
    `SELECT id FROM schedule_quotas WHERE active AND professional_id = $1 AND procedure_id IS NOT DISTINCT FROM $2 AND weekday IS NOT DISTINCT FROM $3
        AND category = $4 AND insurer_id IS NOT DISTINCT FROM $5`, [b.profissional_id, procId, b.dia_semana ?? null, b.categoria, b.convenio_id ?? null]);
  if (dup) throw new AppError(409, 'COTA_EXISTENTE', 'Já existe esta cota ativa: desative-a para criar outra');
  const { rows: [q] } = await db.query(
    `INSERT INTO schedule_quotas (tenant_id, professional_id, procedure_id, weekday, category, insurer_id, slots, release_days, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, b.profissional_id, procId, b.dia_semana ?? null, b.categoria, b.convenio_id ?? null, b.vagas, b.liberar_dias_antes, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_quota', entityId: q.id, action: 'criacao', diff: { categoria: b.categoria, vagas: b.vagas, dia_semana: b.dia_semana ?? null } });
  return ver(db, q.id);
}

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE q.id = $1`, [id]);
  if (!r) throw notFound('Cota');
  return view(r);
}

export async function desativar(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`SELECT active FROM schedule_quotas WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Cota');
  if (!r.active) throw new AppError(409, 'COTA_INATIVA', 'A cota já foi desativada');
  await db.query(`UPDATE schedule_quotas SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'schedule_quota', entityId: id, action: 'desativacao' });
  return ver(db, id);
}

/** Painel: cotas ativas e, para os próximos dias, a ocupação de cada uma. */
export async function painel(db: Db, ctx: Ctx, q: { dias?: number }) {
  const dias = Math.min(14, Math.max(1, q.dias ?? 7));
  const { rows } = await db.query(`${SQL} WHERE q.active ORDER BY pf.name, q.weekday NULLS FIRST, q.category`);
  const hoje = hojeDe(ctx);
  const ags = rows.length ? (await db.query(SQL_USO, [[...new Set(rows.map((r: any) => r.professional_id))], addD(hoje, 1), ctx.timezone, addD(hoje, dias), null])).rows : [];
  const cotas = rows.map((r: any) => {
    const proximos = [];
    for (let i = 1; i <= dias; i++) {
      const dia = addD(hoje, i), dow = new Date(dia + 'T12:00:00Z').getUTCDay();
      if (dow === 0 || dow === 6 || (r.weekday !== null && r.weekday !== dow)) continue;
      proximos.push({ dia, usadas: contar([r], ags, r.professional_id, dia)[0], vagas: r.slots as number, liberada: dia <= addD(hoje, r.release_days) });
    }
    return { ...view(r), proximos };
  });
  return { contagem: { cotas: cotas.length, profissionais: new Set(cotas.map((c) => c.profissional.id)).size,
    dias_lotados: cotas.reduce((s, c) => s + c.proximos.filter((d) => d.usadas >= d.vagas).length, 0) }, cotas, categorias: CATEGORIAS, dias_semana: DIAS };
}
