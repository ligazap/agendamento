/**
 * Triagem geriátrica G8 antes da quimioterapia (ADR-132).
 *  - Para pacientes com 70 anos ou mais. Itens A a G respondidos pelo profissional; H (idade) pela data de nascimento.
 *  - Total de 0 a 17; G8 ≤ 14 indica a avaliação geriátrica ampla (AGA). O encaminhamento e o resultado (conclusão e
 *    resumo) são registrados uma vez cada.
 *  - Na prescrição de QT: 70 anos ou mais sem G8 nos últimos 180 dias; G8 alterado sem AGA; conclusão da AGA.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const br = (d: string) => d.split('-').reverse().join('/');
const num = (v: number) => String(v).replace('.', ',');
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Itens do G8 com as respostas e os pontos. */
export const ITENS = {
  a: { nome: 'Ingestão alimentar nos últimos 3 meses', opcoes: [[0, 'Redução grave'], [1, 'Redução moderada'], [2, 'Sem redução']] },
  b: { nome: 'Perda de peso nos últimos 3 meses', opcoes: [[0, 'Mais de 3 kg'], [1, 'Não sabe'], [2, 'Entre 1 e 3 kg'], [3, 'Sem perda']] },
  c: { nome: 'Mobilidade', opcoes: [[0, 'Leito ou cadeira'], [1, 'Sai do leito, mas não de casa'], [2, 'Sai de casa']] },
  d: { nome: 'Problemas neuropsicológicos', opcoes: [[0, 'Demência ou depressão grave'], [1, 'Demência ou depressão leve'], [2, 'Sem problemas']] },
  e: { nome: 'IMC (kg/m²)', opcoes: [[0, 'Menor que 19'], [1, '19 a menos de 21'], [2, '21 a menos de 23'], [3, '23 ou mais']] },
  f: { nome: 'Mais de 3 medicamentos por dia', opcoes: [[0, 'Sim'], [1, 'Não']] },
  g: { nome: 'Saúde comparada a outras pessoas da mesma idade', opcoes: [[0, 'Pior'], [0.5, 'Não sabe'], [1, 'Igual'], [2, 'Melhor']] },
} as const;
export const CONCLUSOES = { tratamento_padrao: 'Tratamento padrão', tratamento_ajustado: 'Tratamento ajustado', paliativo_exclusivo: 'Cuidado paliativo exclusivo' } as const;
const pontosDe = (item: keyof typeof ITENS) => ITENS[item].opcoes.map((o) => o[0] as number);
const resposta = (item: keyof typeof ITENS) => z.number().refine((v) => pontosDe(item).includes(v), { message: `Resposta inválida no item ${item.toUpperCase()}` });

export const triagemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  profissional_id: z.string().uuid(),
  data: data,
  respostas: z.object({ a: resposta('a'), b: resposta('b'), c: resposta('c'), d: resposta('d'), e: resposta('e'), f: resposta('f'), g: resposta('g') }).strict(),
  observacao: z.string().trim().max(1000).optional(),
}).strict();
export const encaminharSchema = z.object({ destino: z.string().trim().min(3).max(200) }).strict();
export const agaSchema = z.object({
  data: data,
  conclusao: z.enum(Object.keys(CONCLUSOES) as [keyof typeof CONCLUSOES]),
  resumo: z.string().trim().min(5).max(2000),
}).strict();
export const motivoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

export const pontosIdade = (idade: number) => (idade > 85 ? 0 : idade >= 80 ? 1 : 2);
const idadeEm = (nasc: string, dia: string) => {
  const [a, m, d] = nasc.split('-').map(Number), [ha, hm, hd] = dia.split('-').map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
};

async function codigo(db: Db, ctx: Ctx) {
  const ano = hojeDe(ctx).slice(0, 4);
  const { rows: [c] } = await db.query(
    `INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `g8_${ano}`]);
  return `G8A-${ano}-${String(c.value).padStart(6, '0')}`;
}

const view = (a: any) => {
  const total = Number(a.score), alterado = a.abnormal as boolean;
  const alertas: string[] = [];
  if (!a.invalidated_at && alterado && !a.cga_recorded_at) alertas.push(a.cga_referred_at ? 'AGA encaminhada: aguardando o resultado' : `G8 = ${num(total)}: encaminhar à avaliação geriátrica ampla`);
  return {
    id: a.id as string, codigo: a.code as string, paciente: { id: a.patient_id as string, nome: a.paciente as string, prontuario: a.medical_record as string },
    profissional: a.profissional as string, data: a.assessed_on as string, idade: a.age as number,
    respostas: Object.entries(ITENS).map(([k, it]): { item: string; nome: string; pontos: number; resposta: string } => ({ item: k.toUpperCase(), nome: it.nome, pontos: a.answers[k] as number,
      resposta: String(it.opcoes.find((o) => o[0] === a.answers[k])?.[1] ?? '') }))
      .concat([{ item: 'H', nome: 'Idade', pontos: a.answers.h as number, resposta: `${a.age} anos` }]),
    total, alterado, observacao: a.notes as string | null, registrada: { em: a.recorded_at as Date, por: a.recorded_by as string },
    encaminhamento: a.cga_referred_at ? { em: a.cga_referred_at as Date, por: a.cga_referred_by as string, destino: a.cga_referred_to as string } : null,
    aga: a.cga_recorded_at ? { data: a.cga_done_on as string, conclusao: a.cga_conclusion as string, conclusao_nome: CONCLUSOES[a.cga_conclusion as keyof typeof CONCLUSOES],
      resumo: a.cga_summary as string, em: a.cga_recorded_at as Date, por: a.cga_recorded_by as string } : null,
    alertas,
    invalidacao: a.invalidated_at ? { em: a.invalidated_at as Date, por: a.invalidated_by as string, motivo: a.invalidate_reason as string } : null,
  };
};
const SQL = `SELECT g.*, p.name AS paciente, p.medical_record, pr.name AS profissional
  FROM g8_assessments g JOIN patients p ON p.id = g.patient_id JOIN professionals pr ON pr.id = g.professional_id`;

export async function ver(db: Db, id: string) {
  const { rows: [a] } = await db.query(`${SQL} WHERE g.id = $1`, [id]);
  if (!a) throw notFound('Triagem G8');
  return view(a);
}

export async function triar(db: Db, ctx: Ctx, b: z.infer<typeof triagemSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  if (!p.birth_date) throw new AppError(422, 'IDADE_OBRIGATORIA', 'Paciente sem data de nascimento no cadastro');
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_INVALIDA', 'A data da triagem não pode ser futura');
  const idade = idadeEm(p.birth_date, b.data);
  if (idade < 70) throw new AppError(422, 'IDADE_INVALIDA', `O G8 é para pacientes com 70 anos ou mais (${idade} anos)`);
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || !['medico', 'enfermeiro'].includes(pr.kind)) throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A triagem é feita por médico ou enfermeiro ativo');
  const respostas = { ...b.respostas, h: pontosIdade(idade) };
  const total = Math.round(Object.values(respostas).reduce((s, v) => s + v, 0) * 10) / 10;
  const cod = await codigo(db, ctx);
  const { rows: [r] } = await db.query(
    `INSERT INTO g8_assessments (tenant_id, code, patient_id, professional_id, assessed_on, age, answers, score, abnormal, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, cod, p.id, b.profissional_id, b.data, idade, JSON.stringify(respostas), total, total <= 14, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'g8_assessment', entityId: r.id, action: 'triagem', newStatus: total <= 14 ? 'alterado' : 'normal', diff: { codigo: cod, total, idade } });
  return ver(db, r.id);
}

async function travar(db: Db, id: string) {
  const { rows: [a] } = await db.query(`SELECT abnormal, cga_referred_at, cga_recorded_at, invalidated_at FROM g8_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Triagem G8');
  if (a.invalidated_at) throw new AppError(409, 'INVALIDADA', 'A triagem foi invalidada');
  if (!a.abnormal) throw new AppError(422, 'G8_NORMAL', 'G8 acima de 14: a avaliação geriátrica ampla não é indicada pela triagem');
  if (a.cga_recorded_at) throw new AppError(409, 'AGA_REGISTRADA', 'O resultado da avaliação geriátrica já foi registrado');
  return a;
}

export async function encaminhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminharSchema>) {
  const a = await travar(db, id);
  if (a.cga_referred_at) throw new AppError(409, 'JA_ENCAMINHADA', 'A triagem já foi encaminhada à avaliação geriátrica');
  await db.query(`UPDATE g8_assessments SET cga_referred_at = now(), cga_referred_by = $2, cga_referred_to = $3 WHERE id = $1`, [id, ator(ctx), b.destino]);
  await audit(db, ctx, { entity: 'g8_assessment', entityId: id, action: 'encaminhamento_aga', diff: { destino: b.destino } });
  return ver(db, id);
}

export async function registrarAga(db: Db, ctx: Ctx, id: string, b: z.infer<typeof agaSchema>) {
  await travar(db, id);
  const { rows: [g] } = await db.query(`SELECT assessed_on FROM g8_assessments WHERE id = $1`, [id]);
  if (b.data > hojeDe(ctx) || b.data < g.assessed_on) throw new AppError(422, 'DATA_INVALIDA', `A AGA é entre a triagem (${br(g.assessed_on)}) e hoje`);
  await db.query(`UPDATE g8_assessments SET cga_done_on = $2, cga_conclusion = $3, cga_summary = $4, cga_recorded_by = $5, cga_recorded_at = now() WHERE id = $1`,
    [id, b.data, b.conclusao, b.resumo, ator(ctx)]);
  await audit(db, ctx, { entity: 'g8_assessment', entityId: id, action: 'resultado_aga', newStatus: b.conclusao });
  return ver(db, id);
}

export async function invalidar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof motivoSchema>) {
  const { rows: [a] } = await db.query(`SELECT invalidated_at FROM g8_assessments WHERE id = $1 FOR UPDATE`, [id]);
  if (!a) throw notFound('Triagem G8');
  if (a.invalidated_at) throw new AppError(409, 'JA_INVALIDADA', 'A triagem já foi invalidada');
  await db.query(`UPDATE g8_assessments SET invalidated_at = now(), invalidated_by = $2, invalidate_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'g8_assessment', entityId: id, action: 'invalidacao', reason: b.motivo });
  return ver(db, id);
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`${SQL} WHERE g.patient_id = $1 ORDER BY g.assessed_on DESC, g.recorded_at DESC`, [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, triagens: rows.map(view) };
}

/** Painel: a triagem válida mais recente de cada paciente (180 dias), com as pendências primeiro. */
export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT DISTINCT ON (g.patient_id) g.*, p.name AS paciente, p.medical_record, pr.name AS profissional
       FROM g8_assessments g JOIN patients p ON p.id = g.patient_id JOIN professionals pr ON pr.id = g.professional_id
      WHERE g.invalidated_at IS NULL AND g.assessed_on > ${HOJE_SQL} - 180 ORDER BY g.patient_id, g.assessed_on DESC, g.recorded_at DESC) x
      ORDER BY (x.abnormal AND x.cga_recorded_at IS NULL) DESC, x.assessed_on DESC LIMIT 300`);
  const lista = rows.map(view);
  return {
    contagem: { triados: lista.length, alterados: lista.filter((a) => a.alterado).length, aga_pendente: lista.filter((a) => a.alertas.length).length,
      aga_feita: lista.filter((a) => a.aga).length },
    triagens: lista,
  };
}

/** Alertas para a prescrição de QT (uma consulta). */
export async function alertasPrescricao(db: Db, patientId: string, idade: number) {
  if (idade < 70) return [];
  const { rows: [g] } = await db.query(
    `SELECT code, score, abnormal, assessed_on, cga_referred_at, cga_conclusion, cga_done_on FROM g8_assessments
      WHERE patient_id = $1 AND invalidated_at IS NULL AND assessed_on > ${HOJE_SQL} - 180 ORDER BY assessed_on DESC, recorded_at DESC LIMIT 1`, [patientId]);
  if (!g) return [`Paciente de ${idade} anos sem triagem geriátrica G8 nos últimos 180 dias`];
  if (!g.abnormal) return [];
  if (!g.cga_conclusion) return [`G8 = ${num(Number(g.score))} (${g.code}, ${br(g.assessed_on)}): avaliação geriátrica ampla ${g.cga_referred_at ? 'encaminhada, sem resultado' : 'pendente'}`];
  return [`AGA de ${br(g.cga_done_on)} (${g.code}): ${CONCLUSOES[g.cga_conclusion as keyof typeof CONCLUSOES]}`];
}
