/**
 * Pedidos da conversa do WhatsApp (ADR-345).
 *  - O LigaZap reconhece na conversa três pedidos e chama esta rota pelo conector (operação pedidoConversa), sempre com o
 *    telefone da conversa:
 *      portal    — "meus agendamentos", "meus dados", "portal": gera o link pessoal do portal (ADR-090) do titular do número;
 *      indicacao — o paciente informa um código de indicação: atribui o atendimento particular mais recente (ADR-120);
 *      faltoso   — a resposta à mensagem de falta (appointment.no_show) entra na busca ativa (ADR-106) como contato pelo WhatsApp;
 *      resposta  — a resposta a um convite (rastreamento, reativação, mutirão, valor crítico, encaixe recusado, laudo) fica na
 *                  aba Respostas do WhatsApp (ADR-348), com o assunto e a referência do convite.
 *  - Nunca falha por regra de negócio: devolve o resultado e a mensagem pronta para o paciente. Erro só para falha técnica
 *    (o conector tenta de novo) e 400 para parâmetros inválidos (o conector não repete).
 *  - Sem dado clínico na mensagem: o portal pede a data de nascimento; a indicação e a falta só confirmam o registro.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { findPatients } from './patients.js';
import * as portal from './portal.js';
import * as comissoes from './comissoes.js';
import * as buscaAtiva from './buscaAtiva.js';
import * as respostas from './respostasWhatsapp.js';
import * as pesquisa from './pesquisaWhatsapp.js';

export const INDICACAO_DIAS = 30;
export const FALTA_DIAS = 30;

export const pedidoSchema = z.object({
  tipo: z.enum(['portal', 'indicacao', 'faltoso', 'resposta']),
  telefone: z.string().trim().min(8).max(30),
  cpf: z.string().trim().max(20).nullish().transform((v) => v || undefined),
  codigo: z.string().trim().max(30).nullish().transform((v) => v?.toUpperCase() || undefined),
  texto: z.string().trim().max(1000).nullish().transform((v) => v || undefined),
  assunto: respostas.assuntoSchema.optional(),
  referencia: z.string().trim().max(100).nullish().transform((v) => v || undefined),
}).strict().refine((b) => b.tipo !== 'indicacao' || !!b.codigo, { message: 'Informe o código de indicação', path: ['codigo'] })
  .refine((b) => b.tipo !== 'resposta' || (!!b.assunto && !!b.texto), { message: 'Informe o assunto e o texto da resposta', path: ['assunto'] });
type Pedido = z.infer<typeof pedidoSchema>;

const RECEPCAO = 'A recepção vai falar com você.';

async function doTitular(db: Db, b: Pedido) {
  const todos = (await findPatients(db, { telefone: b.telefone })).filter((p: any) => !p.via_responsavel);
  const cpf = b.cpf?.replace(/\D/g, '');
  return cpf ? todos.filter((p: any) => p.cpf === cpf) : todos;
}

async function pedirPortal(db: Db, ctx: Ctx, b: Pedido, baseUrl: string) {
  try {
    const r = await portal.gerarLink(db, { ...ctx, isBot: true }, { telefone: b.telefone, cpf: b.cpf, enviar_link: false }, baseUrl);
    const venc = new Date(r.vence_em).toLocaleDateString('pt-BR', { timeZone: ctx.timezone });
    return { resultado: 'enviado', mensagem_whatsapp: [`🔐 Seu portal do paciente — ${ctx.tenantName}`,
      'Pelo link abaixo você vê seus agendamentos e o preparo, confirma ou cancela, acompanha seus laudos e cuida dos seus dados.', '',
      r.link, '', `O link é pessoal, vale até ${venc} e pede sua data de nascimento. Não repasse.`].join('\n') };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.code === 'VARIOS_PACIENTES') return { resultado: 'varios_pacientes',
      mensagem_whatsapp: 'Há mais de um paciente com este número. Envie o CPF do titular (só os números) para receber o link.' };
    if (e.status === 404) return { resultado: 'nao_encontrado', mensagem_whatsapp: `Não encontramos um cadastro com este número. ${RECEPCAO}` };
    if (e.code === 'SEM_DATA_NASCIMENTO') return { resultado: 'cadastro_incompleto', mensagem_whatsapp: `Falta completar o seu cadastro para liberar o portal. ${RECEPCAO}` };
    if (e.code === 'PACIENTE_FALECIDO') return { resultado: 'indisponivel', mensagem_whatsapp: `Não conseguimos liberar o portal por aqui. ${RECEPCAO}` };
    throw e;
  }
}

async function registrarIndicacao(db: Db, ctx: Ctx, b: Pedido) {
  const ps = await doTitular(db, b);
  if (ps.length !== 1) return { resultado: ps.length ? 'varios_pacientes' : 'nao_encontrado',
    mensagem_whatsapp: ps.length ? 'Há mais de um paciente com este número. Informe o código na recepção, no dia do atendimento.'
      : `Não encontramos um cadastro com este número. Informe o código na recepção, no dia do atendimento.` };
  // atendimento particular mais recente: dos últimos 30 dias ou futuro, com a conta aberta
  const { rows: [a] } = await db.query(
    `SELECT a.protocol FROM appointments a JOIN financial_records f ON f.appointment_id = a.id
      WHERE a.patient_id = $1 AND f.insurer_id IS NULL AND f.status::text <> 'cancelado' AND a.status::text NOT IN ('cancelado', 'faltou', 'reagendado')
        AND a.start_at > now() - make_interval(days => $2)
      ORDER BY abs(extract(epoch FROM a.start_at - now())) LIMIT 1`, [ps[0].id, INDICACAO_DIAS]);
  if (!a) return { resultado: 'sem_atendimento', mensagem_whatsapp: 'Não encontramos um atendimento particular seu para vincular a indicação. Informe o código na recepção, no dia do atendimento.' };
  try {
    await comissoes.atribuir(db, ctx, { protocolo: a.protocol, codigo_indicacao: b.codigo, observacao: 'Informado pelo paciente no WhatsApp' });
    return { resultado: 'registrada', protocolo: a.protocol, mensagem_whatsapp: `Obrigado! Registramos o código ${b.codigo} no seu atendimento ${a.protocol}.` };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (['CODIGO_INVALIDO', 'COMISSIONADO_INATIVO'].includes(e.code)) return { resultado: 'codigo_invalido',
      mensagem_whatsapp: `Não encontramos o código ${b.codigo}. Confira e envie de novo, ou informe na recepção.` };
    if (e.code === 'CONTA_JA_ATRIBUIDA') return { resultado: 'ja_registrada', mensagem_whatsapp: `O seu atendimento ${a.protocol} já tem uma indicação registrada.` };
    if (e.status === 404 || ['SO_PARTICULAR', 'CONTA_CANCELADA'].includes(e.code)) return { resultado: 'sem_atendimento',
      mensagem_whatsapp: 'Não encontramos um atendimento particular seu para vincular a indicação. Informe o código na recepção, no dia do atendimento.' };
    throw e;
  }
}

async function responderFalta(db: Db, ctx: Ctx, b: Pedido) {
  const ps = await findPatients(db, { telefone: b.telefone });
  const { rows: [f] } = ps.length ? await db.query(
    `SELECT id, protocol FROM appointments WHERE patient_id = ANY($1::uuid[]) AND status::text = 'faltou' AND start_at > now() - make_interval(days => $2)
      ORDER BY start_at DESC LIMIT 1`, [ps.map((p: any) => p.id), FALTA_DIAS]) : { rows: [] as any[] };
  if (!f) return { resultado: 'sem_falta', mensagem_whatsapp: `Obrigado pela mensagem. ${RECEPCAO}` };
  try {
    const v = await buscaAtiva.registrarTentativa(db, ctx, f.id, { canal: 'whatsapp', resultado: 'contato', nota: (b.texto ?? 'Respondeu à mensagem da falta').padEnd(3, '.') });
    return { resultado: 'registrada', protocolo: f.protocol, situacao: v.situacao,
      mensagem_whatsapp: `Obrigado por responder. A recepção vai falar com você para remarcar o atendimento ${f.protocol}.` };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.code === 'JA_REMARCADO') return { resultado: 'ja_remarcado', protocolo: f.protocol, mensagem_whatsapp: 'Você já remarcou esse atendimento. Até breve!' };
    if (e.code === 'JA_ENCERRADO') return { resultado: 'encerrado', protocolo: f.protocol, mensagem_whatsapp: `Obrigado pela mensagem. ${RECEPCAO}` };
    throw e;
  }
}

async function registrarResposta(db: Db, ctx: Ctx, b: Pedido) {
  if (b.assunto === 'pesquisa') {
    const r = await pesquisa.registrarNota(db, ctx, b.referencia, b.texto!);
    return { assunto: b.assunto, ...r };
  }
  const r = await respostas.registrar(db, ctx, { assunto: b.assunto!, referencia: b.referencia, telefone: b.telefone, texto: b.texto! });
  return { resultado: r.repetida ? 'complementada' : 'registrada', assunto: b.assunto, paciente_identificado: r.paciente_identificado,
    mensagem_whatsapp: r.repetida ? null
      : `Recebemos sua resposta sobre ${respostas.ASSUNTOS[b.assunto!]}. A equipe do hospital continua com você por aqui.` };
}

export async function pedido(db: Db, ctx: Ctx, b: Pedido, baseUrl: string) {
  const r = b.tipo === 'portal' ? await pedirPortal(db, ctx, b, baseUrl)
    : b.tipo === 'indicacao' ? await registrarIndicacao(db, ctx, b)
      : b.tipo === 'resposta' ? await registrarResposta(db, ctx, b) : await responderFalta(db, ctx, b);
  return { tipo: b.tipo, ...r };
}
