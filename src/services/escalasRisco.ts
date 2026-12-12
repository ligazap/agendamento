/**
 * Escalas de risco (ADR-112): queda pela escala de Morse e lesão por pressão pela escala de Braden.
 *  - A enfermagem avalia (enfermeiro ativo) na admissão e em cada cenário (internação, central de infusão, pronto
 *    atendimento, ambulatório, home care). O sistema soma os itens e classifica o risco; risco acima de baixo pede o plano
 *    de prevenção (ao menos uma medida da lista).
 *      Morse: 0 a 24 baixo, 25 a 44 moderado, 45 ou mais alto.
 *      Braden: 19 a 23 sem risco, 15 a 18 baixo, 13 a 14 moderado, 10 a 12 alto, 9 ou menos muito alto.
 *  - Na internação, a primeira avaliação abre o acompanhamento, que vigia as duas escalas até a alta: reavaliar em 24 h
 *    com risco alto ou muito alto, em 48 h nos demais; a escala que nunca foi feita fica pendente.
 *  - O prontuário mostra o alerta do último risco e a linha do tempo, as avaliações. A avaliação não muda.
 *  - Indicadores de 30 dias, cruzando com as quedas e lesões por pressão notificadas na Segurança do paciente.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const k = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const PRAZO_HORAS = { alto: 24, demais: 48 } as const;
export const CENARIOS = { internacao: 'Internação', central_infusao: 'Central de infusão', pronto_atendimento: 'Pronto atendimento', ambulatorio: 'Ambulatório', home_care: 'Home care' } as const;
export const RISCOS = { sem_risco: 'sem risco', baixo: 'baixo', moderado: 'moderado', alto: 'alto', muito_alto: 'muito alto' } as const;
export const PREVENCAO = {
  morse: { sinalizacao: 'Pulseira e placa de risco de queda', grades: 'Grades elevadas', cama_baixa: 'Cama baixa e travada', campainha: 'Campainha ao alcance',
    acompanhante: 'Acompanhante orientado', auxilio: 'Auxílio para sair do leito e deambular', calcado: 'Calçado antiderrapante', iluminacao: 'Iluminação noturna',
    banheiro: 'Ida ao banheiro programada', revisao_medicamentos: 'Revisão de remédios que dão sonolência ou hipotensão' },
  braden: { decubito: 'Mudança de decúbito a cada 2 h', colchao: 'Colchão pneumático ou de espuma', proeminencias: 'Proteção das proeminências ósseas',
    calcanhares: 'Calcanhares elevados', hidratacao: 'Hidratação da pele', umidade: 'Manejo da umidade (fralda, incontinência)', cabeceira: 'Cabeceira até 30°',
    nutricao: 'Avaliação nutricional' },
} as const;
type Escala = keyof typeof PREVENCAO;

const sn = z.boolean();
export const morseItens = z.object({
  historia_queda: sn, diagnostico_secundario: sn,
  auxilio: z.enum(['nenhum', 'muleta_bengala_andador', 'mobiliario']),
  terapia_ev: sn,
  marcha: z.enum(['normal', 'fraca', 'comprometida']),
  estado_mental: z.enum(['orientado', 'esquece_limitacoes']),
}).strict();
const nota = (max: number) => z.number().int().min(1).max(max);
export const bradenItens = z.object({
  percepcao: nota(4), umidade: nota(4), atividade: nota(4), mobilidade: nota(4), nutricao: nota(4), friccao: nota(3),
}).strict();

export function morse(i: z.infer<typeof morseItens>) {
  const score = (i.historia_queda ? 25 : 0) + (i.diagnostico_secundario ? 15 : 0) + { nenhum: 0, muleta_bengala_andador: 15, mobiliario: 30 }[i.auxilio]
    + (i.terapia_ev ? 20 : 0) + { normal: 0, fraca: 10, comprometida: 20 }[i.marcha] + (i.estado_mental === 'esquece_limitacoes' ? 15 : 0);
  return { score, risco: (score >= 45 ? 'alto' : score >= 25 ? 'moderado' : 'baixo') as keyof typeof RISCOS };
}
export function braden(i: z.infer<typeof bradenItens>) {
  const score = i.percepcao + i.umidade + i.atividade + i.mobilidade + i.nutricao + i.friccao;
  const risco = score >= 19 ? 'sem_risco' : score >= 15 ? 'baixo' : score >= 13 ? 'moderado' : score >= 10 ? 'alto' : 'muito_alto';
  return { score, risco: risco as keyof typeof RISCOS };
}
const temRisco = (r: string) => !['sem_risco', 'baixo'].includes(r);
const prazoDe = (r: string) => (['alto', 'muito_alto'].includes(r) ? PRAZO_HORAS.alto : PRAZO_HORAS.demais);

const base = {
  prontuario: z.string().trim().min(1).max(40),
  cenario: z.enum(k(CENARIOS)),
  profissional_id: z.string().uuid(),
  setor: z.string().trim().min(2).max(60).optional(),
  observacao: z.string().trim().min(3).max(1000).optional(),
};
export const avaliarSchema = z.discriminatedUnion('escala', [
  z.object({ ...base, escala: z.literal('morse'), itens: morseItens, prevencao: z.array(z.enum(k(PREVENCAO.morse))).max(10).default([]) }).strict(),
  z.object({ ...base, escala: z.literal('braden'), itens: bradenItens, prevencao: z.array(z.enum(k(PREVENCAO.braden))).max(8).default([]) }).strict(),
]);
export const encerrarSchema = z.object({ motivo: z.enum(['alta', 'obito', 'transferencia', 'outro']), nota: z.string().trim().min(3).max(500).optional() }).strict();
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });

// ---------------------------------------------------------------- consultar

const A_SQL = `SELECT a.*, pr.name AS profissional FROM risk_assessments a JOIN professionals pr ON pr.id = a.professional_id`;
function aView(a: any) {
  return {
    id: a.id as string, escala: a.scale as Escala, cenario: a.setting as keyof typeof CENARIOS, itens: a.items as Record<string, unknown>,
    pontos: a.score as number, risco: a.risk as keyof typeof RISCOS, prevencao: a.interventions as string[],
    profissional: a.profissional as string, observacao: a.notes as string | null, em: a.assessed_at as Date, registrado_por: a.recorded_by as string,
    acompanhamento: a.followup_id as string | null,
  };
}
export type Avaliacao = ReturnType<typeof aView>;

/** "Risco alto de queda (Morse 55)": só para risco acima de baixo. */
export function alertaRisco(a: Avaliacao | null) {
  if (!a || !temRisco(a.risco)) return null;
  return a.escala === 'morse' ? `Risco ${RISCOS[a.risco]} de queda (Morse ${a.pontos})` : `Risco ${RISCOS[a.risco]} de lesão por pressão (Braden ${a.pontos})`;
}

export async function ultimas(db: Db, patientId: string) {
  const { rows } = await db.query(`SELECT DISTINCT ON (a.scale) a.*, pr.name AS profissional FROM risk_assessments a JOIN professionals pr ON pr.id = a.professional_id
    WHERE a.patient_id = $1 ORDER BY a.scale, a.assessed_at DESC`, [patientId]);
  const m = rows.map(aView);
  const morseA = m.find((x) => x.escala === 'morse') ?? null, bradenA = m.find((x) => x.escala === 'braden') ?? null;
  return { morse: morseA, braden: bradenA, alertas: [alertaRisco(morseA), alertaRisco(bradenA)].filter((x): x is string => !!x) };
}

/** Situação de cada escala num acompanhamento aberto: pendente (nunca feita), em dia ou atrasada. */
function situacao(f: any, ult: Avaliacao | undefined, agora = new Date()) {
  if (!ult) return { situacao: 'pendente' as const, prazo: f.opened_at as Date, ultima: null };
  const prazo = new Date(new Date(ult.em).getTime() + prazoDe(ult.risco) * 3_600_000);
  return { situacao: prazo < agora ? 'atrasada' as const : 'em_dia' as const, prazo, ultima: { pontos: ult.pontos, risco: ult.risco, em: ult.em } };
}

async function acompanhamentos(db: Db, where: string, params: unknown[]) {
  const { rows: fs } = await db.query(
    `SELECT f.*, p.name AS paciente, p.medical_record FROM risk_followups f JOIN patients p ON p.id = f.patient_id WHERE ${where} ORDER BY f.opened_at`, params);
  if (!fs.length) return [];
  const { rows: as } = await db.query(`SELECT DISTINCT ON (a.followup_id, a.scale) a.*, pr.name AS profissional FROM risk_assessments a
    JOIN professionals pr ON pr.id = a.professional_id WHERE a.followup_id = ANY($1::uuid[]) ORDER BY a.followup_id, a.scale, a.assessed_at DESC`, [fs.map((f: any) => f.id)]);
  const av = as.map(aView);
  return fs.map((f: any) => {
    const m = situacao(f, av.find((a) => a.acompanhamento === f.id && a.escala === 'morse'));
    const b = situacao(f, av.find((a) => a.acompanhamento === f.id && a.escala === 'braden'));
    return {
      id: f.id as string, paciente: { id: f.patient_id as string, nome: f.paciente as string, prontuario: f.medical_record as string }, setor: f.unit as string | null,
      aberto: { por: f.opened_by as string, em: f.opened_at as Date },
      encerramento: f.closed_at ? { motivo: f.close_reason as string, nota: f.close_note as string | null, por: f.closed_by as string, em: f.closed_at as Date } : null,
      morse: m, braden: b,
      atrasado: f.closed_at === null && [m.situacao, b.situacao].some((s) => s !== 'em_dia'),
    };
  });
}

export async function fila(db: Db) {
  const lista = await acompanhamentos(db, 'f.closed_at IS NULL', []);
  const ordem = (x: (typeof lista)[number]) => Math.min(new Date(x.morse.prazo).getTime(), new Date(x.braden.prazo).getTime());
  lista.sort((a, b) => Number(b.atrasado) - Number(a.atrasado) || ordem(a) - ordem(b));
  const { rows: [i] } = await db.query(
    `SELECT count(*)::int AS avaliacoes,
            count(*) FILTER (WHERE scale = 'morse')::int AS morse, count(*) FILTER (WHERE scale = 'morse' AND risk IN ('moderado','alto'))::int AS morse_risco,
            count(*) FILTER (WHERE scale = 'braden')::int AS braden, count(*) FILTER (WHERE scale = 'braden' AND risk IN ('moderado','alto','muito_alto'))::int AS braden_risco
       FROM risk_assessments WHERE assessed_at > now() - interval '30 days'`);
  const { rows: [ev] } = await db.query(
    `SELECT count(*) FILTER (WHERE e.category = 'queda')::int AS quedas,
            count(*) FILTER (WHERE e.category = 'queda' AND EXISTS (SELECT 1 FROM risk_assessments a WHERE a.patient_id = e.patient_id AND a.scale = 'morse' AND a.assessed_at <= e.occurred_at))::int AS quedas_avaliadas,
            count(*) FILTER (WHERE e.category = 'lesao_pressao')::int AS lesoes,
            count(*) FILTER (WHERE e.category = 'lesao_pressao' AND EXISTS (SELECT 1 FROM risk_assessments a WHERE a.patient_id = e.patient_id AND a.scale = 'braden' AND a.assessed_at <= e.occurred_at))::int AS lesoes_avaliadas
       FROM safety_events e WHERE e.occurred_at > now() - interval '30 days' AND e.status <> 'descartado' AND e.category IN ('queda','lesao_pressao')`);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
  return {
    acompanhamentos: lista,
    contagem: { abertos: lista.length, atrasados: lista.filter((x) => x.atrasado).length },
    indicadores: {
      avaliacoes_30d: i.avaliacoes as number, morse_com_risco_pct: pct(i.morse_risco, i.morse), braden_com_risco_pct: pct(i.braden_risco, i.braden),
      quedas_30d: ev.quedas as number, quedas_avaliadas_antes_pct: pct(ev.quedas_avaliadas, ev.quedas),
      lesoes_pressao_30d: ev.lesoes as number, lesoes_avaliadas_antes_pct: pct(ev.lesoes_avaliadas, ev.lesoes),
    },
  };
}

async function pacientePorProntuario(db: Db, prontuario: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${prontuario} não encontrado`);
  return p;
}

export async function doPaciente(db: Db, q: z.infer<typeof pacienteSchema>) {
  const p = await pacientePorProntuario(db, q.prontuario);
  const { rows } = await db.query(`${A_SQL} WHERE a.patient_id = $1 ORDER BY a.assessed_at DESC LIMIT 100`, [p.id]);
  const [acomp] = await acompanhamentos(db, 'f.patient_id = $1 AND f.closed_at IS NULL', [p.id]);
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, ...(await ultimas(db, p.id)),
    acompanhamento: acomp ?? null, historico: rows.map(aView) };
}

// ---------------------------------------------------------------- registrar

export async function avaliar(db: Db, ctx: Ctx, b: z.infer<typeof avaliarSchema>) {
  const p = await pacientePorProntuario(db, b.prontuario);
  const { rows: [pr] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!pr?.active || pr.kind !== 'enfermeiro') throw new AppError(422, 'PROFISSIONAL_INVALIDO', 'A avaliação é de um enfermeiro ativo');
  const r = b.escala === 'morse' ? morse(b.itens) : braden(b.itens);
  const prevencao = [...new Set(b.prevencao as string[])];
  if (temRisco(r.risco) && !prevencao.length)
    throw new AppError(422, 'SEM_PREVENCAO', `Risco ${RISCOS[r.risco]}: marque ao menos uma medida do plano de prevenção`);
  let followupId: string | null = null, abriu = false;
  if (b.cenario === 'internacao') {
    const { rows: [f] } = await db.query(`SELECT id FROM risk_followups WHERE patient_id = $1 AND closed_at IS NULL FOR UPDATE`, [p.id]);
    if (f) followupId = f.id;
    else {
      const { rows: [n] } = await db.query(`INSERT INTO risk_followups (tenant_id, patient_id, unit, opened_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [ctx.tenantId, p.id, b.setor ?? null, ator(ctx)]);
      followupId = n.id; abriu = true;
      await audit(db, ctx, { entity: 'risk_assessment', entityId: n.id, action: 'acompanhamento', newStatus: 'aberto', diff: { paciente: p.medical_record, setor: b.setor ?? null } });
    }
  }
  const { rows: [a] } = await db.query(
    `INSERT INTO risk_assessments (tenant_id, patient_id, followup_id, scale, setting, items, score, risk, interventions, professional_id, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [ctx.tenantId, p.id, followupId, b.escala, b.cenario, JSON.stringify(b.itens), r.score, r.risco, prevencao, b.profissional_id, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'risk_assessment', entityId: a.id, action: 'avaliacao', newStatus: r.risco,
    diff: { escala: b.escala, pontos: r.score, cenario: b.cenario, prevencao } });
  const { rows: [nova] } = await db.query(`${A_SQL} WHERE a.id = $1`, [a.id]);
  const v = aView(nova);
  return { ...v, alerta: alertaRisco(v), acompanhamento_aberto: abriu,
    proxima: followupId ? new Date(new Date(v.em).getTime() + prazoDe(v.risco) * 3_600_000) : null };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { rows: [f] } = await db.query(`SELECT * FROM risk_followups WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw notFound('Acompanhamento');
  if (f.closed_at) throw new AppError(409, 'ACOMPANHAMENTO_ENCERRADO', 'O acompanhamento já foi encerrado');
  if (b.motivo === 'outro' && !b.nota) throw new AppError(422, 'SEM_NOTA', 'Explique o motivo do encerramento');
  await db.query(`UPDATE risk_followups SET closed_at = now(), closed_by = $2, close_reason = $3, close_note = $4 WHERE id = $1`, [id, ator(ctx), b.motivo, b.nota ?? null]);
  await audit(db, ctx, { entity: 'risk_assessment', entityId: id, action: 'encerramento', oldStatus: 'aberto', newStatus: 'encerrado', reason: b.nota ?? b.motivo });
  const [x] = await acompanhamentos(db, 'f.id = $1', [id]);
  return x;
}
