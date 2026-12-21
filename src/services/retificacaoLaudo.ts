/**
 * Retificação de laudo (ADR-276).
 *  - O laudo liberado ou entregue é corrigido por um adendo: categoria (lateralidade, medida, achado omitido, achado
 *    incorreto, digitação, dados do paciente, outro), a descrição do que mudou (o texto do laudo fica no RIS/PACS),
 *    o médico que retifica e se a correção muda a conduta (significativa: exige a quem foi comunicada). Só inserção;
 *    o laudo original não muda.
 *  - A fila de laudos mostra o número de retificações; painel do período por radiologista e por categoria, com a taxa
 *    sobre os laudos liberados.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const CATEGORIAS: Record<string, string> = {
  lateralidade: 'Lateralidade', medida: 'Medida', achado_omitido: 'Achado omitido', achado_incorreto: 'Achado incorreto',
  digitacao: 'Digitação', dados_paciente: 'Dados do paciente', outro: 'Outro',
};

export const retificacaoSchema = z.object({
  categoria: z.enum(['lateralidade', 'medida', 'achado_omitido', 'achado_incorreto', 'digitacao', 'dados_paciente', 'outro']),
  descricao: z.string().trim().min(10).max(1000), profissional_id: z.string().uuid(),
  significativa: z.boolean(), comunicado_a: z.string().trim().min(3).max(200).optional(),
}).strict().refine((b) => !b.significativa || !!b.comunicado_a, { message: 'retificação significativa: informe a quem foi comunicada', path: ['comunicado_a'] });
export const periodoSchema = z.object({ dias: z.coerce.number().int().min(7).max(365).default(90) }).strict();

/** Número de retificações do agendamento `a` (para a fila de laudos). */
export const RETIFICACOES = (a: string) => `(SELECT count(*)::int FROM report_amendments x WHERE x.appointment_id = ${a})`;

export async function retificar(db: Db, ctx: Ctx, appointmentId: string, b: z.infer<typeof retificacaoSchema>) {
  const { rows: [r] } = await db.query(`SELECT r.status FROM exam_reports r WHERE r.appointment_id = $1 FOR UPDATE`, [appointmentId]);
  if (!r) throw notFound('Laudo');
  if (r.status === 'em_laudo') throw new AppError(422, 'LAUDO_NAO_LIBERADO', 'Só o laudo liberado é retificado; em laudo, corrija no próprio texto');
  const { rows: [p] } = await db.query(`SELECT id FROM professionals WHERE id = $1 AND kind = 'medico'`, [b.profissional_id]);
  if (!p) throw notFound('Médico');
  const { rows: [x] } = await db.query(
    `INSERT INTO report_amendments (tenant_id, appointment_id, professional_id, category, description, significant, notified_to, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
    [ctx.tenantId, appointmentId, b.profissional_id, b.categoria, b.descricao, b.significativa, b.comunicado_a ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'report_amendment', entityId: x.id, action: 'retificacao', reason: b.descricao,
    diff: { agendamento: appointmentId, categoria: b.categoria, significativa: b.significativa, comunicado_a: b.comunicado_a ?? null } });
  return { id: x.id as string, agendamento_id: appointmentId, ...b, em: x.created_at };
}

export async function listar(db: Db, appointmentId: string) {
  const { rows } = await db.query(
    `SELECT x.*, p.name FROM report_amendments x JOIN professionals p ON p.id = x.professional_id WHERE x.appointment_id = $1 ORDER BY x.created_at`, [appointmentId]);
  return { itens: rows.map((x: any) => ({ id: x.id, categoria: x.category, categoria_nome: CATEGORIAS[x.category], descricao: x.description,
    medico: { id: x.professional_id, nome: x.name }, significativa: x.significant, comunicado_a: x.notified_to, em: x.created_at, por: x.created_by })) };
}

export async function painel(db: Db, q: z.infer<typeof periodoSchema>) {
  const { rows: itens } = await db.query(
    `SELECT x.id, x.appointment_id, x.category, x.description, x.significant, x.notified_to, x.created_at, x.created_by, p.name AS medico,
            a.protocol, pr.name AS exame, pa.name AS paciente, pa.medical_record, lau.name AS laudador
       FROM report_amendments x JOIN professionals p ON p.id = x.professional_id JOIN appointments a ON a.id = x.appointment_id
       JOIN procedures pr ON pr.id = a.procedure_id JOIN patients pa ON pa.id = a.patient_id
       LEFT JOIN exam_reports r ON r.appointment_id = a.id LEFT JOIN professionals lau ON lau.id = r.reporting_professional_id
      WHERE x.created_at > now() - make_interval(days => $1) ORDER BY x.created_at DESC LIMIT 300`, [q.dias]);
  const { rows: por } = await db.query(
    `SELECT p.id, p.name, count(DISTINCT r.appointment_id)::int AS liberados,
            count(DISTINCT x.appointment_id)::int AS retificados, count(x.id) FILTER (WHERE x.significant)::int AS significativas
       FROM exam_reports r JOIN professionals p ON p.id = r.reporting_professional_id
       LEFT JOIN report_amendments x ON x.appointment_id = r.appointment_id
      WHERE r.released_at > now() - make_interval(days => $1) GROUP BY p.id, p.name ORDER BY p.name`, [q.dias]);
  const tot = por.reduce((s: any, r: any) => ({ l: s.l + r.liberados, t: s.t + r.retificados }), { l: 0, t: 0 });
  const taxa = (t: number, l: number) => (l ? Math.round((t / l) * 1000) / 10 : null);
  const cats: Record<string, number> = {};
  for (const i of itens) cats[i.category] = (cats[i.category] ?? 0) + 1;
  return {
    dias: q.dias,
    resumo: { retificacoes: itens.length, significativas: itens.filter((i: any) => i.significant).length, liberados: tot.l, taxa: taxa(tot.t, tot.l) },
    radiologistas: por.map((r: any) => ({ id: r.id, nome: r.name, liberados: r.liberados, retificados: r.retificados, significativas: r.significativas, taxa: taxa(r.retificados, r.liberados) })),
    categorias: Object.entries(cats).map(([c, n]) => ({ categoria: c, nome: CATEGORIAS[c], total: n })).sort((a, b) => b.total - a.total),
    itens: itens.map((i: any) => ({ id: i.id, agendamento_id: i.appointment_id, protocolo: i.protocol, exame: i.exame, paciente: { nome: i.paciente, prontuario: i.medical_record },
      laudador: i.laudador, categoria: i.category, categoria_nome: CATEGORIAS[i.category], descricao: i.description, medico: i.medico,
      significativa: i.significant, comunicado_a: i.notified_to, em: i.created_at, por: i.created_by })),
  };
}
