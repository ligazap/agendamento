/**
 * Sumário de alta verificável (ADR-650): documento de encerramento do atendimento/internação, em nome do médico do
 * atendimento (nome e conselho congelados), que assina à mão. Traz motivo, diagnósticos, resumo da evolução,
 * procedimentos (opcional), medicações na alta (opcional), orientações e retorno (opcional). O CID só com a
 * autorização expressa do paciente (Res. CFM 1.658/2002, art. 5º), como no atestado e no relatório médico.
 *  - um sumário válido por atendimento: para mudar, cancela (com motivo) e emite outro;
 *  - texto congelado (hash e gatilho), código de verificação em /verificar com o período e o médico, sem os
 *    diagnósticos, as medicações nem o texto (sigilo); o paciente vê e imprime os seus no portal.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { ATIVOS, ESTILO_IMPRESSO, MEDICOS, abreviar, codigoVerificacao, diaIso, formatarVerificacao, somaDias } from './atestados.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
/** O sumário descreve o atendimento recém-encerrado: emite-se até 30 dias depois. */
export const PRAZO_EMISSAO_DIAS = 30;

export const emitirSchema = z.object({
  protocolo: z.string().trim().min(3).max(40),
  internado_de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  motivo: z.string().trim().min(10).max(2000),
  diagnosticos: z.string().trim().min(3).max(2000),
  procedimentos: z.string().trim().min(3).max(2000).optional(),
  evolucao: z.string().trim().min(20).max(4000),
  medicacoes_alta: z.string().trim().min(3).max(3000).optional(),
  orientacoes: z.string().trim().min(10).max(3000),
  retorno: z.string().trim().min(3).max(1000).optional(),
  cid: z.string().trim().toUpperCase().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'CID-10 no formato A00 ou A00.0').optional(),
  cid_autorizado: z.boolean().default(false),
}).strict();
export const listaSchema = z.object({
  situacao: z.enum(['valido', 'cancelado']).optional(),
  busca: z.string().trim().max(40).optional(),   // prontuário, protocolo ou SUM-…
});
export const cancelarSchema = z.object({ motivo: z.string().trim().min(5).max(300) });

const isoBR = (d: string) => d.split('-').reverse().join('/');

// ---------------------------------------------------------------- consultar

const SQL = `SELECT d.*, p.name AS paciente, p.medical_record, p.birth_date, o.protocol AS origem_protocolo, o.start_at AS origem_inicio
               FROM discharge_summaries d JOIN patients p ON p.id = d.patient_id JOIN appointments o ON o.id = d.appointment_id`;

const view = (d: any, tz: string) => ({
  id: d.id as string, codigo: d.code as string, situacao: (d.cancelled_at ? 'cancelado' : 'valido') as 'valido' | 'cancelado',
  paciente: { nome: d.paciente as string, prontuario: d.medical_record as string, nascimento: d.birth_date as string | null },
  origem: { protocolo: d.origem_protocolo as string, data: diaIso(d.origem_inicio, tz) },
  medico: { nome: d.professional_name as string, conselho: d.professional_council as string },
  internado_de: d.admission_date ? diaIso(d.admission_date, 'UTC') : null, alta_em: diaIso(d.discharge_date, 'UTC'),
  motivo: d.reason as string, diagnosticos: d.diagnoses as string, procedimentos: d.procedures as string | null,
  evolucao: d.hospital_course as string, medicacoes_alta: d.discharge_meds as string | null,
  orientacoes: d.recommendations as string, retorno: d.followup as string | null, cid: d.cid as string | null, texto: d.content as string,
  hash: d.content_sha256 as string, verificacao: formatarVerificacao(d.verification_code),
  emitido_por: d.issued_by as string, emitido_em: d.issued_at as Date,
  cancelamento: d.cancelled_at ? { em: d.cancelled_at as Date, por: d.cancelled_by as string, motivo: d.cancel_reason as string } : null,
});
export type SumarioAlta = ReturnType<typeof view>;

export async function ver(db: Db, ctx: { timezone: string }, id: string) {
  const { rows: [d] } = await db.query(`${SQL} WHERE d.id = $1`, [id]);
  if (!d) throw notFound('Sumário de alta');
  return view(d, ctx.timezone);
}

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const { rows } = await db.query(
    `${SQL} WHERE ($1::text IS NULL OR upper(p.medical_record) = upper($1) OR upper(o.protocol) = upper($1) OR upper(d.code) = upper($1))
        AND ($2::text IS NULL OR ($2 = 'cancelado') = (d.cancelled_at IS NOT NULL))
      ORDER BY d.issued_at DESC LIMIT 200`, [q.busca || null, q.situacao ?? null]);
  return { sumarios: rows.map((d) => view(d, ctx.timezone)) };
}

// ---------------------------------------------------------------- emitir e cancelar

export async function emitir(db: Db, ctx: Ctx, b: z.infer<typeof emitirSchema>) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.patient_id, p.name AS paciente,
            pf.id AS prof_id, pf.name AS prof_nome, pf.kind AS prof_tipo, pf.council AS prof_conselho
       FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.protocol = $1`, [b.protocolo]);
  if (!a) throw notFound('Atendimento');
  if (!ATIVOS.includes(a.status)) throw new AppError(422, 'ATENDIMENTO_NAO_REALIZADO', 'O sumário de alta se emite a partir de um atendimento em andamento ou realizado');
  if (!a.prof_id || !MEDICOS.includes(a.prof_tipo)) throw new AppError(422, 'SEM_MEDICO', 'O atendimento não tem médico: o sumário sai em nome do médico do atendimento');
  if (!a.prof_conselho) throw new AppError(422, 'SEM_CONSELHO', `Cadastre o CRM de ${a.prof_nome} (Cadastro → Profissionais) antes de emitir o sumário de alta`);
  const tz = ctx.timezone, dia = diaIso(a.start_at, tz), hoje = diaIso(new Date(), tz);
  if (hoje > somaDias(dia, PRAZO_EMISSAO_DIAS))
    throw new AppError(422, 'FORA_DO_PRAZO', `O sumário de alta se emite até ${PRAZO_EMISSAO_DIAS} dias depois do atendimento`);
  if (b.internado_de && (b.internado_de > hoje || b.internado_de > dia))
    throw new AppError(422, 'INTERNACAO_INVALIDA', 'A data de internação precisa ser anterior ou igual ao atendimento');
  if (b.cid && !b.cid_autorizado)
    throw new AppError(422, 'CID_SEM_AUTORIZACAO', 'O CID só vai no sumário com a autorização expressa do paciente (marque a autorização)');

  const periodo = b.internado_de ? `internado(a) de ${isoBR(b.internado_de)} a ${isoBR(hoje)}` : `atendido(a) em ${isoBR(dia)}, com alta em ${isoBR(hoje)}`;
  const texto = `Sumário de alta de ${a.paciente}, ${periodo}, sob os cuidados de ${a.prof_nome} (${a.prof_conselho}) neste hospital.`
    + `\n\nMotivo: ${b.motivo}`
    + `\n\nDiagnósticos: ${b.diagnosticos}`
    + `${b.cid ? `\nCID-10 ${b.cid} (informado com a autorização do paciente).` : ''}`
    + `${b.procedimentos ? `\n\nProcedimentos realizados: ${b.procedimentos}` : ''}`
    + `\n\nEvolução: ${b.evolucao}`
    + `${b.medicacoes_alta ? `\n\nMedicações na alta: ${b.medicacoes_alta}` : ''}`
    + `\n\nOrientações: ${b.orientacoes}`
    + `${b.retorno ? `\n\nRetorno: ${b.retorno}` : ''}`;

  const ano = hoje.slice(0, 4);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('sumario_alta:codigo:' || $1))`, [ctx.tenantId]);
  const { rows: [n] } = await db.query(`SELECT count(*)::int + 1 AS n FROM discharge_summaries WHERE code LIKE $1`, [`SUM-${ano}-%`]);
  const code = `SUM-${ano}-${String(n.n).padStart(6, '0')}`;
  const hash = sha(JSON.stringify({ code, hospital: ctx.tenantName, medico: [a.prof_nome, a.prof_conselho], paciente: a.patient_id,
                                    internado_de: b.internado_de ?? null, alta_em: hoje, texto }));
  let d: any;
  try {
    ({ rows: [d] } = await db.query(
      `INSERT INTO discharge_summaries (tenant_id, code, patient_id, appointment_id, professional_id, professional_name, professional_council,
          admission_date, discharge_date, reason, diagnoses, procedures, hospital_course, discharge_meds, recommendations, followup,
          cid, cid_authorized, content, content_sha256, verification_code, issued_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
      [ctx.tenantId, code, a.patient_id, a.id, a.prof_id, a.prof_nome, a.prof_conselho, b.internado_de ?? null, hoje,
       b.motivo, b.diagnosticos, b.procedimentos ?? null, b.evolucao, b.medicacoes_alta ?? null, b.orientacoes, b.retorno ?? null,
       b.cid ?? null, !!b.cid && b.cid_autorizado, texto, hash, codigoVerificacao(), ator(ctx)]));
  } catch (e: any) {
    if (e?.code === '23505' && String(e.constraint).includes('um_ativo'))
      throw new AppError(409, 'JA_EMITIDO', 'Este atendimento já tem um sumário de alta. Para mudar, cancele o atual e emita outro');
    throw e;
  }
  await audit(db, ctx, { entity: 'discharge_summary', entityId: d.id, action: 'emissao',
    diff: { codigo: code, protocolo: a.protocol, com_cid: !!b.cid, internacao: !!b.internado_de } });
  return ver(db, ctx, d.id);
}

export async function cancelar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof cancelarSchema>) {
  const { rows: [d] } = await db.query(`SELECT cancelled_at FROM discharge_summaries WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw notFound('Sumário de alta');
  if (d.cancelled_at) throw new AppError(409, 'JA_CANCELADO', 'O sumário de alta já foi cancelado');
  await db.query(`UPDATE discharge_summaries SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await audit(db, ctx, { entity: 'discharge_summary', entityId: id, action: 'cancelamento', oldStatus: 'valido', newStatus: 'cancelado', reason: b.motivo });
  return ver(db, ctx, id);
}

/** Do paciente (portal): os não cancelados dos últimos 12 meses. */
export async function doPaciente(db: Db, ctx: { timezone: string }, patientId: string) {
  const { rows } = await db.query(`${SQL} WHERE d.patient_id = $1 AND d.cancelled_at IS NULL AND d.issued_at > now() - interval '12 months'
                                    ORDER BY d.issued_at DESC LIMIT 30`, [patientId]);
  return rows.map((d) => view(d, ctx.timezone));
}

// ---------------------------------------------------------------- impressão

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const diaBR = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });

export function corpoImpresso(d: SumarioAlta, hospital: string, tz: string, url: string) {
  return `<div class="doc">${d.cancelamento ? `<div class="card erro">Sumário de alta CANCELADO em ${esc(diaBR(d.cancelamento.em, tz))}: ${esc(d.cancelamento.motivo)}</div>` : ''}
<p class="muted">${esc(hospital)}</p><h1>Sumário de alta</h1>
<p class="muted small">Paciente: ${esc(d.paciente.nome)}${d.paciente.nascimento ? ` · nascimento ${esc(isoBR(String(d.paciente.nascimento).slice(0, 10)))}` : ''} · prontuário ${esc(d.paciente.prontuario)}</p>
<p class="texto">${esc(d.texto).replace(/\n/g, '<br>')}</p>
<p>${esc(diaBR(d.emitido_em, tz))}.</p>
<div class="assinatura"><div class="linha-ass"></div>${esc(d.medico.nome)}<br>${esc(d.medico.conselho)}<div class="muted">assinatura e carimbo</div></div>
<p class="muted small">Sumário de alta ${esc(d.codigo)} · código de verificação <b>${esc(d.verificacao)}</b> · confira em ${esc(url)}</p></div>`;
}

export function paginaImpressa(d: SumarioAlta, hospital: string, tz: string, url: string, topo = '') {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sumário de alta ${esc(d.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}
.muted{color:#5f6b76}.card{border:1px solid #f3b2b2;background:#fdecec;border-radius:12px;padding:10px 14px;margin:10px 0}${ESTILO_IMPRESSO}</style></head>
<body>${topo}${corpoImpresso(d, hospital, tz, url)}<p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P). Hash do conteúdo: ${esc(d.hash)}</p></body></html>`;
}

// ---------------------------------------------------------------- conferência pública

export async function localizar(db: Db, codigo: string) {
  const c = codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(c)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM discharge_summary_lookup($1)`, [c]);
  return (r ?? null) as { discharge_summary_id: string; tenant_id: string } | null;
}
/** Quem recebe confere que o sumário existe, o período e o médico; sem os diagnósticos, as medicações nem o texto. */
export async function conferencia(db: Db, id: string, tenantId: string) {
  const { rows: [t] } = await db.query(`SELECT name, timezone FROM tenants WHERE id = $1`, [tenantId]);
  const d = await ver(db, { timezone: t.timezone }, id);
  return { hospital: t.name as string, tz: t.timezone as string, codigo: d.codigo, cancelado_em: d.cancelamento?.em ?? null,
           internado_de: d.internado_de, alta_em: d.alta_em, atendido_em: d.origem.data,
           paciente: abreviar(d.paciente.nome), medico: d.medico, emitido_em: d.emitido_em, hash: d.hash };
}
