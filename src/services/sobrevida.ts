/**
 * Sobrevida (ADR-712): curvas de Kaplan-Meier a partir das fichas do registro de câncer (rhc.ts).
 *  - O tempo conta do diagnóstico até o óbito (registro de óbito do paciente, ADR-172) ou até o último contato: o contato
 *    registrado aqui, o atendimento realizado ou o primeiro tratamento, o que for mais recente. Vivo no último contato é "censura".
 *  - Sobrevida global: qualquer causa de morte conta. Tumor in situ (estádio 0) e diagnóstico por autópsia ficam fora da curva.
 *  - Intervalo de confiança de 95% pela transformação log-log (variância de Greenwood). A estimativa some quando ninguém mais
 *    está em observação naquele tempo. Grupo com menos de MIN_GRUPO casos é marcado.
 *  - Sem acompanhamento: vivo e sem contato há mais de 12 meses. Tentativa sem sucesso ("não localizado") fica registrada e
 *    não conta como contato.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { SEM_CONTATO_DIAS: 365, MIN_GRUPO: 20, MAX_CURVAS: 4 } as const;
const MES = 365.25 / 12;
export const MARCOS = [12, 24, 36, 60] as const;
export const DESFECHOS = { vivo_sem_doenca: 'Vivo, sem sinal da doença', vivo_com_doenca: 'Vivo, com a doença', vivo_sem_informacao: 'Vivo, sem informação sobre a doença',
  nao_localizado: 'Não localizado' } as const;
export const FONTES = { consulta: 'Consulta', telefone: 'Telefone', familia: 'Família', outro_servico: 'Outro serviço de saúde', outro: 'Outra' } as const;
const chaves = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), ano = z.coerce.number().int().min(1950).max(2100);
const ESTADIOS = ['I', 'II', 'III', 'IV'] as const;

export const curvasSchema = z.object({ comparar: z.enum(['estadio', 'tumor', 'geral']).default('estadio'), tumor: z.string().trim().toUpperCase().regex(/^C\d{2}$/, 'use C50').optional(),
  estadio: z.enum(ESTADIOS).optional(), de: ano.optional(), ate: ano.optional() }).refine((q) => !q.de || !q.ate || q.de <= q.ate, 'O ano inicial é maior que o final');
export const contatoSchema = z.object({ data: dia, situacao: z.enum(chaves(DESFECHOS)), fonte: z.enum(chaves(FONTES)), observacao: z.string().trim().min(2).max(1000).optional() }).strict();
export const anularSchema = z.object({ motivo: z.string().trim().min(5).max(500) }).strict();
export const buscaSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

// ---------------------------------------------------------------- estatística
export interface Caso { dias: number; obito: boolean }
const meses = (d: number) => Math.round((d / MES) * 10) / 10;

/** Kaplan-Meier: degraus da curva, censuras, mediana e a sobrevida nos marcos, com IC 95% log-log. */
export function kaplanMeier(casos: Caso[]) {
  const t = [...casos].sort((a, b) => a.dias - b.dias), n = t.length, passos: { dias: number; s: number; risco: number; obitos: number; g: number }[] = [];
  let s = 1, g = 0, mediana: number | null = null;
  for (let i = 0; i < n;) {
    const d = t[i].dias, risco = n - i; let ob = 0, k = i;
    for (; k < n && t[k].dias === d; k++) if (t[k].obito) ob++;
    if (ob) {
      s = risco === ob ? 0 : s * (1 - ob / risco); g += risco === ob ? 0 : ob / (risco * (risco - ob));
      passos.push({ dias: d, s, risco, obitos: ob, g }); if (mediana === null && s <= 0.5 + 1e-12) mediana = d;
    }
    i = k;
  }
  const em = (m: number) => {
    const lim = m * MES, risco = t.filter((c) => c.dias >= lim).length, p = [...passos].reverse().find((x) => x.dias <= lim), v = p?.s ?? 1;
    // ninguém em observação: só dá para afirmar se todos já morreram
    if (!risco && v > 0) return { meses: m, em_risco: 0, sobrevida: null, ic: null };
    let ic: [number, number] | null = null;
    if (p && v > 0 && v < 1) { const l = Math.log(v), ep = Math.sqrt(p.g) / Math.abs(l), f = (z: number) => Math.round(1000 * v ** Math.exp(z * ep)) / 10; ic = [f(1.96), f(-1.96)]; }
    return { meses: m, em_risco: risco, sobrevida: Math.round(1000 * v) / 10, ic };
  };
  return { n, obitos: t.filter((c) => c.obito).length, mediana_meses: mediana === null ? null : meses(mediana), marcos: MARCOS.map(em),
    curva: [{ meses: 0, sobrevida: 100, em_risco: n }, ...passos.map((p) => ({ meses: meses(p.dias), sobrevida: Math.round(1000 * p.s) / 10, em_risco: p.risco }))],
    censuras: t.filter((c) => !c.obito).map((c) => meses(c.dias)), seguimento_meses: n ? meses(t[n - 1].dias) : 0 };
}

// ---------------------------------------------------------------- casos
/** Uma linha por ficha, com o último contato. $1 = fuso. */
const CASOS_SQL = `
  SELECT f.id, f.code, f.patient_id, f.topography, f.stage_group, f.diagnosis_basis, f.end_state, f.diagnosis_date::text AS dx, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone,
         o.death_date::text AS obito, u.contact_on::text AS contato, u.outcome AS desfecho, at.dia::text AS atendimento, n.tentativas, n.ultima::text AS tentativa,
         greatest(f.diagnosis_date, f.first_treatment_date, u.contact_on, at.dia)::text AS ultimo
    FROM cancer_cases f JOIN patients p ON p.id = f.patient_id
    LEFT JOIN patient_deaths o ON o.patient_id = f.patient_id AND o.revoked_at IS NULL
    LEFT JOIN LATERAL (SELECT contact_on, outcome FROM cancer_follow_ups c WHERE c.case_id = f.id AND c.voided_at IS NULL AND c.outcome <> 'nao_localizado'
                        ORDER BY contact_on DESC, created_at DESC LIMIT 1) u ON true
    LEFT JOIN LATERAL (SELECT max((a.start_at AT TIME ZONE $1)::date) AS dia FROM appointments a WHERE a.patient_id = f.patient_id AND a.status IN ('realizado', 'em_atendimento') AND a.start_at <= now()) at ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS tentativas, max(contact_on) AS ultima FROM cancer_follow_ups c WHERE c.case_id = f.id AND c.voided_at IS NULL AND c.outcome = 'nao_localizado'
                        AND c.contact_on >= coalesce(greatest(u.contact_on, at.dia), f.diagnosis_date)) n ON true`;
const dif = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
export const estadioDe = (g: string | null) => (!g || g === 'desconhecido' || g === 'nao_se_aplica' ? null : g.replace(/[ABC]$/, ''));
const semAcompanhamento = (r: any, hoje: string) => !r.obito && dif(r.ultimo, hoje) > REGRAS.SEM_CONTATO_DIAS;

export async function curvas(db: Db, ctx: Ctx, q: z.infer<typeof curvasSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone), { rows } = await db.query(`${CASOS_SQL} ORDER BY f.diagnosis_date`, [ctx.timezone]);
  const tumores = new Map<string, number>(); for (const r of rows) tumores.set(r.topography.slice(0, 3), (tumores.get(r.topography.slice(0, 3)) ?? 0) + 1);
  const escolhidas = rows.filter((r) => { const a = Number(r.dx.slice(0, 4)); return (!q.tumor || r.topography.startsWith(q.tumor)) && (!q.estadio || estadioDe(r.stage_group) === q.estadio) && (!q.de || a >= q.de) && (!q.ate || a <= q.ate); });
  const fora = { in_situ: 0, autopsia: 0, data_incoerente: 0, sem_estadio: 0, outros_tumores: 0 }, validas: (Caso & { estadio: string | null; tumor: string; atrasado: boolean })[] = [];
  for (const r of escolhidas) {
    if (estadioDe(r.stage_group) === '0') { fora.in_situ++; continue; }
    if (r.diagnosis_basis === 'autopsia') { fora.autopsia++; continue; }
    const dias = dif(r.dx, r.obito ?? r.ultimo); if (dias < 0) { fora.data_incoerente++; continue; }
    validas.push({ dias, obito: !!r.obito, estadio: estadioDe(r.stage_group), tumor: r.topography.slice(0, 3), atrasado: semAcompanhamento(r, hoje) });
  }
  let grupos: { nome: string; ordem: number; casos: typeof validas }[];
  if (q.comparar === 'estadio') { grupos = ESTADIOS.map((e, i) => ({ nome: `Estádio ${e}`, ordem: i, casos: validas.filter((c) => c.estadio === e) })); fora.sem_estadio = validas.filter((c) => !c.estadio).length; }
  else if (q.comparar === 'tumor') {
    const cont = new Map<string, number>(); for (const c of validas) cont.set(c.tumor, (cont.get(c.tumor) ?? 0) + 1);
    const maiores = [...cont].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, REGRAS.MAX_CURVAS).map(([k]) => k);
    // a cor segue o tumor, não a posição: ordem do código
    grupos = maiores.sort().map((k, i) => ({ nome: k, ordem: i, casos: validas.filter((c) => c.tumor === k) })); fora.outros_tumores = validas.filter((c) => !maiores.includes(c.tumor)).length;
  } else grupos = [{ nome: 'Todos os casos', ordem: 0, casos: validas }];
  const vivos = validas.filter((c) => !c.obito);
  return { filtro: q, casos: validas.length, obitos: validas.length - vivos.length, vivos_sem_contato: vivos.filter((c) => c.atrasado).length,
    em_dia_pct: vivos.length ? Math.round((100 * vivos.filter((c) => !c.atrasado).length) / vivos.length) : null, fora,
    grupos: grupos.filter((g) => g.casos.length).map((g) => ({ nome: g.nome, ordem: g.ordem, poucos: g.casos.length < REGRAS.MIN_GRUPO, ...kaplanMeier(g.casos) })),
    tumores: [...tumores].sort((a, b) => b[1] - a[1]).map(([codigo, n]) => ({ codigo, n })), regras: REGRAS };
}

const caso = (r: any, hoje: string) => ({ id: r.id as string, codigo: r.code as string, topografia: r.topography as string, estadio: r.stage_group as string | null, diagnostico: r.dx as string,
  paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null }, obito: r.obito as string | null,
  ultimo_contato: r.ultimo as string, dias_sem_contato: r.obito ? null : dif(r.ultimo, hoje), origem: (r.contato === r.ultimo ? 'contato' : r.atendimento === r.ultimo ? 'atendimento' : 'ficha') as 'contato' | 'atendimento' | 'ficha',
  situacao: r.obito ? 'Óbito' : r.desfecho ? DESFECHOS[r.desfecho as keyof typeof DESFECHOS] : 'Vivo no último contato', atrasado: semAcompanhamento(r, hoje),
  tentativas: r.tentativas as number, ultima_tentativa: r.tentativa as string | null, obito_sem_registro: r.end_state === 'obito' && !r.obito });

/** Quem está vivo e sem contato há mais de 12 meses, e as fichas que dizem óbito sem o registro de óbito. */
export async function semContato(db: Db, ctx: Ctx) {
  const hoje = diaIso(new Date(), ctx.timezone), { rows } = await db.query(`${CASOS_SQL} WHERE o.id IS NULL ORDER BY f.code`, [ctx.timezone]), l = rows.map((r) => caso(r, hoje));
  const atrasados = l.filter((c) => c.atrasado && !c.obito_sem_registro).sort((a, b) => b.dias_sem_contato! - a.dias_sem_contato!);
  return { itens: atrasados.slice(0, 300), total: atrasados.length, vivos: l.length, nunca_localizados: atrasados.filter((c) => c.tentativas >= 3).length, obito_sem_registro: l.filter((c) => c.obito_sem_registro),
    desfechos: DESFECHOS, fontes: FONTES };
}
async function contatos(db: Db, caseId: string) {
  const { rows } = await db.query(`SELECT * FROM cancer_follow_ups WHERE case_id = $1 ORDER BY contact_on DESC, created_at DESC`, [caseId]);
  return rows.map((c: any) => ({ id: c.id as string, data: c.contact_on as string, situacao: c.outcome as string, situacao_nome: DESFECHOS[c.outcome as keyof typeof DESFECHOS], fonte: FONTES[c.source as keyof typeof FONTES],
    observacao: c.notes as string | null, por: c.created_by as string, em: c.created_at as Date, anulado: c.voided_at ? { por: c.voided_by as string, motivo: c.void_reason as string } : null }));
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof buscaSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [q.prontuario]);
  if (!p) throw notFound('Paciente');
  const { rows } = await db.query(`${CASOS_SQL} WHERE f.patient_id = $2 ORDER BY f.diagnosis_date DESC`, [ctx.timezone, p.id]), fichas = [];
  for (const r of rows) fichas.push({ ...caso(r, diaIso(new Date(), ctx.timezone)), contatos: await contatos(db, r.id) });
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, fichas, desfechos: DESFECHOS, fontes: FONTES };
}
export async function registrar(db: Db, ctx: Ctx, caseId: string, b: z.infer<typeof contatoSchema>) {
  const { rows: [f] } = await db.query(`SELECT f.id, f.patient_id, f.diagnosis_date::text AS dx, o.death_date::text AS obito FROM cancer_cases f LEFT JOIN patient_deaths o ON o.patient_id = f.patient_id AND o.revoked_at IS NULL WHERE f.id = $1`, [caseId]);
  if (!f) throw notFound('Ficha');
  if (b.data > diaIso(new Date(), ctx.timezone)) throw new AppError(422, 'DATA_FUTURA', 'O contato não pode ser no futuro');
  if (b.data < f.dx) throw new AppError(422, 'DATA_INVALIDA', 'O contato é anterior ao diagnóstico');
  if (f.obito && b.data > f.obito) throw new AppError(422, 'PACIENTE_FALECIDO', `Há registro de óbito em ${f.obito.split('-').reverse().join('/')}: o contato não pode ser depois dele`);
  const { rows: [c] } = await db.query(`INSERT INTO cancer_follow_ups (tenant_id, case_id, patient_id, contact_on, outcome, source, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, f.id, f.patient_id, b.data, b.situacao, b.fonte, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'cancer_follow_up', entityId: c.id, action: 'contato', newStatus: b.situacao, diff: { data: b.data, fonte: b.fonte } });
  return { id: c.id as string, contatos: await contatos(db, f.id) };
}
export async function anular(db: Db, ctx: Ctx, id: string, b: z.infer<typeof anularSchema>) {
  const { rows: [c] } = await db.query(`SELECT case_id, voided_at FROM cancer_follow_ups WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Contato');
  if (c.voided_at) throw new AppError(409, 'JA_ANULADO', 'O contato já foi anulado');
  await db.query(`UPDATE cancer_follow_ups SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'cancer_follow_up', entityId: id, action: 'anulacao', reason: b.motivo });
  return { contatos: await contatos(db, c.case_id) };
}
