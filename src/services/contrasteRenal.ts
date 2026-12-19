/**
 * Função renal antes do contraste (ADR-226).
 *  - Vale para o procedimento cujo preparo usa contraste (preparos.requires_contrast), com a configuração ativa do hospital
 *    (padrão sugerido: filtração estimada ≥ 30 mL/min/1,73 m², creatinina de até 30 dias antes do exame). Sem configuração
 *    ativa, a regra não vale. A equipe clínica valida os números; o admin muda criando outra (a anterior só é desativada).
 *  - Filtração pela CKD-EPI 2021 (sem raça), com a última creatinina liberada no laboratório (analito CREAT), a idade na
 *    data do exame e o sexo do cadastro; sem sexo, vale o menor dos dois cálculos.
 *  - Na marcação: apto, ou marcado com pendência (sem creatinina válida, filtração abaixo do corte, sem data de nascimento).
 *    O canal automático (bot e portal) não marca com a filtração abaixo do corte (CONTRASTE_TFG_BAIXA).
 *  - No check-in a checagem é refeita; a pendência bloqueia (CONTRASTE_PENDENTE) até a creatinina válida ou a liberação
 *    médica (admin registra o médico e o motivo; definitiva).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const configSchema = z.object({
  tfg_minima: z.number().min(10).max(90),
  validade_dias: z.number().int().min(1).max(180),
}).strict();
export const liberarSchema = z.object({
  medico: z.string().trim().min(3).max(120),
  motivo: z.string().trim().min(5).max(500),
}).strict();
export const painelSchema = z.object({
  situacao: z.enum(['pendente', 'apto', 'liberado', 'todas']).optional(),
});

const MOTIVO_TXT: Record<string, string> = {
  sem_creatinina: 'sem creatinina liberada no prazo', tfg_baixa: 'filtração abaixo do corte', sem_idade: 'sem data de nascimento no cadastro',
};

/** CKD-EPI 2021 (sem raça), mL/min/1,73 m². */
export function tfgCkdEpi(creat: number, idade: number, sexo: 'F' | 'M' | null): number {
  const um = (s: 'F' | 'M') => {
    const k = s === 'F' ? 0.7 : 0.9, a = s === 'F' ? -0.241 : -0.302, r = creat / k;
    return 142 * Math.min(r, 1) ** a * Math.max(r, 1) ** -1.2 * 0.9938 ** idade * (s === 'F' ? 1.012 : 1);
  };
  const v = sexo ? um(sexo) : Math.min(um('F'), um('M'));
  return Math.round(v * 10) / 10;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM contrast_renal_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, tfg_minima: Number(c.min_egfr), validade_dias: c.validity_days,
    criada: { em: c.created_at, por: c.created_by }, desativada: c.deactivated_at ? { em: c.deactivated_at, por: c.deactivated_by } : null })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM contrast_renal_settings WHERE active`);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(
    `INSERT INTO contrast_renal_settings (tenant_id, min_egfr, validity_days, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, b.tfg_minima, b.validade_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_renal_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM contrast_renal_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da função renal');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE contrast_renal_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_renal_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

type Cfg = { id: string; min_egfr: number; validity_days: number };
type Aval = { status: 'apto' | 'pendente'; reason: string | null; creatinine: number | null; egfr: number | null; result_at: Date | null };

async function avaliar(db: Db, patientId: string, start: Date, cfg: Cfg): Promise<Aval> {
  const { rows: [p] } = await db.query(
    `SELECT p.birth_date::text AS nasc, pd.sex FROM patients p JOIN patients_data pd ON pd.id = p.id WHERE p.id = $1`, [patientId]);
  const { rows: [c] } = await db.query(
    `SELECT r.value, o.released_at FROM lab_results r JOIN lab_analytes a ON a.id = r.analyte_id JOIN lab_orders o ON o.id = r.order_id
      WHERE o.patient_id = $1 AND o.status = 'liberado' AND a.code = 'CREAT'
        AND o.released_at >= $2::timestamptz - make_interval(days => $3) AND o.released_at <= greatest($2::timestamptz, now())
      ORDER BY o.released_at DESC LIMIT 1`, [patientId, start, cfg.validity_days]);
  if (!c) return { status: 'pendente', reason: 'sem_creatinina', creatinine: null, egfr: null, result_at: null };
  const creat = Number(c.value);
  if (!p?.nasc) return { status: 'pendente', reason: 'sem_idade', creatinine: creat, egfr: null, result_at: c.released_at };
  const n = new Date(`${p.nasc}T12:00:00Z`), s = new Date(start);
  let idade = s.getUTCFullYear() - n.getUTCFullYear();
  if (s.getUTCMonth() < n.getUTCMonth() || (s.getUTCMonth() === n.getUTCMonth() && s.getUTCDate() < n.getUTCDate())) idade--;
  const egfr = tfgCkdEpi(creat, idade, p.sex === 'F' || p.sex === 'M' ? p.sex : null);
  return egfr >= Number(cfg.min_egfr) ? { status: 'apto', reason: null, creatinine: creat, egfr, result_at: c.released_at }
    : { status: 'pendente', reason: 'tfg_baixa', creatinine: creat, egfr, result_at: c.released_at };
}

const texto = (a: { status: string; reason: string | null; egfr: number | null }, corte: number) => a.status === 'apto'
  ? `Função renal para o contraste: apta (filtração ${a.egfr} mL/min/1,73 m²).`
  : `Função renal para o contraste pendente: ${MOTIVO_TXT[a.reason!]}${a.egfr != null ? ` (${a.egfr}; corte ${corte})` : ''}. O check-in fica bloqueado até a creatinina válida ou a liberação médica.`;

/** Na marcação (criarAgendamento, depois do INSERT): grava a checagem; devolve o aviso, ou null se a regra não vale. */
export async function aoMarcar(db: Db, ctx: Ctx, a: { appointmentId: string; patientId: string; preparoId: string | null; start: Date }) {
  if (!a.preparoId) return null;
  const { rows: [cfg] } = await db.query(
    `SELECT c.id, c.min_egfr, c.validity_days FROM contrast_renal_settings c, preparos pp
      WHERE c.active AND pp.id = $1 AND pp.requires_contrast`, [a.preparoId]);
  if (!cfg) return null;
  const av = await avaliar(db, a.patientId, a.start, cfg);
  if (ctx.isBot && av.reason === 'tfg_baixa')
    throw new AppError(422, 'CONTRASTE_TFG_BAIXA', 'Exame com contraste: a função renal precisa de avaliação da equipe. Fale com a recepção para marcar.');
  await db.query(
    `INSERT INTO contrast_renal_checks (tenant_id, appointment_id, patient_id, setting_id, status, reason, creatinine, egfr, result_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, a.appointmentId, a.patientId, cfg.id, av.status, av.reason, av.creatinine, av.egfr, av.result_at]);
  return texto(av, Number(cfg.min_egfr));
}

async function refazer(db: Db, ck: any) {
  const av = await avaliar(db, ck.patient_id, ck.start_at, { id: ck.setting_id, min_egfr: Number(ck.min_egfr), validity_days: ck.validity_days });
  await db.query(`UPDATE contrast_renal_checks SET status = $2, reason = $3, creatinine = $4, egfr = $5, result_at = $6, checked_at = now() WHERE id = $1`,
    [ck.id, av.status, av.reason, av.creatinine, av.egfr, av.result_at]);
  return av;
}

const CK = `SELECT k.*, a.start_at, s.min_egfr, s.validity_days FROM contrast_renal_checks k JOIN appointments a ON a.id = k.appointment_id
              JOIN contrast_renal_settings s ON s.id = k.setting_id`;

/** No check-in: refaz a checagem pendente; continua pendente → 422. */
export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const { rows: [ck] } = await db.query(`${CK} WHERE k.appointment_id = $1 FOR UPDATE OF k`, [appointmentId]);
  if (!ck || ck.status !== 'pendente') return;
  const av = await refazer(db, ck);
  if (av.status === 'pendente')
    throw new AppError(422, 'CONTRASTE_PENDENTE', `Exame com contraste: ${MOTIVO_TXT[av.reason!]}. Registre a creatinina no laboratório ou a liberação médica.`,
      { checagem_id: ck.id, motivo: av.reason, tfg: av.egfr });
}

export async function reavaliar(db: Db, ctx: Ctx, id: string) {
  const { rows: [ck] } = await db.query(`${CK} WHERE k.id = $1 FOR UPDATE OF k`, [id]);
  if (!ck) throw notFound('Checagem da função renal');
  if (ck.status === 'liberado') return { id, situacao: 'liberado', ja_liberado: true };
  const av = await refazer(db, ck);
  await audit(db, ctx, { entity: 'contrast_renal_check', entityId: id, action: 'reavaliacao', newStatus: av.status, diff: { motivo: av.reason, tfg: av.egfr } });
  return { id, situacao: av.status, motivo: av.reason, tfg: av.egfr, creatinina: av.creatinine };
}

export async function liberar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof liberarSchema>) {
  const { rows: [ck] } = await db.query(`SELECT id, status FROM contrast_renal_checks WHERE id = $1 FOR UPDATE`, [id]);
  if (!ck) throw notFound('Checagem da função renal');
  if (ck.status !== 'pendente') throw new AppError(422, 'CHECAGEM_NAO_PENDENTE', `A checagem está ${ck.status}: só a pendente é liberada`);
  await db.query(`UPDATE contrast_renal_checks SET status = 'liberado', released_physician = $2, released_reason = $3, released_by = $4, released_at = now()
                   WHERE id = $1`, [id, b.medico, b.motivo, ator(ctx)]);
  await audit(db, ctx, { entity: 'contrast_renal_check', entityId: id, action: 'liberacao', newStatus: 'liberado', reason: b.motivo, diff: { medico: b.medico } });
  return { id, situacao: 'liberado' };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof painelSchema>) {
  const sit = q.situacao ?? 'pendente';
  const { rows } = await db.query(
    `SELECT k.*, a.protocol, a.start_at, a.status::text AS ag_status, p.name, p.medical_record, pr.name AS exame, s.min_egfr
       FROM contrast_renal_checks k JOIN appointments a ON a.id = k.appointment_id JOIN patients p ON p.id = k.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN contrast_renal_settings s ON s.id = k.setting_id
      WHERE ($1 = 'todas' OR k.status = $1) AND a.status IN ('agendado','confirmado','em_atendimento','realizado')
      ORDER BY a.start_at LIMIT 300`, [sit]);
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE k.status = 'pendente')::int AS pendentes, count(*) FILTER (WHERE k.status = 'apto')::int AS aptos,
            count(*) FILTER (WHERE k.status = 'liberado')::int AS liberados
       FROM contrast_renal_checks k JOIN appointments a ON a.id = k.appointment_id
      WHERE a.status IN ('agendado','confirmado','em_atendimento') AND a.start_at >= now() - interval '1 day'`);
  return { situacao: sit, resumo: r, itens: rows.map((k: any) => ({ id: k.id, situacao: k.status, motivo: k.reason, motivo_texto: k.reason ? MOTIVO_TXT[k.reason] : null,
    creatinina: k.creatinine != null ? Number(k.creatinine) : null, tfg: k.egfr != null ? Number(k.egfr) : null, tfg_minima: Number(k.min_egfr),
    resultado_em: k.result_at, conferida_em: k.checked_at, agendamento: { id: k.appointment_id, protocolo: k.protocol, inicio: k.start_at, status: k.ag_status, exame: k.exame },
    paciente: { nome: k.name, prontuario: k.medical_record },
    liberacao: k.released_at ? { medico: k.released_physician, motivo: k.released_reason, por: k.released_by, em: k.released_at } : null })) };
}
