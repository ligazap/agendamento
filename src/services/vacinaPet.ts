/**
 * Vacina antes do PET-CT (ADR-245).
 *  - A vacina recente ativa linfonodos (axila, pescoço) e pode dar falso positivo no PET-CT. O admin define a janela
 *    (3 a 90 dias antes do exame); uma configuração ativa, só desativada. Sem ela, a regra não vale.
 *  - Na marcação do PET-CT: aviso com as vacinas da janela (registro de imunização), a data e o local.
 *  - Check-in do PET-CT com vacina na janela: 422 VACINA_RECENTE_PENDENTE até a equipe registrar a ciência, com o braço
 *    da injeção do radiofármaco (o oposto ao da vacina) — uma vez, só inserção.
 *  - Painel do dia: os PET-CT com vacina recente e a ciência.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const MODALIDADE = 'pet_ct';

export const configSchema = z.object({ janela_dias: z.number().int().min(3).max(90) }).strict();
export const cienciaSchema = z.object({ braco_injecao: z.enum(['esquerdo', 'direito', 'outro']), observacao: z.string().trim().min(3).max(500).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** Vacinas do paciente `p` nos `$dias` antes de `t` (até `t`). */
const VACINAS = (p: string, t: string, dias: string) => `(SELECT jsonb_agg(jsonb_build_object('vacina', v.name, 'em', i.applied_at, 'local', i.site) ORDER BY i.applied_at DESC)
   FROM immunizations i JOIN vaccines v ON v.id = i.vaccine_id
  WHERE i.patient_id = ${p} AND i.applied_at <= ${t} AND i.applied_at > ${t} - make_interval(days => ${dias}))`;

async function janela(db: Db) {
  const { rows: [c] } = await db.query(`SELECT id, window_days FROM pet_vaccine_settings WHERE active LIMIT 1`);
  return c as { id: string; window_days: number } | undefined;
}

export async function configs(db: Db) {
  const { rows } = await db.query(`SELECT * FROM pet_vaccine_settings ORDER BY active DESC, created_at DESC LIMIT 50`);
  return { itens: rows.map((c: any) => ({ id: c.id, ativa: c.active, janela_dias: c.window_days, criada: { em: c.created_at, por: c.created_by } })) };
}

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const dup = await janela(db);
  if (dup) throw new AppError(409, 'REGRA_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const { rows: [c] } = await db.query(`INSERT INTO pet_vaccine_settings (tenant_id, window_days, created_by) VALUES ($1,$2,$3) RETURNING id`,
    [ctx.tenantId, b.janela_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_vaccine_setting', entityId: c.id, action: 'criacao', diff: b });
  return { id: c.id as string, ...b, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM pet_vaccine_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração da vacina antes do PET-CT');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE pet_vaccine_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_vaccine_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

const lista = (vs: any[]) => vs.map((v) => `${v.vacina} em ${new Date(v.em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (${v.local})`).join('; ');

/** Na marcação (depois do INSERT): aviso. */
export async function aoMarcar(db: Db, a: { patientId: string; modalidade: string | null; start: Date }) {
  if (a.modalidade !== MODALIDADE) return null;
  const cfg = await janela(db);
  if (!cfg) return null;
  const { rows: [r] } = await db.query(`SELECT ${VACINAS('$1::uuid', '$2::timestamptz', '$3::int')} AS v`, [a.patientId, a.start, cfg.window_days]);
  if (!r.v) return null;
  return `Vacina recente antes do PET-CT: ${lista(r.v)}. Avise o médico nuclear; injete o radiofármaco no braço oposto. O check-in pede a ciência.`;
}

async function estado(db: Db, appointmentId: string, dias: number) {
  const { rows: [r] } = await db.query(
    `SELECT a.id, a.patient_id, a.status::text AS status, pr.exam_modality, ${VACINAS('a.patient_id', 'a.start_at', '$2::int')} AS vacinas,
            (SELECT jsonb_build_object('braco', k.injection_arm, 'por', k.acknowledged_by, 'em', k.acknowledged_at) FROM pet_vaccine_acks k WHERE k.appointment_id = a.id) AS ciencia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1`, [appointmentId, dias]);
  return r;
}

export async function registrarCiencia(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof cienciaSchema>) {
  const cfg = await janela(db);
  const e = cfg ? await estado(db, appointmentId, cfg.window_days) : await estado(db, appointmentId, 0);
  if (!e) throw notFound('Agendamento');
  if (!cfg || e.exam_modality !== MODALIDADE || !e.vacinas) throw new AppError(422, 'VACINA_NAO_EXIGIDA', 'Não há vacina recente para este exame');
  if (e.ciencia) throw new AppError(409, 'VACINA_JA_REGISTRADA', 'A ciência da vacina deste exame já foi registrada', { ciencia: e.ciencia });
  const { rows: [k] } = await db.query(
    `INSERT INTO pet_vaccine_acks (tenant_id, appointment_id, patient_id, vaccines, injection_arm, notes, acknowledged_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, appointmentId, e.patient_id, JSON.stringify(e.vacinas), b.braco_injecao, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'pet_vaccine_ack', entityId: k.id, action: 'ciencia', diff: { agendamento_id: appointmentId, ...b } });
  return { id: k.id as string, agendamento_id: appointmentId, vacinas: e.vacinas, braco_injecao: b.braco_injecao };
}

export async function exigirNoCheckin(db: Db, appointmentId: string) {
  const cfg = await janela(db);
  if (!cfg) return;
  const e = await estado(db, appointmentId, cfg.window_days);
  if (!e || e.exam_modality !== MODALIDADE || !e.vacinas || e.ciencia) return;
  throw new AppError(422, 'VACINA_RECENTE_PENDENTE', `Vacina recente (${lista(e.vacinas)}): registre a ciência e o braço da injeção antes do check-in do PET-CT`,
    { vacinas: e.vacinas });
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const cfg = await janela(db);
  if (!cfg) return { data: dia, janela_dias: null, resumo: { exames: 0, sem_ciencia: 0 }, itens: [] };
  const { rows } = await db.query(
    `SELECT * FROM (SELECT a.id, a.protocol, a.start_at, a.status::text AS status, p.name, p.medical_record, pr.name AS exame,
            ${VACINAS('a.patient_id', 'a.start_at', '$4::int')} AS vacinas,
            (SELECT jsonb_build_object('braco', k.injection_arm, 'por', k.acknowledged_by, 'em', k.acknowledged_at) FROM pet_vaccine_acks k WHERE k.appointment_id = a.id) AS ciencia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id AND pr.exam_modality = $3 JOIN patients p ON p.id = a.patient_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND a.status IN ('agendado','confirmado','em_atendimento','realizado')) x
      WHERE vacinas IS NOT NULL ORDER BY start_at LIMIT 300`, [dia, ctx.timezone, MODALIDADE, cfg.window_days]);
  const itens = rows.map((r: any) => ({ id: r.id, protocolo: r.protocol, inicio: r.start_at, status: r.status, exame: r.exame,
    paciente: { nome: r.name, prontuario: r.medical_record }, vacinas: r.vacinas, ciencia: r.ciencia }));
  return { data: dia, janela_dias: cfg.window_days, resumo: { exames: itens.length, sem_ciencia: itens.filter((i) => !i.ciencia).length }, itens };
}
