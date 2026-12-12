/**
 * Pesquisa clínica (ADR-114).
 *  - Estudo: sigla, título, patrocinador, número do protocolo, fase, CAAE e data da aprovação do CEP, investigador
 *    principal (médico ativo), meta de inclusão, critérios de inclusão e de exclusão, versão vigente do TCLE e o
 *    calendário de visitas (nome, dia a partir da inclusão e janela em dias). Recrutando, suspenso ou encerrado.
 *  - Triagem: cada critério conferido. Elegível só com todos os de inclusão atendidos e nenhum de exclusão; a inclusão
 *    exige o TCLE na versão vigente, assinado com um médico do estudo. Fora disso, a triagem fica registrada como
 *    inelegível, com o motivo. Um estudo ativo por paciente; a meta e a situação do estudo são respeitadas.
 *  - Inclusão gera o número do sujeito e as visitas. Visita realizada fora da janela é desvio de protocolo e pede nota.
 *  - Evento adverso com grau CTCAE, gravidade e relação com o produto; o grave (grau ≥ 4 é sempre grave) deve ser
 *    comunicado ao patrocinador em 24 h: a fila mostra os pendentes.
 *  - O prontuário avisa que o paciente está em estudo (para não mudar o tratamento sem o investigador).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hojeDe = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const PRAZO_PATROCINADOR_HORAS = 24;
export const RELACAO = { nao_relacionado: 'Não relacionado', improvavel: 'Improvável', possivel: 'Possível', provavel: 'Provável', definido: 'Definido' } as const;

const criterio = z.string().trim().min(3).max(300);
export const estudoSchema = z.object({
  sigla: z.string().trim().min(2).max(30),
  titulo: z.string().trim().min(5).max(300),
  patrocinador: z.string().trim().min(2).max(120),
  protocolo: z.string().trim().min(2).max(60),
  fase: z.enum(['I', 'II', 'III', 'IV', 'observacional']),
  caae: z.string().trim().regex(/^\d{8}\.\d\.\d{4}\.\d{4}$/, 'CAAE no formato 12345678.9.0000.0000'),
  aprovado_cep_em: dia,
  investigador_id: z.string().uuid(),
  meta: z.number().int().min(1).max(10000),
  inclusao: z.array(criterio).min(1).max(30),
  exclusao: z.array(criterio).max(30).default([]),
  tcle_versao: z.string().trim().min(1).max(40),
  visitas: z.array(z.object({ nome: z.string().trim().min(2).max(60), dia: z.number().int().min(0).max(3650), janela: z.number().int().min(0).max(60).default(3) }).strict()).max(60).default([]),
}).strict();
export const situacaoEstudoSchema = z.object({ situacao: z.enum(['recrutando', 'suspenso', 'encerrado']), nota: z.string().trim().min(3).max(500) }).strict();
export const triagemSchema = z.object({
  prontuario: z.string().trim().min(1).max(40),
  inclusao: z.array(z.boolean()).max(30),
  exclusao: z.array(z.boolean()).max(30),
  motivo: z.string().trim().min(3).max(500).optional(),
  tcle: z.object({ versao: z.string().trim().min(1).max(40), assinado_em: dia, profissional_id: z.string().uuid() }).strict().optional(),
  braco: z.string().trim().min(1).max(60).optional(),
}).strict();
export const visitaSchema = z.object({ situacao: z.enum(['realizada', 'perdida', 'cancelada']), data: dia.optional(), nota: z.string().trim().min(3).max(500).optional() }).strict();
export const eventoSchema = z.object({
  termo: z.string().trim().min(2).max(120), inicio: dia, grau: z.number().int().min(1).max(5), grave: z.boolean(),
  relacao: z.enum(Object.keys(RELACAO) as [keyof typeof RELACAO, ...(keyof typeof RELACAO)[]]), acao: z.string().trim().min(3).max(500).optional(),
}).strict();
export const comunicarSchema = z.object({ referencia: z.string().trim().min(2).max(60) }).strict();
export const encerrarSchema = z.object({ situacao: z.enum(['retirado', 'concluido']), data: dia, motivo: z.string().trim().min(3).max(500) }).strict();

// ---------------------------------------------------------------- consultar

const E_SQL = `
  SELECT t.*, pr.name AS investigador,
         (SELECT count(*) FROM trial_participants x WHERE x.trial_id = t.id AND x.status <> 'inelegivel')::int AS incluidos,
         (SELECT count(*) FROM trial_participants x WHERE x.trial_id = t.id AND x.status = 'incluido')::int AS ativos,
         (SELECT count(*) FROM trial_participants x WHERE x.trial_id = t.id)::int AS triados,
         (SELECT count(*) FROM trial_visits v JOIN trial_participants x ON x.id = v.participant_id
           WHERE x.trial_id = t.id AND v.status = 'prevista' AND v.due_on + v.window_days < $1::date)::int AS visitas_atrasadas,
         (SELECT count(*) FROM trial_adverse_events a JOIN trial_participants x ON x.id = a.participant_id
           WHERE x.trial_id = t.id AND a.serious AND a.sponsor_reported_at IS NULL)::int AS graves_a_comunicar
    FROM clinical_trials t JOIN professionals pr ON pr.id = t.pi_id`;

function eView(t: any) {
  return {
    id: t.id as string, sigla: t.acronym as string, titulo: t.title as string, patrocinador: t.sponsor as string, protocolo: t.protocol_number as string,
    fase: t.phase as string, caae: t.caae as string, aprovado_cep_em: t.cep_approved_on as string, investigador: t.investigador as string,
    meta: t.target as number, inclusao: t.inclusion as string[], exclusao: t.exclusion as string[], tcle_versao: t.tcle_version as string,
    visitas: t.visits as { nome: string; dia: number; janela: number }[], situacao: t.status as 'recrutando' | 'suspenso' | 'encerrado', nota: t.status_note as string | null,
    contagem: { triados: t.triados as number, incluidos: t.incluidos as number, ativos: t.ativos as number, visitas_atrasadas: t.visitas_atrasadas as number,
      graves_a_comunicar: t.graves_a_comunicar as number },
  };
}

export async function listar(db: Db, ctx: Ctx) {
  const { rows } = await db.query(`${E_SQL} ORDER BY t.status = 'encerrado', t.acronym`, [hojeDe(ctx)]);
  return { estudos: rows.map(eView) };
}

export async function ver(db: Db, ctx: Ctx, id: string) {
  const hoje = hojeDe(ctx);
  const { rows: [t] } = await db.query(`${E_SQL} WHERE t.id = $2`, [hoje, id]);
  if (!t) throw notFound('Estudo');
  const { rows: ps } = await db.query(
    `SELECT x.*, p.name AS paciente, p.medical_record, c.name AS consentimento_com FROM trial_participants x JOIN patients p ON p.id = x.patient_id
       LEFT JOIN professionals c ON c.id = x.consent_by WHERE x.trial_id = $1 ORDER BY x.subject_number NULLS LAST, x.screened_at`, [id]);
  const ids = ps.map((x: any) => x.id);
  const [{ rows: vs }, { rows: as }] = ids.length ? await Promise.all([
    db.query(`SELECT * FROM trial_visits WHERE participant_id = ANY($1::uuid[]) ORDER BY seq`, [ids]),
    db.query(`SELECT * FROM trial_adverse_events WHERE participant_id = ANY($1::uuid[]) ORDER BY recorded_at DESC`, [ids]),
  ]) : [{ rows: [] as any[] }, { rows: [] as any[] }];
  const agora = Date.now();
  return {
    ...eView(t),
    participantes: ps.map((x: any) => ({
      id: x.id as string, situacao: x.status as string, paciente: { id: x.patient_id as string, nome: x.paciente as string, prontuario: x.medical_record as string },
      sujeito: x.subject_number as string | null, braco: x.arm as string | null, triagem: { em: x.screened_at as Date, por: x.screened_by as string, criterios: x.criteria },
      inelegivel: x.ineligible_reason as string | null,
      consentimento: x.consented_on ? { versao: x.tcle_version as string, em: x.consented_on as string, com: x.consentimento_com as string } : null,
      incluido_em: x.included_on as string | null, encerramento: x.ended_on ? { em: x.ended_on as string, motivo: x.end_reason as string } : null,
      visitas: vs.filter((v: any) => v.participant_id === x.id).map((v: any) => ({
        id: v.id as string, nome: v.name as string, prevista: v.due_on as string, janela: v.window_days as number, situacao: v.status as string,
        realizada_em: v.done_on as string | null, nota: v.note as string | null,
        atrasada: v.status === 'prevista' && somaDias(v.due_on, v.window_days) < hoje,
        fora_da_janela: !!v.done_on && (v.done_on < somaDias(v.due_on, -v.window_days) || v.done_on > somaDias(v.due_on, v.window_days)),
      })),
      eventos: as.filter((a: any) => a.participant_id === x.id).map((a: any) => ({
        id: a.id as string, termo: a.term as string, inicio: a.onset_on as string, grau: a.grade as number, grave: a.serious as boolean,
        relacao: a.relatedness as keyof typeof RELACAO, acao: a.action as string | null, registrado: { em: a.recorded_at as Date, por: a.recorded_by as string },
        comunicado: a.sponsor_reported_at ? { em: a.sponsor_reported_at as Date, referencia: a.sponsor_reference as string } : null,
        comunicacao_atrasada: a.serious && !a.sponsor_reported_at && agora - new Date(a.recorded_at).getTime() > PRAZO_PATROCINADOR_HORAS * 3_600_000,
      })),
    })),
  };
}

/** Participação ativa do paciente: aviso no prontuário. */
export async function estudoDoPaciente(db: Db, patientId: string) {
  const { rows: [x] } = await db.query(
    `SELECT t.acronym, x.subject_number, pr.name AS investigador FROM trial_participants x JOIN clinical_trials t ON t.id = x.trial_id
       JOIN professionals pr ON pr.id = t.pi_id WHERE x.patient_id = $1 AND x.status = 'incluido'`, [patientId]);
  if (!x) return null;
  return { estudo: x.acronym as string, sujeito: x.subject_number as string, investigador: x.investigador as string,
    texto: `Em pesquisa clínica: ${x.acronym} (sujeito ${x.subject_number}). Fale com ${x.investigador} antes de mudar o tratamento` };
}

// ---------------------------------------------------------------- estudo

async function medicoAtivo(db: Db, id: string, msg: string) {
  const { rows: [m] } = await db.query(`SELECT kind, active FROM professionals WHERE id = $1`, [id]);
  if (!m?.active || m.kind !== 'medico') throw new AppError(422, 'MEDICO_INVALIDO', msg);
}

export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof estudoSchema>) {
  await medicoAtivo(db, b.investigador_id, 'O investigador principal é um médico ativo');
  if (b.aprovado_cep_em > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A aprovação do CEP não pode ser no futuro');
  const { rows: [ja] } = await db.query(`SELECT 1 FROM clinical_trials WHERE upper(acronym) = upper($1)`, [b.sigla]);
  if (ja) throw new AppError(409, 'SIGLA_EM_USO', `Já existe o estudo ${b.sigla}`);
  const { rows: [t] } = await db.query(
    `INSERT INTO clinical_trials (tenant_id, acronym, title, sponsor, protocol_number, phase, caae, cep_approved_on, pi_id, target, inclusion, exclusion, visits, tcle_version, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, b.sigla.toUpperCase(), b.titulo, b.patrocinador, b.protocolo, b.fase, b.caae, b.aprovado_cep_em, b.investigador_id, b.meta, b.inclusao, b.exclusao,
     JSON.stringify(b.visitas), b.tcle_versao, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: t.id, action: 'cadastro', newStatus: 'recrutando', diff: { sigla: b.sigla, caae: b.caae, meta: b.meta } });
  return ver(db, ctx, t.id);
}

export async function mudarSituacao(db: Db, ctx: Ctx, id: string, b: z.infer<typeof situacaoEstudoSchema>) {
  const { rows: [t] } = await db.query(`SELECT status FROM clinical_trials WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Estudo');
  if (t.status === 'encerrado') throw new AppError(409, 'ESTUDO_ENCERRADO', 'O estudo foi encerrado');
  if (b.situacao === 'encerrado') {
    const { rows: [a] } = await db.query(`SELECT count(*)::int AS n FROM trial_participants WHERE trial_id = $1 AND status = 'incluido'`, [id]);
    if (a.n) throw new AppError(422, 'PARTICIPANTES_ATIVOS', `${a.n} participante(s) ainda em acompanhamento: conclua ou retire antes de encerrar`);
  }
  await db.query(`UPDATE clinical_trials SET status = $2, status_note = $3 WHERE id = $1`, [id, b.situacao, b.nota]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: id, action: 'situacao', oldStatus: t.status, newStatus: b.situacao, reason: b.nota });
  return ver(db, ctx, id);
}

// ---------------------------------------------------------------- participantes

export async function triar(db: Db, ctx: Ctx, trialId: string, b: z.infer<typeof triagemSchema>) {
  const { rows: [t] } = await db.query(`SELECT * FROM clinical_trials WHERE id = $1 FOR UPDATE`, [trialId]);
  if (!t) throw notFound('Estudo');
  if (t.status !== 'recrutando') throw new AppError(409, 'ESTUDO_FECHADO', `O estudo está ${t.status}: não recruta`);
  if (b.inclusao.length !== t.inclusion.length || b.exclusao.length !== t.exclusion.length)
    throw new AppError(422, 'CRITERIOS', `Responda os ${t.inclusion.length} critério(s) de inclusão e os ${t.exclusion.length} de exclusão`);
  const { rows: [p] } = await db.query(`SELECT id FROM patients WHERE medical_record = upper($1)`, [b.prontuario]);
  if (!p) throw new AppError(404, 'PACIENTE_NAO_ENCONTRADO', `Prontuário ${b.prontuario} não encontrado`);
  const falhas = [
    ...t.inclusion.filter((_: string, i: number) => !b.inclusao[i]).map((c: string) => `Inclusão não atendida: ${c}`),
    ...t.exclusion.filter((_: string, i: number) => b.exclusao[i]).map((c: string) => `Exclusão presente: ${c}`),
  ];
  const criterios = { inclusao: t.inclusion.map((c: string, i: number) => ({ criterio: c, atende: b.inclusao[i] })),
    exclusao: t.exclusion.map((c: string, i: number) => ({ criterio: c, presente: b.exclusao[i] })) };
  if (falhas.length) {
    const motivo = [falhas.join('; '), b.motivo].filter(Boolean).join(' · ').slice(0, 500);
    const { rows: [x] } = await db.query(
      `INSERT INTO trial_participants (tenant_id, trial_id, patient_id, status, screened_by, criteria, ineligible_reason) VALUES ($1,$2,$3,'inelegivel',$4,$5,$6) RETURNING id`,
      [ctx.tenantId, trialId, p.id, ator(ctx), JSON.stringify(criterios), motivo]);
    await audit(db, ctx, { entity: 'clinical_trial', entityId: trialId, action: 'triagem', newStatus: 'inelegivel', diff: { participante: x.id, falhas: falhas.length } });
    return { participante: x.id as string, situacao: 'inelegivel' as const, motivo, estudo: await ver(db, ctx, trialId) };
  }
  if (!b.tcle) throw new AppError(422, 'SEM_TCLE', 'Paciente elegível: registre o TCLE assinado para incluir');
  if (b.tcle.versao !== t.tcle_version) throw new AppError(422, 'TCLE_VERSAO', `O TCLE vigente é a versão ${t.tcle_version}`);
  const hoje = hojeDe(ctx);
  if (b.tcle.assinado_em > hoje) throw new AppError(422, 'DATA_FUTURA', 'O TCLE não pode ser assinado no futuro');
  if (b.tcle.assinado_em < t.cep_approved_on) throw new AppError(422, 'ANTES_DO_CEP', 'O TCLE é anterior à aprovação do CEP');
  await medicoAtivo(db, b.tcle.profissional_id, 'O consentimento é obtido por um médico do estudo');
  const { rows: [outro] } = await db.query(
    `SELECT t.acronym FROM trial_participants x JOIN clinical_trials t ON t.id = x.trial_id WHERE x.patient_id = $1 AND x.status = 'incluido'`, [p.id]);
  if (outro) throw new AppError(409, 'EM_OUTRO_ESTUDO', `O paciente já participa do estudo ${outro.acronym}`);
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM trial_participants WHERE trial_id = $1 AND status <> 'inelegivel'`, [trialId]);
  if (n.n >= t.target) throw new AppError(409, 'META_ATINGIDA', `A meta de ${t.target} participante(s) foi atingida`);
  const sujeito = String(n.n + 1).padStart(3, '0');
  const { rows: [x] } = await db.query(
    `INSERT INTO trial_participants (tenant_id, trial_id, patient_id, status, screened_by, criteria, subject_number, arm, tcle_version, consented_on, consent_by, included_on)
     VALUES ($1,$2,$3,'incluido',$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, trialId, p.id, ator(ctx), JSON.stringify(criterios), sujeito, b.braco ?? null, b.tcle.versao, b.tcle.assinado_em, b.tcle.profissional_id, hoje]);
  const visitas = t.visits as { nome: string; dia: number; janela: number }[];
  for (const [i, v] of visitas.entries()) {
    await db.query(`INSERT INTO trial_visits (tenant_id, participant_id, seq, name, due_on, window_days) VALUES ($1,$2,$3,$4,$5,$6)`,
      [ctx.tenantId, x.id, i + 1, v.nome, somaDias(hoje, v.dia), v.janela]);
  }
  await audit(db, ctx, { entity: 'clinical_trial', entityId: trialId, action: 'inclusao', newStatus: 'incluido', diff: { participante: x.id, sujeito, tcle: b.tcle.versao } });
  return { participante: x.id as string, situacao: 'incluido' as const, sujeito, estudo: await ver(db, ctx, trialId) };
}

async function participante(db: Db, id: string) {
  const { rows: [x] } = await db.query(`SELECT * FROM trial_participants WHERE id = $1 FOR UPDATE`, [id]);
  if (!x) throw notFound('Participante');
  if (x.status !== 'incluido') throw new AppError(409, 'PARTICIPACAO_ENCERRADA', 'O participante não está em acompanhamento');
  return x;
}

export async function registrarVisita(db: Db, ctx: Ctx, visitId: string, b: z.infer<typeof visitaSchema>) {
  const { rows: [v] } = await db.query(`SELECT * FROM trial_visits WHERE id = $1 FOR UPDATE`, [visitId]);
  if (!v) throw notFound('Visita');
  const x = await participante(db, v.participant_id);
  if (v.status !== 'prevista') throw new AppError(409, 'VISITA_REGISTRADA', 'A visita já foi registrada');
  let nota = b.nota ?? null;
  if (b.situacao === 'realizada') {
    if (!b.data) throw new AppError(422, 'SEM_DATA', 'Informe a data da visita');
    if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A visita não pode ser no futuro');
    if (b.data < x.included_on) throw new AppError(422, 'ANTES_DA_INCLUSAO', 'A visita é anterior à inclusão');
    const fora = b.data < somaDias(v.due_on, -v.window_days) || b.data > somaDias(v.due_on, v.window_days);
    if (fora && !nota) throw new AppError(422, 'FORA_DA_JANELA', 'Visita fora da janela é desvio de protocolo: registre a justificativa');
    if (fora) nota = `Desvio de protocolo (fora da janela): ${nota}`;
  } else if (!nota) throw new AppError(422, 'SEM_NOTA', 'Visita perdida ou cancelada pede o motivo');
  await db.query(`UPDATE trial_visits SET status = $2, done_on = $3, note = $4, updated_by = $5 WHERE id = $1`,
    [visitId, b.situacao, b.situacao === 'realizada' ? b.data : null, nota, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: x.trial_id, action: 'visita', newStatus: b.situacao, diff: { participante: x.id, visita: v.name, nota } });
  return ver(db, ctx, x.trial_id);
}

export async function registrarEvento(db: Db, ctx: Ctx, participantId: string, b: z.infer<typeof eventoSchema>) {
  const x = await participante(db, participantId);
  if (b.inicio > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'O evento não pode começar no futuro');
  if (b.grau >= 4 && !b.grave) throw new AppError(422, 'GRAU_GRAVE', 'Grau 4 ou 5 é sempre evento adverso grave');
  const { rows: [a] } = await db.query(
    `INSERT INTO trial_adverse_events (tenant_id, participant_id, term, onset_on, grade, serious, relatedness, action, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, participantId, b.termo, b.inicio, b.grau, b.grave, b.relacao, b.acao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: x.trial_id, action: 'evento_adverso', diff: { participante: x.id, evento: a.id, grau: b.grau, grave: b.grave } });
  return ver(db, ctx, x.trial_id);
}

export async function comunicarEvento(db: Db, ctx: Ctx, eventId: string, b: z.infer<typeof comunicarSchema>) {
  const { rows: [a] } = await db.query(`SELECT a.*, x.trial_id FROM trial_adverse_events a JOIN trial_participants x ON x.id = a.participant_id WHERE a.id = $1 FOR UPDATE OF a`, [eventId]);
  if (!a) throw notFound('Evento adverso');
  if (a.sponsor_reported_at) throw new AppError(409, 'JA_COMUNICADO', 'O evento já foi comunicado ao patrocinador');
  await db.query(`UPDATE trial_adverse_events SET sponsor_reported_at = now(), sponsor_reference = $2 WHERE id = $1`, [eventId, b.referencia]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: a.trial_id, action: 'comunicacao', diff: { evento: eventId, referencia: b.referencia } });
  return ver(db, ctx, a.trial_id);
}

export async function encerrar(db: Db, ctx: Ctx, participantId: string, b: z.infer<typeof encerrarSchema>) {
  const x = await participante(db, participantId);
  if (b.data > hojeDe(ctx)) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro');
  if (b.data < x.included_on) throw new AppError(422, 'ANTES_DA_INCLUSAO', 'A data é anterior à inclusão');
  const { rows: [pend] } = await db.query(`SELECT count(*)::int AS n FROM trial_visits WHERE participant_id = $1 AND status = 'prevista'`, [participantId]);
  if (b.situacao === 'concluido' && pend.n) throw new AppError(422, 'VISITAS_PENDENTES', `${pend.n} visita(s) prevista(s): registre antes de concluir`);
  await db.query(`UPDATE trial_visits SET status = 'cancelada', note = $2, updated_by = $3 WHERE participant_id = $1 AND status = 'prevista'`,
    [participantId, `Participante retirado: ${b.motivo}`.slice(0, 500), ator(ctx)]);
  await db.query(`UPDATE trial_participants SET status = $2, ended_on = $3, end_reason = $4 WHERE id = $1`, [participantId, b.situacao, b.data, b.motivo]);
  await audit(db, ctx, { entity: 'clinical_trial', entityId: x.trial_id, action: b.situacao === 'retirado' ? 'retirada' : 'conclusao', oldStatus: 'incluido', newStatus: b.situacao,
    reason: b.motivo, diff: { participante: x.id, visitas_canceladas: pend.n } });
  return ver(db, ctx, x.trial_id);
}
