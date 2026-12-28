/**
 * Registro anestésico e recuperação (ADR-677), por cirurgia do mapa.
 *  - Avaliação pré-anestésica: ASA, peso e altura, via aérea (Mallampati), alergias conferidas, doenças, remédios, exames,
 *    técnica e consentimento. Pode ser refeita até a indução; vale a última.
 *  - Ficha: começa com a avaliação (não inapto), o consentimento, a 1ª fase da cirurgia segura (ADR-322), o paciente em
 *    sala e o jejum (8 h de sólidos, 2 h de líquidos claros). Emergência dispensa consentimento e jejum; jejum curto fora
 *    dela exige justificativa. Lançamentos com hora (sinais, drogas, fluidos, eventos), só de inserção, até o encerramento.
 *  - Recuperação: Aldrete (cinco itens de 0 a 2), dor e náusea. Alta pelo anestesista com Aldrete de 9 ou mais feito nos
 *    últimos 30 minutos; abaixo disso, com justificativa. Para casa exige acompanhante. A UTI recebe sem o Aldrete.
 *  - Cirurgia com ficha só vira "realizada" com a ficha encerrada e a alta da recuperação registrada.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { hojeEm } from './dia.js';
import { alergiasQueCasam } from './prontuario.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const JEJUM = { solidos_h: 8, liquidos_h: 2 } as const;
export const ALDRETE_ALTA = 9;
export const ALDRETE_VALE_MIN = 30;
export const TECNICAS = { geral: 'Geral', raqui: 'Raquianestesia', peridural: 'Peridural', bloqueio: 'Bloqueio periférico', sedacao: 'Sedação', combinada: 'Combinada', local: 'Local' } as const;
export const VIAS_AEREAS = { espontanea: 'Respiração espontânea', mascara: 'Máscara facial', mascara_laringea: 'Máscara laríngea', tubo_orotraqueal: 'Tubo orotraqueal', tubo_nasotraqueal: 'Tubo nasotraqueal', traqueostomia: 'Traqueostomia' } as const;
export const VIAS_DROGA = { iv: 'IV', inalatoria: 'Inalatória', im: 'IM', sc: 'SC', peridural: 'Peridural', subaracnoidea: 'Subaracnoidea', perineural: 'Perineural', topica: 'Tópica', outra: 'Outra' } as const;
export const DESTINOS = { enfermaria: 'Enfermaria', uti: 'UTI', domicilio: 'Casa' } as const;
export const ALDRETE = {
  atividade: { nome: 'Atividade motora', opcoes: ['Não move', 'Move 2 membros', 'Move os 4 membros'] },
  respiracao: { nome: 'Respiração', opcoes: ['Apneia', 'Dispneia ou respiração limitada', 'Respira fundo e tosse'] },
  circulacao: { nome: 'Circulação (PA em relação à de antes)', opcoes: ['Varia 50% ou mais', 'Varia de 20% a 49%', 'Varia menos de 20%'] },
  consciencia: { nome: 'Consciência', opcoes: ['Não responde', 'Desperta ao chamado', 'Lúcido e orientado'] },
  oxigenacao: { nome: 'Saturação', opcoes: ['Menor que 90% com oxigênio', 'Precisa de oxigênio para passar de 90%', 'Maior que 92% em ar ambiente'] },
} as const;
const chaves = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const texto = (max: number) => z.string().trim().min(3).max(max).optional();
const instante = z.string().datetime({ offset: true });

export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const avaliacaoSchema = z.object({
  anestesista_id: z.string().uuid(), asa: z.number().int().min(1).max(6), emergencia: z.boolean().default(false), peso: z.number().min(0.5).max(400), altura: z.number().min(30).max(250),
  mallampati: z.number().int().min(1).max(4).optional(), via_aerea_dificil: z.boolean(), via_aerea_nota: texto(500), alergias_conferidas: z.literal(true, { message: 'Confira as alergias do prontuário' }),
  historico: texto(1000), medicamentos: texto(1000), exames: texto(1000), tecnica: z.enum(chaves(TECNICAS)), consentimento: z.boolean(),
  conclusao: z.enum(['apto', 'apto_ressalvas', 'inapto']), conclusao_nota: texto(500),
}).strict().refine((b) => b.conclusao === 'apto' || !!b.conclusao_nota, { message: 'Descreva a ressalva ou o motivo', path: ['conclusao_nota'] })
  .refine((b) => !b.via_aerea_dificil || !!b.via_aerea_nota, { message: 'Descreva o plano para a via aérea difícil', path: ['via_aerea_nota'] });
export const inicioSchema = z.object({ anestesista_id: z.string().uuid(), tecnica: z.enum(chaves(TECNICAS)), via_aerea: z.enum(chaves(VIAS_AEREAS)), solidos_em: instante.optional(), liquidos_em: instante.optional(),
  justificativa_jejum: z.string().trim().min(10).max(300).optional() }).strict();
const em = { em: instante.optional() };
export const lancamentoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('sinais'), ...em, pas: z.number().int().min(20).max(300), pad: z.number().int().min(10).max(200), fc: z.number().int().min(0).max(300), spo2: z.number().int().min(0).max(100),
    etco2: z.number().int().min(0).max(150).optional(), temperatura: z.number().min(25).max(45).optional() }).strict(),
  z.object({ tipo: z.literal('droga'), ...em, nome: z.string().trim().min(2).max(120), dose: z.string().trim().min(1).max(60), via: z.enum(chaves(VIAS_DROGA)), ciente_alergia: z.boolean().default(false) }).strict(),
  z.object({ tipo: z.literal('fluido'), ...em, nome: z.string().trim().min(2).max(120), volume_ml: z.number().int().min(1).max(20000), sentido: z.enum(['entrada', 'saida']) }).strict(),
  z.object({ tipo: z.literal('evento'), ...em, descricao: z.string().trim().min(3).max(500) }).strict(),
]);
export const encerrarSchema = z.object({ observacao: texto(1000) }).strict();
const item = z.number().int().min(0).max(2);
export const aldreteSchema = z.object({ atividade: item, respiracao: item, circulacao: item, consciencia: item, oxigenacao: item, dor: z.number().int().min(0).max(10), nausea: z.boolean(), observacao: texto(500) }).strict();
export const altaSchema = z.object({ anestesista_id: z.string().uuid(), destino: z.enum(chaves(DESTINOS)), acompanhante: z.string().trim().min(3).max(120).optional(), justificativa: z.string().trim().min(10).max(500).optional() }).strict()
  .refine((b) => b.destino !== 'domicilio' || !!b.acompanhante, { message: 'Alta para casa exige o acompanhante', path: ['acompanhante'] });

// ---------------------------------------------------------------- leitura

const SQL = `SELECT s.id, s.map_status, s.anesthesia_type, s.laterality, s.rpa_start, a.id AS appointment_id, a.protocol, a.start_at, a.patient_id, p.name AS paciente, p.medical_record AS prontuario, pr.name AS procedimento, r.name AS sala
  FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id`;
type Avaliacao = ReturnType<typeof avalView>;
const avalView = (v: any) => ({ id: v.id as string, anestesista: v.anestesista as string, asa: v.asa as number, emergencia: v.emergency as boolean, peso: Number(v.weight_kg), altura: Number(v.height_cm), imc: Math.round((Number(v.weight_kg) / (Number(v.height_cm) / 100) ** 2) * 10) / 10,
  mallampati: v.mallampati as number | null, via_aerea_dificil: v.difficult_airway as boolean, via_aerea_nota: v.airway_notes as string | null, historico: v.history as string | null, medicamentos: v.medications as string | null, exames: v.exams as string | null,
  tecnica: v.technique as keyof typeof TECNICAS, consentimento: v.consent as boolean, conclusao: v.conclusion as 'apto' | 'apto_ressalvas' | 'inapto', conclusao_nota: v.conclusion_notes as string | null, por: v.created_by as string, em: v.created_at as Date });
const lancView = (e: any) => ({ id: e.id as string, tipo: e.kind as string, em: e.at as Date, por: e.created_by as string, pas: e.systolic, pad: e.diastolic, fc: e.heart_rate, spo2: e.spo2, etco2: e.etco2, temperatura: e.temperature === null ? null : Number(e.temperature),
  nome: e.name, dose: e.dose, via: e.route ? VIAS_DROGA[e.route as keyof typeof VIAS_DROGA] : null, volume_ml: e.volume_ml, sentido: e.direction, descricao: e.description });
const aldView = (x: any) => ({ id: x.id as string, em: x.recorded_at as Date, por: x.recorded_by as string, atividade: x.activity as number, respiracao: x.respiration as number, circulacao: x.circulation as number, consciencia: x.consciousness as number, oxigenacao: x.oxygenation as number,
  total: x.total as number, dor: x.pain as number, nausea: x.nausea as boolean, observacao: x.notes as string | null });

async function montar(db: Db, linhas: any[]) {
  if (!linhas.length) return [];
  const ids = [linhas.map((l) => l.id)];
  const { rows: av } = await db.query(`SELECT v.*, m.name AS anestesista FROM preanesthetic_assessments v JOIN professionals m ON m.id = v.anesthetist_id WHERE v.surgery_id = ANY($1) ORDER BY v.created_at`, ids);
  const { rows: fi } = await db.query(`SELECT f.*, m.name AS anestesista FROM anesthesia_records f JOIN professionals m ON m.id = f.anesthetist_id WHERE f.surgery_id = ANY($1)`, ids);
  const { rows: al } = await db.query(`SELECT * FROM pacu_scores WHERE surgery_id = ANY($1) ORDER BY recorded_at`, ids);
  const { rows: dc } = await db.query(`SELECT d.*, m.name AS anestesista FROM pacu_discharges d JOIN professionals m ON m.id = d.anesthetist_id WHERE d.surgery_id = ANY($1)`, ids);
  return linhas.map((s) => {
    const avs = av.filter((x: any) => x.surgery_id === s.id).map(avalView), f = fi.find((x: any) => x.surgery_id === s.id), als = al.filter((x: any) => x.surgery_id === s.id).map(aldView), d = dc.find((x: any) => x.surgery_id === s.id);
    const avaliacao: Avaliacao | null = avs.at(-1) ?? null;
    const etapa = d ? 'liberado' : f?.ended_at ? 'recuperacao' : f ? 'anestesia' : avaliacao?.conclusao === 'inapto' ? 'inapto' : avaliacao ? 'avaliado' : 'sem_avaliacao';
    return {
      id: s.id as string, protocolo: s.protocol as string, inicio: s.start_at as Date, sala: s.sala as string, status_mapa: s.map_status as string, paciente: { id: s.patient_id as string, nome: s.paciente as string, prontuario: s.prontuario as string | null },
      procedimento: s.procedimento as string, lateralidade: s.laterality as string | null, anestesia_prevista: s.anesthesia_type as string | null, etapa, avaliacao, avaliacoes: avs.length,
      ficha: f ? { id: f.id as string, anestesista: f.anestesista as string, tecnica: f.technique as keyof typeof TECNICAS, via_aerea: VIAS_AEREAS[f.airway as keyof typeof VIAS_AEREAS], solidos_em: f.solids_at as Date | null, liquidos_em: f.liquids_at as Date | null,
        justificativa_jejum: f.fasting_reason as string | null, inicio: f.started_at as Date, fim: f.ended_at as Date | null, observacao: f.end_notes as string | null } : null,
      aldrete: als, ultimo_aldrete: als.at(-1) ?? null, minutos_rpa: s.map_status === 'rpa' && !d ? Math.max(0, Math.floor((Date.now() - new Date(s.rpa_start).getTime()) / 60000)) : null,
      alta: d ? { em: d.created_at as Date, por: d.created_by as string, anestesista: d.anestesista as string, destino: d.destination as keyof typeof DESTINOS, acompanhante: d.companion as string | null, justificativa: d.justification as string | null } : null,
    };
  });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? hojeEm(ctx.timezone);
  // as do dia e quem ainda está na recuperação, seja de que dia for
  const { rows } = await db.query(`${SQL} WHERE s.map_status <> 'suspenso' AND ((a.start_at AT TIME ZONE $2)::date = $1
      OR (s.map_status = 'rpa' AND EXISTS (SELECT 1 FROM anesthesia_records f WHERE f.surgery_id = s.id) AND NOT EXISTS (SELECT 1 FROM pacu_discharges d WHERE d.surgery_id = s.id)))
      ORDER BY a.start_at LIMIT 200`, [dia, ctx.timezone]);
  const itens = await montar(db, rows), n = (e: string) => itens.filter((i) => i.etapa === e).length;
  return { data: dia, tecnicas: TECNICAS, vias_aereas: VIAS_AEREAS, vias_droga: VIAS_DROGA, destinos: DESTINOS, aldrete: ALDRETE, aldrete_alta: ALDRETE_ALTA, jejum: JEJUM,
    resumo: { cirurgias: itens.length, sem_avaliacao: n('sem_avaliacao'), em_anestesia: n('anestesia'), na_recuperacao: itens.filter((i) => i.status_mapa === 'rpa' && !i.alta).length, liberados: n('liberado') }, itens };
}
export async function ver(db: Db, id: string) {
  const { rows } = await db.query(`${SQL} WHERE s.id = $1`, [id]);
  if (!rows[0]) throw notFound('Cirurgia');
  const [c] = await montar(db, rows);
  const { rows: es } = c.ficha ? await db.query(`SELECT * FROM anesthesia_entries WHERE record_id = $1 ORDER BY at, created_at`, [c.ficha.id]) : { rows: [] as any[] };
  const { rows: alergias } = await db.query(`SELECT substance, severity FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' ORDER BY substance`, [c.paciente.id]);
  const soma = (d: string) => es.filter((e: any) => e.direction === d).reduce((t: number, e: any) => t + e.volume_ml, 0);
  return { ...c, alergias: alergias.map((a: any) => ({ substancia: a.substance as string, gravidade: a.severity as string })), lancamentos: es.map(lancView), balanco: { entradas_ml: soma('entrada'), saidas_ml: soma('saida') } };
}

// ---------------------------------------------------------------- escrita

async function cirurgia(db: Db, id: string) {
  const { rows: [s] } = await db.query(`SELECT s.id, s.map_status, a.patient_id FROM surgeries s JOIN appointments a ON a.id = s.appointment_id WHERE s.id = $1 FOR UPDATE OF s`, [id]);
  if (!s) throw notFound('Cirurgia');
  if (s.map_status === 'suspenso') throw new AppError(422, 'CIRURGIA_SUSPENSA', 'Cirurgia suspensa');
  const { rows: [f] } = await db.query(`SELECT * FROM anesthesia_records WHERE surgery_id = $1`, [id]);
  return { s, f };
}
async function anestesista(db: Db, id: string) {
  const { rows: [m] } = await db.query(`SELECT name FROM professionals WHERE id = $1 AND kind = 'anestesista' AND active`, [id]);
  if (!m) throw new AppError(422, 'ANESTESISTA_INVALIDO', 'Informe um anestesista ativo');
}

export async function avaliar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof avaliacaoSchema>) {
  const { f } = await cirurgia(db, id);
  if (f) throw new AppError(409, 'ANESTESIA_INICIADA', 'A anestesia já começou: a avaliação não muda mais');
  await anestesista(db, b.anestesista_id);
  const { rows: [r] } = await db.query(
    `INSERT INTO preanesthetic_assessments (tenant_id, surgery_id, anesthetist_id, asa, emergency, weight_kg, height_cm, mallampati, difficult_airway, airway_notes, allergies_checked, history, medications, exams,
        technique, consent, conclusion, conclusion_notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [ctx.tenantId, id, b.anestesista_id, b.asa, b.emergencia, b.peso, b.altura, b.mallampati ?? null, b.via_aerea_dificil, b.via_aerea_nota ?? null, b.historico ?? null, b.medicamentos ?? null, b.exames ?? null,
     b.tecnica, b.consentimento, b.conclusao, b.conclusao_nota ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'avaliacao', diff: { avaliacao: r.id, asa: b.asa, emergencia: b.emergencia, via_aerea_dificil: b.via_aerea_dificil, conclusao: b.conclusao } });
  return ver(db, id);
}

export async function iniciar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof inicioSchema>) {
  const { s, f } = await cirurgia(db, id);
  if (f) throw new AppError(409, 'ANESTESIA_INICIADA', 'A ficha desta cirurgia já foi aberta');
  if (s.map_status !== 'em_sala') throw new AppError(422, 'PACIENTE_FORA_DA_SALA', 'Faça o check-in na sala antes de iniciar a anestesia');
  const { rows: [v] } = await db.query(`SELECT * FROM preanesthetic_assessments WHERE surgery_id = $1 ORDER BY created_at DESC LIMIT 1`, [id]);
  if (!v) throw new AppError(422, 'AVALIACAO_PENDENTE', 'Registre a avaliação pré-anestésica antes da indução');
  if (v.conclusion === 'inapto') throw new AppError(422, 'PACIENTE_INAPTO', `Avaliação pré-anestésica: inapto (${v.conclusion_notes})`);
  if (!v.consent && !v.emergency) throw new AppError(422, 'CONSENTIMENTO_PENDENTE', 'Falta o consentimento para a anestesia: refaça a avaliação com ele assinado');
  if (!(await db.query(`SELECT 1 FROM safe_surgery_checks WHERE surgery_id = $1 AND phase = 'sign_in'`, [id])).rowCount)
    throw new AppError(422, 'CIRURGIA_SEGURA_PENDENTE', 'Registre antes a fase "Antes da indução anestésica" da cirurgia segura');
  await anestesista(db, b.anestesista_id);
  const agora = Date.now(), horas = (d?: string) => (d ? (agora - Date.parse(d)) / 3600000 : null);
  const hs = horas(b.solidos_em), hl = horas(b.liquidos_em);
  if ((hs ?? 0) < 0 || (hl ?? 0) < 0) throw new AppError(422, 'HORARIO_FUTURO', 'O horário do jejum não pode ser no futuro');
  if (!v.emergency) {
    if (hs === null || hl === null) throw new AppError(422, 'JEJUM_OBRIGATORIO', 'Informe a hora da última refeição e do último líquido');
    const curto = [...(hs < JEJUM.solidos_h ? [`sólidos há ${hs.toFixed(1).replace('.', ',')} h (mínimo ${JEJUM.solidos_h} h)`] : []), ...(hl < JEJUM.liquidos_h ? [`líquidos há ${hl.toFixed(1).replace('.', ',')} h (mínimo ${JEJUM.liquidos_h} h)`] : [])];
    if (curto.length && !b.justificativa_jejum) throw new AppError(422, 'JEJUM_INSUFICIENTE', `Jejum insuficiente: ${curto.join('; ')}. Aguarde ou justifique`);
  }
  const { rows: [r] } = await db.query(
    `INSERT INTO anesthesia_records (tenant_id, surgery_id, assessment_id, anesthetist_id, technique, airway, solids_at, liquids_at, fasting_reason, started_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ctx.tenantId, id, v.id, b.anestesista_id, b.tecnica, b.via_aerea, b.solidos_em ?? null, b.liquidos_em ?? null, b.justificativa_jejum ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'inicio', reason: b.justificativa_jejum, diff: { ficha: r.id, tecnica: b.tecnica, via_aerea: b.via_aerea } });
  return ver(db, id);
}

async function fichaAberta(db: Db, id: string) {
  const { s, f } = await cirurgia(db, id);
  if (!f) throw new AppError(422, 'ANESTESIA_NAO_INICIADA', 'Abra a ficha da anestesia antes');
  if (f.ended_at) throw new AppError(409, 'FICHA_ENCERRADA', 'A ficha da anestesia já foi encerrada');
  return { s, f };
}
export async function lancar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof lancamentoSchema>) {
  const { s, f } = await fichaAberta(db, id);
  const quando = b.em ? new Date(b.em) : new Date();
  if (quando.getTime() > Date.now() + 60_000 || quando.getTime() < new Date(f.started_at).getTime() - 60_000) throw new AppError(422, 'HORARIO_INVALIDO', 'A hora do lançamento vai do início da anestesia até agora');
  const avisos: string[] = [];
  if (b.tipo === 'droga') {
    const [al] = await alergiasQueCasam(db, s.patient_id, [b.nome]);
    if (al && !b.ciente_alergia) throw new AppError(409, 'ALERGIA_REGISTRADA', `ALERGIA a ${al.substancia} (${al.gravidade}: ${al.reacao}). Confirme que está ciente para lançar`);
    if (al) avisos.push(`Lançada com ciência da alergia a ${al.substancia}`);
  }
  if (b.tipo === 'sinais') {
    if (b.pad > b.pas) throw new AppError(422, 'PRESSAO_INVALIDA', 'A pressão diastólica não pode ser maior que a sistólica');
    if (b.spo2 < 90) avisos.push(`Saturação de ${b.spo2}%`);
    if (b.pas < 90) avisos.push(`Pressão sistólica de ${b.pas} mmHg`);
    if (b.fc < 45 || b.fc > 130) avisos.push(`Frequência cardíaca de ${b.fc} bpm`);
  }
  const x = b as Partial<Record<string, any>>;
  const { rows: [r] } = await db.query(
    `INSERT INTO anesthesia_entries (tenant_id, record_id, kind, at, systolic, diastolic, heart_rate, spo2, etco2, temperature, name, dose, route, volume_ml, direction, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [ctx.tenantId, f.id, b.tipo, quando.toISOString(), x.pas ?? null, x.pad ?? null, x.fc ?? null, x.spo2 ?? null, x.etco2 ?? null, x.temperatura ?? null, x.nome ?? null, x.dose ?? null, x.via ?? null, x.volume_ml ?? null, x.sentido ?? null, x.descricao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'lancamento', diff: { lancamento: r.id, tipo: b.tipo, ...(avisos.length ? { avisos } : {}) } });
  return { ...lancView(r), avisos };
}
export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const { f } = await fichaAberta(db, id);
  if (!(await db.query(`SELECT 1 FROM anesthesia_entries WHERE record_id = $1 AND kind = 'sinais' LIMIT 1`, [f.id])).rowCount) throw new AppError(422, 'SEM_SINAIS', 'Lance ao menos uma vez os sinais vitais antes de encerrar');
  await db.query(`UPDATE anesthesia_records SET ended_at = now(), ended_by = $2, end_notes = $3 WHERE id = $1`, [f.id, ator(ctx), b.observacao ?? null]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'encerramento', diff: { ficha: f.id } });
  return ver(db, id);
}

const jaLiberado = async (db: Db, id: string) => {
  if ((await db.query(`SELECT 1 FROM pacu_discharges WHERE surgery_id = $1`, [id])).rowCount) throw new AppError(409, 'ALTA_REGISTRADA', 'O paciente já teve alta da recuperação');
};
export async function pontuar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof aldreteSchema>) {
  const { s } = await cirurgia(db, id);
  await jaLiberado(db, id);
  if (s.map_status !== 'rpa') throw new AppError(422, 'FORA_DA_RECUPERACAO', 'Envie o paciente para a recuperação (mapa cirúrgico) antes de pontuar');
  const { rows: [r] } = await db.query(
    `INSERT INTO pacu_scores (tenant_id, surgery_id, activity, respiration, circulation, consciousness, oxygenation, pain, nausea, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, id, b.atividade, b.respiracao, b.circulacao, b.consciencia, b.oxigenacao, b.dor, b.nausea, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'aldrete', diff: { total: r.total, dor: b.dor } });
  return { ...aldView(r), pode_ter_alta: r.total >= ALDRETE_ALTA };
}
export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof altaSchema>) {
  const { s, f } = await cirurgia(db, id);
  await jaLiberado(db, id);
  if (!f) throw new AppError(422, 'ANESTESIA_NAO_INICIADA', 'Esta cirurgia não tem ficha de anestesia');
  if (!f.ended_at) throw new AppError(422, 'FICHA_ABERTA', 'Encerre a ficha da anestesia antes da alta');
  await anestesista(db, b.anestesista_id);
  let scoreId: string | null = null, total: number | null = null;
  if (b.destino === 'uti') {
    if (!['em_sala', 'rpa'].includes(s.map_status)) throw new AppError(422, 'FORA_DA_RECUPERACAO', 'O paciente não está na sala nem na recuperação');
  } else {
    if (s.map_status !== 'rpa') throw new AppError(422, 'FORA_DA_RECUPERACAO', 'O paciente não está na recuperação');
    const { rows: [u] } = await db.query(`SELECT id, total, extract(epoch FROM now() - recorded_at) / 60 AS minutos FROM pacu_scores WHERE surgery_id = $1 ORDER BY recorded_at DESC LIMIT 1`, [id]);
    if (!u) throw new AppError(422, 'ALDRETE_PENDENTE', 'Pontue a escala de Aldrete antes da alta');
    if (Number(u.minutos) > ALDRETE_VALE_MIN) throw new AppError(422, 'ALDRETE_VENCIDO', `O último Aldrete tem mais de ${ALDRETE_VALE_MIN} minutos: pontue de novo`);
    if (u.total < ALDRETE_ALTA && !b.justificativa) throw new AppError(422, 'ALDRETE_INSUFICIENTE', `Aldrete de ${u.total}: a alta pede ${ALDRETE_ALTA} ou mais. Aguarde, envie à UTI ou justifique`);
    scoreId = u.id; total = u.total;
  }
  await db.query(`INSERT INTO pacu_discharges (tenant_id, surgery_id, anesthetist_id, destination, score_id, companion, justification, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, id, b.anestesista_id, b.destino, scoreId, b.acompanhante ?? null, b.justificativa ?? null, ator(ctx)]);
  await db.query(`UPDATE surgeries SET rpa_end = now() WHERE id = $1 AND map_status = 'rpa'`, [id]);
  await audit(db, ctx, { entity: 'anesthesia', entityId: id, action: 'alta_rpa', reason: b.justificativa, diff: { destino: b.destino, aldrete: total } });
  return ver(db, id);
}

/** Cirurgia com ficha de anestesia só vira "realizada" depois da alta da recuperação. */
export async function exigirNoRealizado(db: Db, appointmentId: string) {
  const { rows: [x] } = await db.query(
    `SELECT f.ended_at, EXISTS (SELECT 1 FROM pacu_discharges d WHERE d.surgery_id = s.id) AS alta FROM surgeries s JOIN anesthesia_records f ON f.surgery_id = s.id WHERE s.appointment_id = $1`, [appointmentId]);
  if (!x) return;   // sem ficha: a cirurgia segue como antes
  if (!x.ended_at) throw new AppError(422, 'FICHA_ABERTA', 'Encerre a ficha da anestesia antes de concluir a cirurgia');
  if (!x.alta) throw new AppError(422, 'ALTA_RPA_PENDENTE', 'Registre a alta da recuperação pós-anestésica antes de concluir a cirurgia');
}
