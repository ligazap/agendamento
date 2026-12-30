/**
 * Resultados que ninguém leu (ADR-718).
 *  - Entra na lista todo laudo liberado, exame de laboratório liberado e biópsia laudada, até um médico registrar que leu e a conduta.
 *  - É de quem pediu: no laudo de imagem, o médico do pedido de exames mais recente com aquele exame ou o do agendamento; pode ser passado a outro.
 *  - Prazo: urgente (achado crítico, valor crítico, malignidade ou retificação que muda a conduta) em horas; os outros em dias. O hospital ajusta.
 *  - Leitura anterior não vale para o que mudou depois: resultado liberado de novo ou laudo retificado volta para a lista.
 *  - Resultado anterior à instalação do módulo não entra.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const TIPOS = { laudo: 'Laudo de imagem', laboratorio: 'Laboratório', patologia: 'Biópsia ou peça' } as const;
export type Tipo = keyof typeof TIPOS;
export const CONDUTAS = { nada_muda: 'Nada muda no tratamento', consulta: 'Antecipar ou marcar consulta', exames: 'Pedir mais exames', tratamento: 'Mudar o tratamento', encaminhar: 'Encaminhar a outro especialista', outro: 'Outra conduta' } as const;
const COLUNA = { laudo: 'exam_report_id', laboratorio: 'lab_order_id', patologia: 'pathology_exam_id' } as const;
const nota = z.string().trim().min(2).max(1000);
export const tipoSchema = z.enum(['laudo', 'laboratorio', 'patologia']);
export const listaSchema = z.object({ situacao: z.enum(['pendentes', 'lidos']).default('pendentes'), tipo: tipoSchema.optional(), medico: z.union([z.literal('meus'), z.literal('sem'), z.string().uuid()]).optional(), atrasados: z.enum(['sim', 'nao']).default('nao'), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: z.string().trim().min(1).max(40) });
export const leituraSchema = z.object({ profissional_id: z.string().uuid().optional(), conduta: z.enum(Object.keys(CONDUTAS) as [keyof typeof CONDUTAS, ...(keyof typeof CONDUTAS)[]]), paciente_avisado: z.boolean(), nota: nota.optional() }).strict()
  .refine((b) => b.conduta === 'nada_muda' || b.nota, 'Descreva a conduta');
export const encaminharSchema = z.object({ profissional_id: z.string().uuid(), nota }).strict();
export const configSchema = z.object({ urgente_horas: z.number().int().min(1).max(72), rotina_dias: z.number().int().min(1).max(30) }).strict();

const INICIO = `coalesce((SELECT s.starts_at FROM result_read_settings s), '-infinity'::timestamptz)`;
const RESULTADOS = `
  SELECT 'laudo'::text AS tipo, r.id, a.patient_id, pr.name AS titulo, a.protocol AS codigo, r.released_at AS liberado, rt.em AS retificado, greatest(r.released_at, coalesce(rt.em, r.released_at)) AS em,
      coalesce(q.professional_id, CASE WHEN a.professional_id IS DISTINCT FROM r.reporting_professional_id THEN a.professional_id END) AS medico, (r.critical OR rt.em IS NOT NULL) AS urgente, r.critical AS alterado,
      concat_ws('. ', CASE WHEN r.critical THEN 'Achado crítico' END, CASE WHEN rt.em IS NOT NULL THEN 'Laudo retificado: ' || rt.texto END) AS resumo,
      (SELECT f.id FROM exam_report_files f WHERE f.appointment_id = a.id AND f.removed_at IS NULL ORDER BY f.uploaded_at DESC LIMIT 1) AS arquivo
    FROM exam_reports r JOIN appointments a ON a.id = r.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
    LEFT JOIN LATERAL (SELECT x.created_at AS em, x.description AS texto FROM report_amendments x WHERE x.appointment_id = a.id AND x.significant ORDER BY x.created_at DESC LIMIT 1) rt ON true
    LEFT JOIN LATERAL (SELECT e.professional_id FROM exam_requests e WHERE e.patient_id = a.patient_id AND e.cancelled_at IS NULL AND e.issued_at <= a.start_at AND e.issued_at > a.start_at - interval '1 year'
      AND e.items @> jsonb_build_array(jsonb_build_object('procedimento_id', a.procedure_id)) ORDER BY e.issued_at DESC LIMIT 1) q ON true
   WHERE r.status IN ('liberado', 'entregue')
  UNION ALL
  SELECT 'laboratorio', o.id, o.patient_id, array_to_string(o.exams, ', '), o.code, o.released_at, NULL, o.released_at, o.requester_id, coalesce(f.critico, false), coalesce(f.alterado, false), coalesce(f.texto, 'Dentro da referência'), NULL
    FROM lab_orders o LEFT JOIN LATERAL (SELECT bool_or(l.flag LIKE 'critico%') AS critico, bool_or(l.flag <> 'normal') AS alterado,
      string_agg(n.name || ' ' || replace(trim_scale(l.value)::text, '.', ',') || ' ' || n.unit || CASE l.flag WHEN 'alto' THEN ' (alto)' WHEN 'baixo' THEN ' (baixo)' ELSE ' (crítico)' END, '; ' ORDER BY (l.flag LIKE 'critico%') DESC, n.name) FILTER (WHERE l.flag <> 'normal') AS texto
      FROM lab_results l JOIN lab_analytes n ON n.id = l.analyte_id WHERE l.order_id = o.id) f ON true
   WHERE o.status = 'liberado'
  UNION ALL
  SELECT 'patologia', e.id, e.patient_id, e.site, e.code, e.result_recorded_at, NULL, e.result_recorded_at, e.requesting_professional_id, e.malignant, e.malignant, concat_ws('. ', CASE WHEN e.malignant THEN 'Maligno' END, e.diagnosis), NULL
    FROM pathology_exams e WHERE e.status IN ('laudado', 'comunicado')`;
// L = a leitura que ainda vale; V = o último encaminhamento
const SQL = `SELECT x.*, x.em + CASE WHEN x.urgente THEN make_interval(hours => c.horas) ELSE make_interval(days => c.dias) END AS prazo, p.name AS paciente, p.medical_record, p.phone_whatsapp,
    EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = x.patient_id AND d.revoked_at IS NULL) AS falecido, coalesce(v.professional_id, x.medico) AS dono, m.name AS dono_nome, v.note AS v_nota, v.created_by AS v_por,
    l.id AS l_id, l.created_at AS l_em, l.created_by AS l_por, l.conduct, l.patient_informed, l.note AS l_nota, lp.name AS l_medico
  FROM (${RESULTADOS}) x JOIN patients p ON p.id = x.patient_id
  CROSS JOIN (SELECT coalesce(max(urgent_hours), 24) AS horas, coalesce(max(routine_days), 7) AS dias FROM result_read_settings) c
  LEFT JOIN LATERAL (SELECT * FROM result_reads r WHERE r.action = 'leitura' AND r.created_at >= x.em AND CASE x.tipo WHEN 'laudo' THEN r.exam_report_id WHEN 'laboratorio' THEN r.lab_order_id ELSE r.pathology_exam_id END = x.id ORDER BY r.created_at DESC LIMIT 1) l ON true
  LEFT JOIN LATERAL (SELECT * FROM result_reads r WHERE r.action = 'encaminhamento' AND CASE x.tipo WHEN 'laudo' THEN r.exam_report_id WHEN 'laboratorio' THEN r.lab_order_id ELSE r.pathology_exam_id END = x.id ORDER BY r.created_at DESC LIMIT 1) v ON true
  LEFT JOIN professionals m ON m.id = coalesce(v.professional_id, x.medico) LEFT JOIN professionals lp ON lp.id = l.professional_id
  WHERE x.em >= ${INICIO}`;
const view = (r: any) => ({ tipo: r.tipo as Tipo, tipo_nome: TIPOS[r.tipo as Tipo], id: r.id as string, codigo: r.codigo as string, titulo: r.titulo as string, resumo: (r.resumo || null) as string | null, urgente: !!r.urgente, alterado: !!r.alterado, retificado: !!r.retificado, arquivo: r.arquivo as string | null,
  liberado: r.em as Date, prazo: r.prazo as Date, atrasado: !r.l_id && +new Date(r.prazo) < Date.now(), paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.phone_whatsapp as string | null, falecido: !!r.falecido },
  medico: r.dono ? { id: r.dono as string, nome: r.dono_nome as string } : null, encaminhado: r.v_nota ? { nota: r.v_nota as string, por: r.v_por as string } : null,
  leitura: r.l_id ? { em: r.l_em as Date, medico: r.l_medico as string, por: r.l_por as string, conduta: r.conduct as keyof typeof CONDUTAS, conduta_nome: CONDUTAS[r.conduct as keyof typeof CONDUTAS], paciente_avisado: !!r.patient_informed, nota: r.l_nota as string | null } : null });

/** O médico ligado ao login (ADR-692), quando há. */
async function meu(db: Db, ctx: Ctx) {
  if (ctx.actorType !== 'user') return null;
  const { rows: [u] } = await db.query(`SELECT p.id, p.name FROM users u JOIN professionals p ON p.id = u.professional_id WHERE u.id = $1 AND p.active AND p.kind IN ('medico', 'anestesista')`, [ctx.actorId]);
  return u ? { id: u.id as string, nome: u.name as string } : null;
}
async function medico(db: Db, id: string) {
  const { rows: [p] } = await db.query(`SELECT id, name, active, kind FROM professionals WHERE id = $1`, [id]);
  if (!p?.active || !['medico', 'anestesista'].includes(p.kind)) throw new AppError(422, 'MEDICO_INVALIDO', 'Escolha um médico ativo');
  return p as { id: string; name: string };
}
export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const eu = await meu(db, ctx), quem = q.medico === 'meus' ? eu?.id ?? null : q.medico && q.medico !== 'sem' ? q.medico : null, dig = (q.busca ?? '').replace(/\D/g, '');
  if (q.medico === 'meus' && !eu) throw new AppError(422, 'LOGIN_SEM_MEDICO', 'Seu login não está ligado a um médico. O administrador faz a ligação em Usuários');
  const { rows } = await db.query(`SELECT y.* FROM (${SQL}) y WHERE ${q.situacao === 'lidos' ? `y.l_id IS NOT NULL AND y.l_em > now() - interval '90 days'` : 'y.l_id IS NULL'} AND ($1::text IS NULL OR y.tipo = $1) AND ($2::uuid IS NULL OR y.dono = $2) AND (NOT $3 OR y.dono IS NULL) AND (NOT $4 OR y.prazo < now())
      AND ($5::text IS NULL OR y.paciente ILIKE '%' || $5 || '%' OR upper(y.medical_record) = upper($5) OR upper(y.codigo) = upper($5) OR (length($6) = 11 AND EXISTS (SELECT 1 FROM patients c WHERE c.id = y.patient_id AND c.cpf = $6)))
    ORDER BY ${q.situacao === 'lidos' ? 'y.l_em DESC' : 'y.urgente DESC, y.prazo'} LIMIT 300`, [q.tipo ?? null, quem, q.medico === 'sem', q.atrasados === 'sim', q.busca || null, dig]);
  const { rows: por } = await db.query(`SELECT y.dono AS id, y.dono_nome AS nome, count(*)::int AS pendentes, count(*) FILTER (WHERE y.prazo < now())::int AS atrasados, count(*) FILTER (WHERE y.urgente)::int AS urgentes, min(y.em) AS desde FROM (${SQL}) y WHERE y.l_id IS NULL GROUP BY 1, 2 ORDER BY 4 DESC, 3 DESC, 2 NULLS FIRST`);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS lidos, count(*) FILTER (WHERE y.l_em <= y.prazo)::int AS no_prazo FROM (${SQL}) y WHERE y.l_em > now() - interval '30 days'`);
  const { rows: [c] } = await db.query(`SELECT urgent_hours, routine_days, starts_at FROM result_read_settings`), { rows: meds } = await db.query(`SELECT id, name FROM professionals WHERE active AND kind IN ('medico', 'anestesista') ORDER BY name`);
  const s = (k: string) => por.reduce((n: number, x: any) => n + x[k], 0) as number;
  return { eu, itens: rows.map(view), resumo: { pendentes: s('pendentes'), atrasados: s('atrasados'), urgentes: s('urgentes'), sem_medico: (por.find((x: any) => !x.id)?.pendentes ?? 0) as number, meus: eu ? ((por.find((x: any) => x.id === eu.id)?.pendentes ?? 0) as number) : null, lidos_30d: t.lidos as number, no_prazo_30d: t.no_prazo as number },
    medicos: por as { id: string | null; nome: string | null; pendentes: number; atrasados: number; urgentes: number; desde: Date }[], opcoes: { tipos: TIPOS, condutas: CONDUTAS, medicos: meds.map((m: any) => ({ id: m.id as string, nome: m.name as string })) },
    prazos: { urgente_horas: (c?.urgent_hours ?? 24) as number, rotina_dias: (c?.routine_days ?? 7) as number, desde: (c?.starts_at ?? null) as Date | null } };
}
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  void ctx; const { rows } = await db.query(`SELECT y.* FROM (${SQL}) y WHERE upper(y.medical_record) = upper($1) AND y.l_id IS NULL ORDER BY y.urgente DESC, y.prazo LIMIT 50`, [q.prontuario]);
  return { pendentes: rows.map(view) };
}
async function um(db: Db, tipo: Tipo, id: string) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('rnl:' || $1::text))`, [id]);
  const { rows: [r] } = await db.query(`SELECT y.* FROM (${SQL}) y WHERE y.tipo = $1 AND y.id = $2`, [tipo, id]); if (!r) throw notFound('Resultado');
  return view(r);
}
async function gravar(db: Db, ctx: Ctx, tipo: Tipo, id: string, v: { acao: string; medico: string; conduta?: string; avisado?: boolean; nota?: string }) {
  const { rows: [r] } = await db.query(`INSERT INTO result_reads (tenant_id, ${COLUNA[tipo]}, action, professional_id, conduct, patient_informed, note, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, clock_timestamp()) RETURNING id`, [ctx.tenantId, id, v.acao, v.medico, v.conduta ?? null, v.avisado ?? null, v.nota ?? null, ator(ctx)]);
  return r.id as string;
}
export async function ler(db: Db, ctx: Ctx, tipo: Tipo, id: string, b: z.infer<typeof leituraSchema>) {
  const eu = await meu(db, ctx), x = await um(db, tipo, id);
  if (x.leitura) throw new AppError(409, 'JA_LIDO', `${x.leitura.medico} já leu este resultado`);
  // com o login ligado a um médico, a leitura é dele: ninguém lê em nome de outro
  if (eu && b.profissional_id && b.profissional_id !== eu.id) throw new AppError(403, 'LEITURA_DE_OUTRO', `Seu login é de ${eu.nome}: a leitura sai no seu nome`);
  const quem = eu?.id ?? b.profissional_id; if (!quem) throw new AppError(422, 'MEDICO_OBRIGATORIO', 'Informe o médico que leu');
  const m = await medico(db, quem), rid = await gravar(db, ctx, tipo, id, { acao: 'leitura', medico: m.id, conduta: b.conduta, avisado: b.paciente_avisado, nota: b.nota });
  await audit(db, ctx, { entity: 'result_read', entityId: rid, action: 'leitura', diff: { tipo, codigo: x.codigo, conduta: b.conduta, atrasado: x.atrasado } });
  return um(db, tipo, id);
}
export async function encaminhar(db: Db, ctx: Ctx, tipo: Tipo, id: string, b: z.infer<typeof encaminharSchema>) {
  const x = await um(db, tipo, id); if (x.leitura) throw new AppError(409, 'JA_LIDO', `${x.leitura.medico} já leu este resultado`);
  const m = await medico(db, b.profissional_id); if (x.medico?.id === m.id) throw new AppError(409, 'MESMO_MEDICO', `O resultado já está com ${m.name}`);
  const rid = await gravar(db, ctx, tipo, id, { acao: 'encaminhamento', medico: m.id, nota: b.nota });
  await audit(db, ctx, { entity: 'result_read', entityId: rid, action: 'encaminhamento', diff: { tipo, codigo: x.codigo, para: m.name } });
  return um(db, tipo, id);
}
export async function configurar(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  await db.query(`INSERT INTO result_read_settings (tenant_id, starts_at, urgent_hours, routine_days, updated_by) VALUES ($1, '-infinity', $2, $3, $4) ON CONFLICT (tenant_id) DO UPDATE SET urgent_hours = $2, routine_days = $3, updated_by = $4, updated_at = now()`, [ctx.tenantId, b.urgente_horas, b.rotina_dias, ator(ctx)]);
  await audit(db, ctx, { entity: 'result_read_settings', entityId: ctx.tenantId, action: 'prazos', diff: b });
  return b;
}
/** Meu dia: resultados sem leitura; o destaque é o que passou do prazo. */
export const MEU_DIA_SQL = `SELECT count(*)::int AS n, count(*) FILTER (WHERE y.prazo < now())::int AS extra FROM (${SQL}) y WHERE y.l_id IS NULL`;
