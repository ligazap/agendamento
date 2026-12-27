/**
 * Laudo de exame no portal do paciente (ADR-652).
 *  - O texto do laudo fica no RIS/PACS (ver 014_laudos.sql). Aqui a equipe anexa o ARQUIVO (PDF) do laudo a um exame já
 *    LIBERADO e SEM achado crítico; o paciente baixa pelo portal.
 *  - Achado crítico nunca vai ao portal: o médico comunica antes (mesma regra do painel). O sinalizador `portal`
 *    liga/desliga a disponibilidade sem apagar o arquivo; o arquivo é imutável (só a retirada, uma vez). Tudo auditado.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const base64 = z.string().max(3_000_000).regex(/^[A-Za-z0-9+/]+=*$/, 'arquivo inválido');

export const anexarSchema = z.object({
  nome_arquivo: z.string().trim().min(1).max(160),
  conteudo: base64,
  portal: z.boolean().default(true),
}).strict();
export const portalSchema = z.object({ portal: z.boolean() }).strict();
export const removerSchema = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();

/** Carrega o exame (laudo) pelo agendamento e garante que pode ir ao portal. */
async function exameLiberado(db: Db, appointmentId: string) {
  const { rows: [x] } = await db.query(
    `SELECT a.id, a.patient_id, a.protocol, pr.name AS procedimento,
            to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY') AS data_exame,
            r.status, r.critical, r.released_at
       FROM appointments a JOIN tenants t ON t.id = a.tenant_id
       JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN exam_reports r ON r.appointment_id = a.id
      WHERE a.id = $1 AND a.type = 'exame'`, [appointmentId]);
  if (!x) throw notFound('Exame');
  if (x.status !== 'liberado' && x.status !== 'entregue') throw new AppError(409, 'LAUDO_NAO_LIBERADO', 'O laudo ainda não foi liberado');
  if (x.critical) throw new AppError(409, 'LAUDO_CRITICO', 'Laudo com achado crítico não vai ao portal: o médico comunica antes');
  return x;
}

export async function anexar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof anexarSchema>) {
  const x = await exameLiberado(db, appointmentId);
  const buf = Buffer.from(b.conteudo, 'base64');
  if (buf.length > 2 * 1024 * 1024) throw new AppError(413, 'ARQUIVO_GRANDE', 'O arquivo passa de 2 MB');
  if (buf.length < 100 || buf.subarray(0, 5).toString() !== '%PDF-') throw new AppError(400, 'ARQUIVO_INVALIDO', 'O arquivo não é um PDF válido');
  const { rows: [r] } = await db.query(
    `INSERT INTO exam_report_files (tenant_id, appointment_id, patient_id, file_name, mime, size_bytes, content, sha256, portal, uploaded_by)
     VALUES ($1,$2,$3,$4,'application/pdf',$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, appointmentId, x.patient_id, b.nome_arquivo.replace(/[\\/:*?"<>|]/g, '_'), buf.length, buf, sha(buf), b.portal, ator(ctx)]);
  await audit(db, ctx, { entity: 'exam_report_file', entityId: r.id, action: 'anexo',
    diff: { agendamento: appointmentId, paciente: x.patient_id, bytes: buf.length, portal: b.portal } });
  return (await listar(db, ctx, appointmentId)).find((f) => f.id === r.id)!;
}

const view = (r: any) => ({
  id: r.id as string, nome_arquivo: r.file_name as string, bytes: r.size_bytes as number, sha256: r.sha256 as string,
  portal: r.portal as boolean, anexado_por: r.uploaded_by as string, anexado_em: r.uploaded_at as Date,
  retirado: r.removed_at ? { por: r.removed_by as string, em: r.removed_at as Date, motivo: r.removed_reason as string } : null,
});

export async function listar(db: Db, _ctx: Ctx, appointmentId: string) {
  const { rows } = await db.query(
    `SELECT id, file_name, size_bytes, sha256, portal, uploaded_by, uploaded_at, removed_by, removed_at, removed_reason
       FROM exam_report_files WHERE appointment_id = $1 ORDER BY uploaded_at DESC`, [appointmentId]);
  return rows.map(view);
}

async function pegar(db: Db, fileId: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM exam_report_files WHERE id = $1`, [fileId]);
  if (!r) throw notFound('Arquivo de laudo');
  return r;
}

export async function arquivoStaff(db: Db, _ctx: Ctx, fileId: string) {
  const { rows: [r] } = await db.query(`SELECT file_name, mime, content FROM exam_report_files WHERE id = $1 AND removed_at IS NULL`, [fileId]);
  if (!r) throw notFound('Arquivo de laudo');
  return { nome: r.file_name as string, mime: r.mime as string, conteudo: r.content as Buffer };
}

export async function definirPortal(db: Db, ctx: Ctx, fileId: string, b: z.infer<typeof portalSchema>) {
  const r = await pegar(db, fileId);
  if (r.removed_at) throw new AppError(409, 'ARQUIVO_RETIRADO', 'Este arquivo foi retirado');
  if (b.portal) await exameLiberado(db, r.appointment_id);   // reacender exige exame liberado e não crítico
  await db.query(`UPDATE exam_report_files SET portal = $2 WHERE id = $1`, [fileId, b.portal]);
  await audit(db, ctx, { entity: 'exam_report_file', entityId: fileId, action: b.portal ? 'portal_ligado' : 'portal_desligado' });
  return view({ ...r, portal: b.portal });
}

export async function remover(db: Db, ctx: Ctx, fileId: string, b: z.infer<typeof removerSchema>) {
  const r = await pegar(db, fileId);
  if (r.removed_at) throw new AppError(409, 'ARQUIVO_RETIRADO', 'Este arquivo já foi retirado');
  await db.query(`UPDATE exam_report_files SET removed_by = $2, removed_at = now(), removed_reason = $3, portal = false WHERE id = $1`,
    [fileId, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'exam_report_file', entityId: fileId, action: 'retirada', reason: b.motivo });
  return view({ ...r, portal: false, removed_by: ator(ctx), removed_at: new Date(), removed_reason: b.motivo });
}

// ---------------------------------------------------------------- portal (paciente)

/** Exames com laudo em PDF disponível no portal (liberado, não crítico, não retirado). */
export async function doPortal(db: Db, patientId: string) {
  const { rows } = await db.query(
    `SELECT f.appointment_id, a.protocol, pr.name AS procedimento, f.size_bytes,
            to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY') AS data_exame,
            to_char(r.released_at AT TIME ZONE t.timezone, 'DD/MM/YYYY') AS liberado_em
       FROM exam_report_files f
       JOIN appointments a ON a.id = f.appointment_id JOIN tenants t ON t.id = a.tenant_id
       JOIN procedures pr ON pr.id = a.procedure_id
       JOIN exam_reports r ON r.appointment_id = f.appointment_id
      WHERE f.patient_id = $1 AND f.portal = true AND f.removed_at IS NULL
        AND r.status IN ('liberado','entregue') AND r.critical = false
      ORDER BY r.released_at DESC NULLS LAST LIMIT 50`, [patientId]);
  // um exame pode ter mais de um arquivo; mostramos um por exame (o mais recente)
  const vistos = new Set<string>();
  return rows.filter((r: any) => !vistos.has(r.appointment_id) && vistos.add(r.appointment_id)).map((r: any) => ({
    agendamento_id: r.appointment_id as string, protocolo: r.protocol as string, procedimento: r.procedimento as string,
    data_exame: r.data_exame as string, liberado_em: r.liberado_em as string | null, bytes: r.size_bytes as number,
  }));
}

/** Baixa o laudo em PDF do exame (o mais recente disponível), só do próprio paciente. */
export async function arquivoPortal(db: Db, patientId: string, appointmentId: string) {
  const { rows: [r] } = await db.query(
    `SELECT f.file_name, f.content
       FROM exam_report_files f JOIN exam_reports e ON e.appointment_id = f.appointment_id
      WHERE f.appointment_id = $1 AND f.patient_id = $2 AND f.portal = true AND f.removed_at IS NULL
        AND e.status IN ('liberado','entregue') AND e.critical = false
      ORDER BY f.uploaded_at DESC LIMIT 1`, [appointmentId, patientId]);
  if (!r) throw notFound('Laudo');
  return { nome: r.file_name as string, conteudo: r.content as Buffer };
}
