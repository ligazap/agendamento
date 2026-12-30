/**
 * Serviço social e direitos do paciente (ADR-723).
 *  - Atendimentos da assistente social: acolhimento, acompanhamento, família, visita e telefone, com o que o paciente precisa e a
 *    data do retorno. Não mudam depois de registrados. A anotação sigilosa só é lida por quem a escreveu.
 *  - Atende o encaminhamento da triagem de sofrimento (distress) e o fecha no mesmo registro.
 *  - Pedidos de benefícios: documentos, envio, exigência, resposta, recurso e revisão, cada um com o seu prazo.
 *  - A lista de direitos é um ponto de partida: quem decide é o órgão, e a regra em vigor se confere lá.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso, somaDias } from './atestados.js';
import * as distress from './distress.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const chaves = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const REGRAS = { AVISO_DIAS: 7, REVISAR_DIAS: 30, RECURSO_DIAS: 30 } as const;
export const TIPOS = { acolhimento: 'Acolhimento', acompanhamento: 'Acompanhamento', familia: 'Contato com a família', visita: 'Visita em casa', telefone: 'Por telefone' } as const;
export const NECESSIDADES = { renda: 'Renda', transporte: 'Transporte', alimentacao: 'Alimentação', moradia: 'Moradia', hospedagem: 'Hospedagem durante o tratamento', cuidador: 'Falta de cuidador', trabalho: 'Trabalho', documentos: 'Documentos', remedio: 'Acesso a remédio', violencia: 'Violência ou negligência', luto: 'Óbito e luto', outra: 'Outra' } as const;
const IDENT = ['Documento e CPF', 'Comprovante de residência'];
type Beneficio = { nome: string; orgao: string; quem: string; documentos: string[] };
export const BENEFICIOS = {
  auxilio_doenca: { nome: 'Auxílio por incapacidade temporária', orgao: 'INSS', quem: 'Segurado do INSS afastado do trabalho pela doença. No câncer, dispensa o tempo mínimo de contribuição, desde que já fosse segurado.', documentos: [...IDENT, 'Atestado com o CID e o tempo de afastamento', 'Exames e laudos', 'Carteira de trabalho ou carnês'] },
  aposentadoria: { nome: 'Aposentadoria por incapacidade permanente', orgao: 'INSS', quem: 'Segurado do INSS sem condições de voltar ao trabalho, pela perícia.', documentos: [...IDENT, 'Relatório médico com o CID', 'Exames e laudos', 'Carteira de trabalho ou carnês'] },
  bpc: { nome: 'BPC (LOAS)', orgao: 'INSS, com o cadastro no CRAS', quem: 'Pessoa com deficiência ou com 65 anos ou mais, de família de baixa renda. Não exige contribuição.', documentos: ['Documento e CPF de toda a família', 'CadÚnico atualizado', 'Comprovante de residência', 'Comprovantes de renda da família', 'Relatório médico com o CID'] },
  isencao_ir: { nome: 'Isenção do imposto de renda', orgao: 'Quem paga a aposentadoria ou pensão', quem: 'Aposentado, pensionista ou militar reformado com doença grave prevista em lei. Não vale para salário.', documentos: [...IDENT, 'Laudo de serviço médico oficial', 'Biópsia ou exame que confirma a doença', 'Comprovante da aposentadoria ou pensão'] },
  fgts: { nome: 'Saque do FGTS', orgao: 'Caixa', quem: 'Trabalhador com saldo, quando ele ou um dependente tem câncer ou outra doença prevista em lei.', documentos: [...IDENT, 'Atestado médico com o CID e o estágio da doença', 'Biópsia ou exame que confirma a doença', 'Carteira de trabalho', 'Prova da dependência, se for dependente'] },
  tfd: { nome: 'Tratamento fora do domicílio (TFD)', orgao: 'Secretaria de Saúde do município', quem: 'Paciente do SUS que se trata em outra cidade, sem o recurso onde mora.', documentos: [...IDENT, 'Cartão SUS', 'Laudo médico do TFD', 'Comprovante da consulta ou do tratamento marcado'] },
  passe_livre: { nome: 'Passe livre ou gratuidade no transporte', orgao: 'Órgão de transporte da cidade, do estado ou federal', quem: 'Pessoa com deficiência de baixa renda. Na cidade e no estado, a regra é local e pode incluir quem está em tratamento.', documentos: [...IDENT, 'Laudo médico no modelo do órgão', 'Foto', 'Comprovante de renda'] },
  isencao_veiculo: { nome: 'Isenção de impostos na compra do carro', orgao: 'Receita Federal, Fazenda do estado e Detran', quem: 'Pessoa com deficiência, inclusive a que ficou depois do tratamento. IPVA e ICMS seguem a regra do estado.', documentos: [...IDENT, 'Laudo da deficiência', 'CNH especial ou dados do condutor'] },
  quitacao: { nome: 'Quitação do financiamento da casa', orgao: 'Banco e seguradora do contrato', quem: 'Quem tem financiamento com seguro e ficou inválido depois de assinar o contrato.', documentos: [...IDENT, 'Contrato do financiamento', 'Carta da aposentadoria por incapacidade', 'Relatório médico'] },
  prioridade: { nome: 'Prioridade em processo', orgao: 'Vara ou órgão onde corre o processo', quem: 'Pessoa com doença grave ou com 60 anos ou mais que é parte no processo.', documentos: ['Documento e CPF', 'Relatório médico com o CID', 'Número do processo'] },
  outro: { nome: 'Outro direito', orgao: 'Órgão responsável', quem: 'Benefício do município, do estado, da empresa ou de uma associação.', documentos: [...IDENT, 'Relatório médico'] },
} as const satisfies Record<string, Beneficio>;
export const SITUACOES = { montando: 'Juntando documentos', enviado: 'Esperando resposta', exigencia: 'Exigência a cumprir', aprovado: 'Aprovado', negado: 'Negado', encerrado: 'Encerrado' } as const;
const ACAO = { abertura: 'Pedido aberto', envio: 'Enviado', exigencia: 'Exigência do órgão', aprovacao: 'Aprovado', negativa: 'Negado', renovacao: 'Revisão feita', nota: 'Anotação', encerramento: 'Encerrado' } as const;

const texto = (min: number, max: number) => z.string().trim().min(min).max(max), dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
export const listaSchema = z.object({ situacao: z.enum(['abertos', 'encerrados', 'todos']).default('abertos'), beneficio: z.enum(chaves(BENEFICIOS)).optional(), busca: z.string().trim().max(80).optional() });
export const pacienteSchema = z.object({ prontuario: texto(1, 40) });
export const atendimentoSchema = z.object({ prontuario: texto(1, 40), tipo: z.enum(chaves(TIPOS)), data: dia.optional(), assistente: texto(3, 160), necessidades: z.array(z.enum(chaves(NECESSIDADES))).max(12).default([]), pessoas_casa: z.number().int().min(1).max(30).optional(),
  renda_familiar: z.number().min(0).max(9_999_999).optional(), resumo: texto(3, 3000), sigiloso: texto(2, 3000).optional(), retorno: dia.optional(), encaminhamento_id: z.string().uuid().optional() }).strict();
export const pedidoSchema = z.object({ prontuario: texto(1, 40), beneficio: z.enum(chaves(BENEFICIOS)), titulo: texto(2, 160).optional(), responsavel: texto(2, 120).optional(), observacao: texto(2, 1000).optional() }).strict()
  .refine((b) => (b.beneficio === 'outro') === !!b.titulo, { message: 'Escreva qual é o direito, só para "Outro direito"', path: ['titulo'] });
export const editarSchema = z.object({ documentos: z.array(z.object({ nome: texto(2, 120), ok: z.boolean() }).strict()).max(20).optional(), responsavel: texto(2, 120).nullable().optional(), observacao: texto(2, 1000).nullable().optional() }).strict().refine((b) => Object.keys(b).length, 'Nada para mudar');
export const passoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('envio'), data: dia, numero: texto(2, 60).optional(), prazo: dia.optional(), nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('exigencia'), data: dia, prazo: dia, nota: texto(3, 1000) }).strict(),
  z.object({ acao: z.literal('aprovacao'), data: dia, validade: dia.optional(), nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('negativa'), data: dia, prazo: dia.optional(), nota: texto(3, 1000) }).strict(),
  z.object({ acao: z.literal('renovacao'), data: dia, validade: dia.optional(), nota: texto(2, 1000).optional() }).strict(),
  z.object({ acao: z.literal('nota'), data: dia, prazo: dia.optional(), nota: texto(2, 1000) }).strict(),
  z.object({ acao: z.literal('encerramento'), data: dia, nota: texto(3, 1000) }).strict(),
]);

// $1 = fuso
const HOJE = `(now() AT TIME ZONE $1)::date`;
const SQL = `SELECT b.*, p.name AS paciente, p.medical_record, p.phone_whatsapp AS telefone, (SELECT max(d.death_date)::text FROM patient_deaths d WHERE d.patient_id = b.patient_id AND d.revoked_at IS NULL) AS obito,
    coalesce(b.status IN ('enviado', 'exigencia', 'negado') AND b.due_on <= ${HOJE} + ${REGRAS.AVISO_DIAS}, false) AS prazo, coalesce(b.status IN ('enviado', 'exigencia', 'negado') AND b.due_on < ${HOJE}, false) AS vencido, coalesce(b.status = 'aprovado' AND b.valid_until <= ${HOJE} + ${REGRAS.REVISAR_DIAS}, false) AS revisar
  FROM benefit_requests b JOIN patients p ON p.id = b.patient_id`;
// o retorno marcado só deixa de cobrar quando há outro atendimento a partir dele, ou com data nova
const RETORNO = `SELECT DISTINCT ON (v.patient_id) v.id, v.patient_id, v.code, v.return_on, v.worker, v.kind FROM social_visits v ORDER BY v.patient_id, v.visited_on DESC, v.created_at DESC`;
const br = (d: string) => d.split('-').reverse().join('/');
type Doc = { nome: string; ok: boolean };
function view(r: any) {
  const docs = r.documents as Doc[], b = BENEFICIOS[r.benefit as keyof typeof BENEFICIOS], alertas: { texto: string; grave: boolean }[] = [];
  if (r.obito && r.status !== 'encerrado') alertas.push({ texto: `Paciente falecido em ${br(r.obito)}: veja com a família o que ainda cabe`, grave: false });
  if (r.prazo) alertas.push({ grave: r.vencido || r.status !== 'enviado', texto: { enviado: r.vencido ? `Sem resposta desde ${br(r.due_on)}: cobrar` : `Resposta esperada até ${br(r.due_on)}`, exigencia: r.vencido ? `O prazo da exigência venceu em ${br(r.due_on)}` : `Cumprir a exigência até ${br(r.due_on)}`, negado: r.vencido ? `O prazo do recurso venceu em ${br(r.due_on)}` : `Recorrer até ${br(r.due_on)}` }[r.status as string]! });
  if (r.revisar) alertas.push({ texto: `Revisão do benefício em ${br(r.valid_until)}`, grave: false });
  return { id: r.id as string, codigo: r.code as string, paciente: { nome: r.paciente as string, prontuario: r.medical_record as string, telefone: r.telefone as string | null }, beneficio: r.benefit as keyof typeof BENEFICIOS, nome: (r.title ?? b.nome) as string, orgao: b.orgao as string, quem: b.quem as string, situacao: r.status as keyof typeof SITUACOES, situacao_nome: SITUACOES[r.status as keyof typeof SITUACOES],
    documentos: docs, documentos_faltam: docs.filter((d) => !d.ok).length, responsavel: r.responsible as string | null, observacao: r.notes as string | null, numero: r.external_number as string | null, enviado_em: r.sent_on as string | null, respondido_em: r.answered_on as string | null, prazo: r.due_on as string | null, validade: r.valid_until as string | null, alertas,
    criado: { em: r.created_at as Date, por: r.created_by as string }, encerrado: r.closed_at ? { em: r.closed_at as Date, por: r.closed_by as string } : null };
}
const visita = (v: any, ctx: Ctx) => ({ id: v.id as string, codigo: v.code as string, tipo: v.kind as string, tipo_nome: TIPOS[v.kind as keyof typeof TIPOS], data: v.visited_on as string, assistente: v.worker as string, necessidades: (v.needs as (keyof typeof NECESSIDADES)[]).map((n) => NECESSIDADES[n]), pessoas_casa: v.household as number | null, renda_familiar: v.family_income === null ? null : Number(v.family_income),
  renda_por_pessoa: v.family_income !== null && v.household ? Math.round((Number(v.family_income) / v.household) * 100) / 100 : null, resumo: v.summary as string, retorno: v.return_on as string | null, por: v.created_by as string,
  tem_sigiloso: v.private_note !== null, sigiloso: v.private_note !== null && v.created_by_user === ctx.actorId ? (v.private_note as string) : null });

export async function listar(db: Db, ctx: Ctx, q: z.infer<typeof listaSchema>) {
  const dig = (q.busca ?? '').replace(/\D/g, '');
  const { rows } = await db.query(`SELECT y.* FROM (${SQL}) y WHERE CASE $2::text WHEN 'abertos' THEN y.status <> 'encerrado' WHEN 'encerrados' THEN y.status = 'encerrado' ELSE true END AND ($3::text IS NULL OR y.benefit = $3)
      AND ($4::text IS NULL OR y.paciente ILIKE '%' || $4 || '%' OR upper(y.medical_record) = upper($4) OR upper(y.code) = upper($4) OR y.external_number = $4 OR (length($5) = 11 AND EXISTS (SELECT 1 FROM patients c WHERE c.id = y.patient_id AND c.cpf = $5)))
    ORDER BY y.vencido DESC, y.prazo DESC, y.revisar DESC, y.due_on NULLS LAST, y.created_at DESC LIMIT 300`, [ctx.timezone, q.situacao, q.beneficio ?? null, q.busca || null, dig]);
  const { rows: [k] } = await db.query(`SELECT count(*)::int AS abertos, count(*) FILTER (WHERE y.prazo)::int AS prazo, count(*) FILTER (WHERE y.revisar)::int AS revisar, count(*) FILTER (WHERE y.status = 'montando')::int AS montando FROM (${SQL}) y WHERE y.status <> 'encerrado'`, [ctx.timezone]);
  const { rows: enc } = await db.query(`SELECT e.id, e.urgent, e.reason, e.created_at, p.name AS paciente, p.medical_record FROM distress_referrals e JOIN patients p ON p.id = e.patient_id WHERE e.service = 'servico_social' AND e.status = 'pendente' ORDER BY e.urgent DESC, e.created_at LIMIT 100`);
  const { rows: ret } = await db.query(`SELECT r.*, r.return_on - ${HOJE} AS dias, p.name AS paciente, p.medical_record FROM (${RETORNO}) r JOIN patients p ON p.id = r.patient_id WHERE r.return_on <= ${HOJE} + ${REGRAS.AVISO_DIAS} ORDER BY r.return_on LIMIT 100`, [ctx.timezone]);
  const { rows: [t] } = await db.query(`SELECT count(*)::int AS atendimentos, count(DISTINCT patient_id)::int AS pacientes, (SELECT coalesce(json_agg(x), '[]') FROM (SELECT n AS item, count(DISTINCT v.patient_id)::int AS n FROM social_visits v, unnest(v.needs) n WHERE v.visited_on > ${HOJE} - 90 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 4) x) AS precisam,
      (SELECT count(*)::int FROM benefit_request_log l WHERE l.action = 'aprovacao' AND l.happened_on > ${HOJE} - 90) AS aprovados, (SELECT count(*)::int FROM benefit_request_log l WHERE l.action = 'negativa' AND l.happened_on > ${HOJE} - 90) AS negados FROM social_visits WHERE visited_on > ${HOJE} - 90`, [ctx.timezone]);
  return { itens: rows.map(view), resumo: { ...k, encaminhamentos: enc.length, retornos: ret.length } as { abertos: number; prazo: number; revisar: number; montando: number; encaminhamentos: number; retornos: number },
    encaminhamentos: enc.map((e: any) => ({ id: e.id as string, urgente: e.urgent as boolean, motivo: e.reason as string | null, em: e.created_at as Date, paciente: { nome: e.paciente as string, prontuario: e.medical_record as string } })),
    retornos: ret.map((r: any) => ({ id: r.id as string, data: r.return_on as string, atrasado: r.dias < 0, assistente: r.worker as string, paciente: { nome: r.paciente as string, prontuario: r.medical_record as string } })),
    trimestre: { atendimentos: t.atendimentos as number, pacientes: t.pacientes as number, aprovados: t.aprovados as number, negados: t.negados as number, precisam: t.precisam.map((x: any) => ({ nome: NECESSIDADES[x.item as keyof typeof NECESSIDADES], n: x.n as number })) },
    opcoes: { tipos: TIPOS, necessidades: NECESSIDADES, beneficios: BENEFICIOS, situacoes: SITUACOES }, regras: REGRAS };
}
export async function ver(db: Db, ctx: Ctx, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE b.id = $2`, [ctx.timezone, id]); if (!r) throw notFound('Pedido de benefício');
  const { rows: h } = await db.query(`SELECT * FROM benefit_request_log WHERE request_id = $1 ORDER BY happened_on DESC, created_at DESC`, [id]);
  return { ...view(r), historico: h.map((l: any) => ({ acao: ACAO[l.action as keyof typeof ACAO], data: l.happened_on as string, prazo: l.due_on as string | null, nota: l.note as string | null, por: l.created_by as string })) };
}
const achar = async (db: Db, prontuario: string) => { const { rows: [p] } = await db.query(`SELECT id, name, medical_record FROM patients WHERE upper(medical_record) = upper($1)`, [prontuario]); if (!p) throw notFound('Paciente'); return p; };
export async function doPaciente(db: Db, ctx: Ctx, q: z.infer<typeof pacienteSchema>) {
  const p = await achar(db, q.prontuario);
  const { rows: vs } = await db.query(`SELECT * FROM social_visits WHERE patient_id = $1 ORDER BY visited_on DESC, created_at DESC LIMIT 100`, [p.id]);
  const { rows: bs } = await db.query(`${SQL} WHERE b.patient_id = $2 ORDER BY (b.status = 'encerrado'), b.created_at DESC`, [ctx.timezone, p.id]);
  return { paciente: { nome: p.name as string, prontuario: p.medical_record as string }, atendimentos: vs.map((v: any) => visita(v, ctx)), pedidos: bs.map(view) };
}
async function codigo(db: Db, ctx: Ctx, prefixo: 'SSO' | 'BEN') {
  const ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  const { rows: [n] } = await db.query(`INSERT INTO tenant_counters (tenant_id, name, value) VALUES ($1, $2, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [ctx.tenantId, `${prefixo.toLowerCase()}_${ano}`]);
  return `${prefixo}-${ano}-${String(n.value).padStart(6, '0')}`;
}
export async function atender(db: Db, ctx: Ctx, b: z.infer<typeof atendimentoSchema>) {
  const p = await achar(db, b.prontuario), hoje = diaIso(new Date(), ctx.timezone), data = b.data ?? hoje;
  if (data > hoje || data < somaDias(hoje, -365)) throw new AppError(422, 'DATA_INVALIDA', 'A data fica entre um ano atrás e hoje');
  if (b.retorno && b.retorno < hoje) throw new AppError(422, 'RETORNO_INVALIDO', 'O retorno é de hoje em diante');
  if (b.sigiloso && ctx.actorType !== 'user') throw new AppError(422, 'SIGILO_SEM_USUARIO', 'A anotação sigilosa exige o login de quem escreve');
  if (b.encaminhamento_id) {
    const { rows: [e] } = await db.query(`SELECT patient_id, service FROM distress_referrals WHERE id = $1`, [b.encaminhamento_id]);
    if (!e || e.patient_id !== p.id || e.service !== 'servico_social') throw new AppError(422, 'ENCAMINHAMENTO_INVALIDO', 'O encaminhamento não é deste paciente para o serviço social');
    await distress.atender(db, ctx, b.encaminhamento_id, { data, desfecho: b.resumo.slice(0, 1000) });
  }
  const code = await codigo(db, ctx, 'SSO');
  const { rows: [v] } = await db.query(`INSERT INTO social_visits (tenant_id, code, patient_id, referral_id, kind, visited_on, worker, needs, household, family_income, summary, private_note, return_on, created_by, created_by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [ctx.tenantId, code, p.id, b.encaminhamento_id ?? null, b.tipo, data, b.assistente, [...new Set(b.necessidades)], b.pessoas_casa ?? null, b.renda_familiar ?? null, b.resumo, b.sigiloso ?? null, b.retorno ?? null, ator(ctx), ctx.actorType === 'user' ? ctx.actorId : null]);
  await audit(db, ctx, { entity: 'social_visit', entityId: v.id, action: 'atendimento', newStatus: b.tipo, diff: { codigo: code, necessidades: b.necessidades, sigiloso: !!b.sigiloso } });
  return visita(v, ctx);
}
const log = (db: Db, ctx: Ctx, id: string, l: { acao: keyof typeof ACAO; em: string; prazo?: string | null; nota?: string }) => db.query(`INSERT INTO benefit_request_log (tenant_id, request_id, action, happened_on, due_on, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, id, l.acao, l.em, l.prazo ?? null, l.nota ?? null, ator(ctx)]);
export async function criar(db: Db, ctx: Ctx, b: z.infer<typeof pedidoSchema>) {
  const p = await achar(db, b.prontuario);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('ben:' || $1::text))`, [p.id]);
  const { rows: [ja] } = await db.query(`SELECT code FROM benefit_requests WHERE patient_id = $1 AND benefit = $2 AND lower(coalesce(title, '')) = lower($3) AND status <> 'encerrado'`, [p.id, b.beneficio, b.titulo ?? '']);
  if (ja) throw new AppError(409, 'PEDIDO_REPETIDO', `O pedido ${ja.code} já trata deste direito`);
  const code = await codigo(db, ctx, 'BEN');
  const { rows: [r] } = await db.query(`INSERT INTO benefit_requests (tenant_id, code, patient_id, benefit, title, documents, responsible, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ctx.tenantId, code, p.id, b.beneficio, b.titulo ?? null, JSON.stringify(BENEFICIOS[b.beneficio].documentos.map((nome) => ({ nome, ok: false }))), b.responsavel ?? null, b.observacao ?? null, ator(ctx)]);
  await log(db, ctx, r.id, { acao: 'abertura', em: diaIso(new Date(), ctx.timezone) });
  await audit(db, ctx, { entity: 'benefit_request', entityId: r.id, action: 'criacao', newStatus: 'montando', diff: { codigo: code, beneficio: b.beneficio } });
  return ver(db, ctx, r.id);
}
async function aberto(db: Db, id: string) {
  const { rows: [r] } = await db.query(`SELECT * FROM benefit_requests WHERE id = $1 FOR UPDATE`, [id]); if (!r) throw notFound('Pedido de benefício');
  if (r.status === 'encerrado') throw new AppError(409, 'PEDIDO_ENCERRADO', 'O pedido já foi encerrado');
  return r;
}
export async function editar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof editarSchema>) {
  await aberto(db, id);
  const col = { documentos: 'documents', responsavel: 'responsible', observacao: 'notes' } as const, ks = Object.keys(b) as (keyof typeof col)[];
  await db.query(`UPDATE benefit_requests SET ${ks.map((k, i) => `${col[k]} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...ks.map((k) => (k === 'documentos' ? JSON.stringify(b[k]) : b[k]))]);
  await audit(db, ctx, { entity: 'benefit_request', entityId: id, action: 'edicao', diff: { campos: ks } });
  return ver(db, ctx, id);
}
const DE: Record<string, string[]> = { envio: ['montando', 'exigencia', 'negado'], exigencia: ['enviado'], aprovacao: ['enviado', 'exigencia', 'negado'], negativa: ['enviado', 'exigencia'], renovacao: ['aprovado'], nota: ['montando', 'enviado', 'exigencia', 'aprovado', 'negado'], encerramento: ['montando', 'enviado', 'exigencia', 'aprovado', 'negado'] };
export async function passo(db: Db, ctx: Ctx, id: string, b: z.infer<typeof passoSchema>) {
  const r = await aberto(db, id), hoje = diaIso(new Date(), ctx.timezone);
  if (!DE[b.acao].includes(r.status)) throw new AppError(409, 'SITUACAO_INVALIDA', `Não dá para fazer isso com o pedido em "${SITUACOES[r.status as keyof typeof SITUACOES]}"`);
  if (b.data > hoje) throw new AppError(422, 'DATA_FUTURA', 'A data não pode ser no futuro');
  if (['exigencia', 'aprovacao', 'negativa'].includes(b.acao) && b.data < r.sent_on) throw new AppError(422, 'DATA_INVALIDA', 'A resposta não pode ser antes do envio');
  if ('prazo' in b && b.prazo && b.prazo < b.data) throw new AppError(422, 'PRAZO_INVALIDO', 'O prazo é depois da data');
  if ('validade' in b && b.validade && b.validade < b.data) throw new AppError(422, 'VALIDADE_INVALIDA', 'A revisão é depois da data');
  const set = (sql: string, ...v: unknown[]) => db.query(`UPDATE benefit_requests SET ${sql} WHERE id = $1`, [id, ...v]);
  let novo = r.status as string, prazo: string | null = null;
  if (b.acao === 'envio') { novo = 'enviado'; prazo = b.prazo ?? null; await set(`status = 'enviado', sent_on = $2, external_number = coalesce($3, external_number), due_on = $4, answered_on = NULL`, b.data, b.numero ?? null, prazo); }
  else if (b.acao === 'exigencia') { novo = 'exigencia'; prazo = b.prazo; await set(`status = 'exigencia', due_on = $2`, prazo); }
  else if (b.acao === 'aprovacao') { novo = 'aprovado'; await set(`status = 'aprovado', answered_on = $2, valid_until = $3, due_on = NULL`, b.data, b.validade ?? null); }
  else if (b.acao === 'negativa') { novo = 'negado'; prazo = b.prazo ?? null; await set(`status = 'negado', answered_on = $2, due_on = $3`, b.data, prazo); }
  else if (b.acao === 'renovacao') await set(`valid_until = $2`, b.validade ?? null);
  else if (b.acao === 'nota') { if (b.prazo) { if (!['enviado', 'exigencia', 'negado'].includes(r.status)) throw new AppError(409, 'SITUACAO_INVALIDA', 'O prazo só vale depois do envio'); prazo = b.prazo; await set(`due_on = $2`, prazo); } }
  else { novo = 'encerrado'; await set(`status = 'encerrado', closed_at = now(), closed_by = $2`, ator(ctx)); }
  await log(db, ctx, id, { acao: b.acao, em: b.data, prazo, nota: b.nota });
  await audit(db, ctx, { entity: 'benefit_request', entityId: id, action: b.acao, oldStatus: r.status, newStatus: novo });
  return ver(db, ctx, id);
}
/** Meu dia: encaminhamentos sem atendimento, retornos vencidos e pedidos com prazo; o destaque é o prazo já vencido. $1 = fuso. */
export const MEU_DIA_SQL = `SELECT ((SELECT count(*) FROM distress_referrals e WHERE e.service = 'servico_social' AND e.status = 'pendente') + (SELECT count(*) FROM (${RETORNO}) r WHERE r.return_on <= ${HOJE}) + count(*) FILTER (WHERE y.prazo OR y.revisar))::int AS n,
  count(*) FILTER (WHERE y.vencido)::int AS extra FROM (${SQL}) y WHERE y.status <> 'encerrado'`;
