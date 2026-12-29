/**
 * Recurso de negativa de autorização do convênio (ADR-710).
 *  - Parte de um agendamento ativo com o financeiro "negado". Um recurso aberto por agendamento: motivo da negativa, instância
 *    (reanálise, ouvidoria, junta médica, ANS, judicial), prazo para enviar, dia em que o tratamento precisa da resposta,
 *    responsável, documentos e o texto do recurso. Pode apontar um relatório médico já emitido no Croft.
 *  - Enviado, o texto e os documentos não mudam. Deferido, a senha vai para o financeiro do agendamento pelo fluxo de sempre.
 *    Indeferido, dá para recorrer de novo noutra instância, com o anterior ligado.
 *  - Risco: prazo vencido, tratamento ameaçado (a resposta esperada passa do dia em que ele precisa), tratamento em até 7 dias.
 *  - É outra coisa do recurso de glosa (cobrança já feita). Os prazos são os que a equipe informa: o Croft não afirma prazo legal.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { ESTILO_IMPRESSO, diaIso, somaDias } from './atestados.js';
import { updateAuthorization } from './appointments.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const INSTANCIAS = { reanalise: 'Reanálise pela operadora', ouvidoria: 'Ouvidoria da operadora', junta_medica: 'Junta médica', ans: 'Reclamação na ANS', judicial: 'Judicial' } as const;
export const MOTIVOS = { fora_do_rol: 'Fora do rol da ANS', carencia: 'Carência', cobertura: 'Sem cobertura no contrato', indicacao: 'Discorda da indicação médica', documentacao: 'Documentação incompleta', rede: 'Prestador fora da rede', outro: 'Outro' } as const;
export const DOCUMENTOS = ['Negativa por escrito da operadora', 'Relatório médico', 'Laudos e exames', 'Pedido médico', 'Carteirinha e documento do paciente'];
export const PADRAO = { PRAZO_ENVIO: 7, PRAZO_RESPOSTA: 10, DIAS_ATENCAO: 7 } as const;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida');
const docs = z.array(z.object({ nome: z.string().trim().min(2).max(120), ok: z.boolean() }).strict()).max(20);
const responsavel = z.string().trim().min(2).max(120), texto = z.string().trim().min(20).max(5000);
export const abrirSchema = z.object({
  agendamento_id: z.string().uuid(), instancia: z.enum(chaves(INSTANCIAS)).default('reanalise'), motivo_tipo: z.enum(chaves(MOTIVOS)), motivo: z.string().trim().min(3).max(500),
  negado_em: dia.optional(), prazo_envio: dia.optional(), precisa_ate: dia.optional(), responsavel: responsavel.optional(),
}).strict();
export const prepararSchema = z.object({ texto: texto.nullable().optional(), relatorio_id: z.string().uuid().nullable().optional(), documentos: docs.optional(), responsavel: responsavel.optional(), prazo_envio: dia.optional(), precisa_ate: dia.optional() }).strict();
export const enviarSchema = z.object({ protocolo_operadora: z.string().trim().min(1).max(60).optional(), resposta_ate: dia.optional(), sem_documentos: z.boolean().default(false) }).strict();
export const andamentoSchema = z.object({ nota: z.string().trim().min(3).max(1000), protocolo_operadora: z.string().trim().min(1).max(60).optional(), resposta_ate: dia.optional() }).strict();
export const resultadoSchema = z.object({ resultado: z.enum(['deferido', 'indeferido']), senha: z.string().trim().min(1).max(40).optional(), numero_guia: z.string().trim().min(1).max(40).optional(),
  validade: dia.optional(), motivo: z.string().trim().min(3).max(500).optional() }).strict();
export const encerrarSchema = z.object({ motivo: z.string().trim().min(3).max(500) }).strict();
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'encerrados', 'todos']).default('abertos') });

const SQL = `SELECT r.*, a.protocol, a.start_at, a.type::text AS tipo, a.status::text AS appt_status, p.name AS paciente, p.medical_record, i.name AS convenio, pr.name AS procedimento,
    m.code AS rel_codigo, ant.code AS anterior FROM authorization_appeals r JOIN appointments a ON a.id = r.appointment_id JOIN patients p ON p.id = r.patient_id JOIN procedures pr ON pr.id = a.procedure_id
  LEFT JOIN insurers i ON i.id = r.insurer_id LEFT JOIN medical_reports m ON m.id = r.medical_report_id LEFT JOIN authorization_appeals ant ON ant.id = r.previous_id`;

function risco(r: any, hoje: string) {
  if (!['em_preparo', 'enviado'].includes(r.status)) return null;
  const prazo = r.status === 'em_preparo' ? r.due_on : r.answer_due_on;
  // em preparo, a resposta mais cedo possível é a de quem envia hoje
  const resposta = r.status === 'em_preparo' ? somaDias(hoje, PADRAO.PRAZO_RESPOSTA) : r.answer_due_on;
  if (prazo < hoje) return 'prazo_vencido';
  if (resposta > r.needed_by) return 'tratamento_ameacado';
  if (r.needed_by <= somaDias(hoje, PADRAO.DIAS_ATENCAO)) return 'tratamento_proximo';
  return 'no_prazo';
}
const view = (r: any, hoje: string) => ({
  id: r.id as string, codigo: r.code as string, situacao: r.status as 'em_preparo' | 'enviado' | 'deferido' | 'indeferido' | 'encerrado', risco: risco(r, hoje),
  agendamento: { id: r.appointment_id as string, protocolo: r.protocol as string, inicio: r.start_at as Date, tipo: r.tipo as string, situacao: r.appt_status as string, procedimento: r.procedimento as string },
  paciente: { nome: r.paciente as string, prontuario: r.medical_record as string }, convenio: r.convenio as string | null,
  instancia: r.instance as keyof typeof INSTANCIAS, instancia_nome: INSTANCIAS[r.instance as keyof typeof INSTANCIAS], anterior: r.anterior as string | null,
  negativa: { tipo: r.denial_kind as string, tipo_nome: MOTIVOS[r.denial_kind as keyof typeof MOTIVOS], motivo: r.denial_reason as string, em: r.denied_on as string },
  prazo_envio: r.due_on as string, precisa_ate: r.needed_by as string, resposta_ate: r.answer_due_on as string | null, responsavel: r.owner_name as string,
  texto: r.argument as string | null, documentos: r.documents as { nome: string; ok: boolean }[], relatorio: r.medical_report_id ? { id: r.medical_report_id as string, codigo: r.rel_codigo as string } : null,
  protocolo_operadora: r.operator_protocol as string | null, enviado: r.sent_at ? { em: r.sent_at as Date, por: r.sent_by as string } : null,
  resultado: r.result_at ? { em: r.result_at as Date, por: r.result_by as string, nota: r.result_note as string | null } : null, aberto: { em: r.created_at as Date, por: r.created_by as string } });

const hojeDe = (ctx: Ctx) => diaIso(new Date(), ctx.timezone);
const evento = (db: Db, ctx: Ctx, id: string, tipo: string, nota?: string | null) =>
  db.query(`INSERT INTO authorization_appeal_events (tenant_id, appeal_id, kind, note, created_by) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, id, tipo, nota ? nota.slice(0, 1000) : null, ator(ctx)]);

export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  if (!r) throw notFound('Recurso');
  const [{ rows: ev }, { rows: rel }] = [
    await db.query(`SELECT kind, note, created_by, created_at FROM authorization_appeal_events WHERE appeal_id = $1 ORDER BY created_at`, [id]),
    await db.query(`SELECT id, code, professional_name, issued_at FROM medical_reports WHERE patient_id = $1 AND cancelled_at IS NULL ORDER BY issued_at DESC LIMIT 20`, [r.patient_id])];
  return { ...view(r, hojeDe(ctx)), andamento: ev.map((e: any) => ({ tipo: e.kind as string, nota: e.note as string | null, por: e.created_by as string, em: e.created_at as Date })),
    relatorios: rel.map((m: any) => ({ id: m.id as string, codigo: m.code as string, medico: m.professional_name as string, em: m.issued_at as Date })) };
}

/** As negativas ainda sem recurso e os recursos, os de maior risco primeiro. */
export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const hoje = hojeDe(ctx);
  const { rows: neg } = await db.query(
    `SELECT a.id, a.protocol, a.start_at, p.name AS paciente, p.medical_record, pr.name AS procedimento, i.name AS convenio, ar.result_note AS motivo, ar.result_at,
            (SELECT x.code FROM authorization_appeals x WHERE x.appointment_id = a.id ORDER BY x.created_at DESC LIMIT 1) AS ultimo
       FROM appointments a JOIN financial_records f ON f.appointment_id = a.id AND f.status = 'negado' JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN insurers i ON i.id = f.insurer_id
       LEFT JOIN LATERAL (SELECT result_note, result_at FROM authorization_requests z WHERE z.appointment_id = a.id AND z.status = 'negada' ORDER BY z.result_at DESC LIMIT 1) ar ON true
      WHERE a.status IN ('agendado', 'confirmado') AND a.end_at > now() AND NOT EXISTS (SELECT 1 FROM authorization_appeals x WHERE x.appointment_id = a.id
              AND (x.status IN ('em_preparo', 'enviado') OR (x.status = 'encerrado' AND NOT EXISTS (SELECT 1 FROM authorization_appeals y WHERE y.appointment_id = a.id AND y.created_at > x.created_at))))
      ORDER BY a.start_at LIMIT 200`);
  const { rows } = await db.query(
    `${SQL} WHERE CASE $1::text WHEN 'abertos' THEN r.status IN ('em_preparo', 'enviado') WHEN 'encerrados' THEN r.status NOT IN ('em_preparo', 'enviado') ELSE true END ORDER BY r.created_at DESC LIMIT 300`, [q.situacao]);
  const { rows: [c] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'deferido')::int AS def, count(*) FILTER (WHERE status IN ('deferido', 'indeferido'))::int AS dec FROM authorization_appeals WHERE result_at > now() - interval '12 months'`);
  const { rows: ab } = q.situacao === 'encerrados' ? await db.query(`SELECT status, due_on, needed_by, answer_due_on FROM authorization_appeals WHERE status IN ('em_preparo', 'enviado')`) : { rows };
  const riscos = ab.map((r: any) => risco(r, hoje)), peso = ['prazo_vencido', 'tratamento_ameacado', 'tratamento_proximo', 'no_prazo', null];
  const itens = rows.map((r: any) => view(r, hoje)).sort((a, b) => peso.indexOf(a.risco) - peso.indexOf(b.risco));
  return {
    sem_recurso: neg.map((a: any) => ({ agendamento: { id: a.id as string, protocolo: a.protocol as string, inicio: a.start_at as Date, procedimento: a.procedimento as string },
      paciente: { nome: a.paciente as string, prontuario: a.medical_record as string }, convenio: a.convenio as string | null, motivo: a.motivo as string | null, negado_em: a.result_at ? diaIso(a.result_at, ctx.timezone) : null, ultimo: a.ultimo as string | null })),
    itens, instancias: INSTANCIAS, motivos: MOTIVOS, padrao: PADRAO,
    resumo: { sem_recurso: neg.length, abertos: riscos.filter(Boolean).length, prazo_vencido: riscos.filter((x) => x === 'prazo_vencido').length, tratamento_ameacado: riscos.filter((x) => x === 'tratamento_ameacado').length,
      decididos_12m: c.dec as number, deferidos_pct: c.dec ? Math.round((100 * c.def) / c.dec) : null },
  };
}

/** Para o Meu dia: negativas sem recurso e recursos abertos; o destaque é o prazo vencido ou o tratamento ameaçado. $1 = fuso. */
export const CONTAGEM_SQL = `SELECT (count(r.id) + (SELECT count(*) FROM appointments a JOIN financial_records f ON f.appointment_id = a.id AND f.status = 'negado'
      WHERE a.status IN ('agendado', 'confirmado') AND a.end_at > now() AND NOT EXISTS (SELECT 1 FROM authorization_appeals x WHERE x.appointment_id = a.id)))::int AS n,
    count(r.id) FILTER (WHERE CASE r.status WHEN 'em_preparo' THEN r.due_on < h.d OR h.d + ${PADRAO.PRAZO_RESPOSTA} > r.needed_by ELSE r.answer_due_on < h.d OR r.answer_due_on > r.needed_by END)::int AS extra
  FROM (SELECT (now() AT TIME ZONE $1)::date AS d) h LEFT JOIN authorization_appeals r ON r.status IN ('em_preparo', 'enviado')`;

export async function abrir(db: Db, ctx: Ctx, b: z.infer<typeof abrirSchema>) {
  const hoje = hojeDe(ctx);
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.patient_id, a.start_at, a.status::text AS status, f.status::text AS fin, f.insurer_id FROM appointments a LEFT JOIN financial_records f ON f.appointment_id = a.id WHERE a.id = $1 FOR UPDATE OF a`, [b.agendamento_id]);
  if (!a) throw notFound('Agendamento');
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', 'O agendamento não está ativo');
  if (a.fin !== 'negado') throw new AppError(409, 'SEM_NEGATIVA', 'O convênio não negou a autorização deste agendamento');
  const { rows: [ped] } = await db.query(`SELECT id, result_at FROM authorization_requests WHERE appointment_id = $1 AND status = 'negada' ORDER BY result_at DESC LIMIT 1`, [a.id]);
  const { rows: [ant] } = await db.query(`SELECT id, status, documents, medical_report_id FROM authorization_appeals WHERE appointment_id = $1 ORDER BY created_at DESC LIMIT 1`, [a.id]);
  if (ant && ['em_preparo', 'enviado'].includes(ant.status)) throw new AppError(409, 'RECURSO_ABERTO', 'Já há um recurso aberto para este agendamento');
  const negado = b.negado_em ?? (ped ? diaIso(ped.result_at, ctx.timezone) : hoje);
  if (negado > hoje) throw new AppError(422, 'DATA_FUTURA', 'A negativa não pode ser de um dia que ainda não chegou');
  const prazo = b.prazo_envio ?? somaDias(hoje, PADRAO.PRAZO_ENVIO), precisa = b.precisa_ate ?? diaIso(a.start_at, ctx.timezone);
  if (prazo < hoje) throw new AppError(422, 'PRAZO_PASSADO', 'O prazo para enviar o recurso já passou: informe outro');
  const ano = hoje.slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `rng_${ano}`]);
  const code = `RNG-${ano}-${String(n.value).padStart(6, '0')}`, documentos = ant?.documents ?? DOCUMENTOS.map((nome) => ({ nome, ok: false }));
  const { rows: [r] } = await db.query(
    `INSERT INTO authorization_appeals (tenant_id, code, appointment_id, patient_id, insurer_id, request_id, previous_id, instance, denial_kind, denial_reason, denied_on, due_on, needed_by, owner_name, medical_report_id, documents, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [ctx.tenantId, code, a.id, a.patient_id, a.insurer_id, ped?.id ?? null, ant?.id ?? null, b.instancia, b.motivo_tipo, b.motivo, negado, prazo, precisa, b.responsavel ?? ctx.actorName, ant?.medical_report_id ?? null, JSON.stringify(documentos), ator(ctx)]);
  await evento(db, ctx, r.id, 'aberto', b.motivo);
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: r.id, action: 'abertura', newStatus: 'em_preparo', diff: { codigo: code, agendamento: a.protocol, instancia: b.instancia, motivo: b.motivo_tipo } });
  return ver(db, ctx, r.id);
}

async function travar(db: Db, id: string, situacoes: string[], mensagem: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM authorization_appeals WHERE id = $1 FOR UPDATE`, [id]);
  if (!r) throw notFound('Recurso');
  if (!situacoes.includes(r.status)) throw new AppError(409, 'SITUACAO_INVALIDA', mensagem);
  return r;
}

export async function preparar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof prepararSchema>) {
  const r = await travar(db, id, ['em_preparo'], 'O recurso já foi enviado ou encerrado: o conteúdo não muda mais');
  if (b.relatorio_id) {
    const { rowCount } = await db.query(`SELECT 1 FROM medical_reports WHERE id = $1 AND patient_id = $2 AND cancelled_at IS NULL`, [b.relatorio_id, r.patient_id]);
    if (!rowCount) throw new AppError(422, 'RELATORIO_INVALIDO', 'O relatório médico não é deste paciente ou foi cancelado');
  }
  const v = <T,>(novo: T | undefined, velho: T) => (novo === undefined ? velho : novo);
  await db.query(`UPDATE authorization_appeals SET argument = $2, medical_report_id = $3, documents = $4, owner_name = $5, due_on = $6, needed_by = $7 WHERE id = $1`,
    [id, v(b.texto, r.argument), v(b.relatorio_id, r.medical_report_id), JSON.stringify(v(b.documentos, r.documents)), v(b.responsavel, r.owner_name), v(b.prazo_envio, r.due_on), v(b.precisa_ate, r.needed_by)]);
  const mudou = [b.responsavel && b.responsavel !== r.owner_name ? `responsável: ${b.responsavel}` : '', b.prazo_envio && b.prazo_envio !== r.due_on ? `prazo de envio: ${br(b.prazo_envio)}` : '', b.precisa_ate && b.precisa_ate !== r.needed_by ? `tratamento precisa até ${br(b.precisa_ate)}` : ''].filter(Boolean);
  if (mudou.length) await evento(db, ctx, id, 'preparo', mudou.join('; '));
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: id, action: 'preparo', diff: { campos: Object.keys(b) } });
  return ver(db, ctx, id);
}

export async function enviar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof enviarSchema>) {
  const r = await travar(db, id, ['em_preparo'], 'Este recurso já foi enviado ou encerrado'), hoje = hojeDe(ctx);
  if (!r.argument) throw new AppError(422, 'TEXTO_OBRIGATORIO', 'Escreva e grave o texto do recurso antes de enviar');
  const faltam = (r.documents as { nome: string; ok: boolean }[]).filter((d) => !d.ok).map((d) => d.nome);
  if (faltam.length && !b.sem_documentos) throw new AppError(422, 'DOCUMENTOS_FALTANDO', `Falta juntar: ${faltam.join(', ')}. Marque os que já tem ou confirme o envio sem eles.`, { faltam });
  const resposta = b.resposta_ate ?? somaDias(hoje, PADRAO.PRAZO_RESPOSTA);
  if (resposta < hoje) throw new AppError(422, 'PRAZO_PASSADO', 'O prazo da resposta não pode ser um dia que já passou');
  await db.query(`UPDATE authorization_appeals SET status = 'enviado', operator_protocol = $2, answer_due_on = $3, sent_at = now(), sent_by = $4 WHERE id = $1`, [id, b.protocolo_operadora ?? null, resposta, ator(ctx)]);
  await evento(db, ctx, id, 'enviado', [b.protocolo_operadora ? `protocolo ${b.protocolo_operadora}` : '', `resposta esperada até ${br(resposta)}`, faltam.length ? `sem: ${faltam.join(', ')}` : ''].filter(Boolean).join('; '));
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: id, action: 'envio', oldStatus: 'em_preparo', newStatus: 'enviado', diff: { protocolo: b.protocolo_operadora, resposta_ate: resposta, documentos_faltando: faltam.length } });
  return ver(db, ctx, id);
}

export async function andamento(db: Db, ctx: Ctx, id: string, b: z.infer<typeof andamentoSchema>) {
  const r = await travar(db, id, ['em_preparo', 'enviado'], 'O recurso já foi encerrado');
  if ((b.resposta_ate || b.protocolo_operadora) && r.status !== 'enviado') throw new AppError(422, 'AINDA_NAO_ENVIADO', 'O protocolo e o prazo da resposta são de recurso já enviado');
  if (b.resposta_ate || b.protocolo_operadora) await db.query(`UPDATE authorization_appeals SET operator_protocol = coalesce($2, operator_protocol), answer_due_on = coalesce($3::date, answer_due_on) WHERE id = $1`, [id, b.protocolo_operadora ?? null, b.resposta_ate ?? null]);
  await evento(db, ctx, id, 'andamento', [b.nota, b.protocolo_operadora ? `protocolo ${b.protocolo_operadora}` : '', b.resposta_ate ? `resposta esperada até ${br(b.resposta_ate)}` : ''].filter(Boolean).join('; '));
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: id, action: 'andamento' });
  return ver(db, ctx, id);
}

export async function resultado(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resultadoSchema>) {
  const r = await travar(db, id, ['enviado'], 'Só o recurso enviado recebe o resultado');
  if (b.resultado === 'deferido' && !b.senha) throw new AppError(422, 'SENHA_OBRIGATORIA', 'Informe a senha de autorização da operadora');
  if (b.resultado === 'indeferido' && !b.motivo) throw new AppError(422, 'MOTIVO_OBRIGATORIO', 'Informe o motivo de não aceitarem o recurso');
  let aviso: string | null = null;
  if (b.resultado === 'deferido') {
    const { rows: [f] } = await db.query(`SELECT f.status::text AS fin, a.status::text AS st FROM appointments a LEFT JOIN financial_records f ON f.appointment_id = a.id WHERE a.id = $1`, [r.appointment_id]);
    // o agendamento pode ter sido cancelado enquanto a operadora decidia: o resultado vale, mas a senha vai para o novo
    if (['agendado', 'confirmado', 'em_atendimento', 'realizado'].includes(f.st) && ['negado', 'pendente_autorizacao', 'autorizado'].includes(f.fin))
      await updateAuthorization(db, ctx, r.appointment_id, { status: 'autorizado', senha: b.senha, numero_guia: b.numero_guia, validade: b.validade, motivo: `Recurso ${r.code} deferido` });
    else aviso = 'O agendamento não está mais ativo: marque de novo e use esta senha.';
  }
  await db.query(`UPDATE authorization_appeals SET status = $2, result_at = now(), result_by = $3, result_note = $4 WHERE id = $1`, [id, b.resultado, ator(ctx), b.motivo ?? null]);
  await evento(db, ctx, id, b.resultado, [b.senha ? `senha ${b.senha}` : '', b.motivo ?? '', aviso ?? ''].filter(Boolean).join('; ') || null);
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: id, action: 'resultado', oldStatus: 'enviado', newStatus: b.resultado, reason: b.motivo });
  return { ...(await ver(db, ctx, id)), aviso };
}

export async function encerrar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof encerrarSchema>) {
  const r = await travar(db, id, ['em_preparo', 'enviado'], 'O recurso já foi encerrado');
  await db.query(`UPDATE authorization_appeals SET status = 'encerrado', result_at = now(), result_by = $2, result_note = $3 WHERE id = $1`, [id, ator(ctx), b.motivo]);
  await evento(db, ctx, id, 'encerrado', b.motivo);
  await audit(db, ctx, { entity: 'authorization_appeal', entityId: id, action: 'encerramento', oldStatus: r.status, newStatus: 'encerrado', reason: b.motivo });
  return ver(db, ctx, id);
}

// ---------------------------------------------------------------- impressão
const br = (d: string) => d.split('-').reverse().join('/');
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** O recurso para assinar e protocolar na operadora. */
export async function imprimir(db: Db, ctx: Ctx, id: string) {
  const r = await ver(db, ctx, id), { rows: [c] } = await db.query(`SELECT f.guide_number, p.card_number FROM authorization_appeals r JOIN patients p ON p.id = r.patient_id LEFT JOIN financial_records f ON f.appointment_id = r.appointment_id WHERE r.id = $1`, [id]);
  const juntos = r.documentos.filter((d) => d.ok);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Recurso ${esc(r.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}.muted{color:#5f6b76}${ESTILO_IMPRESSO}.texto{white-space:pre-line;overflow-wrap:anywhere}</style></head>
<body><div class="doc"><p class="muted">${esc(ctx.tenantName)}</p><h1>Recurso contra negativa de autorização</h1>
<p>À operadora <b>${esc(r.convenio ?? 'do plano de saúde')}</b> · ${esc(r.instancia_nome)}</p>
<p>Paciente: <b>${esc(r.paciente.nome)}</b>, prontuário ${esc(r.paciente.prontuario)}${c?.card_number ? `, carteirinha ${esc(c.card_number)}` : ''}.<br>Procedimento: <b>${esc(r.agendamento.procedimento)}</b>${c?.guide_number ? `, guia ${esc(c.guide_number)}` : ''}. Marcado para ${esc(br(diaIso(r.agendamento.inicio, ctx.timezone)))}.<br>
Negado em ${esc(br(r.negativa.em))}: ${esc(r.negativa.tipo_nome)}. ${esc(r.negativa.motivo)}</p>
<p class="texto">${r.texto ? esc(r.texto) : '<i>Texto do recurso ainda não escrito.</i>'}</p>
<p>O tratamento precisa da autorização até ${esc(br(r.precisa_ate))}.</p>
${juntos.length || r.relatorio ? `<p>Documentos juntos: ${esc([...juntos.map((d) => d.nome), ...(r.relatorio ? [`relatório médico ${r.relatorio.codigo}`] : [])].join('; '))}.</p>` : ''}
<div class="assinatura"><div class="linha-ass"></div>${esc(r.responsavel)}<div class="muted">pelo hospital</div></div><p class="muted small">Recurso ${esc(r.codigo)}${r.situacao === 'em_preparo' ? ' · RASCUNHO, ainda não enviado' : ''}</p></div><p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P).</p></body></html>`;
}
