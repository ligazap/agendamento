/**
 * Preparo físico e nutricional antes da cirurgia grande (ADR-738).
 *  - Entra na fila quem tem cirurgia grande marcada (3 horas ou mais, ou com UTI depois) a 7 dias ou mais. A equipe monta o plano ou dispensa com o motivo.
 *  - O plano tem exercício, força, proteína e respiração, conforme o profissional definir. O sistema não sugere carga nem dieta.
 *  - Uma conversa por semana registra o que foi feito. Sintoma durante o exercício exige a conduta na hora.
 *  - Avaliação da nutrição (ADR-033), tabagismo (ADR-509) e reabilitação (ADR-725) são lidos das telas deles.
 *  - A data acompanha a cirurgia marcada; remarcada, o plano segue.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { hojeEm, idadeHoje } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const REGRAS = { GRANDE_MIN: 180, ANTECEDENCIA_DIAS: 7, CONTATO_DIAS: 7, PERDA_PESO_PCT: 5, CAMINHADA_M: 20, ADESAO_BAIXA: 50 } as const;
export const SINTOMAS = { dor_peito: 'Dor no peito', falta_ar: 'Falta de ar fora do comum', tontura: 'Tontura ou desmaio', queda: 'Queda', palpitacao: 'Palpitação', dor_forte: 'Dor forte' } as const;
export const CANAIS = { telefone: 'Telefone', presencial: 'Presencial', video: 'Vídeo' } as const;
export const DESFECHOS = { operou: 'Operou', cancelada: 'A cirurgia foi cancelada', desistiu: 'Não quis continuar', piora: 'Parou por piora clínica', obito: 'Óbito' } as const;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const texto = (a: number, b: number) => z.string().trim().min(a).max(b), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), int = (a: number, b: number) => z.number().int().min(a).max(b), peso = z.number().min(20).max(350);
const quem = { paciente_id: z.string().uuid().optional(), prontuario: texto(1, 40).optional(), procedimento_id: z.string().uuid(), data_cirurgia: dia };
export const planoSchema = z.object({ ...quem, caminhada_m: int(0, 1200).optional(), peso_kg: peso.optional(), fuma: z.boolean(), exercicio_min: int(10, 600).optional(), forca_vezes: int(1, 7).optional(), proteina_g: int(20, 300).optional(), respiracao_vezes: int(1, 12).optional(), cuidados: texto(2, 1000).optional(), profissional: texto(3, 160) }).strict()
  .refine((b) => b.exercicio_min != null || b.forca_vezes != null || b.proteina_g != null || b.respiracao_vezes != null, { message: 'Defina ao menos uma meta', path: ['exercicio_min'] });
export const dispensarSchema = z.object({ ...quem, motivo: texto(3, 500) }).strict();
export const contatoSchema = z.object({ canal: z.enum(chaves(CANAIS)), data: dia.optional(), exercicio_min: int(0, 3000).optional(), forca_vezes: int(0, 21).optional(), proteina_dias: int(0, 7).optional(), respiracao_dias: int(0, 7).optional(), fumou: z.boolean().optional(), peso_kg: peso.optional(), sintomas: z.array(z.enum(chaves(SINTOMAS))).max(6).default([]).refine((l) => new Set(l).size === l.length, 'item repetido'), conduta: texto(3, 500).optional(), nota: texto(2, 1000).optional() }).strict()
  .refine((b) => !b.sintomas.length || !!b.conduta, { message: 'Com sintoma, registre a conduta', path: ['conduta'] });
export const encerrarSchema = z.object({ desfecho: z.enum(chaves(DESFECHOS)), caminhada_m: int(0, 1200).optional(), nota: texto(3, 1000).optional() }).strict();
export const pacienteSchema = z.object({ prontuario: texto(1, 40) }).strict();

const VIVO = (p: string) => `NOT EXISTS (SELECT 1 FROM patient_deaths o WHERE o.patient_id = ${p} AND o.revoked_at IS NULL)`;
/** Cirurgia grande marcada, sem plano nem dispensa para o mesmo procedimento nos últimos 180 dias. $1 = fuso. */
const FILA = `SELECT DISTINCT ON (a.patient_id) a.patient_id, p.name, p.medical_record, p.birth_date::text AS nascimento, p.phone_whatsapp, a.procedure_id, pr.name AS procedimento, m.name AS cirurgiao, (a.start_at AT TIME ZONE $1)::date::text AS dia, (a.start_at AT TIME ZONE $1)::date - (now() AT TIME ZONE $1)::date AS dias
  FROM appointments a JOIN surgeries s ON s.appointment_id = a.id JOIN procedures pr ON pr.id = a.procedure_id JOIN patients p ON p.id = a.patient_id LEFT JOIN professionals m ON m.id = a.professional_id
  WHERE a.status IN ('agendado', 'confirmado') AND in_branch(a.branch_id) AND (pr.duration_minutes >= ${REGRAS.GRANDE_MIN} OR pr.postop_bed_kind = 'uti') AND (a.start_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date + ${REGRAS.ANTECEDENCIA_DIAS} AND ${VIVO('a.patient_id')}
    AND NOT EXISTS (SELECT 1 FROM prehab_plans h WHERE h.patient_id = a.patient_id AND ((h.kind = 'plano' AND h.closed_at IS NULL) OR (h.procedure_id = a.procedure_id AND h.created_at > now() - interval '180 days')))
  ORDER BY a.patient_id, a.start_at`;
const SQL = `SELECT h.*, p.name, p.medical_record, p.birth_date::text AS nascimento, p.phone_whatsapp, pr.name AS procedimento, coalesce(c.dia, h.expected_on)::text AS dia, c.dia IS NOT NULL AS marcada, coalesce(c.dia, h.expected_on) - (now() AT TIME ZONE $1)::date AS dias, o.dia::text AS operou_em, u.visto::text AS ultimo,
    (now() AT TIME ZONE $1)::date - greatest(u.visto, (h.created_at AT TIME ZONE $1)::date) AS sem_contato, coalesce(u.contatos, '[]') AS contatos,
    (SELECT jsonb_build_object('em', (n.assessed_at AT TIME ZONE $1)::date, 'risco', n.at_risk OR n.cachexia) FROM nutrition_assessments n WHERE n.patient_id = h.patient_id AND n.assessed_at > h.created_at - interval '30 days' ORDER BY n.assessed_at DESC LIMIT 1) AS nutricao,
    EXISTS (SELECT 1 FROM smoking_cessation t WHERE t.patient_id = h.patient_id AND t.closed_at IS NULL) AS tabagismo, EXISTS (SELECT 1 FROM rehab_plans r WHERE r.patient_id = h.patient_id AND r.status = 'ativo') AS reabilitacao
  FROM prehab_plans h JOIN patients p ON p.id = h.patient_id JOIN procedures pr ON pr.id = h.procedure_id
  LEFT JOIN LATERAL (SELECT (a.start_at AT TIME ZONE $1)::date AS dia FROM appointments a WHERE a.patient_id = h.patient_id AND a.procedure_id = h.procedure_id AND a.status IN ('agendado', 'confirmado', 'em_atendimento') AND (a.start_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date ORDER BY a.start_at LIMIT 1) c ON true
  LEFT JOIN LATERAL (SELECT (a.start_at AT TIME ZONE $1)::date AS dia FROM appointments a WHERE a.patient_id = h.patient_id AND a.procedure_id = h.procedure_id AND a.status = 'realizado' AND a.start_at > h.created_at ORDER BY a.start_at LIMIT 1) o ON true
  LEFT JOIN LATERAL (SELECT max(k.seen_on) AS visto, jsonb_agg(to_jsonb(k) ORDER BY k.seen_on DESC, k.created_at DESC) AS contatos FROM prehab_checkins k WHERE k.plan_id = h.id) u ON true
  WHERE h.kind = 'plano'`;
const ABERTO = `h.closed_at IS NULL`;
function view(r: any, ctx: Ctx) {
  const n = (x: any) => (x == null ? null : Number(x)), metas = { exercicio_min: n(r.aerobic_min), forca_vezes: n(r.strength_times), proteina_g: n(r.protein_g), respiracao_vezes: n(r.breathing_times) };
  /** Adesão da semana: média do que foi feito em cada meta do plano, até 100%. Só conta o que foi informado. */
  const adesao = (k: any) => { const p = [metas.exercicio_min && k.aerobic_min != null ? k.aerobic_min / metas.exercicio_min : null, metas.forca_vezes && k.strength_times != null ? k.strength_times / metas.forca_vezes : null, metas.proteina_g && k.protein_days != null ? k.protein_days / 7 : null, metas.respiracao_vezes && k.breathing_days != null ? k.breathing_days / 7 : null].filter((x) => x != null); return p.length ? Math.round((p.reduce((s, x) => s + Math.min(1, x), 0) / p.length) * 100) : null; };
  const contatos = (r.contatos as any[]).map((k) => ({ data: k.seen_on as string, canal: CANAIS[k.channel as keyof typeof CANAIS], exercicio_min: n(k.aerobic_min), forca_vezes: n(k.strength_times), proteina_dias: n(k.protein_days), respiracao_dias: n(k.breathing_days), fumou: k.smoked as boolean | null, peso_kg: n(k.weight_kg), sintomas: (k.symptoms as (keyof typeof SINTOMAS)[]).map((s) => SINTOMAS[s]), conduta: k.action as string | null, nota: k.note as string | null, por: k.recorded_by as string, adesao_pct: adesao(k) }));
  const u = contatos[0] ?? null, p0 = n(r.weight_kg), p1 = contatos.find((k) => k.peso_kg != null)?.peso_kg ?? null, perda = p0 && p1 ? Math.round(((p0 - p1) / p0) * 1000) / 10 : null, avisos: { texto: string; aba: string | null; alerta: boolean }[] = [];
  const aviso = (t: string, aba: string | null = null, alerta = false) => avisos.push({ texto: t, aba, alerta });
  if (!r.closed_at) {
    if (r.operou_em) aviso('A cirurgia já foi feita: encerre o plano', null, true); else if (r.dias < 0) aviso('A data prevista passou e não há cirurgia marcada', null, true);
    else if (r.sem_contato >= REGRAS.CONTATO_DIAS) aviso(`Sem contato há ${r.sem_contato} dias`, null, true);
    if (u?.sintomas.length) aviso(`Teve ${u.sintomas.join(', ').toLowerCase()} na última semana`, null, true);
    if (perda != null && perda >= REGRAS.PERDA_PESO_PCT) aviso(`Perdeu ${String(perda).replace('.', ',')}% do peso desde o início`, 'nutricao', true);
    if (u?.adesao_pct != null && u.adesao_pct < REGRAS.ADESAO_BAIXA) aviso(`Fez ${u.adesao_pct}% do plano na última semana`);
    if (!r.nutricao) aviso('Sem avaliação da nutrição', 'nutricao'); else if (r.nutricao.risco) aviso('Em risco nutricional', 'nutricao');
    if ((r.smoker || u?.fumou) && !r.tabagismo) aviso('Fuma e não está no programa de tabagismo', 'tabagismo');
  }
  return { id: r.id as string, codigo: r.code as string, paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string, telefone: r.phone_whatsapp as string | null, idade: r.nascimento ? idadeHoje(r.nascimento, ctx.timezone) : null }, procedimento: r.procedimento as string, cirurgia_em: r.dia as string, marcada: r.marcada as boolean, dias: r.dias as number, metas, fuma: r.smoker as boolean, cuidados: r.care as string | null, profissional: r.professional as string,
    inicio: { em: r.created_at as Date, caminhada_m: n(r.walk_m), peso_kg: p0, por: r.created_by as string }, peso_perda_pct: perda, ultimo_contato: r.ultimo as string | null, contatos, avisos, alerta: avisos.some((a) => a.alerta), reabilitacao: r.reabilitacao as boolean,
    encerramento: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string, desfecho: DESFECHOS[r.outcome as keyof typeof DESFECHOS], caminhada_m: n(r.final_walk_m), ganho_m: r.final_walk_m != null && r.walk_m != null ? r.final_walk_m - r.walk_m : null, nota: r.closing_note as string | null } : null };
}
export async function painel(db: Db, ctx: Ctx) {
  const { rows: f } = await db.query(`SELECT * FROM (${FILA}) f ORDER BY f.dia LIMIT 300`, [ctx.timezone]), { rows: a } = await db.query(`${SQL} AND ${ABERTO} ORDER BY dia LIMIT 300`, [ctx.timezone]), { rows: e } = await db.query(`${SQL} AND h.closed_at > now() - interval '180 days' ORDER BY h.closed_at DESC LIMIT 300`, [ctx.timezone]);
  const abertos = a.map((r) => view(r, ctx)).sort((x, y) => Number(y.alerta) - Number(x.alerta) || x.dias - y.dias), fim = e.map((r) => view(r, ctx)), op = fim.filter((x) => x.encerramento!.desfecho === DESFECHOS.operou), g = op.map((x) => x.encerramento!.ganho_m).filter((x) => x != null);
  const ad = op.map((x) => { const l = x.contatos.map((c) => c.adesao_pct).filter((v) => v != null); return l.length ? l.reduce((s, v) => s + v, 0) / l.length : null; }).filter((x) => x != null);
  const { rows: procs } = await db.query(`SELECT id, name AS nome FROM procedures WHERE appointment_type = 'cirurgia' AND active ORDER BY name`);
  return { fila: f.map((r: any) => ({ paciente: { id: r.patient_id as string, nome: r.name as string, prontuario: r.medical_record as string, telefone: r.phone_whatsapp as string | null, idade: r.nascimento ? idadeHoje(r.nascimento, ctx.timezone) : null }, procedimento: { id: r.procedure_id as string, nome: r.procedimento as string }, cirurgiao: r.cirurgiao as string | null, dia: r.dia as string, dias: r.dias as number })),
    abertos, encerrados: fim, procedimentos: procs as { id: string; nome: string }[], resumo: { fila: f.length, abertos: abertos.length, alerta: abertos.filter((x) => x.alerta).length },
    indicadores: { operados: op.length, adesao_pct: ad.length ? Math.round(ad.reduce((s, v) => s + v, 0) / ad.length) : null, com_teste: g.length, melhoraram: g.filter((x) => x >= REGRAS.CAMINHADA_M).length }, formulario: { sintomas: SINTOMAS, canais: CANAIS, desfechos: DESFECHOS }, regras: REGRAS };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} AND h.id = $2`, [ctx.timezone, id]);
  if (!r) throw notFound('Plano de preparo');
  return view(r, ctx);
}
/** Confere o pedido e devolve o paciente, que vem da fila (id) ou da busca (prontuário). */
async function conferirEntrada(db: Db, ctx: Ctx, b: { paciente_id?: string; prontuario?: string; procedimento_id: string; data_cirurgia: string }): Promise<string> {
  const { rows: [p] } = await db.query(`SELECT p.id, ${VIVO('p.id')} AS vivo FROM patients p WHERE p.id = $1 OR ($1::uuid IS NULL AND upper(p.medical_record) = upper($2))`, [b.paciente_id ?? null, b.prontuario ?? null]);
  if (!p) throw notFound('Paciente'); await db.query(`SELECT pg_advisory_xact_lock(hashtext('prehab:' || $1::text))`, [p.id]); if (!p.vivo) throw new AppError(422, 'PACIENTE_FALECIDO', 'O paciente tem óbito registrado');
  if (!(await db.query(`SELECT 1 FROM procedures WHERE id = $1 AND appointment_type = 'cirurgia'`, [b.procedimento_id])).rowCount) throw new AppError(422, 'PROCEDIMENTO_INVALIDO', 'Escolha uma cirurgia');
  const hoje = hojeEm(ctx.timezone); if (b.data_cirurgia <= hoje || Date.parse(b.data_cirurgia) - Date.parse(hoje) > 365 * 864e5) throw new AppError(422, 'DATA_INVALIDA', 'A cirurgia fica entre amanhã e um ano');
  if ((await db.query(`SELECT 1 FROM prehab_plans WHERE patient_id = $1 AND kind = 'plano' AND closed_at IS NULL`, [p.id])).rowCount) throw new AppError(409, 'PLANO_ABERTO', 'O paciente já tem um plano aberto');
  return p.id as string;
}
async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeEm(ctx.timezone).slice(0, 4), { rows: [c] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `prehab_${ano}`]);
  return `PH-${ano}-${String(c.value).padStart(6, '0')}`;
}
export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const pac = await conferirEntrada(db, ctx, b);
  const { rows: [r] } = await db.query(`INSERT INTO prehab_plans (tenant_id, code, patient_id, procedure_id, expected_on, kind, walk_m, weight_kg, smoker, aerobic_min, strength_times, protein_g, breathing_times, care, professional, created_by) VALUES ($1,$2,$3,$4,$5,'plano',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, await codigo(db, ctx), pac, b.procedimento_id, b.data_cirurgia, b.caminhada_m ?? null, b.peso_kg ?? null, b.fuma, b.exercicio_min ?? null, b.forca_vezes ?? null, b.proteina_g ?? null, b.respiracao_vezes ?? null, b.cuidados ?? null, b.profissional, ator(ctx)]);
  await audit(db, ctx, { entity: 'prehab_plan', entityId: r.id, action: 'abertura', diff: { paciente: pac, procedimento: b.procedimento_id, data: b.data_cirurgia } });
  return ver(db, ctx, r.id);
}
export async function dispensar(db: Db, ctx: Ctx, b: z.infer<typeof dispensarSchema>) {
  const pac = await conferirEntrada(db, ctx, b);
  const { rows: [r] } = await db.query(`INSERT INTO prehab_plans (tenant_id, code, patient_id, procedure_id, expected_on, kind, reason, created_by) VALUES ($1,$2,$3,$4,$5,'dispensado',$6,$7) RETURNING id`, [ctx.tenantId, await codigo(db, ctx), pac, b.procedimento_id, b.data_cirurgia, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'prehab_plan', entityId: r.id, action: 'dispensa', reason: b.motivo, diff: { paciente: pac } });
  return { id: r.id as string };
}
async function aberto(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, closed_at, created_at FROM prehab_plans WHERE id = $1 AND kind = 'plano' FOR UPDATE`, [id]);
  if (!p) throw notFound('Plano de preparo'); if (p.closed_at) throw new AppError(409, 'PLANO_ENCERRADO', 'Este plano já foi encerrado');
  return p as { id: string; created_at: Date };
}
export async function contato(db: Db, ctx: Ctx, id: string, b: z.infer<typeof contatoSchema>) {
  const p = await aberto(db, id), hoje = hojeEm(ctx.timezone), quando = b.data ?? hoje;
  if (quando > hoje || quando < hojeEm(ctx.timezone, new Date(p.created_at))) throw new AppError(422, 'DATA_INVALIDA', 'O contato fica entre o início do plano e hoje');
  const { rows: [r] } = await db.query(`INSERT INTO prehab_checkins (tenant_id, plan_id, seen_on, channel, aerobic_min, strength_times, protein_days, breathing_days, smoked, weight_kg, symptoms, action, note, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, id, quando, b.canal, b.exercicio_min ?? null, b.forca_vezes ?? null, b.proteina_dias ?? null, b.respiracao_dias ?? null, b.fumou ?? null, b.peso_kg ?? null, b.sintomas, b.conduta ?? null, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'prehab_checkin', entityId: r.id, action: 'contato', diff: { plano: id, sintomas: b.sintomas } });
  return ver(db, ctx, id);
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  await aberto(db, id);
  await db.query(`UPDATE prehab_plans SET outcome = $2, final_walk_m = $3, closing_note = $4, closed_by = $5, closed_at = now() WHERE id = $1`, [id, b.desfecho, b.caminhada_m ?? null, b.nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'prehab_plan', entityId: id, action: 'encerramento', newStatus: b.desfecho });
  return ver(db, ctx, id);
}
/** No prontuário: o plano aberto ou o último encerrado. */
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [r] } = await db.query(`${SQL} AND upper(p.medical_record) = upper($2) ORDER BY h.closed_at DESC NULLS FIRST LIMIT 1`, [ctx.timezone, q.prontuario]);
  return { plano: r ? view(r, ctx) : null };
}
/** Meu dia: cirurgias grandes sem plano e planos sem contato na semana, com a cirurgia já feita ou com a data vencida. */
export const MEU_DIA_SQL = `SELECT ((SELECT count(*) FROM (${FILA}) f) + count(*))::int AS n, count(*)::int AS extra FROM (${SQL} AND ${ABERTO}) z WHERE z.operou_em IS NOT NULL OR z.dias < 0 OR z.sem_contato >= ${REGRAS.CONTATO_DIAS}`;
