/**
 * Plano de cuidados de sobrevivência (ADR-120).
 *  - Emitido pelo médico ao fim do tratamento: diagnóstico e data, estadiamento, tratamentos (tipo, descrição, início
 *    e fim), agentes de risco, fim do tratamento, seguimento programado e recomendações.
 *  - Efeitos tardios a vigiar sugeridos pelos agentes (antraciclina, trastuzumabe, platina, taxano, bleomicina,
 *    alquilante, inibidor de aromatase, tamoxifeno, imunoterapia, radioterapia torácica, pélvica e de cabeça e pescoço),
 *    mais os de todo sobrevivente (recidiva, fadiga, saúde emocional). O médico pode acrescentar outros.
 *  - Seguimento: item, a cada quantos meses, até quantos anos do fim do tratamento; a agenda mostra as próximas datas.
 *  - O plano emitido não muda; um novo substitui o vigente. O paciente vê o vigente pelo portal.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const k = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const dia = /^\d{4}-\d{2}-\d{2}$/;
const somaMeses = (d: string, m: number) => {
  const [a, mm, dd] = d.split('-').map(Number);
  const x = new Date(Date.UTC(a, mm - 1 + m, 1));
  const ult = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), Math.min(dd, ult))).toISOString().slice(0, 10);
};

export const TIPOS = { cirurgia: 'Cirurgia', quimioterapia: 'Quimioterapia', radioterapia: 'Radioterapia', hormonioterapia: 'Hormonioterapia',
  imunoterapia: 'Imunoterapia', terapia_alvo: 'Terapia-alvo', transplante: 'Transplante de medula' } as const;

/** agente → efeitos tardios (nome e o acompanhamento sugerido) */
export const AGENTES = {
  antraciclina: { nome: 'Antraciclina (doxorrubicina, epirrubicina)', efeitos: [['cardiotoxicidade', 'Cardiotoxicidade', 'Ecocardiograma conforme a dose acumulada; controlar pressão e colesterol']] },
  trastuzumabe: { nome: 'Trastuzumabe', efeitos: [['cardiotoxicidade', 'Cardiotoxicidade', 'Ecocardiograma conforme a dose acumulada; controlar pressão e colesterol']] },
  platina: { nome: 'Platina (cisplatina, carboplatina, oxaliplatina)', efeitos: [['neuropatia', 'Neuropatia periférica', 'Perguntar sobre formigamento a cada consulta'],
    ['ototoxicidade', 'Perda auditiva', 'Audiometria se houver queixa'], ['nefrotoxicidade', 'Função renal', 'Creatinina anual']] },
  taxano: { nome: 'Taxano (paclitaxel, docetaxel)', efeitos: [['neuropatia', 'Neuropatia periférica', 'Perguntar sobre formigamento a cada consulta']] },
  bleomicina: { nome: 'Bleomicina', efeitos: [['pulmao', 'Toxicidade pulmonar', 'Espirometria se houver falta de ar; avisar o anestesista antes de cirurgias']] },
  alquilante: { nome: 'Alquilante (ciclofosfamida, ifosfamida)', efeitos: [['segunda_neoplasia', 'Segunda neoplasia (leucemia)', 'Hemograma anual'],
    ['fertilidade', 'Fertilidade e menopausa precoce', 'Conversar sobre fertilidade e sintomas de menopausa']] },
  inibidor_aromatase: { nome: 'Inibidor de aromatase', efeitos: [['osso', 'Perda óssea', 'Densitometria a cada 2 anos; cálcio e vitamina D']] },
  tamoxifeno: { nome: 'Tamoxifeno', efeitos: [['endometrio', 'Risco endometrial e de trombose', 'Avaliação ginecológica anual; investigar sangramento vaginal']] },
  imunoterapia: { nome: 'Imunoterapia (anti-PD-1, anti-CTLA-4)', efeitos: [['endocrino', 'Alterações hormonais (tireoide, adrenal)', 'TSH a cada 6 meses no primeiro ano']] },
  rt_toracica: { nome: 'Radioterapia torácica', efeitos: [['cardiotoxicidade', 'Cardiotoxicidade', 'Ecocardiograma conforme a dose acumulada; controlar pressão e colesterol'],
    ['pulmao', 'Fibrose pulmonar', 'Avaliar falta de ar']] },
  rt_pelvica: { nome: 'Radioterapia pélvica', efeitos: [['pelve', 'Alterações intestinais, urinárias e sexuais', 'Perguntar a cada consulta; encaminhar se houver queixa']] },
  rt_cabeca_pescoco: { nome: 'Radioterapia de cabeça e pescoço', efeitos: [['tireoide', 'Hipotireoidismo', 'TSH anual'], ['boca', 'Boca seca e cáries', 'Dentista a cada 6 meses']] },
} as const;
type Agente = keyof typeof AGENTES;
export const EFEITOS_GERAIS = [['recidiva', 'Sinais de volta da doença', 'Consultas e exames do seguimento'], ['fadiga', 'Cansaço', 'Atividade física orientada'],
  ['emocional', 'Saúde emocional', 'Termômetro de distress; apoio psicológico se precisar']] as const;

export function efeitosTardios(agentes: Agente[]) {
  const m = new Map<string, { codigo: string; nome: string; acompanhamento: string; causas: string[] }>();
  for (const a of agentes) for (const [codigo, nome, acomp] of AGENTES[a].efeitos) {
    const x = m.get(codigo) ?? { codigo, nome, acompanhamento: acomp, causas: [] };
    x.causas.push(AGENTES[a].nome); m.set(codigo, x);
  }
  for (const [codigo, nome, acomp] of EFEITOS_GERAIS) if (!m.has(codigo)) m.set(codigo, { codigo, nome, acompanhamento: acomp, causas: [] });
  return [...m.values()];
}

const tratamento = z.object({ tipo: z.enum(k(TIPOS)), descricao: z.string().trim().min(3).max(200), inicio: z.string().regex(dia), fim: z.string().regex(dia).optional() }).strict();
const seguimento = z.object({ item: z.string().trim().min(3).max(120), intervalo_meses: z.number().int().min(1).max(60), ate_anos: z.number().int().min(1).max(30) }).strict();
const efeitoExtra = z.object({ nome: z.string().trim().min(3).max(120), acompanhamento: z.string().trim().min(3).max(300) }).strict();
export const planoSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  medico_id: z.string().uuid(),
  diagnostico: z.string().trim().min(3).max(200),
  diagnosticado_em: z.string().regex(dia),
  estadiamento: z.string().trim().min(1).max(40).optional(),
  tratamentos: z.array(tratamento).min(1).max(12),
  agentes: z.array(z.enum(k(AGENTES))).max(12).default([]),
  fim_tratamento: z.string().regex(dia),
  seguimento: z.array(seguimento).min(1).max(20),
  efeitos_extras: z.array(efeitoExtra).max(10).default([]),
  recomendacoes: z.string().trim().min(3).max(3000).optional(),
}).strict();
export const efeitosSchema = z.object({ agentes: z.string().max(400).default('') });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

/** As próximas datas do seguimento (a partir de hoje), até `n`. */
export function agenda(fim: string, itens: z.infer<typeof seguimento>[], hoje: string, n = 6) {
  const out: { item: string; data: string }[] = [];
  for (const it of itens) {
    for (let m = it.intervalo_meses; m <= it.ate_anos * 12; m += it.intervalo_meses) {
      const d = somaMeses(fim, m);
      if (d >= hoje) { out.push({ item: it.item, data: d }); break; }
    }
  }
  return out.sort((a, b) => a.data.localeCompare(b.data)).slice(0, n);
}

const P_SQL = `SELECT s.*, p.name AS paciente, p.medical_record, m.name AS medico FROM survivorship_plans s
  JOIN patients p ON p.id = s.patient_id JOIN professionals m ON m.id = s.physician_id`;

export function view(s: any, hoje: string) {
  const seg = s.follow_up as z.infer<typeof seguimento>[];
  return {
    id: s.id as string, codigo: s.code as string, situacao: s.status as 'vigente' | 'substituido', substituido_por: s.replaced_by as string | null,
    paciente: { id: s.patient_id as string, nome: s.paciente as string, prontuario: s.medical_record as string }, medico: s.medico as string,
    diagnostico: s.diagnosis as string, diagnosticado_em: s.diagnosed_on as string, estadiamento: s.stage as string | null,
    tratamentos: (s.treatments as z.infer<typeof tratamento>[]).map((t) => ({ ...t, tipo_nome: TIPOS[t.tipo] })),
    agentes: (s.agents as Agente[]).map((a) => ({ codigo: a, nome: AGENTES[a].nome })), fim_tratamento: s.treatment_end_on as string,
    efeitos_tardios: s.late_effects as { codigo: string | null; nome: string; acompanhamento: string; causas: string[] }[],
    seguimento: seg, proximos: s.status === 'vigente' ? agenda(s.treatment_end_on, seg, hoje) : [],
    recomendacoes: s.recommendations as string | null, emitido: { em: s.issued_at as Date, por: s.issued_by as string },
  };
}

export async function listar(db: Db, ctx: Ctx) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(`${P_SQL} WHERE s.status = 'vigente' ORDER BY s.issued_at DESC LIMIT 300`);
  const planos = rows.map((s: any) => view(s, hoje));
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS emitidos, count(*) FILTER (WHERE (issued_at AT TIME ZONE $1)::date - treatment_end_on <= 90)::int AS em_90,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY (issued_at AT TIME ZONE $1)::date - treatment_end_on) AS mediana
       FROM survivorship_plans WHERE issued_at > now() - interval '12 months'`, [ctx.timezone]);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return { planos, indicadores: { emitidos_12m: i.emitidos as number, ate_90_dias_pct: pct(i.em_90, i.emitidos), mediana_dias: i.mediana === null ? null : Number(i.mediana) } };
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [s] } = await db.query(`${P_SQL} WHERE s.id = $1`, [id]);
  if (!s) throw notFound('Plano de sobrevivência');
  return view(s, hojeDe(ctx));
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${P_SQL} WHERE s.patient_id = $1 ORDER BY s.issued_at DESC`, [p.id]);
  const hoje = hojeDe(ctx);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, planos: rows.map((s: any) => view(s, hoje)) };
}

/** Coluna do portal (junto com o distress numa consulta só): $1 = paciente. */
export const PORTAL_SQL = `(SELECT row_to_json(x) FROM (SELECT id, code, diagnosis, treatment_end_on, follow_up, issued_at FROM survivorship_plans
            WHERE patient_id = $1 AND status = 'vigente') x) AS sobrevivencia`;
export function portalDe(x: { sobrevivencia: any }, hoje: string) {
  const s = x.sobrevivencia;
  if (!s) return null;
  return { id: s.id as string, codigo: s.code as string, emitido_em: s.issued_at as string, diagnostico: s.diagnosis as string,
    proximo: agenda(s.treatment_end_on, s.follow_up, hoje)[0] ?? null };
}

/** Resumo para o prontuário e o portal: o plano vigente e o próximo item do seguimento. */
export async function vigenteDoPaciente(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [s] } = await db.query(`${P_SQL} WHERE s.patient_id = $1 AND s.status = 'vigente'`, [patientId]);
  if (!s) return null;
  const v = view(s, hojeDe(ctx));
  return { id: v.id, codigo: v.codigo, emitido_em: v.emitido.em, diagnostico: v.diagnostico, proximo: v.proximos[0] ?? null };
}

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `sobrevivencia_${ano}`]);
  return `SOB-${ano}-${String(c.value).padStart(6, '0')}`;
}

export async function emitir(db: Db, ctx: Ctx, b: z.infer<typeof planoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.medico_id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', 'O plano é emitido por um médico ativo');
  const hoje = hojeDe(ctx);
  if (b.fim_tratamento > hoje) throw new AppError(422, 'TRATAMENTO_EM_CURSO', 'O plano é emitido depois do fim do tratamento');
  if (b.diagnosticado_em > b.fim_tratamento) throw new AppError(422, 'DATAS_INVALIDAS', 'O diagnóstico vem antes do fim do tratamento');
  for (const t of b.tratamentos) {
    if (t.inicio < b.diagnosticado_em || t.inicio > b.fim_tratamento || (t.fim && (t.fim < t.inicio || t.fim > b.fim_tratamento))) {
      throw new AppError(422, 'DATAS_INVALIDAS', `${TIPOS[t.tipo]}: as datas ficam entre o diagnóstico e o fim do tratamento`);
    }
  }
  const efeitos = [...efeitosTardios([...new Set(b.agentes)]), ...b.efeitos_extras.map((e) => ({ codigo: null, nome: e.nome, acompanhamento: e.acompanhamento, causas: [] as string[] }))];
  const { rows: [atual] } = await db.query(`SELECT id, code FROM survivorship_plans WHERE patient_id = $1 AND status = 'vigente' FOR UPDATE`, [p.id]);
  const code = await codigo(db, ctx);
  if (atual) await db.query(`UPDATE survivorship_plans SET status = 'substituido', replaced_by = $2 WHERE id = $1`, [atual.id, code]);
  const { rows: [s] } = await db.query(
    `INSERT INTO survivorship_plans (tenant_id, code, patient_id, physician_id, diagnosis, diagnosed_on, stage, treatments, agents, treatment_end_on, late_effects, follow_up, recommendations, issued_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.tenantId, code, p.id, b.medico_id, b.diagnostico, b.diagnosticado_em, b.estadiamento ?? null, JSON.stringify(b.tratamentos), [...new Set(b.agentes)],
     b.fim_tratamento, JSON.stringify(efeitos), JSON.stringify(b.seguimento), b.recomendacoes ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'survivorship_plan', entityId: s.id, action: 'emissao', newStatus: 'vigente',
    diff: { codigo: code, substitui: atual?.code ?? null, efeitos: efeitos.length, seguimento: b.seguimento.length } });
  return { ...(await ver(db, ctx, s.id)), substituiu: atual?.code ?? null };
}
