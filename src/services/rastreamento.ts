/**
 * Rastreamento oncológico (ADR-123).
 *  - Programas (diretrizes do INCA/Ministério da Saúde): mama (mulheres de 50 a 69 anos, mamografia a cada 2 anos),
 *    colo do útero (mulheres de 25 a 64, citopatológico anual até dois negativos seguidos, depois a cada 3 anos) e
 *    colorretal (50 a 75 anos, sangue oculto nas fezes anual).
 *  - A equipe inscreve o paciente (idade na faixa; nos programas femininos, confirma o sexo). Candidatos: pacientes na
 *    faixa etária ainda sem inscrição.
 *  - Exame: a classificação (BI-RADS, Bethesda, PSOF) define o desfecho (normal, controle, inconclusivo, alterado) e a
 *    próxima data. O alterado exige o encaminhamento (para onde) e depois o desfecho da investigação; câncer confirmado
 *    encerra a inscrição.
 *  - Situação: em dia, atrasado, nunca rastreado, alterado sem encaminhamento, em investigação, perda de seguimento.
 *  - Convocação pelo LigaZap (screening.invitation) de quem nunca fez ou está atrasado, com WhatsApp, sem oposição a
 *    mensagens não essenciais e sem convite nos últimos 30 dias. Sem diagnóstico na mensagem.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { enqueue } from './outbox.js';
import { semConsentimento } from './lgpd.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const dia = /^\d{4}-\d{2}-\d{2}$/;
const somaMeses = (d: string, m: number) => {
  const [a, mm, dd] = d.split('-').map(Number);
  const x = new Date(Date.UTC(a, mm - 1 + m, 1));
  const ult = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), Math.min(dd, ult))).toISOString().slice(0, 10);
};
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

type Desfecho = 'normal' | 'controle' | 'inconclusivo' | 'alterado';
/** classificação → [nome, desfecho, meses até repetir (controle/inconclusivo)] */
type Classe = [string, Desfecho, number?];
export const PROGRAMAS = {
  mama: { nome: 'Câncer de mama', exame: 'Mamografia', sexo: 'F', idade: [50, 69], intervalo: 24, classes: {
    birads_0: ['BI-RADS 0 (inconclusivo, complementar)', 'inconclusivo', 1], birads_1: ['BI-RADS 1 (negativo)', 'normal'],
    birads_2: ['BI-RADS 2 (achado benigno)', 'normal'], birads_3: ['BI-RADS 3 (provavelmente benigno)', 'controle', 6],
    birads_4: ['BI-RADS 4 (suspeito)', 'alterado'], birads_5: ['BI-RADS 5 (altamente suspeito)', 'alterado'], birads_6: ['BI-RADS 6 (câncer já comprovado)', 'alterado'],
  } as Record<string, Classe> },
  colo: { nome: 'Câncer do colo do útero', exame: 'Citopatológico (Papanicolau)', sexo: 'F', idade: [25, 64], intervalo: 36, classes: {
    negativo: ['Negativo para lesão ou malignidade', 'normal'], insatisfatorio: ['Amostra insatisfatória', 'inconclusivo', 3],
    asc_us: ['ASC-US', 'controle', 6], lsil: ['LSIL (lesão de baixo grau)', 'controle', 6], asc_h: ['ASC-H', 'alterado'],
    agc: ['AGC (células glandulares atípicas)', 'alterado'], hsil: ['HSIL (lesão de alto grau)', 'alterado'], carcinoma: ['Carcinoma', 'alterado'],
  } as Record<string, Classe> },
  colorretal: { nome: 'Câncer colorretal', exame: 'Pesquisa de sangue oculto nas fezes', sexo: null, idade: [50, 75], intervalo: 12, classes: {
    negativo: ['Negativo', 'normal'], inadequada: ['Amostra inadequada', 'inconclusivo', 1], positivo: ['Positivo', 'alterado'],
  } as Record<string, Classe> },
} as const;
type Programa = keyof typeof PROGRAMAS;
const programa = z.enum(['mama', 'colo', 'colorretal']);
export const MOTIVOS_ENCERRAMENTO = { fora_da_faixa: 'Saiu da faixa etária', cirurgia_previa: 'Cirurgia que dispensa o rastreio (mastectomia, histerectomia total)',
  diagnostico_cancer: 'Diagnóstico de câncer', obito: 'Óbito', recusa: 'Recusa do paciente', transferencia: 'Acompanhado em outro serviço' } as const;
export const DESFECHOS = { cancer_confirmado: 'Câncer confirmado', lesao_precursora: 'Lesão precursora tratada', benigno: 'Benigno', perda_seguimento: 'Perda de seguimento' } as const;

export const inscricaoSchema = z.object({ prontuario: z.string().trim().min(1).max(40), programa, sexo: z.enum(['F', 'M']).optional() }).strict();
export const exameSchema = z.object({ data: z.string().regex(dia), classificacao: z.string().trim().min(1).max(30), observacao: z.string().trim().max(1000).optional() }).strict();
export const encaminhamentoSchema = z.object({ encaminhado_para: z.string().trim().min(3).max(200) }).strict();
export const desfechoSchema = z.object({ desfecho: z.enum(Object.keys(DESFECHOS) as [keyof typeof DESFECHOS]), observacao: z.string().trim().max(1000).optional() }).strict();
export const encerrarSchema = z.object({ motivo: z.enum(Object.keys(MOTIVOS_ENCERRAMENTO) as [keyof typeof MOTIVOS_ENCERRAMENTO]), observacao: z.string().trim().max(500).optional() }).strict();
export const listaSchema = z.object({ programa: programa.optional(), situacao: z.string().max(40).optional() });
export const candidatosSchema = z.object({ programa });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const conviteSchema = z.object({ programa: programa.optional(), limite: z.number().int().min(1).max(500).default(100) }).strict();

/** Desfecho e próxima data de um exame. No colo, o intervalo de 3 anos vem depois de dois negativos seguidos. */
export function proximo(prog: Programa, classificacao: string, data: string, anteriorNegativo: boolean) {
  const c = PROGRAMAS[prog].classes[classificacao];
  if (!c) throw new AppError(422, 'CLASSIFICACAO_INVALIDA', `Classificação inválida para ${PROGRAMAS[prog].nome}: use ${Object.keys(PROGRAMAS[prog].classes).join(', ')}`);
  const [, desfecho, meses] = c;
  if (desfecho === 'alterado') return { desfecho, proxima: null as string | null };
  if (desfecho !== 'normal') return { desfecho, proxima: somaMeses(data, meses!) };
  const intervalo = prog === 'colo' && !anteriorNegativo ? 12 : PROGRAMAS[prog].intervalo;
  return { desfecho, proxima: somaMeses(data, intervalo) };
}

const P_SQL = `SELECT sp.*, p.name AS paciente, p.medical_record, p.birth_date, (p.phone_whatsapp IS NOT NULL) AS tem_whatsapp,
    u.id AS ex_id, u.exam_date, u.classification, u.outcome, u.next_due, u.referred_at, u.referred_to, u.resolved_at, u.resolution,
    (SELECT max(i.sent_at) FROM screening_invitations i WHERE i.participant_id = sp.id) AS convidado_em
  FROM screening_participants sp JOIN patients p ON p.id = sp.patient_id
  LEFT JOIN LATERAL (SELECT * FROM screening_exams e WHERE e.participant_id = sp.id ORDER BY e.exam_date DESC, e.recorded_at DESC LIMIT 1) u ON true`;

type Situacao = 'encerrado' | 'nunca_rastreado' | 'em_dia' | 'atrasado' | 'alterado_sem_encaminhamento' | 'em_investigacao' | 'perda_seguimento';
function situacao(x: any, hoje: string): { situacao: Situacao; proxima: string | null } {
  if (x.status === 'encerrado') return { situacao: 'encerrado', proxima: null };
  if (!x.ex_id) return { situacao: 'nunca_rastreado', proxima: null };
  if (x.outcome === 'alterado') {
    if (!x.referred_at && !x.resolved_at) return { situacao: 'alterado_sem_encaminhamento', proxima: null };
    if (!x.resolved_at) return { situacao: 'em_investigacao', proxima: null };
    if (x.resolution === 'perda_seguimento') return { situacao: 'perda_seguimento', proxima: null };
    const proxima = somaMeses(x.exam_date, PROGRAMAS[x.program as Programa].intervalo);   // investigado e benigno: volta à rotina
    return { situacao: proxima < hoje ? 'atrasado' : 'em_dia', proxima };
  }
  return { situacao: x.next_due < hoje ? 'atrasado' : 'em_dia', proxima: x.next_due };
}

const idadeEm = (nasc: string | null, hoje: string) => {
  if (!nasc) return null;
  const [a, m, d] = nasc.split('-').map(Number), [ha, hm, hd] = hoje.split('-').map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0);
};

const view = (x: any, hoje: string) => {
  const s = situacao(x, hoje), pg = PROGRAMAS[x.program as Programa];
  return {
    id: x.id as string, programa: x.program as Programa, programa_nome: pg.nome, exame: pg.exame, ...s,
    paciente: { id: x.patient_id as string, nome: x.paciente as string, prontuario: x.medical_record as string, idade: idadeEm(x.birth_date, hoje), tem_whatsapp: x.tem_whatsapp as boolean },
    ultimo_exame: x.ex_id ? { id: x.ex_id as string, data: x.exam_date as string, classificacao: x.classification as string, classificacao_nome: pg.classes[x.classification]?.[0] ?? x.classification,
      desfecho: x.outcome as Desfecho, encaminhado_para: x.referred_to as string | null, investigacao: x.resolution as string | null } : null,
    dias_atraso: s.situacao === 'atrasado' && s.proxima ? diasEntre(s.proxima, hoje) : null,
    convidado_em: x.convidado_em as Date | null,
    inscrito: { em: x.enrolled_at as Date, por: x.enrolled_by as string },
    encerramento: x.closed_at ? { em: x.closed_at as Date, por: x.closed_by as string, motivo: x.close_reason as string, observacao: x.close_notes as string | null } : null,
  };
};

async function participante(db: Db, id: string, lock = false) {
  if (lock) await db.query(`SELECT id FROM screening_participants WHERE id = $1 FOR UPDATE`, [id]);
  const { rows: [x] } = await db.query(`${P_SQL} WHERE sp.id = $1`, [id]);
  if (!x) throw notFound('Inscrição no rastreamento');
  return x;
}

export async function inscrever(db: Db, ctx: Ctx, b: z.infer<typeof inscricaoSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, birth_date FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const pg = PROGRAMAS[b.programa], hoje = hojeDe(ctx), idade = idadeEm(p.birth_date, hoje);
  if (idade === null) throw new AppError(422, 'SEM_DATA_NASCIMENTO', 'Complete a data de nascimento do paciente: o rastreamento depende da idade');
  if (idade < pg.idade[0] || idade > pg.idade[1]) throw new AppError(422, 'FORA_DA_FAIXA', `${pg.nome}: o rastreamento é de ${pg.idade[0]} a ${pg.idade[1]} anos (o paciente tem ${idade})`);
  if (pg.sexo && b.sexo !== pg.sexo) throw new AppError(422, 'FORA_DO_PUBLICO', `${pg.nome}: o rastreamento é para mulheres (confirme o sexo feminino)`);
  const { rows: [ja] } = await db.query(`SELECT id FROM screening_participants WHERE patient_id = $1 AND program = $2 AND status = 'ativo'`, [p.id, b.programa]);
  if (ja) throw new AppError(409, 'JA_INSCRITO', `O paciente já está no rastreamento de ${pg.nome.toLowerCase()}`);
  const { rows: [x] } = await db.query(
    `INSERT INTO screening_participants (tenant_id, patient_id, program, enrolled_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, p.id, b.programa, ator(ctx)]);
  await audit(db, ctx, { entity: 'screening_participant', entityId: x.id, action: 'inscricao', newStatus: 'ativo', diff: { programa: b.programa, idade } });
  return ver(db, ctx, x.id);
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const x = await participante(db, id);
  const { rows: ex } = await db.query(`SELECT * FROM screening_exams WHERE participant_id = $1 ORDER BY exam_date DESC, recorded_at DESC`, [id]);
  const pg = PROGRAMAS[x.program as Programa];
  return { ...view(x, hojeDe(ctx)), exames: ex.map((e: any) => ({
    id: e.id as string, data: e.exam_date as string, classificacao: e.classification as string, classificacao_nome: pg.classes[e.classification]?.[0] ?? e.classification,
    desfecho: e.outcome as Desfecho, proxima: e.next_due as string | null, observacao: e.notes as string | null, registrado: { em: e.recorded_at as Date, por: e.recorded_by as string },
    encaminhamento: e.referred_at ? { em: e.referred_at as Date, para: e.referred_to as string, por: e.referred_by as string } : null,
    investigacao: e.resolved_at ? { em: e.resolved_at as Date, desfecho: e.resolution as string, desfecho_nome: DESFECHOS[e.resolution as keyof typeof DESFECHOS], observacao: e.resolution_notes as string | null } : null,
  })) };
}

export async function registrarExame(db: Db, ctx: Ctx, id: string, b: z.infer<typeof exameSchema>) {
  const x = await participante(db, id, true);
  if (x.status !== 'ativo') throw new AppError(409, 'INSCRICAO_ENCERRADA', 'A inscrição está encerrada');
  const hoje = hojeDe(ctx);
  if (b.data > hoje || b.data < somaMeses(hoje, -60)) throw new AppError(422, 'DATA_INVALIDA', 'A data do exame é de hoje para trás, até 5 anos');
  const prog = x.program as Programa;
  const { rows: [dup] } = await db.query(`SELECT 1 FROM screening_exams WHERE participant_id = $1 AND exam_date = $2`, [id, b.data]);
  if (dup) throw new AppError(409, 'EXAME_REPETIDO', 'Já há exame registrado nessa data');
  const { rows: [ant] } = await db.query(
    `SELECT outcome FROM screening_exams WHERE participant_id = $1 AND exam_date < $2 AND exam_date >= $2::date - interval '18 months' ORDER BY exam_date DESC LIMIT 1`, [id, b.data]);
  const r = proximo(prog, b.classificacao, b.data, ant?.outcome === 'normal');
  const { rows: [e] } = await db.query(
    `INSERT INTO screening_exams (tenant_id, participant_id, patient_id, program, exam_date, classification, outcome, next_due, notes, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, x.patient_id, prog, b.data, b.classificacao, r.desfecho, r.proxima, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'screening_exam', entityId: e.id, action: 'exame', newStatus: r.desfecho, diff: { programa: prog, classificacao: b.classificacao, proxima: r.proxima } });
  return ver(db, ctx, id);
}

async function exame(db: Db, id: string) {
  const { rows: [e] } = await db.query(`SELECT * FROM screening_exams WHERE id = $1 FOR UPDATE`, [id]);
  if (!e) throw notFound('Exame de rastreamento');
  return e;
}

export async function encaminhar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encaminhamentoSchema>) {
  const e = await exame(db, id);
  if (e.outcome !== 'alterado') throw new AppError(422, 'EXAME_NAO_ALTERADO', 'Só o exame alterado é encaminhado para investigação');
  if (e.referred_at || e.resolved_at) throw new AppError(409, 'JA_ENCAMINHADO', 'O exame já foi encaminhado ou concluído');
  await db.query(`UPDATE screening_exams SET referred_at = now(), referred_to = $2, referred_by = $3 WHERE id = $1`, [id, b.encaminhado_para, ator(ctx)]);
  await audit(db, ctx, { entity: 'screening_exam', entityId: id, action: 'encaminhamento', oldStatus: 'alterado', newStatus: 'em_investigacao', diff: { para: b.encaminhado_para } });
  return ver(db, ctx, e.participant_id);
}

export async function concluirInvestigacao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof desfechoSchema>) {
  const e = await exame(db, id);
  if (e.outcome !== 'alterado') throw new AppError(422, 'EXAME_NAO_ALTERADO', 'Só o exame alterado tem investigação');
  if (e.resolved_at) throw new AppError(409, 'JA_CONCLUIDO', 'A investigação já foi concluída');
  if (!e.referred_at && b.desfecho !== 'perda_seguimento') throw new AppError(422, 'SEM_ENCAMINHAMENTO', 'Registre o encaminhamento antes do resultado da investigação');
  await db.query(`UPDATE screening_exams SET resolved_at = now(), resolution = $2, resolution_notes = $3, resolved_by = $4 WHERE id = $1`, [id, b.desfecho, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'screening_exam', entityId: id, action: 'investigacao', newStatus: b.desfecho });
  if (b.desfecho === 'cancer_confirmado') {
    await db.query(`UPDATE screening_participants SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = 'diagnostico_cancer',
                     close_notes = 'Câncer confirmado na investigação do rastreamento' WHERE id = $1 AND status = 'ativo'`, [e.participant_id, ator(ctx)]);
    await audit(db, ctx, { entity: 'screening_participant', entityId: e.participant_id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: 'diagnostico_cancer' });
  }
  return ver(db, ctx, e.participant_id);
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const x = await participante(db, id, true);
  if (x.status !== 'ativo') throw new AppError(409, 'INSCRICAO_ENCERRADA', 'A inscrição já está encerrada');
  await db.query(`UPDATE screening_participants SET status = 'encerrado', closed_at = now(), closed_by = $2, close_reason = $3, close_notes = $4 WHERE id = $1`,
    [id, ator(ctx), b.motivo, b.observacao ?? null]);
  await audit(db, ctx, { entity: 'screening_participant', entityId: id, action: 'encerramento', oldStatus: 'ativo', newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(`${P_SQL} WHERE sp.status = 'ativo' AND ($1::text IS NULL OR sp.program = $1) ORDER BY sp.enrolled_at DESC LIMIT 2000`, [q.programa ?? null]);
  const todos = rows.map((x: any) => view(x, hoje));
  const ordem: Situacao[] = ['alterado_sem_encaminhamento', 'perda_seguimento', 'atrasado', 'nunca_rastreado', 'em_investigacao', 'em_dia'];
  const lista = todos.filter((x) => !q.situacao || x.situacao === q.situacao)
    .sort((a, b) => ordem.indexOf(a.situacao) - ordem.indexOf(b.situacao) || (b.dias_atraso ?? 0) - (a.dias_atraso ?? 0)).slice(0, 500);
  const { rows: ind } = await db.query(
    `SELECT program, count(*) FILTER (WHERE outcome = 'alterado')::int AS alterados,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM referred_at - recorded_at) / 86400) FILTER (WHERE referred_at IS NOT NULL) AS mediana_encaminhamento,
            count(*) FILTER (WHERE resolution = 'cancer_confirmado')::int AS canceres
       FROM screening_exams WHERE recorded_at > now() - interval '12 months' GROUP BY program`);
  const programas = (Object.keys(PROGRAMAS) as Programa[]).filter((p) => !q.programa || p === q.programa).map((p) => {
    const xs = todos.filter((x) => x.programa === p), n = (s: Situacao) => xs.filter((x) => x.situacao === s).length, i = ind.find((r: any) => r.program === p);
    return { programa: p, nome: PROGRAMAS[p].nome, ativos: xs.length, em_dia: n('em_dia'), atrasados: n('atrasado'), nunca_rastreados: n('nunca_rastreado'),
      alterados_sem_encaminhamento: n('alterado_sem_encaminhamento'), em_investigacao: n('em_investigacao'), perda_seguimento: n('perda_seguimento'),
      cobertura_pct: xs.length ? Math.round((100 * (n('em_dia') + n('em_investigacao'))) / xs.length) : null,
      alterados_12m: i?.alterados ?? 0, canceres_12m: i?.canceres ?? 0,
      mediana_dias_encaminhamento: i?.mediana_encaminhamento == null ? null : Math.round(Number(i.mediana_encaminhamento) * 10) / 10 };
  });
  return { participantes: lista, programas };
}

export async function candidatos(db: Db, ctx: Ctx, q: z.infer<typeof candidatosSchema>) {
  const pg = PROGRAMAS[q.programa];
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.medical_record, p.birth_date, date_part('year', age(($1::date), p.birth_date))::int AS idade
       FROM patients p
      WHERE p.birth_date IS NOT NULL AND date_part('year', age(($1::date), p.birth_date)) BETWEEN $2 AND $3
        AND NOT EXISTS (SELECT 1 FROM screening_participants sp WHERE sp.patient_id = p.id AND sp.program = $4)
      ORDER BY p.name LIMIT 200`, [hojeDe(ctx), pg.idade[0], pg.idade[1], q.programa]);
  return { programa: q.programa, nome: pg.nome, faixa: pg.idade, so_mulheres: pg.sexo === 'F',
    candidatos: rows.map((p: any) => ({ id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string, idade: p.idade as number })) };
}

export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE medical_record = upper($1)`, [q.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${q.prontuario} não encontrado`);
  const { rows } = await db.query(`SELECT id FROM screening_participants WHERE patient_id = $1 ORDER BY enrolled_at DESC`, [p.id]);
  const inscricoes = [];
  for (const r of rows) inscricoes.push(await ver(db, ctx, r.id));
  return { paciente: { id: p.id as string, nome: p.name as string, prontuario: p.medical_record as string }, inscricoes };
}

/** Resumo para o prontuário: as inscrições ativas, com a situação e a próxima data. */
export async function doProntuario(db: Db, ctx: Ctx, patientId: string) {
  const { rows } = await db.query(`${P_SQL} WHERE sp.patient_id = $1 AND sp.status = 'ativo' ORDER BY sp.program`, [patientId]);
  const hoje = hojeDe(ctx);
  return rows.map((x: any) => view(x, hoje)).map((x) => ({ programa: x.programa, nome: x.programa_nome, situacao: x.situacao, proxima: x.proxima }));
}

const SIT_TEXTO: Partial<Record<Situacao, string>> = { nunca_rastreado: 'primeiro', atrasado: 'atraso' };
export async function convidar(db: Db, ctx: Ctx, b: z.infer<typeof conviteSchema>) {
  const hoje = hojeDe(ctx);
  const { rows } = await db.query(`${P_SQL} WHERE sp.status = 'ativo' AND ($1::text IS NULL OR sp.program = $1) ORDER BY sp.enrolled_at`, [b.programa ?? null]);
  const alvo = rows.map((x: any) => ({ x, v: view(x, hoje) })).filter(({ v }) => v.situacao === 'nunca_rastreado' || v.situacao === 'atrasado');
  const oposicao = await semConsentimento(db, alvo.map(({ x }) => x.patient_id), 'whatsapp_nao_essencial');
  const recente = (x: any) => x.convidado_em && Date.now() - new Date(x.convidado_em).getTime() < 30 * 86_400_000;
  const out = { convidados: 0, sem_whatsapp: 0, oposicao: 0, convidados_recentemente: 0, obito: 0 };
  const falecidos = new Set((await db.query(`SELECT patient_id FROM patient_deaths WHERE revoked_at IS NULL AND patient_id = ANY($1::uuid[])`, [alvo.map(({ x }) => x.patient_id)])).rows.map((r: any) => r.patient_id));
  const { rows: tel } = await db.query(`SELECT id, phone_whatsapp FROM patients WHERE id = ANY($1::uuid[])`, [alvo.map(({ x }) => x.patient_id)]);
  const fone = new Map(tel.map((t: any) => [t.id as string, t.phone_whatsapp as string | null]));
  for (const { x, v } of alvo) {
    if (out.convidados >= b.limite) break;
    if (falecidos.has(x.patient_id)) { out.obito++; continue; }
    if (!fone.get(x.patient_id)) { out.sem_whatsapp++; continue; }
    if (oposicao.has(x.patient_id)) { out.oposicao++; continue; }
    if (recente(x)) { out.convidados_recentemente++; continue; }
    const pg = PROGRAMAS[v.programa], nome = String(x.paciente).split(' ')[0];
    await enqueue(db, ctx.tenantId, 'screening.invitation', {
      paciente: { nome: x.paciente, telefone: fone.get(x.patient_id), prontuario: x.medical_record },
      rastreamento: { programa: v.programa, exame: pg.exame, etapa: SIT_TEXTO[v.situacao], vencido_em: v.proxima },
      mensagem_whatsapp: [`🩺 *Cuidado preventivo — ${ctx.tenantName}*`, `Olá, ${nome}! ${v.situacao === 'atrasado' ? `Está na hora de repetir o exame preventivo: *${pg.exame}*.` : `Você pode fazer o exame preventivo *${pg.exame}*, recomendado para a sua idade.`}`,
        'O exame é rápido e ajuda a encontrar alterações cedo, quando o tratamento é mais simples.', '', 'Responda esta mensagem para agendar.'].join('\n'),
    });
    await db.query(`INSERT INTO screening_invitations (tenant_id, participant_id, kind, sent_by) VALUES ($1,$2,$3,$4)`, [ctx.tenantId, x.id, SIT_TEXTO[v.situacao], ator(ctx)]);
    out.convidados++;
  }
  await audit(db, ctx, { entity: 'screening_invitation', entityId: ctx.tenantId, action: 'convocacao', diff: { programa: b.programa ?? 'todos', ...out } });
  return out;
}
