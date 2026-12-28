/**
 * Credenciamento do corpo clínico (ADR-336).
 *  - O admin credencia o profissional cadastrado: conselho (ex.: CRM-SP 123456), especialidade, RQE (opcional),
 *    privilégios da lista e os documentos conferidos (diploma, registro no conselho, certidão ético-profissional,
 *    currículo e comprovante de especialidade); faltando algum → 422 DOCUMENTOS_PENDENTES. Vale 2 anos (o banco confere).
 *  - Um credenciamento ativo por profissional: a renovação desativa o anterior e cria outro; a suspensão desativa com
 *    o motivo (vai à auditoria). O banco só deixa desativar.
 *  - Painel: cada profissional ativo com a situação (credenciado, a vencer em 60 dias, vencido ou sem credenciamento).
 *  - Consulta `privilegio(db, profissional, privilegio)` para outros módulos.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { HOJE_SQL } from './dia.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const hoje = (ctx: Ctx) => new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
export const VALIDADE_DIAS = 730;
export const AVISO_DIAS = 60;
export const PRIVILEGIOS: Record<string, string> = { consulta: 'Consulta ambulatorial', internacao: 'Internação e visita', procedimento: 'Procedimentos à beira-leito',
  cirurgia: 'Cirurgia', sedacao: 'Sedação', anestesia: 'Anestesia', laudo: 'Laudo de exames', quimioterapia: 'Prescrição de quimioterapia' };
export const DOCUMENTOS: Record<string, string> = { diploma: 'Diploma', registro_conselho: 'Registro no conselho', certidao_etica: 'Certidão ético-profissional',
  curriculo: 'Currículo', especialidade: 'Comprovante de especialidade' };

export const credSchema = z.object({ profissional_id: z.string().uuid(), conselho: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}-[A-Z]{2} [0-9]{2,8}$/, 'Use o formato CRM-SP 123456'),
  especialidade: z.string().trim().min(3).max(80), rqe: z.string().regex(/^[0-9]{1,8}$/).optional(),
  privilegios: z.array(z.enum(Object.keys(PRIVILEGIOS) as [string, ...string[]])).min(1),
  documentos: z.object(Object.fromEntries(Object.keys(DOCUMENTOS).map((k) => [k, z.boolean()])) as Record<string, z.ZodBoolean>).strict(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const suspensaoSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

export async function credenciar(db: Db, ctx: Ctx, b: z.infer<typeof credSchema>) {
  const { rows: [p] } = await db.query(`SELECT id, name, active FROM professionals WHERE id = $1`, [b.profissional_id]);
  if (!p || !p.active) throw notFound('Profissional');
  const faltam = Object.entries(b.documentos).filter(([, v]) => !v).map(([k]) => DOCUMENTOS[k]);
  if (faltam.length) throw new AppError(422, 'DOCUMENTOS_PENDENTES', 'Documentos pendentes para o credenciamento', { faltam });
  const dia = b.data ?? hoje(ctx);
  if (dia > hoje(ctx)) throw new AppError(400, 'VALIDACAO', 'A data não pode ser futura');
  const { rows: [ant] } = await db.query(`SELECT id FROM clinical_credentials WHERE professional_id = $1 AND active FOR UPDATE`, [b.profissional_id]);
  if (ant) await db.query(`UPDATE clinical_credentials SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [ant.id, ator(ctx)]);
  const { rows: [r] } = await db.query(
    `INSERT INTO clinical_credentials (tenant_id, professional_id, council_number, specialty, rqe, privileges, granted_on, expires_on, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7::date,$7::date + 730,$8) RETURNING id, expires_on::text AS validade`,
    [ctx.tenantId, b.profissional_id, b.conselho, b.especialidade, b.rqe ?? null, [...new Set(b.privilegios)], dia, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_credential', entityId: r.id, action: ant ? 'renovacao' : 'credenciamento', diff: { ...b, anterior: ant?.id ?? null } });
  return { id: r.id as string, profissional: p.name, validade: r.validade, renovacao: !!ant };
}

export async function suspender(db: Db, ctx: Ctx, id: string, b: z.infer<typeof suspensaoSchema>) {
  const { rows: [c] } = await db.query(`SELECT id, active FROM clinical_credentials WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) throw notFound('Credenciamento');
  if (!c.active) throw new AppError(409, 'CREDENCIAMENTO_INATIVO', 'O credenciamento já está inativo');
  await db.query(`UPDATE clinical_credentials SET active = false, deactivated_at = now(), deactivated_by = $2 WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'clinical_credential', entityId: id, action: 'suspensao', reason: b.motivo });
  return { id, ativo: false };
}

export async function privilegio(db: Db, profissionalId: string, priv: string) {
  const { rows: [c] } = await db.query(`SELECT 1 FROM clinical_credentials WHERE professional_id = $1 AND active AND expires_on >= ${HOJE_SQL} AND $2 = ANY(privileges)`, [profissionalId, priv]);
  return !!c;
}

export async function painel(db: Db) {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.kind, c.id AS cred_id, c.council_number, c.specialty, c.rqe, c.privileges, c.granted_on::text AS desde, c.expires_on::text AS validade,
            (c.expires_on - ${HOJE_SQL}) AS dias
       FROM professionals p LEFT JOIN clinical_credentials c ON c.professional_id = p.id AND c.active
      WHERE p.active ORDER BY c.expires_on NULLS FIRST, p.name LIMIT 1000`);
  const itens = rows.map((r: any) => ({ profissional_id: r.id, nome: r.name, tipo: r.kind, credenciamento_id: r.cred_id, conselho: r.council_number, especialidade: r.specialty, rqe: r.rqe,
    privilegios: r.privileges ?? [], desde: r.desde, validade: r.validade, dias: r.dias,
    situacao: !r.cred_id ? 'sem_credenciamento' : r.dias < 0 ? 'vencido' : r.dias <= AVISO_DIAS ? 'a_vencer' : 'credenciado' }));
  const n = (s: string) => itens.filter((i) => i.situacao === s).length;
  return { privilegios: PRIVILEGIOS, documentos: DOCUMENTOS, resumo: { credenciados: n('credenciado'), a_vencer: n('a_vencer'), vencidos: n('vencido'), sem_credenciamento: n('sem_credenciamento') }, itens };
}
