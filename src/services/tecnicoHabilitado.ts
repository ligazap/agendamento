/**
 * Habilitação do técnico (ADR-290).
 *  - Cadastro (admin): técnico com o registro profissional (único entre os ativos); só desativado.
 *  - Habilitação por modalidade com a validade (admin); uma ativa por técnico e modalidade. A renovação troca a
 *    ativa (a anterior é desativada na mesma operação).
 *  - Configuração (admin): as modalidades em que o exame só fica "realizado" com o técnico registrado; uma ativa.
 *  - A equipe registra o técnico do exame (um por exame; só inserção): precisa estar ativo e habilitado na modalidade,
 *    com a validade no dia do exame (422 TECNICO_NAO_HABILITADO).
 *  - Exame da modalidade configurada marcado como realizado sem o técnico → 422 TECNICO_PENDENTE.
 *  - Painel: técnicos com as habilitações (vencidas e a vencer em 60 dias) e os exames por técnico no período.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const MODALIDADES = ['pet_ct', 'tomografia', 'ressonancia', 'ultrassom', 'mamografia'] as const;
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const configSchema = z.object({ modalidades: z.array(z.enum(MODALIDADES)).min(1).max(5) }).strict();
export const tecnicoSchema = z.object({ nome: z.string().trim().min(3).max(120), registro: z.string().trim().min(3).max(30) }).strict();
export const habilitacaoSchema = z.object({ modalidade: z.enum(MODALIDADES), validade: data }).strict();
export const exameSchema = z.object({ tecnico_id: z.string().uuid() }).strict();
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(30) }).strict();

const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });

export async function criarConfig(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM technologist_settings WHERE active`);
  if (dup) throw new AppError(409, 'CONFIGURACAO_EXISTENTE', 'Já existe uma configuração ativa: desative-a antes', { id: dup.id });
  const mods = [...new Set(b.modalidades)];
  const { rows: [c] } = await db.query(`INSERT INTO technologist_settings (tenant_id, modalities, created_by) VALUES ($1,$2,$3) RETURNING id`, [ctx.tenantId, mods, ator(ctx)]);
  await audit(db, ctx, { entity: 'technologist_setting', entityId: c.id, action: 'criacao', diff: { modalidades: mods } });
  return { id: c.id as string, modalidades: mods, ativa: true };
}

export async function desativarConfig(db: Db, ctx: Ctx, id: string) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM technologist_settings WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Configuração');
  if (!c.active) return { id, ativa: false, ja_desativada: true };
  await db.query(`UPDATE technologist_settings SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'technologist_setting', entityId: id, action: 'desativacao' });
  return { id, ativa: false };
}

export async function criarTecnico(db: Db, ctx: Ctx, b: z.infer<typeof tecnicoSchema>) {
  const { rows: [dup] } = await db.query(`SELECT id FROM technologists WHERE active AND upper(btrim(registration)) = upper(btrim($1))`, [b.registro]);
  if (dup) throw new AppError(409, 'REGISTRO_EXISTENTE', 'Já existe um técnico ativo com este registro', { id: dup.id });
  const { rows: [t] } = await db.query(`INSERT INTO technologists (tenant_id, name, registration, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.tenantId, b.nome, b.registro, ator(ctx)]);
  await audit(db, ctx, { entity: 'technologist', entityId: t.id, action: 'criacao', diff: b });
  return { id: t.id as string, ...b, ativo: true };
}

export async function desativarTecnico(db: Db, ctx: Ctx, id: string) {
  const { rows: [t] } = await db.query(`SELECT id, active FROM technologists WHERE id = $1 FOR UPDATE`, [id]);
  if (!t) throw notFound('Técnico');
  if (!t.active) return { id, ativo: false, ja_desativado: true };
  await db.query(`UPDATE technologist_qualifications SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE technologist_id = $1 AND active`, [id, ator(ctx)]);
  await db.query(`UPDATE technologists SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'technologist', entityId: id, action: 'desativacao' });
  return { id, ativo: false };
}

export async function habilitar(db: Db, ctx: Ctx, tecnicoId: string, b: z.infer<typeof habilitacaoSchema>) {
  const { rows: [t] } = await db.query(`SELECT id, active FROM technologists WHERE id = $1 FOR UPDATE`, [tecnicoId]);
  if (!t) throw notFound('Técnico');
  if (!t.active) throw new AppError(422, 'TECNICO_INATIVO', 'Técnico desativado');
  if (b.validade < hoje(ctx)) throw new AppError(422, 'VALIDADE_PASSADA', 'A validade já passou');
  const { rows: [ant] } = await db.query(`SELECT id, valid_until FROM technologist_qualifications WHERE technologist_id = $1 AND modality = $2 AND active FOR UPDATE`, [tecnicoId, b.modalidade]);
  if (ant) await db.query(`UPDATE technologist_qualifications SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [ant.id, ator(ctx)]);
  const { rows: [q] } = await db.query(
    `INSERT INTO technologist_qualifications (tenant_id, technologist_id, modality, valid_until, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [ctx.tenantId, tecnicoId, b.modalidade, b.validade, ator(ctx)]);
  await audit(db, ctx, { entity: 'technologist_qualification', entityId: q.id, action: ant ? 'renovacao' : 'criacao', diff: { tecnico: tecnicoId, ...b, anterior: ant?.valid_until ?? null } });
  return { id: q.id as string, tecnico_id: tecnicoId, ...b, renovacao: !!ant };
}

export async function registrarNoExame(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof exameSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.status::text AS status, pr.exam_modality AS modalidade, (a.start_at AT TIME ZONE $2)::date::text AS dia
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId, ctx.timezone]);
  if (!a) throw notFound('Agendamento');
  if (!['em_atendimento', 'realizado'].includes(a.status)) throw new AppError(422, 'EXAME_NAO_ATENDIDO', `Agendamento ${a.status}: o técnico é registrado no exame em atendimento`);
  const { rows: [dup] } = await db.query(`SELECT id FROM exam_technologists WHERE appointment_id = $1`, [appointmentId]);
  if (dup) throw new AppError(409, 'TECNICO_JA_REGISTRADO', 'O exame já tem o técnico', { id: dup.id });
  const { rows: [t] } = await db.query(
    `SELECT t.name, t.active, q.valid_until::text AS validade FROM technologists t
       LEFT JOIN technologist_qualifications q ON q.technologist_id = t.id AND q.active AND q.modality = $2 WHERE t.id = $1`, [b.tecnico_id, a.modalidade]);
  if (!t) throw notFound('Técnico');
  if (!t.active || !t.validade || t.validade < a.dia)
    throw new AppError(422, 'TECNICO_NAO_HABILITADO', `${t.name}: sem habilitação vigente na modalidade do exame${t.validade ? ` (venceu em ${t.validade})` : ''}`, { validade: t.validade ?? null });
  const { rows: [e] } = await db.query(`INSERT INTO exam_technologists (tenant_id, appointment_id, technologist_id, recorded_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ctx.tenantId, appointmentId, b.tecnico_id, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_technologist', entityId: e.id, action: 'registro', diff: { agendamento: appointmentId, ...b } });
  return { id: e.id as string, agendamento_id: appointmentId, tecnico_id: b.tecnico_id, tecnico: t.name };
}

/** Ao marcar como realizado. */
export async function exigirNoRealizado(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT pr.exam_modality AS modalidade, EXISTS (SELECT 1 FROM exam_technologists e WHERE e.appointment_id = a.id) AS tem
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN technologist_settings s ON s.active AND pr.exam_modality = ANY(s.modalities)
      WHERE a.id = $1`, [appointmentId]);
  if (r && !r.tem) throw new AppError(422, 'TECNICO_PENDENTE', 'Registre o técnico habilitado que realizou o exame');
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof periodoSchema>) {
  const { rows: [cfg] } = await db.query(`SELECT id, modalities FROM technologist_settings WHERE active LIMIT 1`);
  const { rows: ts } = await db.query(
    `SELECT t.id, t.name, t.registration, t.active,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'modalidade', x.modality, 'validade', x.valid_until,
               'dias', x.valid_until - (now() AT TIME ZONE $1)::date) ORDER BY x.modality) FROM technologist_qualifications x WHERE x.technologist_id = t.id AND x.active), '[]') AS hab,
            (SELECT count(*)::int FROM exam_technologists e WHERE e.technologist_id = t.id AND e.recorded_at >= now() - make_interval(days => $2::int)) AS exames
       FROM technologists t ORDER BY t.active DESC, t.name LIMIT 300`, [ctx.timezone, q.dias]);
  const itens = ts.map((t: any) => ({ id: t.id, nome: t.name, registro: t.registration, ativo: t.active, exames: t.exames,
    habilitacoes: t.hab.map((h: any) => ({ ...h, situacao: h.dias < 0 ? 'vencida' : h.dias <= 60 ? 'a_vencer' : 'vigente' })) }));
  const habs = itens.filter((t) => t.ativo).flatMap((t) => t.habilitacoes);
  return { dias: q.dias, configuracao: cfg ? { id: cfg.id, modalidades: cfg.modalities } : null,
    resumo: { tecnicos: itens.filter((t) => t.ativo).length, vencidas: habs.filter((h) => h.situacao === 'vencida').length, a_vencer: habs.filter((h) => h.situacao === 'a_vencer').length },
    itens };
}
