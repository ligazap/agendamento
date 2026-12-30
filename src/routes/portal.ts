/**
 * Portal do paciente (ADR-090): páginas sem script (o CSP do painel vale aqui), geradas no servidor.
 *  - GET/POST /portal/l/:token → confere a data de nascimento e abre a sessão (cookie HttpOnly, SameSite=Lax, só em /portal).
 *  - GET /portal/ → agendamentos, laudos, histórico, financeiro e privacidade.
 *  - POST /portal/{confirmar,cancelar}/:id, /portal/consentimento, /portal/pedido, /portal/sair → com token anti-CSRF.
 *  - GET /portal/marcar, POST /portal/marcar e /portal/fila → autoagendamento de consulta e exame (ADR-095).
 *  - GET /portal/chegada?c=... (QR da TV) e POST /portal/chegada → a senha do painel de chamada (ADR-104).
 *  - GET/POST /portal/sintomas → diário de sintomas depois da quimio, com o aviso de alarme (ADR-105).
 *  - GET/POST /portal/qualidade-de-vida → questionário curto de qualidade de vida (ADR-711).
 *  - GET/POST /portal/distress → termômetro de distress e a lista de problemas, para a equipe acolher (ADR-117).
 *  - GET /portal/sobrevivencia → o plano de cuidados depois do tratamento, para ler e imprimir (ADR-120).
 * As mensagens de volta vão por código fixo na URL (?m=...), nunca por texto livre.
 */
import express, { type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { conectar, pool, withTenantTx } from '../db.js';
import { AppError } from '../lib/errors.js';
import * as portal from '../services/portal.js';
import { TIPOS } from '../services/lgpd.js';
import * as ass from '../services/assinatura.js';
import * as agenda from '../services/portalAgenda.js';
import * as atd from '../services/atestados.js';
import * as lpor from '../services/laudoPortal.js';
import * as cmp from '../services/comprovante.js';
import * as rec from '../services/receituario.js';
import * as pre from '../services/preConsulta.js';
import * as encm from '../services/encaminhamentos.js';
import * as pex from '../services/pedidoExames.js';
import * as rlm from '../services/relatorioMedico.js';
import * as alta from '../services/sumarioAlta.js';
import * as atcad from '../services/atualizacaoCadastro.js';
import * as ch from '../services/chamada.js';
import * as ds from '../services/diarioSintomas.js';
import * as dt from '../services/distress.js';
import * as qdv from '../services/qualidadeVida.js';
import * as sob from '../services/sobrevivencia.js';
import * as rlg from '../services/retornoLigacao.js';
import * as msgp from '../services/mensagensPortal.js';
import { corpoDocumento, corpoFechado } from './assinar.js';
import * as pex2 from '../services/pacienteExtra.js';
import { qrCartao } from '../services/recepcaoExtra.js';
import * as rfila from '../services/recepcaoFila.js';

export const portalRouter = express.Router();
portalRouter.use(express.urlencoded({ extended: false, limit: '32kb' }));   // o questionário pré-consulta tem textos livres

const COOKIE = 'lsportal';
/** Código da TV lido sem sessão: guardado 15 min para, depois de entrar pelo link, voltar à chegada. */
const COOKIE_CHEGADA = 'lschegada';
const cookieChegada = (req: Request, valor: string, maxAge: number) =>
  `${COOKIE_CHEGADA}=${valor}; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`;
const lerCodigoChegada = (req: Request) => (req.header('cookie') ?? '').match(/(?:^|;\s*)lschegada=([A-HJ-NP-Z2-9]{6})(?:;|$)/)?.[1] ?? null;
const codigoValido = (c: unknown) => (typeof c === 'string' ? c.toUpperCase().replace(/[^A-Z0-9]/g, '') : '').match(/^[A-HJ-NP-Z2-9]{6}$/)?.[0] ?? null;
/** Chegada pelo portal (ADR-104): agendamentos de hoje que aceitam a chegada agora, com o código da TV. */
function chegadaForm(cs: { id: string; procedimento: string; sala: string; inicio: Date }[], csrf: string, tz: string, codigo = '') {
  const hora = (d: Date) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  return `<div class="card aviso"><b>Chegou ao hospital?</b><p class="muted">Leia com a câmera do celular o QR da TV da recepção, ou digite o código de 6 letras que aparece nela, para pegar a sua senha.</p>
${cs.map((c) => `<form method="post" action="/portal/chegada"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="agendamento_id" value="${esc(c.id)}">
<div><b>${esc(c.procedimento)}</b> · ${esc(hora(c.inicio))} · ${esc(c.sala)}</div>
${codigo ? `<input type="hidden" name="codigo" value="${esc(codigo)}">` : '<label>Código da TV</label><input type="text" name="codigo" required minlength="6" maxlength="7" autocomplete="off" style="text-transform:uppercase">'}
<button type="submit">Confirmar chegada e pegar a senha</button></form>`).join('')}
<p class="muted">Tem direito a atendimento prioritário (gestante, lactante, criança de colo, pessoa com deficiência ou obesa)? Avise a recepção depois de pegar a senha. A prioridade por idade já vem do cadastro.</p></div>`;
}
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const quando = (d: Date | string, tz: string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dia = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
/** Senha de hoje (ADR-099): o paciente acompanha a chamada pelo celular. */
function senhasHoje(ss: Awaited<ReturnType<typeof portal.painel>>['senhas']) {
  const ativas = ss.filter((q) => q.situacao === 'aguardando' || q.situacao === 'chamado' || q.situacao === 'ausente');
  if (!ativas.length) return '';
  const SIT: Record<string, string> = { aguardando: 'Aguarde ser chamado pela TV da recepção.', chamado: 'Você foi chamado: dirija-se à sala.',
    ausente: 'Você foi chamado e não apareceu. Fale com a recepção.' };
  return ativas.map((q) => `<div class="card ${q.situacao === 'chamado' ? 'ok' : q.situacao === 'ausente' ? 'aviso' : ''}"><div class="muted">Sua senha de hoje · ${esc(q.procedimento)}</div>
<div style="font-size:2.4rem;font-weight:800;letter-spacing:.04em">${esc(q.senha)}</div><div><b>${esc(q.sala)}</b></div><div class="muted">${esc(SIT[q.situacao])}</div>${filaDoPortal(q.fila)}</div>`).join('');
}
/** Fila virtual (ADR-195): posição na fila da sala e a previsão de espera. A página não atualiza sozinha (sem script). */
function filaDoPortal(f: { posicao: number; a_frente: number; previsao_min: number | null } | null) {
  if (!f) return '';
  const frente = f.a_frente === 0 ? 'Você é o próximo da fila.' : `Você é o ${f.posicao}º da fila (${f.a_frente} ${f.a_frente === 1 ? 'pessoa' : 'pessoas'} antes).`;
  return `<div style="margin-top:8px"><b>${frente}</b>${f.previsao_min ? `<div class="muted">Previsão de espera: cerca de ${f.previsao_min} min (estimativa; quem tem prioridade legal passa na frente). Atualize a página para ver a posição.</div>` : '<div class="muted">Atualize a página para ver a posição.</div>'}</div>`;
}
/** Diário de sintomas (ADR-105): o atalho e os últimos relatos, com o que a equipe fez. */
function sintomasDoPortal(sd: Awaited<ReturnType<typeof portal.painel>>['sintomas'], tz: string) {
  if (!sd.pode && !sd.relatos.length) return '';
  const hora = (d: Date | string) => new Date(d).toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const sit = (r: (typeof sd.relatos)[number]) => r.alerta === 'tratado' ? `a equipe registrou o contato em ${hora(r.contato_em!)}`
    : r.severidade === 'urgente' ? 'sinal de alarme: a equipe vai ligar em até 1 hora' : r.severidade === 'moderado' ? 'a equipe vai ligar em até 24 horas' : 'registrado';
  return `<h2>Como você está?</h2><div class="card"><p>Depois da quimioterapia, conte para a equipe como você está: febre, enjoo, diarreia, feridas na boca, falta de ar.</p>
${sd.pode ? '<p><a href="/portal/sintomas">Registrar sintomas</a></p>' : ''}${sd.relatos.map((r) => `<div style="border-top:1px solid #e3e8ec;padding:8px 0"><b>${esc(hora(r.em))}</b> · ${esc(sit(r))}
<div class="muted">${esc([r.temperatura !== null ? `${String(r.temperatura).replace('.', ',')} °C` : '', ...r.sintomas].filter(Boolean).join(', ') || 'sem sintomas')}</div></div>`).join('')}
<p class="muted">Em emergência (falta de ar forte, sangramento, desmaio), não espere: vá ao pronto atendimento ou ligue 192.</p></div>`;
}
/** Busca ativa de faltosos (ADR-106): a falta recente, sem julgamento, com o caminho para remarcar. */
function faltasDoPortal(fs: Awaited<ReturnType<typeof portal.painel>>['faltas'], tz: string) {
  if (!fs.length) return '';
  const quando = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  return `<h2>Sentimos sua falta</h2>${fs.map((f) => `<div class="card aviso"><b>${esc(f.procedimento)}</b> · ${esc(quando(f.em))}
<div class="muted">Você não veio a este atendimento. Seguir o tratamento é importante: vamos remarcar.</div>
${f.marcar_pelo_portal ? `<p><a href="/portal/reagendar/${esc(f.id)}">Escolher um novo horário</a></p>`
  : '<p class="muted">Para remarcar, fale com a recepção ou responda pelo WhatsApp.</p>'}</div>`).join('')}`;
}
/** Conciliação medicamentosa (ADR-110): a última lista conferida pela farmácia. */
function remediosDoPortal(r: Awaited<ReturnType<typeof portal.painel>>['remedios'], tz: string) {
  if (!r) return '';
  const VIA: Record<string, string> = { oral: 'pela boca', sublingual: 'embaixo da língua', subcutanea: 'injeção na pele', intramuscular: 'injeção no músculo',
    endovenosa: 'na veia', topica: 'na pele', inalatoria: 'inalação', retal: 'via retal', transdermica: 'adesivo', oftalmica: 'colírio', outra: '' };
  const li = (m: (typeof r.continuar)[number]) => `<div style="border-top:1px solid #e3e8ec;padding:6px 0"><b>${esc(m.medicamento)}</b> ${esc(m.dose)} · ${esc(m.frequencia)}${VIA[m.via] ? ` · ${esc(VIA[m.via])}` : ''}${m.decisao === 'ajustar' || m.decisao === 'substituir' ? `<div class="muted">${esc(m.nota ?? '')}</div>` : ''}</div>`;
  return `<h2>Seus remédios</h2><div class="card"><p class="muted">Lista conferida pela farmácia em ${esc(new Date(r.conferida_em).toLocaleDateString('pt-BR', { timeZone: tz }))}. Dúvidas, fale com a equipe antes de mudar qualquer remédio.</p>
${r.sem_medicamentos ? '<p>Você não usa remédios em casa.</p>' : ''}${r.continuar.length ? `<p><b>Continue usando</b></p>${r.continuar.map(li).join('')}` : ''}
${r.suspensos.length ? `<p style="margin-top:12px"><b>Não use até a equipe liberar</b></p>${r.suspensos.map(li).join('')}` : ''}</div>`;
}
/** Cateter de longa permanência (ADR-113): quando é a próxima manutenção. */
function cateteresDoPortal(cs: Awaited<ReturnType<typeof portal.painel>>['cateteres'], tz: string) {
  if (!cs.length) return '';
  const d = (x: Date | string | null) => x ? new Date(x).toLocaleDateString('pt-BR', { timeZone: tz }) : '';
  return `<h2>Seu cateter</h2>${cs.map((c) => `<div class="card${c.vencido ? ' aviso' : ''}"><b>${esc(c.nome)}</b> · ${esc(c.local)}
<div class="muted">${c.vencido ? `A manutenção venceu em ${esc(d(c.proxima_manutencao))}: procure a central de infusão para lavar o cateter.` : `Próxima manutenção até ${esc(d(c.proxima_manutencao))}.`}</div>
<p class="muted">Febre, vermelhidão, inchaço ou dor no local do cateter: procure o pronto atendimento.</p></div>`).join('')}`;
}
/** Plano de sobrevivência (ADR-120): o vigente e o próximo item do seguimento. */
function sobrevivenciaDoPortal(sv: Awaited<ReturnType<typeof portal.painel>>['sobrevivencia']) {
  if (!sv) return '';
  return `<h2>Seu plano de cuidados</h2><div class="card"><b>${esc(sv.diagnostico)}</b><div class="muted">Plano entregue pela equipe ao fim do tratamento: o que acompanhar, quando voltar e os cuidados com a saúde.</div>
${sv.proximo ? `<p>Próximo: <b>${esc(sv.proximo.item)}</b> por volta de ${esc(sv.proximo.data.split('-').reverse().join('/'))}.</p>` : ''}<p><a href="/portal/sobrevivencia">Ver e imprimir o plano</a></p></div>`;
}
/** Distress psicossocial (ADR-117): o convite para o termômetro e os encaminhamentos em andamento. */
function distressDoPortal(d: Awaited<ReturnType<typeof portal.painel>>['distress'], tz: string) {
  const dia = (x: Date | string) => new Date(x).toLocaleDateString('pt-BR', { timeZone: tz });
  return `<h2>Como você está se sentindo?</h2><div class="card"><p>O tratamento do câncer mexe com a vida toda: emoções, família, trabalho, dinheiro. Conte para a equipe; ela pode ajudar.</p>
${d.pode ? '<p><a href="/portal/distress">Responder o termômetro (2 minutos)</a></p>' : `<p class="muted">Você respondeu em ${esc(dia(d.ultima!))}. Pode responder de novo a partir de ${esc(dia(d.libera!))}.</p>`}
${d.encaminhamentos.length ? `<p class="muted">Encaminhado para: ${esc(d.encaminhamentos.join(', '))}. A equipe entra em contato.</p>` : ''}</div>`;
}
/** Qualidade de vida (ADR-711): o convite para o questionário da semana. */
function qualidadeDoPortal(q: Awaited<ReturnType<typeof portal.painel>>['qualidade_vida'], tz: string) {
  if (!q.oferece) return '';
  const dia = (x: Date) => x.toLocaleDateString('pt-BR', { timeZone: tz });
  return `<h2>Como foi a sua semana?</h2><div class="card">${q.pode ? '<p>São 9 perguntas rápidas sobre energia, tarefas, emoções e convívio. Elas ajudam a equipe a ver como você está ao longo do tratamento.</p><p><a href="/portal/qualidade-de-vida">Responder agora (2 minutos)</a></p>'
    : `<p class="muted">Você respondeu em ${esc(dia(q.ultima!))}. Pode responder de novo a partir de ${esc(dia(q.libera!))}.</p>`}</div>`;
}
/** Convites de agendamento (ADR-199): o atalho para os horários do procedimento liberado pela equipe. */
function convitesDoPortal(cs: Awaited<ReturnType<typeof portal.painel>>['convites']) {
  if (!cs.length) return '';
  return `<h2>Convites para marcar</h2>${cs.map((c) => `<div class="card"><b>${esc(c.procedimento)}</b>
<div class="muted">A equipe liberou para você marcar pelo portal até ${esc(String(c.valido_ate).split('-').reverse().join('/'))}.</div>${c.observacao ? `<div>${esc(c.observacao)}</div>` : ''}
<p><a href="/portal/marcar?proc=${esc(c.procedimento_id)}">Escolher o horário</a></p></div>`).join('')}`;
}
/** Retornos programados ainda sem agendamento (ADR-098): marcar pelo portal quando o procedimento permite. */
function retornosAbertos(rs: Awaited<ReturnType<typeof portal.painel>>['retornos']) {
  const abertos = rs.filter((r) => r.situacao === 'pendente' || r.situacao === 'atrasado');
  if (!abertos.length) return '';
  const br = (iso: string) => iso.split('-').reverse().join('/');
  return `<h2>Retornos</h2>${abertos.map((r) => `<div class="card${r.situacao === 'atrasado' ? ' aviso' : ''}"><b>Retorno${r.profissional ? ` com ${esc(r.profissional)}` : ''}</b>
<div class="muted">${esc(r.procedimento.nome)} · ${r.situacao === 'atrasado' ? 'estava previsto para' : 'previsto para'} ${esc(br(r.data_prevista))}</div>
${r.marcar_pelo_portal ? `<p><a href="/portal/marcar?proc=${esc(r.procedimento.id)}&amp;de=${esc(r.marcar_a_partir_de)}">Marcar o retorno</a></p>`
  : '<p class="muted">Para marcar, fale com a recepção ou responda pelo WhatsApp.</p>'}</div>`).join('')}`;
}
/** Encaminhamentos (ADR-101): ver e imprimir; no interno ainda sem agendamento, marcar pelo portal quando a consulta permite. */
function encaminhamentosDoPortal(es: Awaited<ReturnType<typeof portal.painel>>['encaminhamentos'], tz: string) {
  if (!es.length) return '';
  const dia = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  const situ = (e: (typeof es)[number]) => e.destino === 'externo' ? (e.situacao === 'contrarreferido' ? 'resposta do especialista recebida' : 'leve a guia ao serviço indicado')
    : e.situacao === 'realizado' ? 'consulta realizada' : e.situacao === 'agendado' ? `consulta marcada para ${dia(e.agendado_para!)}` : 'falta marcar a consulta';
  return `<h2>Encaminhamentos (12 meses)</h2><div class="card"><table>${es.map((e) => `<tr><td><b>${esc(e.especialidade)}</b>${e.servico ? ` · ${esc(e.servico)}` : ''}${e.prioridade === 'eletivo' ? '' : ` · ${esc(encm.PRIORIDADE_NOME[e.prioridade])}`}
<div class="muted">${esc(e.codigo)} · ${esc(dia(e.emitido_em))} · ${esc(situ(e))}</div>${['pendente', 'atrasado'].includes(e.situacao) ? (e.marcar_pelo_portal
  ? `<div><a href="/portal/marcar?proc=${esc(e.procedimento_id!)}">Marcar a consulta</a></div>` : '<div class="muted">Para marcar, fale com a recepção ou pelo WhatsApp.</div>') : ''}</td>
<td class="v"><a href="/portal/encaminhamento/${e.id}">Ver e imprimir</a></td></tr>`).join('')}</table></div>`;
}
/** Pedidos de exame (ADR-102): ver e imprimir; exame do hospital ainda sem agendamento, marcar pelo portal quando permitido. */
function pedidosDoPortal(ps: Awaited<ReturnType<typeof portal.painel>>['pedidosExames'], tz: string) {
  if (!ps.length) return '';
  const dia = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  const item = (i: (typeof ps)[number]['itens'][number]) => `<div>${esc(i.exame)} · <span class="muted">${i.situacao === 'fora' ? 'fazer em outro serviço'
    : i.situacao === 'realizado' ? 'realizado' : i.situacao === 'agendado' ? `marcado para ${dia(i.agendado_para!)}` : 'falta marcar'}</span>${i.marcar_pelo_portal
    ? ` · <a href="/portal/marcar?proc=${esc(i.procedimento_id!)}">Marcar</a>` : ''}</div>`;
  return `<h2>Pedidos de exame (12 meses)</h2><div class="card"><table>${ps.map((x) => `<tr><td><b>${esc(x.codigo)}</b>${x.urgente ? ' · urgente' : ''} <span class="muted">· ${esc(dia(x.emitido_em))}</span>
${x.itens.map(item).join('')}${x.itens.some((i) => i.situacao === 'pendente' && !i.marcar_pelo_portal) ? '<div class="muted">Para marcar os exames do hospital, fale com a recepção ou pelo WhatsApp.</div>' : ''}</td>
<td class="v"><a href="/portal/pedido-exames/${x.id}">Ver e imprimir</a></td></tr>`).join('')}</table></div>`;
}

// Resultados de laboratório liberados (ADR-668): só leitura, sem valor crítico/comunicação interna
function laboratorioDoPortal(ls: Awaited<ReturnType<typeof portal.painel>>['laboratorio'], tz: string) {
  if (!ls.length) return '';
  const dia = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  const valor = (r: (typeof ls)[number]['resultados'][number]) => Number(r.valor).toLocaleString('pt-BR', { minimumFractionDigits: r.casas, maximumFractionDigits: r.casas });
  const ref = (r: (typeof ls)[number]['resultados'][number]) => (r.ref_min != null || r.ref_max != null
    ? `${r.ref_min != null ? r.ref_min : '…'} a ${r.ref_max != null ? r.ref_max : '…'} ${esc(r.unidade)}` : '');
  const linha = (r: (typeof ls)[number]['resultados'][number]) => `<tr><td>${esc(r.nome)}</td>
<td class="v">${esc(valor(r))} ${esc(r.unidade)}${r.alterado ? ' <b>(alterado)</b>' : ''}</td><td class="v muted">${ref(r)}</td></tr>`;
  return `<h2>Resultados de laboratório (12 meses)</h2><div class="card">${ls.map((o) => `<div><b>${esc(o.exames.join(', '))}</b> <span class="muted">· ${esc(o.codigo)} · liberado em ${esc(dia(o.liberado_em))}</span>
<table>${o.resultados.map(linha).join('')}</table></div>`).join('<hr>')}
<p class="muted">Valores de referência são do laboratório; "alterado" é um valor fora da faixa. A leitura é do seu médico — traga este resultado na consulta.</p></div>`;
}
/** Relatórios médicos (ADR-103): ver e imprimir os válidos dos últimos 12 meses. */
function relatoriosDoPortal(rs: Awaited<ReturnType<typeof portal.painel>>['relatorios'], tz: string) {
  if (!rs.length) return '';
  const dia = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  return `<h2>Relatórios médicos (12 meses)</h2><div class="card"><table>${rs.map((r) => `<tr><td><b>${esc(r.finalidade)}</b>${r.destinatario ? ` · ${esc(r.destinatario)}` : ''}
<div class="muted">${esc(r.codigo)} · ${esc(dia(r.emitido_em))} · ${esc(r.medico)}</div></td><td class="v"><a href="/portal/relatorio/${r.id}">Ver e imprimir</a></td></tr>`).join('')}</table></div>`;
}

function sumariosDoPortal(ss: Awaited<ReturnType<typeof portal.painel>>['sumarios'], tz: string) {
  if (!ss.length) return '';
  const dia = (d: Date | string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
  return `<h2>Sumários de alta (12 meses)</h2><div class="card"><table>${ss.map((s) => `<tr><td><b>Sumário de alta</b> · alta em ${esc(s.alta_em.split('-').reverse().join('/'))}
<div class="muted">${esc(s.codigo)} · ${esc(dia(s.emitido_em))} · ${esc(s.medico)}</div></td><td class="v"><a href="/portal/sumario/${s.id}">Ver e imprimir</a></td></tr>`).join('')}</table></div>`;
}
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const csrfDe = (sessao: string) => createHash('sha256').update(`${sessao}:csrf`).digest('hex').slice(0, 32);

const MSG: Record<string, [string, boolean]> = {
  confirmado: ['Presença confirmada. Obrigado!', false],
  remarcado: ['Pronto: seu horário foi trocado. O anterior foi liberado.', false],
  reagendado: ['Pronto: o novo horário está marcado. Obrigado por retomar o atendimento.', false],
  NAO_REMARCAVEL: ['Este agendamento não pode mais ser remarcado por aqui. Fale com a recepção.', true],
  NAO_E_FALTA: ['Só a falta é reagendada por aqui.', true],
  JA_REAGENDADO: ['Essa falta já tem um novo horário.', true],
  FALTA_ANTIGA: ['Essa falta é antiga: fale com a recepção para reagendar.', true],
  OUTRO_PROCEDIMENTO: ['Escolha um horário do mesmo atendimento.', true],
  REAGENDAMENTO_FORA_DO_PRAZO: ['Este agendamento está perto demais para remarcar pelo portal. Fale com a recepção.', true],
  LIMITE_REMARCACOES: ['Este agendamento já foi remarcado o máximo de vezes por aqui. Fale com a recepção.', true],
  atraso_dentro: ['Aviso recebido: dentro da tolerância, seu horário fica mantido. A recepção já sabe.', false],
  atraso_fora: ['Aviso recebido. O atraso passa da tolerância: a recepção vai falar com você pelo WhatsApp para combinar um novo horário.', true],
  AVISO_FORA_DA_JANELA: ['O aviso de atraso vale nas 12 horas antes do horário.', true],
  AVISO_ENCERRADO: ['O aviso de atraso deste agendamento já foi resolvido pela recepção.', true],
  preparo_ok: ['Preparo confirmado. Obrigado!', false],
  preparo_contato: ['Resposta registrada. A equipe vai falar com você sobre o preparo.', true],
  precheck: ['Pré-check-in feito. Até breve! Na chegada, apresente um documento com foto.', false],
  PRECHECK_EXISTENTE: ['O pré-check-in deste agendamento já foi feito.', true],
  PRECHECK_FORA_DO_PRAZO: ['O pré-check-in abre 72 horas antes do atendimento.', true],
  cancelado: ['Agendamento cancelado. Se quiser remarcar, fale com a recepção ou pelo WhatsApp.', false],
  consentimento: ['Preferência de privacidade registrada.', false],
  pedido: ['Pedido registrado. O hospital responde em até 15 dias.', false],
  assinado: ['Documento assinado. Obrigado!', false],
  questionario: ['Questionário enviado. Obrigado! A equipe confere as respostas no seu atendimento.', false],
  agendado: ['Agendamento marcado! Ele já aparece abaixo, com o preparo. Você também recebe a confirmação pelo WhatsApp.', false],
  fila: ['Você entrou na fila de espera. Quando abrir um horário, o hospital avisa pelo WhatsApp.', false],
  chegada: ['Chegada confirmada! Sua senha está abaixo: acompanhe a chamada pela TV.', false],
  qualidade_ok: ['Obrigado por responder! A equipe acompanha as suas respostas ao longo do tratamento.', false],
  qualidade_piora: ['Obrigado por responder. Vimos que esta semana foi mais difícil: a equipe vai olhar as suas respostas. Se algo piorar, ligue para o hospital ou vá ao pronto atendimento.', true],
  JA_RESPONDEU: ['Você já respondeu nesta semana. Obrigado!', true],
  distress_ok: ['Obrigado por responder! A equipe vê suas respostas no próximo atendimento.', false],
  distress_alto: ['Obrigado por responder. A equipe vai entrar em contato para conversar e ver como ajudar.', true],
  distress_autolesao: ['Obrigado por confiar na equipe. Vamos entrar em contato hoje. Se pensar em se machucar agora, ligue 188 (CVV, 24 horas, grátis) ou 192, ou vá ao pronto atendimento.', true],
  LIMITE_DISTRESS: ['Você já respondeu o termômetro nesta semana. Se precisar falar com a equipe antes, ligue para o hospital.', true],
  sintomas_ok: ['Sintomas registrados. Obrigado! A equipe vê o seu relato na próxima consulta.', false],
  sintomas_moderado: ['Sintomas registrados. A equipe vai ligar para você em até 24 horas. Se piorar, ligue para o hospital ou vá ao pronto atendimento.', true],
  sintomas_urgente: ['ATENÇÃO: o que você relatou é um sinal de alarme. A equipe vai ligar em até 1 hora. Se piorar ou se não receber a ligação, vá agora ao pronto atendimento.', true],
  LIMITE_DE_RELATOS: ['Muitos relatos em 24 horas. Se piorou, ligue para o hospital ou vá ao pronto atendimento.', true],
  CODIGO_CHEGADA_INVALIDO: ['Código vencido ou errado. Leia de novo o QR da TV do hospital (ele muda a cada 5 minutos).', true],
  CEDO_DEMAIS: ['Ainda é cedo: a chegada pelo portal abre 2 horas antes do horário marcado.', true],
  HORARIO_PASSOU: ['O horário desse agendamento já passou. Fale com a recepção.', true],
  JA_TEM_SENHA: ['Esse agendamento já tem senha. Ela está abaixo.', true],
  NAO_E_HOJE: ['A chegada é só para agendamentos de hoje.', true],
  AGENDAMENTO_INATIVO: ['Esse agendamento não está ativo. Fale com a recepção.', true],
  LIMITE_PORTAL: ['Você já tem o máximo de agendamentos marcados pelo portal. Para marcar mais, fale com a recepção.', true],
  ligacao: ['Pedido registrado. A equipe liga para você em até 24 horas, no turno escolhido.', false],
  SEM_TELEFONE: ['Seu cadastro está sem telefone. Fale com a recepção para atualizar.', true],
  JA_AGENDADO: ['Você já tem esse procedimento marcado. Para trocar o horário, cancele o atual ou fale com a recepção.', true],
  SLOT_INDISPONIVEL: ['Esse horário acabou de ser ocupado. Escolha outro.', true],
  SLOT_TOKEN_EXPIRADO: ['A lista de horários ficou desatualizada. Escolha de novo.', true],
  SLOT_TOKEN_INVALIDO: ['A lista de horários ficou desatualizada. Escolha de novo.', true],
  SLOT_DESATUALIZADO: ['A lista de horários ficou desatualizada. Escolha de novo.', true],
  PACIENTE_COM_CONFLITO: ['Você já tem outro agendamento nesse horário. Escolha outro.', true],
  ANTECEDENCIA_INSUFICIENTE: ['Esse horário está perto demais para marcar pelo portal. Escolha outro ou fale com a recepção.', true],
  REQUER_ATENDIMENTO_HUMANO: ['Esse procedimento é marcado somente pela equipe. Fale com a recepção.', true],
  PROCEDIMENTO_INDISPONIVEL: ['Esse procedimento não está disponível para marcar pelo portal.', true],
  PENDENCIA_FINANCEIRA: ['Há uma pendência financeira no seu cadastro. Fale com a recepção para marcar.', true],
  DEBITO_EM_ABERTO: ['Há uma pendência financeira no seu cadastro. Para marcar, fale com o financeiro do hospital.', true],
  NAO_COBERTO: ['Seu convênio não cobre esse procedimento. Fale com a recepção para ver as opções.', true],
  CARTEIRINHA_VENCIDA: ['A carteirinha do convênio estará vencida na data. Atualize na recepção.', true],
  CONVENIO_INVALIDO: ['Há um problema no convênio do seu cadastro. Fale com a recepção.', true],
  ESTOQUE_INSUFICIENTE: ['Não há material disponível para esse horário. Escolha outro dia.', true],
  recusado: ['Documento recusado. A recepção foi avisada.', false],
  DOCUMENTO_FECHADO: ['Esse documento não está mais disponível para assinatura.', true],
  CANCELAMENTO_FORA_DO_PRAZO: ['Esse agendamento está perto demais para cancelar pelo portal. Fale com a recepção.', true],
  HORARIO_PASSADO: ['Esse horário já passou.', true],
  TRANSICAO_INVALIDA: ['Esse agendamento não pode mais ser alterado pelo portal.', true],
  VALIDACAO: ['Confira os dados do formulário.', true],
  contato_enviado: ['Recebemos sua atualização de contato. A recepção vai conferir e aplicar no seu cadastro.', false],
  SEM_CAMPOS: ['Preencha ao menos um dado de contato para atualizar.', true],
  erro: ['Não foi possível concluir. Tente de novo ou fale com a recepção.', true],
};

function pagina(res: Response, status: number, titulo: string, corpo: string) {
  res.status(status).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(titulo)}</title>
<style>
:root{--marca:#0f766e;--marca2:#0d9488;--ink:#13303a;--muted:#5a6b74;--linha:#e2eaee;--fundo:#eef3f5;--cartao:#fff}
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:0 auto;padding:0 16px 56px;color:var(--ink);background:var(--fundo);line-height:1.55;-webkit-text-size-adjust:100%}
body::before{content:"";position:fixed;inset:0 0 auto;height:6px;background:linear-gradient(90deg,var(--marca),var(--marca2));z-index:2}
h1{font-size:1.5rem;line-height:1.2;margin:2px 0 6px;letter-spacing:-.01em}
h2{font-size:1.12rem;margin:30px 0 10px;padding-bottom:6px;border-bottom:2px solid var(--linha);color:var(--marca)}
.muted{color:var(--muted);font-size:.92rem}.small{font-size:.82rem}
.card{background:var(--cartao);border:1px solid var(--linha);border-radius:16px;padding:16px 18px;margin:12px 0;box-shadow:0 1px 2px rgba(16,40,50,.04),0 6px 18px rgba(16,40,50,.05)}
.card b{font-weight:600}
.aviso{background:#fffaf0;border-color:#f0d9a8}.ok{background:#f0fdf6;border-color:#a9e4c3}.erro{background:#fef3f2;border-color:#f3b4ad}
.aviso,.ok,.erro{box-shadow:none}
label{display:block;margin:12px 0 4px;font-weight:600;font-size:.95rem}
input[type=text],input[type=email],input[type=date],select,textarea{width:100%;padding:12px;border:1px solid #c6d2d8;border-radius:10px;font-size:1rem;font-family:inherit;background:#fff;color:var(--ink)}
input:focus,select:focus,textarea:focus{outline:3px solid #cdebe6;border-color:var(--marca)}
button{background:var(--marca);color:#fff;border:0;border-radius:10px;padding:12px 18px;font-size:1rem;font-weight:600;cursor:pointer;margin-top:10px;transition:filter .15s}
button:hover{filter:brightness(1.07)}
button.sec{background:#fff;color:var(--marca);border:1.5px solid var(--marca)}
a.botao{display:inline-block;border-radius:10px;padding:11px 18px;margin-top:10px;text-decoration:none;background:var(--marca);color:#fff;font-weight:600}
a.botao.sec{background:#fff;color:var(--marca);border:1.5px solid var(--marca)}
button.perigo{background:#fff;color:#b42318;border:1.5px solid #e0a9a3}
.linha{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.linha form{margin:0}
details{margin-top:8px}summary{cursor:pointer;color:var(--marca);font-weight:600}
.tag{display:inline-block;font-size:.78rem;font-weight:600;padding:2px 10px;border-radius:999px;background:#e3efec;color:#13564e;margin-left:6px;border:1px solid #cfe6e0}
.topo{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.pre{white-space:pre-line}
table{width:100%;border-collapse:collapse}td{padding:9px 0;border-bottom:1px solid #eef2f4;vertical-align:top}td.v{text-align:right;white-space:nowrap;font-weight:600}
.topo-marca{display:flex;align-items:center;gap:10px;padding:18px 0 4px}
.topo-marca .logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,var(--marca),var(--marca2));color:#fff;display:grid;place-items:center;font-weight:700;flex:0 0 auto}
@media(max-width:480px){h1{font-size:1.3rem}.card{padding:14px}}</style>
</head><body>${corpo}</body></html>`);
}
const simples = (res: Response, status: number, titulo: string, texto: string) =>
  pagina(res, status, titulo, `<h1>${esc(titulo)}</h1><div class="card aviso">${esc(texto)}</div>`);
const invalido = (res: Response) => simples(res, 404, 'Link inválido', 'Este link não existe ou foi substituído. Peça um novo link à recepção ou pelo WhatsApp do hospital.');

const SITUACAO_LINK: Record<string, string> = {
  revogado: 'Este link foi substituído ou cancelado. Use o link mais recente ou peça um novo à recepção.',
  bloqueado: 'Este link foi bloqueado depois de várias tentativas com a data de nascimento errada. Peça um novo link à recepção.',
  vencido: 'Este link venceu. Peça um novo link à recepção ou pelo WhatsApp do hospital.',
};

function lerCookie(req: Request) {
  const c = req.header('cookie') ?? '';
  const m = c.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{32})(?:;|$)`));
  return m?.[1] ?? null;
}
function gravarCookie(req: Request, res: Response, valor: string, maxAge: number) {
  res.append('Set-Cookie', `${COOKIE}=${valor}; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`);
}

async function semLogin<T>(fn: (c: any) => Promise<T>) {
  const c = await conectar();
  try { return await fn(c); } finally { c.release(); }
}

function falha(res: Response, e: unknown) {
  console.error('[portal]', e);
  simples(res, 500, 'Portal indisponível', 'Não foi possível abrir o portal agora. Tente de novo em instantes ou fale com a recepção.');
}

// ---------------------------------------------------------------- entrada pelo link

function telaEntrada(res: Response, status: number, e: Awaited<ReturnType<typeof portal.estadoLink>>, erro?: string) {
  pagina(res, status, 'Portal do paciente', `<p class="muted">${esc(e.hospital)}</p><h1>Portal do paciente</h1>
<div class="card"><p>Olá, ${esc(e.primeiro_nome)}. Para sua segurança, confirme sua data de nascimento.</p>
${erro ? `<div class="card erro">${esc(erro)}</div>` : ''}
<form method="post"><label for="nascimento">Data de nascimento</label><input type="date" id="nascimento" name="nascimento" required autocomplete="bday">
<button type="submit">Entrar</button></form></div>
<p class="muted">O link é pessoal. Não repasse. A sessão fecha sozinha depois de ${portal.SESSAO_MIN} minutos sem uso.</p>`);
}

// ---------------------------------------------------------------- pré-cadastro por link (ADR-537)
// Sem login: o token do link é o segredo (o banco guarda só o hash). O paciente preenche uma vez; a recepção confere.
const csrfPre = (token: string) => createHash('sha256').update(`${token}:pre-csrf`).digest('hex').slice(0, 32);
const RACAS_PRE: [string, string][] = [['', '—'], ['F', 'Feminino'], ['M', 'Masculino']];
function telaPreCadastro(res: Response, status: number, token: string, r: { name_hint: string; hospital: string }, v: Record<string, string> = {}, erro?: string) {
  const campo = (n: string, rot: string, extra = '', tipo = 'text') => `<label for="pc-${n}">${esc(rot)}</label><input type="${tipo}" id="pc-${n}" name="${n}" value="${esc(v[n] ?? '')}" ${extra}>`;
  pagina(res, status, 'Pré-cadastro', `<h1>Pré-cadastro · ${esc(r.hospital)}</h1>
<p class="muted">Olá, ${esc(r.name_hint)}. Preencha seus dados antes da consulta: na recepção, só conferimos. Os campos com * são obrigatórios.</p>
${erro ? `<div class="card erro">${esc(erro)}</div>` : ''}
<form method="post" action="/portal/cadastro/${esc(token)}" class="card"><input type="hidden" name="csrf" value="${csrfPre(token)}">
<h2>Identificação</h2>
${campo('nome', 'Nome completo *', 'required maxlength="120" autocomplete="name"')}${campo('nome_social', 'Nome social', 'maxlength="120"')}
${campo('cpf', 'CPF', 'inputmode="numeric" maxlength="14"')}${campo('data_nascimento', 'Data de nascimento *', 'required', 'date')}
<label for="pc-sexo">Sexo</label><select id="pc-sexo" name="sexo">${RACAS_PRE.map(([k, t]) => `<option value="${k}"${v.sexo === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
${campo('nome_mae', 'Nome da mãe', 'maxlength="120"')}
<h2>Contato</h2>
${campo('telefone', 'WhatsApp *', 'required inputmode="tel" maxlength="20" autocomplete="tel"')}${campo('telefone2', 'Outro telefone', 'inputmode="tel" maxlength="20"')}
${campo('email', 'E-mail', 'maxlength="120" autocomplete="email"', 'email')}
<h2>Endereço</h2>
${campo('cep', 'CEP', 'inputmode="numeric" maxlength="9" autocomplete="postal-code"')}${campo('logradouro', 'Rua', 'maxlength="150"')}
${campo('numero', 'Número', 'maxlength="15"')}${campo('complemento', 'Complemento', 'maxlength="80"')}${campo('bairro', 'Bairro', 'maxlength="80"')}
${campo('cidade', 'Cidade', 'maxlength="80"')}${campo('uf', 'UF', 'maxlength="2"')}
<h2>Contato de emergência</h2>
${campo('contato_emergencia', 'Nome', 'maxlength="120"')}${campo('parentesco_emergencia', 'Parentesco', 'maxlength="40"')}${campo('telefone_emergencia', 'Telefone', 'inputmode="tel" maxlength="20"')}
<h2>Convênio</h2>
${campo('convenio_informado', 'Convênio e plano (se tiver)', 'maxlength="80"')}${campo('carteirinha', 'Número da carteirinha', 'maxlength="40"')}
<p class="muted">Seus dados são usados só para o seu atendimento (LGPD). Leve um documento com foto no dia.</p>
<button type="submit">Enviar pré-cadastro</button></form>`);
}
async function preDoToken(token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const { rows: [r] } = await pool.query(`SELECT * FROM preregistration_lookup($1)`, [pex2.hashToken(token)]);
  return r ?? null;
}
portalRouter.get('/cadastro/:token', async (req, res) => {
  try {
    const token = String(req.params.token), r = await preDoToken(token);
    if (!r) return invalido(res);
    if (r.status !== 'pendente') return simples(res, 410, 'Pré-cadastro enviado', 'Este pré-cadastro já foi enviado. Se precisar corrigir algo, avise a recepção.');
    if (r.expired) return simples(res, 410, 'Link vencido', 'O link de pré-cadastro venceu (vale 7 dias). Peça um novo à recepção ou pelo WhatsApp do hospital.');
    telaPreCadastro(res, 200, token, r);
  } catch (e) { falha(res, e); }
});
portalRouter.post('/cadastro/:token', async (req, res) => {
  try {
    const token = String(req.params.token), r = await preDoToken(token);
    if (!r) return invalido(res);
    if (r.status !== 'pendente' || r.expired) return simples(res, 410, 'Link indisponível', 'Este pré-cadastro já foi enviado ou o link venceu.');
    const corpo = (req.body ?? {}) as Record<string, string>;
    if (corpo.csrf !== csrfPre(token)) return simples(res, 403, 'Envio recusado', 'Abra o link de novo e envie o formulário.');
    const v = Object.fromEntries(Object.entries(corpo).filter(([k]) => k !== 'csrf').map(([k, x]) => [k, String(x ?? '').trim()]));
    const b = pex2.preDadosSchema.safeParse(Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '')));
    if (!b.success) return telaPreCadastro(res, 422, token, r, v, 'Confira o nome, a data de nascimento e o WhatsApp.');
    const ok = (await pool.query(`SELECT preregistration_fill($1, $2::jsonb) AS ok`, [pex2.hashToken(token), JSON.stringify(b.data)])).rows[0]?.ok;
    if (!ok) return simples(res, 410, 'Link indisponível', 'Este pré-cadastro já foi enviado ou o link venceu.');
    pagina(res, 200, 'Pré-cadastro enviado', `<h1>Pré-cadastro enviado</h1><div class="card ok">Obrigado, ${esc(b.data.nome)}. Recebemos seus dados: na recepção, só vamos conferir. Leve um documento com foto.</div>`);
  } catch (e) { falha(res, e); }
});

portalRouter.get('/l/:token', async (req, res) => {
  try {
    const r = await semLogin((c) => portal.localizarLink(c, String(req.params.token)));
    if (!r) return invalido(res);
    const e = await withTenantTx(r.tenant_id, (db) => portal.estadoLink(db, r.link_id, r.tenant_id), 'portal.link');
    if (e.situacao !== 'ativo') return simples(res, 410, 'Link indisponível', SITUACAO_LINK[e.situacao]);
    telaEntrada(res, 200, e);
  } catch (e) { falha(res, e); }
});

portalRouter.post('/l/:token', async (req, res) => {
  try {
    const r = await semLogin((c) => portal.localizarLink(c, String(req.params.token)));
    if (!r) return invalido(res);
    const b = portal.nascimentoSchema.safeParse(req.body ?? {});
    const out = await withTenantTx(r.tenant_id, async (db) => {
      const e = await portal.estadoLink(db, r.link_id, r.tenant_id);
      if (!b.success) return { e, v: null };
      return { e, v: await portal.conferir(db, r.link_id, r.tenant_id, b.data, req.ip ?? '', req.header('user-agent') ?? '') };
    }, 'portal.conferir');
    if (!out.v) return out.e.situacao !== 'ativo' ? simples(res, 410, 'Link indisponível', SITUACAO_LINK[out.e.situacao]) : telaEntrada(res, 422, out.e, 'Informe a data de nascimento.');
    if (out.v.ok) {
      gravarCookie(req, res, out.v.sessao, 4 * 3600);
      const cod = lerCodigoChegada(req);   // veio do QR da TV sem sessão: volta para a chegada
      if (cod) { res.append('Set-Cookie', cookieChegada(req, '', 0)); return res.redirect(303, `/portal/chegada?c=${cod}`); }
      return res.redirect(303, '/portal/');
    }
    if (out.v.situacao !== 'ativo') return simples(res, 410, 'Link indisponível', SITUACAO_LINK[out.v.situacao]);
    telaEntrada(res, 422, out.e, `Data de nascimento não confere. Restam ${out.v.restantes} tentativa(s).`);
  } catch (e) { falha(res, e); }
});

// ---------------------------------------------------------------- área do paciente

async function comSessao(req: Request, res: Response, fn: (db: any, s: portal.Sessao, sessao: string) => Promise<void>) {
  try {
    const tok = lerCookie(req);
    const r = tok ? await semLogin((c) => portal.localizarSessao(c, tok)) : null;
    if (!tok || !r) {
      if (tok) gravarCookie(req, res, '', 0);
      return simples(res, 401, 'Sessão encerrada', 'Sua sessão terminou. Abra de novo o link do portal que você recebeu.');
    }
    const requestId = (req.header('x-request-id') ?? crypto.randomUUID()).slice(0, 64);
    let fechada = false;
    // A resposta só sai depois do COMMIT: sem isso o navegador seguia o redirect (ou o teste pedia o painel)
    // antes de a transação terminar e via o estado antigo (sessão ainda aberta, agendamento ainda ausente).
    const end = res.end.bind(res) as (...a: any[]) => Response;
    let segurada: any[] | null = null;
    (res as any).end = (...a: any[]) => { segurada = a; return res; };
    try {
      await withTenantTx(r.tenant_id, async (db) => {
        const s = await portal.abrirSessao(db, r, req.ip ?? '', requestId);
        if (!s) { fechada = true; return; }
        await fn(db, s, tok);
      }, `${req.method} /portal${req.route?.path ?? ''}`);
    } catch (e) {
      (res as any).end = end;
      res.removeHeader('Set-Cookie'); res.removeHeader('Location');
      throw e;
    }
    (res as any).end = end;
    if (segurada) return void end(...(segurada as any[]));
    if (fechada) { gravarCookie(req, res, '', 0); simples(res, 401, 'Sessão encerrada', 'Este link foi substituído ou bloqueado. Peça um novo link à recepção.'); }
  } catch (e) { falha(res, e); }
}

const ASSUNTO_LIG: Record<string, string> = { agendamento: 'Marcar ou remarcar', resultado: 'Resultado de exame', financeiro: 'Financeiro',
  documentos: 'Documentos e laudos', outro: 'Outro assunto' };
function home(res: Response, s: portal.Sessao, p: Awaited<ReturnType<typeof portal.painel>>, csrf: string, m?: string, qr = '',
              av: ReturnType<typeof rfila.portalAvisos> = { atrasos: [], kits: [] }) {
  const tz = s.ctx.timezone, f = (acao: string, corpo: string, extra = '') => `<form method="post" action="/portal/${acao}"${extra}><input type="hidden" name="csrf" value="${csrf}">${corpo}</form>`;
  const msg = m && MSG[m] ? `<div class="card ${MSG[m][1] ? 'erro' : 'ok'}">${esc(MSG[m][0])}</div>` : '';
  const prox = p.proximos.length ? p.proximos.map((a) => `<div class="card"><div class="topo"><div><b>${esc(a.procedimento)}</b>${a.teleconsulta ? '<span class="tag">teleconsulta</span>' : ''}
<div>${esc(quando(a.inicio, tz))}</div><div class="muted">${esc(a.profissional ?? '')}${a.sala && !a.teleconsulta ? ` · ${esc(a.sala)}` : ''} · protocolo ${esc(a.protocolo)}</div></div>
<span class="tag">${a.situacao === 'confirmado' ? 'confirmado' : a.situacao === 'em_atendimento' ? 'em atendimento' : 'agendado'}</span></div>
${['agendado', 'confirmado'].includes(a.situacao) ? `<p><a href="/portal/comprovante/${esc(a.id)}">Comprovante do agendamento</a></p>` : ''}
${a.teleconsulta ? '<p class="muted">Para entrar na sala de vídeo, use o link da teleconsulta que você recebeu pelo WhatsApp.</p>' : ''}
${a.preparo ? `<details><summary>Preparo${a.preparo.jejum_horas ? ` · jejum de ${esc(a.preparo.jejum_horas)} h` : ''}${a.preparo.acompanhante ? ' · venha acompanhado(a)' : ''}</summary>
<div class="pre">${esc(a.preparo.titulo ?? '')}${a.preparo.instrucoes ? `\n${esc(a.preparo.instrucoes)}` : ''}</div></details>` : ''}
${a.questionario === 'revisado' ? '<p class="muted">Questionário pré-consulta: conferido pela equipe.</p>'
  : a.pode_responder_questionario ? `<p><a href="/portal/questionario/${a.id}">${a.questionario === 'respondido' ? 'Questionário pré-consulta respondido: ver ou corrigir' : 'Responder o questionário pré-consulta (5 minutos)'}</a></p>` : ''}
${a.pre_checkin_feito ? '<p class="muted">Pré-check-in feito.</p>' : a.pode_pre_checkin ? `<details><summary>Fazer o pré-check-in</summary>${f(`precheck/${a.id}`,
  '<label><input type="checkbox" name="dados" value="sim"> Meus dados (nome, telefone, endereço) estão corretos</label>'
  + '<label><input type="checkbox" name="convenio" value="sim"> Meu convênio e a carteirinha estão em dia</label>'
  + '<label><input type="checkbox" name="documentos" value="sim"> Tenho os documentos pedidos</label>'
  + '<label>Algo mudou? (opcional)</label><input type="text" name="observacao" maxlength="300"><button type="submit">Enviar o pré-check-in</button>')}</details>` : ''}
${a.preparo_confirmacao ? `<details><summary>Preparo${a.preparo_confirmacao.resposta === 'confirmado' ? ': confirmado' : a.preparo_confirmacao.resposta ? ': aguardando a equipe' : ': confirme que fez'}</summary>${f(`preparo/${a.id}`,
  `<label>Você fez (ou vai fazer) o preparo?</label><select name="resposta"><option value="confirmado">Sim, fiz o preparo</option><option value="nao_fez">Não vou conseguir fazer</option><option value="duvida">Tenho dúvida</option></select><button type="submit">Responder</button>`)}</details>` : ''}
${a.pode_avisar_atraso ? `<details><summary>Vou me atrasar${a.atraso_avisado ? ' (aviso enviado)' : ''}</summary>${f(`atraso/${a.id}`,
  '<label>Quantos minutos de atraso?</label><input type="number" name="minutos" min="1" max="240" required><button type="submit">Avisar a recepção</button>')}</details>` : ''}
<div class="linha">${a.pode_confirmar ? f(`confirmar/${a.id}`, '<button type="submit">Confirmar presença</button>') : ''}
${a.pode_remarcar ? `<a class="botao sec" href="/portal/remarcar/${a.id}">Remarcar</a>` : ''}
${a.pode_cancelar ? `<details><summary>Cancelar</summary>${f(`cancelar/${a.id}`, '<label>Motivo</label><input type="text" name="motivo" required minlength="3" maxlength="200"><button type="submit" class="perigo">Cancelar este agendamento</button>')}</details>` : ''}</div></div>`).join('')
    : '<div class="card muted">Nenhum agendamento futuro.</div>';
  // prazo por especialidade ou tipo (ADR-193): a nota geral só quando todos os próximos seguem o mesmo prazo
  const prazosDif = [...new Set(p.proximos.map((a) => a.cancelar_ate_horas))];
  const cancelNota = prazosDif.length > 1 ? '<p class="muted">O prazo para cancelar pelo portal varia por especialidade; depois dele, fale com a recepção.</p>'
    : (prazosDif[0] ?? p.cancelamento_ate_horas) ? `<p class="muted">Cancelamento pelo portal até ${prazosDif[0] ?? p.cancelamento_ate_horas} h antes; depois disso, fale com a recepção.</p>` : '';
  const LAUDO: Record<string, string> = { aguardando: 'laudo: aguardando', em_andamento: 'laudo em elaboração', pronto: 'laudo pronto: retire na recepção com documento com foto',
    contato: 'laudo pronto: o hospital vai entrar em contato', entregue: 'laudo entregue' };
  const hist = p.historico.length ? `<div class="card"><table>${p.historico.map((h) => `<tr><td><b>${esc(h.procedimento)}</b><div class="muted">${esc(dia(h.inicio, tz))}${h.profissional ? ` · ${esc(h.profissional)}` : ''}</div></td>
<td class="v muted">${h.laudo ? esc(LAUDO[h.laudo]) : ''}${h.laudo_id ? `<div><a href="/portal/laudo/${h.laudo_id}">Baixar laudo (PDF)</a></div>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="card muted">Nenhum atendimento nos últimos 12 meses.</div>';
  const fin = p.financeiro.itens.length ? `<div class="card aviso"><table>${p.financeiro.itens.map((i) => `<tr><td>${esc(i.procedimento)}<div class="muted">${esc(dia(i.data, tz))}</div></td><td class="v">${brl(i.valor)}</td></tr>`).join('')}
<tr><td><b>Total em aberto</b></td><td class="v"><b>${brl(p.financeiro.total)}</b></td></tr></table><p class="muted">Para pagar ou negociar, fale com a recepção.</p></div>`
    : '<div class="card muted">Nada em aberto.</div>';
  const cons = p.privacidade.consentimentos.map((c) => `<div class="card"><div class="topo"><div>${esc(c.rotulo)}<div class="muted">${c.concedido === null ? 'sem registro' : c.concedido ? 'autorizado' : 'não autorizado'}</div></div>
${f('consentimento', `<input type="hidden" name="finalidade" value="${esc(c.finalidade)}"><input type="hidden" name="concedido" value="${c.concedido ? 'nao' : 'sim'}">
<button type="submit" class="sec">${c.concedido ? 'Retirar autorização' : 'Autorizar'}</button>`)}</div></div>`).join('');
  const peds = p.privacidade.pedidos.length ? `<div class="card"><table>${p.privacidade.pedidos.map((r) => `<tr><td><b>${esc(r.protocolo)}</b> · ${esc(r.tipo)}<div class="muted">recebido em ${esc(dia(r.recebido_em, 'UTC'))}</div></td>
<td class="v muted">${r.respondido_em ? 'respondido' : `prazo ${esc(dia(r.prazo, 'UTC'))}`}</td></tr>`).join('')}</table></div>` : '';
  const tipos = Object.entries(TIPOS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  pagina(res, 200, 'Portal do paciente', `<div class="topo"><div><p class="muted">${esc(s.ctx.tenantName)}</p><h1>Olá, ${esc(s.paciente.nome.split(' ')[0])}</h1>
<p class="muted">Prontuário ${esc(s.paciente.prontuario)} · link válido até ${esc(dia(s.vence_em, tz))}</p></div>${f('sair', '<button type="submit" class="sec">Sair</button>')}</div>
${msg}${p.mensagens.novas ? `<div class="card ok"><b>A equipe respondeu a sua mensagem.</b> <a href="/portal/mensagens">Ler a resposta</a></div>` : ''}${av.atrasos.map((a) => `<div class="card aviso"><b>Atraso hoje</b><p>${esc(a.profissional)} está com atraso de cerca de ${a.minutos} minutos. Seu horário: ${esc(a.hora)}. Pedimos desculpas.</p></div>`).join('')}${av.kits.slice(0, 1).map((k) => `<details class="card" open><summary>Sua primeira consulta${k.especialidade ? ` de ${esc(k.especialidade)}` : ''} (${esc(k.dia)}): o que levar e como se preparar</summary><p>${esc(k.texto).replace(/\n/g, '<br>')}</p></details>`).join('')}${p.documentos.length ? `<h2>Documentos para assinar</h2>${p.documentos.map((d) => `<div class="card aviso"><div class="topo"><div><b>${esc(d.titulo)}</b>
<div class="muted">${esc(d.codigo)}${d.agendamento ? ` · agendamento ${esc(d.agendamento)}` : ''}</div></div><a href="/portal/documento/${d.id}">Ler e assinar</a></div></div>`).join('')}` : ''}${p.chegadas.length ? chegadaForm(p.chegadas, csrf, tz) : ''}${senhasHoje(p.senhas)}${faltasDoPortal(p.faltas, tz)}${remediosDoPortal(p.remedios, tz)}${cateteresDoPortal(p.cateteres, tz)}${distressDoPortal(p.distress, tz)}${qualidadeDoPortal(p.qualidade_vida, tz)}${sobrevivenciaDoPortal(p.sobrevivencia)}${sintomasDoPortal(p.sintomas, tz)}${convitesDoPortal(p.convites)}${retornosAbertos(p.retornos)}<div class="topo"><h2>Próximos agendamentos</h2><a href="/portal/marcar" style="margin-top:28px">+ Marcar consulta ou exame</a></div>${prox}${cancelNota}<h2>Atendimentos e laudos (12 meses)</h2>${hist}${p.atestados.length ? `<h2>Atestados e declarações</h2><div class="card"><table>${p.atestados.map((d) => `<tr><td><b>${esc(atd.TITULO[d.tipo as keyof typeof atd.TITULO])}</b>${d.acompanhante ? ` · acompanhante ${esc(d.acompanhante)}` : ''}<div class="muted">${esc(d.codigo)} · ${esc(dia(d.emitido_em, tz))}</div></td><td class="v"><a href="/portal/atestado/${d.id}">Ver e imprimir</a></td></tr>`).join('')}</table></div>` : ''}${p.receitas.length ? `<h2>Receitas (12 meses)</h2><div class="card"><table>${p.receitas.map((r) => `<tr><td><b>${esc(rec.TITULO[r.tipo])}</b> · ${r.itens} item(ns)<div class="muted">${esc(r.codigo)} · ${esc(dia(r.emitida_em, tz))}${r.validade ? ` · ${r.situacao === 'vencida' ? 'vencida em' : 'válida até'} ${esc(r.validade.split('-').reverse().join('/'))}` : ''}</div></td><td class="v"><a href="/portal/receita/${r.id}">Ver e imprimir</a></td></tr>`).join('')}</table><p class="muted">A receita de controle especial e a de antimicrobiano valem com a assinatura do médico no papel, nas duas vias.</p></div>` : ''}${relatoriosDoPortal(p.relatorios, tz)}${sumariosDoPortal(p.sumarios, tz)}${encaminhamentosDoPortal(p.encaminhamentos, tz)}${pedidosDoPortal(p.pedidosExames, tz)}${laboratorioDoPortal(p.laboratorio, tz)}<h2>Prefere que a gente ligue?</h2>${p.mensagens.ativo || p.mensagens.total ? `<div class="card"><b>Mensagens com a equipe</b><p class="muted">Tire dúvidas sobre preparo, documentos, pagamento ou resultado. Não serve para urgência.</p><a class="botao sec" href="/portal/mensagens">${p.mensagens.abertas ? `Ver mensagens (${p.mensagens.abertas} em aberto)` : 'Escrever para a equipe'}</a></div>` : ''}
<details class="card"><summary>Pedir uma ligação do hospital</summary>${f('ligacao', `<label>Assunto</label><select name="assunto">${Object.entries(ASSUNTO_LIG).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
<label>Melhor turno</label><select name="periodo"><option value="qualquer">Qualquer horário</option><option value="manha">Manhã</option><option value="tarde">Tarde</option></select>
<label>Detalhes (opcional)</label><input type="text" name="detalhes" maxlength="300"><button type="submit">Pedir ligação</button><p class="muted">Ligamos para o telefone do seu cadastro em até 24 horas.</p>`)}</details><h2>Financeiro</h2>${fin}
${qr ? `<details class="card"><summary>Meu cartão (QR para o totem)</summary><p class="muted">Mostre este QR no leitor do totem da recepção ou ao atendente: ele traz o seu prontuário.</p>
<div style="max-width:200px;margin:8px auto">${qr}</div><p style="text-align:center"><b>${esc(s.paciente.prontuario)}</b></p></details>` : ''}
<h2>Meus dados</h2><div class="card"><p>Mudou de telefone, e-mail ou endereço? <a href="/portal/meus-dados">Atualizar meus dados de contato</a>. A recepção confere antes de gravar.</p></div>
<h2>Privacidade (LGPD)</h2><p class="muted">Avisos essenciais (confirmação, preparo, laudo) chegam sempre. Aqui você escolhe o resto.</p>${cons}${peds}
<details class="card"><summary>Fazer um pedido sobre os meus dados</summary>${f('pedido', `<label>Pedido</label><select name="tipo">${tipos}</select>
<label>Detalhes</label><textarea name="detalhes" rows="4" required minlength="5" maxlength="2000"></textarea><button type="submit">Enviar pedido</button>`)}</details>`);
}

portalRouter.get(['/', ''], (req, res) => comSessao(req, res, async (db, s, tok) => {
  const m = typeof req.query.m === 'string' ? req.query.m : undefined;
  const pn = await portal.painel(db, s);
  home(res, s, pn, csrfDe(tok), m, s.paciente.prontuario ? await qrCartao(s.paciente.prontuario) : '', rfila.portalAvisos(pn.proximos, s.ctx.timezone));
}));

/** Ação do paciente: confere o CSRF, executa e volta para o painel com uma mensagem de código fixo. */
function acao(caminho: string, fn: (db: any, s: portal.Sessao, req: Request) => Promise<string>) {
  portalRouter.post(caminho, (req, res) => comSessao(req, res, async (db, s, tok) => {
    if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
    let m: string;
    try { m = await fn(db, s, req); } catch (e) {
      if (e instanceof AppError) m = MSG[e.code] ? e.code : 'erro';
      else if ((e as any)?.name === 'ZodError') m = 'VALIDACAO';
      else throw e;
    }
    res.redirect(303, `/portal/?m=${m}`);
  }));
}
acao('/confirmar/:id', async (db, s, req) => { await portal.confirmar(db, s, String(req.params.id)); return 'confirmado'; });
acao('/precheck/:id', async (db, s, req) => { await portal.preCheckin(db, s, String(req.params.id), portal.preCheckinSchema.parse(req.body)); return 'precheck'; });
acao('/atraso/:id', async (db, s, req) => {
  const r = await portal.avisarAtraso(db, s, String(req.params.id), portal.atrasoSchema.parse(req.body));
  return r.decisao === 'dentro' ? 'atraso_dentro' : 'atraso_fora';
});
acao('/preparo/:id', async (db, s, req) => {
  const r = await portal.responderPreparo(db, s, String(req.params.id), portal.preparoSchema.parse(req.body));
  return r.resposta === 'confirmado' ? 'preparo_ok' : 'preparo_contato';
});
acao('/cancelar/:id', async (db, s, req) => { await portal.cancelar(db, s, String(req.params.id), portal.cancelarSchema.parse(req.body)); return 'cancelado'; });
acao('/consentimento', async (db, s, req) => { await portal.consentir(db, s, portal.consentSchema.parse(req.body)); return 'consentimento'; });
acao('/pedido', async (db, s, req) => { await portal.pedir(db, s, portal.pedidoSchema.parse(req.body)); return 'pedido'; });
acao('/ligacao', async (db, s, req) => { await rlg.pedirPeloPortal(db, s.ctx, s.paciente.id, rlg.portalSchema.parse(req.body)); return 'ligacao'; });
acao('/atualizar-contato', async (db, s, req) => { await atcad.solicitar(db, s.ctx, s.paciente.id, atcad.solicitarSchema.parse(req.body)); return 'contato_enviado'; });
acao('/chegada', async (db, s, req) => {
  const b = ch.chegadaPortalSchema.safeParse(req.body);
  if (!b.success) throw new AppError(422, 'CODIGO_CHEGADA_INVALIDO', 'código');
  await ch.chegadaPortal(db, s.ctx, s.paciente.id, b.data); return 'chegada';
});

// Diário de sintomas (ADR-105)
const opcoesGrau = (sel = 0) => ds.GRAUS.map((g, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(g[0].toUpperCase() + g.slice(1))}</option>`).join('');
portalRouter.get('/sintomas', (req, res) => comSessao(req, res, async (db, s, tok) => {
  if (!(await ds.podeRelatar(db, s.paciente.id))) return void simples(res, 404, 'Diário de sintomas', 'O diário de sintomas é para quem está em quimioterapia. Fale com a equipe.');
  pagina(res, 200, 'Diário de sintomas', `<p><a href="/portal/">← Voltar ao portal</a></p><h1>Como você está?</h1>
<div class="card aviso">Em emergência (falta de ar forte, sangramento, desmaio), não espere: vá ao pronto atendimento ou ligue 192.</div>
<form method="post" action="/portal/sintomas" class="card"><input type="hidden" name="csrf" value="${csrfDe(tok)}">
<label for="temperatura">Temperatura (se mediu), em °C</label><input type="text" id="temperatura" name="temperatura" inputmode="decimal" maxlength="4" placeholder="ex.: 37,5">
${(Object.keys(ds.SINTOMAS) as ds.Sintoma[]).map((k) => `<label for="g_${k}">${esc(ds.SINTOMAS[k])}</label><select id="g_${k}" name="g_${k}">${opcoesGrau()}</select>`).join('')}
<label for="observacao">Quer contar mais alguma coisa? (opcional)</label><textarea id="observacao" name="observacao" rows="3" maxlength="1000"></textarea>
<button type="submit">Enviar para a equipe</button></form>`);
}));
acao('/sintomas', async (db, s, req) => {
  const b = req.body ?? {};
  const t = String(b.temperatura ?? '').trim().replace(',', '.');
  const r = await ds.relatarPeloPortal(db, s.ctx, s.paciente.id, ds.relatoSchema.parse({
    itens: (Object.keys(ds.SINTOMAS) as ds.Sintoma[]).map((k) => ({ sintoma: k, grau: Number(b[`g_${k}`] ?? 0) })),
    temperatura: t ? Number(t) : undefined, observacao: String(b.observacao ?? '').trim() || undefined,
  }));
  return r.severidade === 'urgente' ? 'sintomas_urgente' : r.severidade === 'moderado' ? 'sintomas_moderado' : 'sintomas_ok';
});

// Plano de sobrevivência (ADR-120): só o vigente do paciente da sessão
portalRouter.get('/sobrevivencia', (req, res) => comSessao(req, res, async (db, s) => {
  const v = await sob.vigenteDoPaciente(db, s.ctx, s.paciente.id);
  if (!v) return void simples(res, 404, 'Plano de cuidados', 'Você ainda não tem um plano de cuidados. Ele é entregue ao fim do tratamento.');
  const pl = await sob.ver(db, s.ctx, v.id), d = (x: string) => x.split('-').reverse().join('/');
  pagina(res, 200, 'Seu plano de cuidados', `<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p><h1>Seu plano de cuidados depois do tratamento</h1>
<p class="muted">${esc(s.ctx.tenantName)} · ${esc(pl.codigo)} · Dr(a). ${esc(pl.medico)}</p>
<div class="card"><b>Diagnóstico</b><p>${esc(pl.diagnostico)}${pl.estadiamento ? ` (estádio ${esc(pl.estadiamento)})` : ''}, em ${esc(d(pl.diagnosticado_em))}. Fim do tratamento: ${esc(d(pl.fim_tratamento))}.</p></div>
<div class="card"><b>Tratamentos que você fez</b>${pl.tratamentos.map((t) => `<p>${esc(t.tipo_nome)}: ${esc(t.descricao)} <span class="muted">(${esc(d(t.inicio))}${t.fim ? ` a ${esc(d(t.fim))}` : ''})</span></p>`).join('')}</div>
<div class="card"><b>Próximas consultas e exames</b>${pl.proximos.map((x) => `<p>${esc(x.item)}: por volta de ${esc(d(x.data))}</p>`).join('') || '<p class="muted">Conforme a equipe orientar.</p>'}
${pl.seguimento.map((x) => `<p class="muted">${esc(x.item)}: a cada ${x.intervalo_meses} mes(es), por ${x.ate_anos} ano(s).</p>`).join('')}</div>
<div class="card"><b>O que acompanhar</b>${pl.efeitos_tardios.map((e) => `<p>${esc(e.nome)}: ${esc(e.acompanhamento)}</p>`).join('')}</div>
${pl.recomendacoes ? `<div class="card"><b>Recomendações</b><p>${esc(pl.recomendacoes)}</p></div>` : ''}
<div class="card aviso">Procure a equipe se aparecer um sintoma novo que não passa (caroço, dor, perda de peso, sangramento). Leve este plano às consultas com outros médicos.</div>`);
}));

// Qualidade de vida (ADR-711)
const EST_QDV = `<style>.qdv{border:1px solid var(--linha);border-radius:14px;padding:10px 14px;margin:12px 0;background:#fff}.qdv legend{font-weight:600;padding:0;float:left;width:100%;margin:0 0 4px}.qdv legend+label{clear:both}.qdv label{display:flex;gap:10px;align-items:center;font-weight:400;margin:0;min-height:40px}.qdv input{flex:0 0 auto;margin:0;width:20px;height:20px}</style>`;
portalRouter.get('/qualidade-de-vida', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const st = await qdv.situacaoPortal(db, s.paciente.id);
  if (!st.oferece) return void simples(res, 404, 'Qualidade de vida', 'O questionário é para quem está em tratamento. Fale com a equipe.');
  if (!st.pode) return void simples(res, 200, 'Qualidade de vida', 'Você já respondeu nesta semana. Obrigado!');
  pagina(res, 200, 'Como foi a sua semana?', `${EST_QDV}<p><a href="/portal/">← Voltar ao portal</a></p><h1>Como foi a sua semana?</h1><p>Pense nos últimos 7 dias. Não há resposta certa.</p>
<div class="card aviso">Não use para urgência. Com febre, falta de ar, dor forte ou sangramento, ligue 192 ou vá ao pronto atendimento.</div>
<form method="post" action="/portal/qualidade-de-vida"><input type="hidden" name="csrf" value="${csrfDe(tok)}">
${qdv.PERGUNTAS.map((p) => `<fieldset class="qdv"><legend>${esc(p.texto)}</legend>${qdv.OPCOES.map((o, i) => `<label><input type="radio" name="${p.id}" value="${i}" required> ${esc(o)}</label>`).join('')}</fieldset>`).join('')}
<div class="card"><label for="geral">De 0 (péssima) a 10 (ótima), que nota você dá para a sua qualidade de vida na semana?</label><select id="geral" name="geral" required><option value="">Escolha…</option>${Array.from({ length: 11 }, (_, i) => `<option value="${i}">${i}${i === 0 ? ' · péssima' : i === 10 ? ' · ótima' : ''}</option>`).join('')}</select>
<label for="observacao">Quer contar mais alguma coisa? (opcional)</label><textarea id="observacao" name="observacao" rows="3" maxlength="1000"></textarea><button type="submit">Enviar para a equipe</button></div></form>`);
}));
acao('/qualidade-de-vida', async (db, s, req) => {
  const b = req.body ?? {}, n = (v: unknown) => (typeof v === 'string' && /^\d{1,2}$/.test(v) ? Number(v) : undefined);
  const r = await qdv.responderPortal(db, s.ctx, s.paciente.id, qdv.portalSchema.parse({
    respostas: { ...Object.fromEntries(qdv.PERGUNTAS.map((p) => [p.id, n(b[p.id])])), geral: n(b.geral) }, observacao: String(b.observacao ?? '').trim() || undefined }));
  return r.piora ? 'qualidade_piora' : 'qualidade_ok';
});

// Termômetro de distress (ADR-117)
portalRouter.get('/distress', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const grupos = Object.entries(dt.GRUPOS).map(([g, nome]) => `<fieldset class="card"><legend><b>${esc(nome)}</b></legend>${Object.entries(dt.PROBLEMAS)
    .filter(([, v]) => v[0] === g).map(([k, v]) => `<label class="check"><input type="checkbox" name="problemas" value="${k}"> ${esc(v[1])}</label>`).join('')}</fieldset>`).join('');
  pagina(res, 200, 'Como você está se sentindo?', `<p><a href="/portal/">← Voltar ao portal</a></p><h1>Como você está se sentindo?</h1>
<div class="card aviso">Se pensar em se machucar ou em tirar a própria vida, não espere: ligue 188 (CVV, 24 horas, grátis) ou 192, ou vá ao pronto atendimento.</div>
<form method="post" action="/portal/distress"><input type="hidden" name="csrf" value="${csrfDe(tok)}">
<div class="card"><label for="nota">De 0 (nenhum) a 10 (extremo), quanto sofrimento ou angústia você sentiu na última semana, incluindo hoje?</label>
<select id="nota" name="nota">${Array.from({ length: 11 }, (_, i) => `<option value="${i}">${i}${i === 0 ? ' · nenhum' : i === 10 ? ' · extremo' : ''}</option>`).join('')}</select></div>
<p>Na última semana, algum destes foi um problema para você?</p>${grupos}
<div class="card"><label class="check"><input type="checkbox" name="quer_ajuda" value="sim"> Quero conversar com alguém da equipe sobre isso</label>
<label class="check"><input type="checkbox" name="autolesao" value="sim"> Pensei em me machucar ou que seria melhor estar morto(a)</label>
<label for="observacao">Quer contar mais alguma coisa? (opcional)</label><textarea id="observacao" name="observacao" rows="3" maxlength="1000"></textarea>
<button type="submit">Enviar para a equipe</button></div></form>`);
}));
acao('/distress', async (db, s, req) => {
  const b = req.body ?? {};
  const r = await dt.triarPeloPortal(db, s.ctx, s.paciente.id, dt.portalSchema.parse({
    nota: Number(b.nota), problemas: ([] as string[]).concat(b.problemas ?? []), quer_ajuda: b.quer_ajuda === 'sim', autolesao: b.autolesao === 'sim',
    observacao: String(b.observacao ?? '').trim() || undefined,
  }));
  return r.autolesao ? 'distress_autolesao' : r.significativo ? 'distress_alto' : 'distress_ok';
});

// Chegada pelo QR da TV (ADR-104): com sessão, mostra os agendamentos de hoje; sem sessão, guarda o código e pede o link.
portalRouter.get('/chegada', (req, res) => {
  const cod = codigoValido(req.query.c);
  const tok = lerCookie(req);
  if (cod) res.append('Set-Cookie', cookieChegada(req, cod, 900));   // se a sessão tiver vencido, volta aqui depois do link
  if (!tok) {
    return simples(res, 401, 'Confirmar chegada', 'Para pegar a sua senha, abra o link do portal que você recebeu pelo WhatsApp e informe a data de nascimento: a confirmação da chegada aparece em seguida. Sem o link, fale com a recepção.');
  }
  return comSessao(req, res, async (db, s, t) => {
    if (cod) res.setHeader('Set-Cookie', cookieChegada(req, '', 0));   // com sessão, o código não precisa ficar guardado
    const cs = await ch.chegadasPossiveis(db, s.ctx, s.paciente.id);
    const senhas = (await ch.doPacienteHoje(db, s.ctx, s.paciente.id)).filter((q) => ['aguardando', 'chamado'].includes(q.situacao));
    const corpo = cs.length ? chegadaForm(cs, csrfDe(t), s.ctx.timezone, cod ?? '')
      : `<div class="card">${senhas.length ? `Você já tem a senha <b>${esc(senhas.map((q) => q.senha).join(', '))}</b>.` : 'Nenhum agendamento seu de hoje aceita a chegada pelo portal agora (ela abre 2 horas antes do horário). Fale com a recepção.'}</div>`;
    pagina(res, 200, 'Confirmar chegada', `<p><a href="/portal/">← Voltar ao portal</a></p><h1>Confirmar chegada</h1>${corpo}`);
  });
});

// Questionário pré-consulta (ADR-100)
type ValoresQ = Record<string, string | string[] | undefined>;
const valoresDe = (r: pre.Respostas | null): ValoresQ => !r ? {} : {
  queixa: r.queixa, medicamentos: r.medicamentos.join('\n'), alergias: r.alergias,
  alergias_itens: r.alergias_itens.map((a) => (a.reacao ? `${a.substancia} - ${a.reacao}` : a.substancia)).join('\n'),
  doencas: r.doencas, outras_doencas: r.outras_doencas, cirurgias: r.cirurgias, gestante: r.gestante, fuma: r.fuma, alcool: r.alcool,
  traz_exames: r.traz_exames ? 'sim' : 'nao', observacoes: r.observacoes,
};
function telaQuestionario(res: Response, q: pre.PreConsulta, tz: string, csrf: string, v: ValoresQ, erro?: string) {
  const val = (k: string) => esc(typeof v[k] === 'string' ? v[k] : '');
  const radio = (k: string, ops: Record<string, string>) => Object.entries(ops).map(([o, t]) =>
    `<label class="check"><input type="radio" name="${k}" value="${o}"${v[k] === o ? ' checked' : ''}> ${esc(t)}</label>`).join('');
  const doencas = Array.isArray(v.doencas) ? v.doencas : v.doencas ? [v.doencas] : [];
  const area = (k: string, rot: string, max: number, rows = 3, extra = '', ajuda = '') => `<label for="${k}">${rot}</label>${ajuda ? `<div class="muted">${ajuda}</div>` : ''}<textarea id="${k}" name="${k}" rows="${rows}" maxlength="${max}"${extra}>${val(k)}</textarea>`;
  pagina(res, erro ? 422 : 200, 'Questionário pré-consulta', `<p><a href="/portal/">← Voltar ao portal</a></p><h1>Questionário pré-consulta</h1>
<p class="muted">${esc(q.agendamento.procedimento)} · ${esc(quando(q.agendamento.inicio, tz))}${q.agendamento.profissional ? ` · ${esc(q.agendamento.profissional)}` : ''}</p>
<p class="muted">Suas respostas ajudam a equipe a preparar o atendimento. Elas são conferidas com você na consulta e ficam no seu prontuário, protegidas pela LGPD. Em caso de urgência, não espere: procure o pronto-socorro.</p>
${erro ? `<div class="card erro">${esc(erro)}</div>` : ''}
<form method="post" action="/portal/questionario/${q.agendamento.id}" class="card"><input type="hidden" name="csrf" value="${csrf}">
${area('queixa', 'Qual o motivo da consulta? O que você está sentindo e desde quando?', 1000, 4, ' required minlength="3"')}
${area('medicamentos', 'Remédios que você usa', 3000, 4, '', 'Um por linha, com a dose e quantas vezes ao dia (ex.: Losartana 50 mg, 1 vez ao dia). Deixe em branco se não usa.')}
<label>Você tem alergia a algum remédio, alimento, látex ou contraste?</label>${radio('alergias', pre.ROTULO.alergias)}
${area('alergias_itens', 'Se sim, a que e o que aconteceu', 1500, 3, '', 'Uma por linha: substância - reação (ex.: Dipirona - placas vermelhas na pele).')}
<label>Você tem ou já teve</label>${Object.entries(pre.DOENCAS).map(([k, t]) => `<label class="check"><input type="checkbox" name="doencas" value="${k}"${doencas.includes(k) ? ' checked' : ''}> ${esc(t)}</label>`).join('')}
${area('outras_doencas', 'Outras doenças', 300, 2)}
${area('cirurgias', 'Cirurgias que já fez (qual e quando)', 500, 2)}
<label>Está grávida?</label>${radio('gestante', pre.ROTULO.gestante)}
<label>Cigarro</label>${radio('fuma', pre.ROTULO.fuma)}
<label>Bebida alcoólica</label>${radio('alcool', pre.ROTULO.alcool)}
<label>Vai trazer exames recentes?</label>${radio('traz_exames', { sim: 'Sim', nao: 'Não' })}
${area('observacoes', 'Algo mais que a equipe deve saber?', 1000, 3)}
<label class="check"><input type="checkbox" name="declaracao" value="sim" required> As informações são verdadeiras, pelo que sei. Elas serão conferidas no atendimento.</label>
<button type="submit">Enviar respostas</button></form>`);
}
async function questionarioDoPaciente(db: any, s: portal.Sessao, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { rows: [a] } = await db.query(`SELECT id, status, start_at FROM appointments WHERE id = $1 AND patient_id = $2`, [id, s.paciente.id]);
  return a ?? null;
}
portalRouter.get('/questionario/:id', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const a = await questionarioDoPaciente(db, s, String(req.params.id));
  if (!a) return void simples(res, 404, 'Agendamento não encontrado', 'Volte ao portal e escolha o agendamento.');
  const q = await pre.ver(db, a.id);
  if (q.situacao === 'revisado') return void simples(res, 200, 'Questionário conferido', 'A equipe já conferiu suas respostas. Para corrigir algo, fale com a recepção.');
  if (!pre.podeResponderPeloPortal(a)) return void simples(res, 200, 'Questionário fechado', `O questionário abre ${pre.JANELA_DIAS} dias antes do agendamento e fecha no horário marcado.`);
  telaQuestionario(res, q, s.ctx.timezone, csrfDe(tok), valoresDe(q.respostas));
}));
portalRouter.post('/questionario/:id', (req, res) => comSessao(req, res, async (db, s, tok) => {
  if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
  const a = await questionarioDoPaciente(db, s, String(req.params.id));
  if (!a) return void simples(res, 404, 'Agendamento não encontrado', 'Volte ao portal e escolha o agendamento.');
  const reaparece = async (erro: string) => telaQuestionario(res, await pre.ver(db, a.id), s.ctx.timezone, csrfDe(tok), req.body as ValoresQ, erro);
  if (req.body?.declaracao !== 'sim') return void (await reaparece('Marque a declaração no fim do questionário.'));
  let r: pre.Respostas;
  try { r = pre.doFormulario(req.body); } catch (e: any) {
    if (e?.name !== 'ZodError') throw e;
    const campo = String(e.issues?.[0]?.path?.[0] ?? '');
    const MSGQ: Record<string, string> = { queixa: 'Conte o motivo da consulta (pelo menos 3 letras).', alergias: 'Responda se tem alergia.',
      alergias_itens: 'Se tem alergia, escreva a que (uma por linha); se não tem, deixe o campo em branco.', medicamentos: 'Confira a lista de remédios (até 20, um por linha).' };
    return void (await reaparece(MSGQ[campo] ?? 'Confira as respostas e envie de novo.'));
  }
  try { await pre.responderPeloPortal(db, s.ctx, s.paciente.id, s.paciente.nome, a.id, r); } catch (e) {
    if (e instanceof AppError && ['JA_REVISADO', 'FORA_DA_JANELA'].includes(e.code)) return void simples(res, 409, 'Questionário fechado', e.message);
    throw e;
  }
  res.redirect(303, '/portal/?m=questionario');
}));

// Documento para assinar (ADR-091): a sessão do portal já conferiu a data de nascimento
async function docDoPaciente(db: any, s: portal.Sessao, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const d = await ass.documento(db, id, s.ctx.tenantId).catch(() => null);
  return d && d.patient_id === s.paciente.id ? d : null;
}
const voltar = '<p><a href="/portal/">← Voltar ao portal</a></p>';
portalRouter.get('/documento/:id', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const d = await docDoPaciente(db, s, String(req.params.id));
  if (!d) return void simples(res, 404, 'Documento', 'Documento não encontrado.');
  if (d.situacao !== 'pendente') return void pagina(res, 200, d.titulo, voltar + corpoFechado(d));
  pagina(res, 200, d.titulo, voltar + corpoDocumento(d, `/portal/documento/${d.id}`, `<input type="hidden" name="csrf" value="${csrfDe(tok)}">`));
}));
portalRouter.post('/documento/:id', (req, res) => comSessao(req, res, async (db, s, tok) => {
  if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
  const d = await docDoPaciente(db, s, String(req.params.id));
  if (!d) return void simples(res, 404, 'Documento', 'Documento não encontrado.');
  const ocultos = `<input type="hidden" name="csrf" value="${csrfDe(tok)}">`;
  try {
    if (req.body?.etapa === 'recusar') {
      const b = ass.recusarSchema.safeParse(req.body);
      if (!b.success) return void pagina(res, 422, d.titulo, voltar + corpoDocumento(d, `/portal/documento/${d.id}`, ocultos, 'Informe o motivo da recusa.'));
      await ass.recusar(db, d.id, s.ctx.tenantId, b.data, s.ctx.ip);
      return void res.redirect(303, '/portal/?m=recusado');
    }
    const b = ass.assinarSchema.safeParse(req.body);
    if (!b.success) return void pagina(res, 422, d.titulo, voltar + corpoDocumento(d, `/portal/documento/${d.id}`, ocultos, 'Informe o nome completo e marque que leu e concorda.'));
    await ass.assinar(db, d.id, s.ctx.tenantId, b.data, 'portal', s.ctx.ip, req.header('user-agent') ?? '');
    res.redirect(303, '/portal/?m=assinado');
  } catch (e) {
    if (e instanceof AppError && e.code === 'DOCUMENTO_FECHADO') return void res.redirect(303, '/portal/?m=DOCUMENTO_FECHADO');
    throw e;
  }
}));

// Comprovante de agendamento (ADR-183): o paciente abre e imprime o do próprio agendamento ativo
portalRouter.get('/comprovante/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  let c: Awaited<ReturnType<typeof cmp.doPaciente>> = null;
  try {
    c = /^[0-9a-f-]{36}$/.test(id) ? await cmp.doPaciente(db, s.ctx, s.paciente.id, id, (v) => `${base}/verificar/${v}`) : null;
  } catch (e) {
    if (e instanceof AppError && e.status === 422) return void simples(res, 422, 'Comprovante', e.message);
    throw e;
  }
  if (!c) return void simples(res, 404, 'Comprovante', 'Agendamento não encontrado.');
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(cmp.paginaImpressa(c, s.ctx.tenantName, s.ctx.timezone, c.url, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>', await rfila.kitHtml(db, c.agendamento.id)));
}));

// Atestado e declaração (ADR-096): o paciente abre e imprime os seus, válidos
portalRouter.get('/atestado/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const d = /^[0-9a-f-]{36}$/.test(id) ? (await atd.doPaciente(db, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!d) return void simples(res, 404, 'Documento', 'Documento não encontrado.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(atd.paginaImpressa(d, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${d.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Laudo de exame em PDF (ADR-652): só do próprio paciente, liberado e não crítico
portalRouter.get('/laudo/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  if (!/^[0-9a-f-]{36}$/.test(id)) return void simples(res, 404, 'Laudo', 'Laudo não encontrado.');
  let f;
  try { f = await lpor.arquivoPortal(db, s.paciente.id, id); } catch { return void simples(res, 404, 'Laudo', 'Laudo não encontrado ou ainda não disponível no portal.'); }
  res.status(200).type('application/pdf').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store')
    .setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.nome)}"`).send(f.conteudo);
}));

// Receita (ADR-097): o paciente abre e imprime as suas (não canceladas, 12 meses)
portalRouter.get('/receita/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const r = /^[0-9a-f-]{36}$/.test(id) ? (await rec.doPaciente(db, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!r) return void simples(res, 404, 'Receita', 'Receita não encontrada.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(rec.paginaImpressa(r, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${r.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Encaminhamento (ADR-101): o paciente abre e imprime os seus (não cancelados, 12 meses)
portalRouter.get('/encaminhamento/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const r = /^[0-9a-f-]{36}$/.test(id) ? (await encm.doPaciente(db, s.ctx, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!r) return void simples(res, 404, 'Encaminhamento', 'Encaminhamento não encontrado.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(encm.paginaImpressa(r, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${r.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Pedido de exames (ADR-102): o paciente abre e imprime os seus (não cancelados, 12 meses)
portalRouter.get('/pedido-exames/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const r = /^[0-9a-f-]{36}$/.test(id) ? (await pex.doPaciente(db, s.ctx, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!r) return void simples(res, 404, 'Pedido de exames', 'Pedido não encontrado.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(pex.paginaImpressa(r, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${r.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Relatório médico (ADR-103): o paciente abre e imprime os seus (não cancelados, 12 meses)
portalRouter.get('/relatorio/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const r = /^[0-9a-f-]{36}$/.test(id) ? (await rlm.doPaciente(db, s.ctx, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!r) return void simples(res, 404, 'Relatório médico', 'Relatório não encontrado.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(rlm.paginaImpressa(r, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${r.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Sumário de alta verificável (ADR-650): o paciente abre e imprime os seus (não cancelados, 12 meses)
portalRouter.get('/sumario/:id', (req, res) => comSessao(req, res, async (db, s) => {
  const id = String(req.params.id);
  const d = /^[0-9a-f-]{36}$/.test(id) ? (await alta.doPaciente(db, s.ctx, s.paciente.id)).find((x) => x.id === id) : undefined;
  if (!d) return void simples(res, 404, 'Sumário de alta', 'Sumário de alta não encontrado.');
  const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
  res.status(200).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(alta.paginaImpressa(d, s.ctx.tenantName, s.ctx.timezone, `${base}/verificar/${d.verificacao}`, '<p class="naoimprime"><a href="/portal/">← Voltar ao portal</a></p>'));
}));

// Atualizar meus dados de contato (ADR-651): o paciente propõe, a recepção confere e aplica
portalRouter.get('/meus-dados', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const m = typeof req.query.m === 'string' ? req.query.m : undefined;
  const a = await atcad.atuais(db, s.ctx, s.paciente.id);
  const { rows: [pend] } = await db.query(
    `SELECT created_at FROM patient_update_requests WHERE patient_id = $1 AND status = 'pendente'`, [s.paciente.id]);
  const csrf = csrfDe(tok);
  const esc2 = (v: string) => esc(v);
  const campo = (name: string, rotulo: string, extra = '') =>
    `<label>${esc(rotulo)}</label><input type="text" name="${name}" value="${esc2(a[name as keyof typeof a] ?? '')}" ${extra}>`;
  const aviso = m && MSG[m] ? `<div class="card ${MSG[m][1] ? 'aviso' : 'ok'}">${esc(MSG[m][0])}</div>` : '';
  const pendNota = pend ? '<div class="card aviso">Você já tem uma atualização aguardando a conferência da recepção. Enviar de novo substitui a anterior.</div>' : '';
  pagina(res, 200, 'Meus dados de contato', `<div class="topo"><h1>Meus dados de contato</h1><a href="/portal/" class="sec" style="margin-top:28px">← Voltar</a></div>
${aviso}${pendNota}
<p class="muted">Atualize o que mudou. A recepção confere antes de gravar no seu cadastro. Deixe em branco o que não quiser mudar.</p>
<form method="post" action="/portal/atualizar-contato" class="card"><input type="hidden" name="csrf" value="${csrf}">
${campo('telefone', 'WhatsApp (com DDD)')}
${campo('email', 'E-mail')}
${campo('telefone2', '2º telefone (opcional)')}
<h3>Endereço</h3>
${campo('cep', 'CEP')}
${campo('logradouro', 'Logradouro')}
${campo('numero', 'Número')}
${campo('complemento', 'Complemento')}
${campo('bairro', 'Bairro')}
${campo('cidade', 'Cidade')}
${campo('uf', 'UF')}
<h3>Contato de emergência</h3>
${campo('contato_emergencia', 'Nome')}
${campo('telefone_emergencia', 'Telefone')}
${campo('parentesco_emergencia', 'Parentesco')}
<button type="submit">Enviar atualização</button></form>`);
}));

// ---------------------------------------------------------------- autoagendamento (ADR-095)

const PERIODOS: Record<string, string> = { qualquer: 'Qualquer horário', manha: 'Manhã', tarde: 'Tarde' };
const TIPO_NOME: Record<string, string> = { consulta: 'Consultas', exame: 'Exames' };
const hora = (d: Date | string, tz: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
const diaLongo = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz, weekday: 'long', day: '2-digit', month: '2-digit' });

function telaMarcar(res: Response, s: portal.Sessao, o: Awaited<ReturnType<typeof agenda.opcoes>>, h: Awaited<ReturnType<typeof agenda.horarios>> | null,
                    q: { proc?: string; de?: string; periodo?: string }, csrf: string, m?: string) {
  const tz = s.ctx.timezone;
  const msg = m && MSG[m] ? `<div class="card ${MSG[m][1] ? 'erro' : 'ok'}">${esc(MSG[m][0])}</div>` : '';
  const grupos = new Map<string, typeof o.procedimentos>();
  for (const p of o.procedimentos) grupos.set(p.tipo, [...(grupos.get(p.tipo) ?? []), p]);
  const opts = [...grupos].map(([t, ps]) => `<optgroup label="${esc(TIPO_NOME[t] ?? t)}">${ps.map((p: any) =>
    `<option value="${p.id}"${p.id === q.proc ? ' selected' : ''}>${esc(p.nome)}${p.especialidade && !p.nome.includes(p.especialidade) ? ` · ${esc(p.especialidade)}` : ''}</option>`).join('')}</optgroup>`).join('');
  const busca = o.procedimentos.length ? `<form method="get" action="/portal/marcar" class="card">
<label for="proc">O que você quer marcar?</label><select id="proc" name="proc" required>${q.proc ? '' : '<option value="">Escolha…</option>'}${opts}</select>
<label for="de">A partir de</label><input type="date" id="de" name="de" value="${esc(h?.de ?? q.de ?? agenda.hojeLocal(tz))}" min="${agenda.hojeLocal(tz)}">
<label for="periodo">Período</label><select id="periodo" name="periodo">${Object.entries(PERIODOS).map(([k, v]) => `<option value="${k}"${(q.periodo ?? 'qualquer') === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
<button type="submit">Ver horários livres</button></form>` : '<div class="card muted">No momento não há consultas ou exames para marcar pelo portal. Fale com a recepção ou pelo WhatsApp.</div>';
  const conv = o.convenio ? `Convênio do cadastro: <b>${esc(o.convenio)}</b>${o.plano ? ` (${esc(o.plano)})` : ''}.` : 'Sem convênio no cadastro: o atendimento é particular.';
  const limiteTxt = o.limite === 0 ? '<div class="card aviso">A marcação pelo portal está desligada neste hospital. Fale com a recepção ou pelo WhatsApp.</div>'
    : `<p class="muted">${conv} Pelo portal você pode ter até ${o.limite} agendamento(s) futuro(s) marcado(s) por você${o.marcados ? ` (já tem ${o.marcados})` : ''}. Se o convênio mudou, avise a recepção antes.</p>`;
  let corpo = '';
  if (h) {
    const ocultos = `<input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="proc" value="${h.procedimento.id}">`;
    const avisos: string[] = [];
    if (h.ja_marcado) avisos.push(`Você já tem ${esc(h.procedimento.nome)} marcado para ${esc(quando(h.ja_marcado, tz))}. Para trocar o horário, cancele o atual no portal ou fale com a recepção.`);
    else if (h.limite_atingido) avisos.push(MSG.LIMITE_PORTAL[0]);
    for (const b of h.bloqueios) avisos.push(MSG[b.codigo]?.[0] ?? 'Esse procedimento não pode ser marcado pelo portal agora. Fale com a recepção.');
    const travado = avisos.length > 0;
    const cob = h.cobertura.particular ? `Particular: ${brl(h.cobertura.valor ?? 0)}, pago na recepção no dia.`
      : `Pelo convênio ${esc(h.cobertura.convenio ?? '')}.${h.cobertura.coparticipacao ? ` Coparticipação: ${brl(h.cobertura.coparticipacao)}.` : ''}${h.cobertura.exige_autorizacao
        ? ` Precisa de autorização do convênio: o hospital pede${h.cobertura.prazo_autorizacao_dias ? ` (até ${h.cobertura.prazo_autorizacao_dias} dia(s))` : ''} e avisa se faltar algo; leve o pedido médico.` : ''}`;
    const dias = new Map<string, typeof h.slots>();
    for (const x of h.slots) { const k = diaLongo(x.inicio, tz); dias.set(k, [...(dias.get(k) ?? []), x]); }
    const lista = travado ? '' : h.slots.length ? [...dias].map(([d, xs]) => `<div class="card"><b>${esc(d)}</b><div class="linha">${xs.map((x) =>
      `<form method="post" action="/portal/marcar">${ocultos}<input type="hidden" name="slot" value="${esc(x.token)}"><button type="submit" class="sec" title="${esc(x.profissional ?? '')}">${esc(hora(x.inicio, tz))}${x.profissional ? ` · ${esc(x.profissional)}` : ''}${x.video ? ' · por vídeo' : ''}${x.valor ? ` · ${brl(x.valor)}` : ''}</button></form>`).join('')}</div></div>`).join('')
      : `<div class="card aviso">Sem horário livre entre ${esc(dia(`${h.de}T12:00:00Z`, 'UTC'))} e ${esc(dia(`${h.ate}T12:00:00Z`, 'UTC'))}${h.periodo !== 'qualquer' ? ` (${esc(PERIODOS[h.periodo].toLowerCase())})` : ''}.
<form method="post" action="/portal/fila">${ocultos}<input type="hidden" name="periodo" value="${esc(h.periodo)}"><button type="submit">Entrar na fila de espera</button></form></div>`;
    const nav = (de: string | null, rot: string) => de ? `<a href="/portal/marcar?proc=${h.procedimento.id}&amp;de=${de}&amp;periodo=${esc(h.periodo)}">${rot}</a>` : '';
    corpo = `<h2>${esc(h.procedimento.nome)}</h2><p class="muted">${h.procedimento.especialidade && !h.procedimento.nome.includes(h.procedimento.especialidade) ? `${esc(h.procedimento.especialidade)} · ` : ''}${cob}</p>
${avisos.map((a) => `<div class="card aviso">${esc(a)}</div>`).join('')}
${h.preparo && !travado ? `<details class="card"><summary>Preparo${h.preparo.jejum_horas ? ` · jejum de ${esc(h.preparo.jejum_horas)} h` : ''}</summary><div class="pre">${esc(h.preparo.titulo ?? '')}${h.preparo.instrucoes ? `\n${esc(h.preparo.instrucoes)}` : ''}</div></details>` : ''}
${travado ? '' : `<p class="muted">Toque no horário para marcar. Horários de ${esc(dia(`${h.de}T12:00:00Z`, 'UTC'))} a ${esc(dia(`${h.ate}T12:00:00Z`, 'UTC'))}.</p>`}${lista}
${travado ? '' : `<div class="linha" style="justify-content:space-between">${nav(h.anterior_de, '← Semanas anteriores')}${nav(h.proximo_de, 'Próximas semanas →')}</div>`}`;
  }
  pagina(res, 200, 'Marcar consulta ou exame', `<p><a href="/portal/">← Voltar ao portal</a></p><h1>Marcar consulta ou exame</h1>${msg}${limiteTxt}${o.limite === 0 ? '' : busca + corpo}`);
}

portalRouter.get('/marcar', (req, res) => comSessao(req, res, async (db, s, tok) => {
  const m = typeof req.query.m === 'string' ? req.query.m : undefined;
  const o = await agenda.opcoes(db, s);
  const raw = { proc: typeof req.query.proc === 'string' ? req.query.proc : undefined, de: typeof req.query.de === 'string' ? req.query.de : undefined,
                periodo: typeof req.query.periodo === 'string' ? req.query.periodo : undefined };
  let h = null, erro: string | undefined;
  if (raw.proc && o.limite > 0) {
    const q = agenda.buscaSchema.safeParse(raw);
    if (!q.success) erro = 'VALIDACAO';
    else {
      try { h = await agenda.horarios(db, s, q.data); } catch (e) { if (e instanceof AppError) erro = MSG[e.code] ? e.code : 'erro'; else throw e; }
    }
  }
  telaMarcar(res, s, o, h, raw, csrfDe(tok), erro ?? m);
}));

/** Ação de agendamento: savepoint para que um erro no meio (estoque, conflito) não deixe nada gravado. */
function acaoAgenda(caminho: string, fn: (db: any, s: portal.Sessao, req: Request) => Promise<string>, voltar?: (req: Request) => string) {
  portalRouter.post(caminho, (req, res) => comSessao(req, res, async (db, s, tok) => {
    if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
    const proc = /^[0-9a-f-]{36}$/.test(String(req.body?.proc ?? '')) ? String(req.body.proc) : '';
    await db.query('SAVEPOINT portal_agenda');
    try {
      const m = await fn(db, s, req);
      await db.query('RELEASE SAVEPOINT portal_agenda');
      res.redirect(303, `/portal/?m=${m}`);
    } catch (e) {
      await db.query('ROLLBACK TO SAVEPOINT portal_agenda');
      const code = e instanceof AppError ? (MSG[e.code] ? e.code : 'erro') : (e as any)?.name === 'ZodError' ? 'VALIDACAO'
        : (e as any)?.code === '23P01' ? 'SLOT_INDISPONIVEL' : null;
      if (!code) throw e;
      res.redirect(303, voltar ? `${voltar(req)}?m=${code}` : `/portal/marcar?${proc ? `proc=${proc}&` : ''}m=${code}`);
    }
  }));
}
acaoAgenda('/marcar', async (db, s, req) => { await agenda.marcar(db, s, agenda.marcarSchema.parse(req.body)); return 'agendado'; });
acaoAgenda('/fila', async (db, s, req) => { await agenda.entrarNaFila(db, s, agenda.filaSchema.parse(req.body)); return 'fila'; });

// mensagens com a equipe (ADR-704)
const EST_MSG = `<style>.falas{list-style:none;padding:0;margin:14px 0}.falas li{border:1px solid var(--linha);border-radius:14px;padding:10px 14px;margin:10px 0;background:#fff;white-space:pre-line;overflow-wrap:anywhere}.falas .eu{background:#f0fdf6;border-color:#a9e4c3;margin-left:28px}.falas .eq{margin-right:28px}.falas .muted{white-space:normal}label.marca{font-weight:400;display:flex;gap:10px;align-items:flex-start}label.marca input{margin-top:5px;flex:0 0 auto}</style>`;
const URGENCIA = `<div class="card aviso"><b>Não use para urgência.</b> A equipe não acompanha as mensagens a toda hora. Com febre, falta de ar, dor no peito, sangramento ou piora rápida, ligue 192 (SAMU) ou vá agora ao pronto atendimento.</div>`;
const ALARME = `<div class="card erro" role="alert"><b>O que você escreveu pode ser um sinal de alarme.</b> A mensagem foi entregue, mas não espere a resposta: ligue 192 (SAMU) ou vá agora ao pronto atendimento.</div>`;
const campoMsg = (rotulo: string, texto: string) => `<label for="texto">${rotulo}</label><textarea id="texto" name="texto" rows="5" required maxlength="2000">${esc(texto)}</textarea>
<label class="marca"><input type="checkbox" name="ciente" value="sim" required> <span>Não é urgência: posso esperar a resposta da equipe.</span></label><button type="submit">Enviar mensagem</button>`;
const SIT_MSG = { aguardando: 'aguardando a equipe', respondida: 'respondida', encerrada: 'encerrada' } as const;
type ErroMsg = { texto: string; assunto?: string; erro: string };

async function telaMensagens(res: Response, db: any, s: portal.Sessao, tok: string, e?: ErroMsg) {
  const r = await msgp.doPaciente(db, s.paciente.id), tz = s.ctx.timezone;
  if (!r.ativo && !r.conversas.length) return void simples(res, 404, 'Mensagens', 'O hospital não recebe mensagens pelo portal. Fale com a recepção.');
  pagina(res, e ? 422 : 200, 'Mensagens', `${EST_MSG}${voltar}<h1>Mensagens com a equipe</h1>${e ? `<div class="card erro" role="alert">${esc(e.erro)}</div>` : ''}${r.conversas.length ? `<div class="card"><table>${r.conversas.map((c) => `<tr><td><a href="/portal/mensagens/${c.id}">${esc(c.assunto)}</a>${c.nova ? '<span class="tag">resposta nova</span>' : ''}<div class="muted">${esc(quando(c.ultima_em, tz))}</div></td><td class="v muted">${SIT_MSG[c.situacao]}</td></tr>`).join('')}</table></div>` : ''}
<h2>Nova mensagem</h2>${r.pode_abrir ? `${URGENCIA}<form method="post" action="/portal/mensagens" class="card"><input type="hidden" name="csrf" value="${csrfDe(tok)}"><label for="assunto">Assunto</label><select id="assunto" name="assunto" required><option value="">Escolha…</option>${Object.entries(msgp.ASSUNTOS).map(([k, v]) => `<option value="${k}"${e?.assunto === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
${campoMsg('Sua mensagem', e?.texto ?? '')}<p class="muted">A equipe responde em até ${r.dias_uteis} dia${r.dias_uteis > 1 ? 's úteis' : ' útil'}, aqui no portal. Avisamos pelo WhatsApp quando houver resposta.</p></form>`
    : `<div class="card muted">${r.ativo ? `Você já tem ${msgp.MAX_ABERTAS} conversas abertas: continue numa delas.` : 'O hospital não recebe novas mensagens pelo portal no momento.'}</div>`}`);
}
async function telaConversa(res: Response, db: any, s: portal.Sessao, tok: string, id: string, alarme: boolean, e?: ErroMsg) {
  const c = await msgp.abrirDoPaciente(db, s.paciente.id, id), tz = s.ctx.timezone;
  pagina(res, e ? 422 : 200, 'Mensagens', `${EST_MSG}<p><a href="/portal/mensagens">← Todas as mensagens</a></p><h1>${esc(c.assunto)}</h1>${alarme ? ALARME : ''}
<ul class="falas">${c.mensagens.map((m) => `<li class="${m.autor === 'paciente' ? 'eu' : 'eq'}"><div class="muted">${m.autor === 'paciente' ? 'Você' : esc(m.nome)} · ${esc(quando(m.em, tz))}</div>${esc(m.texto)}</li>`).join('')}</ul>
${c.situacao === 'aguardando' ? `<div class="card ok">Mensagem entregue. A equipe responde até ${esc(quando(c.prazo!, tz))}.</div>` : c.situacao === 'encerrada' ? '<div class="card muted">Conversa encerrada. Se precisar, comece outra na página anterior.</div>' : ''}
${e ? `<div class="card erro" role="alert">${esc(e.erro)}</div>` : ''}${c.pode_escrever ? `${URGENCIA}<form method="post" action="/portal/mensagens/${c.id}" class="card"><input type="hidden" name="csrf" value="${csrfDe(tok)}">${campoMsg('Escrever nesta conversa', e?.texto ?? '')}</form>` : ''}`);
}
portalRouter.get('/mensagens', (req, res) => comSessao(req, res, (db, s, tok) => telaMensagens(res, db, s, tok)));
portalRouter.get('/mensagens/:id', (req, res) => comSessao(req, res, async (db, s, tok) => {
  try { await telaConversa(res, db, s, tok, String(req.params.id), req.query.alarme === '1'); } catch (e) {
    if (e instanceof AppError && e.status === 404) return void simples(res, 404, 'Mensagens', 'Conversa não encontrada.');
    throw e;
  }
}));
/** Envia e abre a conversa; com erro, volta ao formulário sem perder o que o paciente escreveu. */
function enviarMsg(caminho: string, fn: (db: any, s: portal.Sessao, req: Request) => Promise<{ id: string; alarme: boolean }>) {
  portalRouter.post(caminho, (req, res) => comSessao(req, res, async (db, s, tok) => {
    if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
    try {
      const r = await fn(db, s, req);
      res.redirect(303, `/portal/mensagens/${r.id}${r.alarme ? '?alarme=1' : ''}`);
    } catch (e) {
      const zod = (e as any)?.name === 'ZodError';
      if (!zod && !(e instanceof AppError)) throw e;
      if (e instanceof AppError && e.status === 404) return void simples(res, 404, 'Mensagens', 'Conversa não encontrada.');
      const cx = req.body ?? {}, erro: ErroMsg = { texto: String(cx.texto ?? '').slice(0, 2000), assunto: String(cx.assunto ?? ''), erro: !zod ? (e as AppError).message : cx.ciente !== 'sim' ? 'Marque que não é urgência para enviar. Se for, ligue 192 ou vá ao pronto atendimento.' : 'Escolha o assunto e escreva a sua mensagem (de 5 a 2.000 letras).' };
      const id = String(req.params.id ?? '');
      if (id) await telaConversa(res, db, s, tok, id, false, erro); else await telaMensagens(res, db, s, tok, erro);
    }
  }));
}
enviarMsg('/mensagens', async (db, s, req) => msgp.nova(db, s.ctx, s.paciente.id, msgp.novaSchema.parse(req.body)));
enviarMsg('/mensagens/:id', async (db, s, req) => msgp.continuar(db, s.ctx, s.paciente.id, String(req.params.id), msgp.continuarSchema.parse(req.body)));

// remarcar (ADR-607) e reagendar a falta (ADR-608) pelo portal: os horários livres do mesmo procedimento
const TROCA = { remarcar: ['Remarcar', 'remarcado'], reagendar: ['Novo horário para a falta', 'reagendado'] } as const;
function telaTroca(res: Response, s: portal.Sessao, h: Awaited<ReturnType<typeof agenda.trocaOpcoes>> | null, modo: 'remarcar' | 'reagendar',
                   id: string, q: { de?: string; periodo?: string }, csrf: string, m?: string) {
  const tz = s.ctx.timezone;
  const msg = m && MSG[m] ? `<div class="card ${MSG[m][1] ? 'erro' : 'ok'}">${esc(MSG[m][0])}</div>` : '';
  const topo = `<p><a href="/portal/">← Voltar ao portal</a></p><h1>${TROCA[modo][0]}</h1>${msg}`;
  if (!h) return pagina(res, 200, TROCA[modo][0], `${topo}<div class="card aviso">Não dá para escolher outro horário por aqui. Fale com a recepção ou responda pelo WhatsApp.</div>`);
  const atual = modo === 'remarcar' ? `Seu horário atual: <b>${esc(quando(h.agendamento.inicio, tz))}</b>. Ele só é liberado quando você escolher o novo.`
    : `Você faltou em ${esc(dia(h.agendamento.inicio, tz))}. Escolha um novo horário: a equipe vê que a falta foi reagendada.`;
  const busca = `<form method="get" action="/portal/${modo}/${esc(id)}" class="card">
<label for="de">A partir de</label><input type="date" id="de" name="de" value="${esc(h.de)}" min="${agenda.hojeLocal(tz)}">
<label for="periodo">Período</label><select id="periodo" name="periodo">${Object.entries(PERIODOS).map(([k, v]) => `<option value="${k}"${(q.periodo ?? 'qualquer') === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
<button type="submit">Ver horários livres</button></form>`;
  const avisos = h.bloqueios.map((b) => MSG[b.codigo]?.[0] ?? 'Esse atendimento não pode ser marcado pelo portal agora. Fale com a recepção.');
  const dias = new Map<string, typeof h.slots>();
  for (const x of h.slots) { const k = diaLongo(x.inicio, tz); dias.set(k, [...(dias.get(k) ?? []), x]); }
  const ocultos = `<input type="hidden" name="csrf" value="${csrf}">`;
  const lista = avisos.length ? '' : h.slots.length ? [...dias].map(([d, xs]) => `<div class="card"><b>${esc(d)}</b><div class="linha">${xs.map((x) =>
    `<form method="post" action="/portal/${modo}/${esc(id)}">${ocultos}<input type="hidden" name="slot" value="${esc(x.token)}"><button type="submit" class="sec">${esc(hora(x.inicio, tz))}${x.profissional ? ` · ${esc(x.profissional)}` : ''}${x.video ? ' · por vídeo' : ''}</button></form>`).join('')}</div></div>`).join('')
    : `<div class="card aviso">Sem horário livre entre ${esc(dia(`${h.de}T12:00:00Z`, 'UTC'))} e ${esc(dia(`${h.ate}T12:00:00Z`, 'UTC'))}. Tente outras semanas ou fale com a recepção.</div>`;
  const nav = (de: string | null, rot: string) => de ? `<a href="/portal/${modo}/${esc(id)}?de=${de}&amp;periodo=${esc(h.periodo)}">${rot}</a>` : '';
  pagina(res, 200, TROCA[modo][0], `${topo}<h2>${esc(h.agendamento.procedimento)}</h2><p class="muted">${atual}</p>
${avisos.map((a) => `<div class="card aviso">${esc(a)}</div>`).join('')}${busca}
${avisos.length ? '' : '<p class="muted">Toque no horário para escolher.</p>'}${lista}
<div class="linha" style="justify-content:space-between">${nav(h.anterior_de, '← Semanas anteriores')}${nav(h.proximo_de, 'Próximas semanas →')}</div>`);
}
for (const modo of ['remarcar', 'reagendar'] as const) {
  portalRouter.get(`/${modo}/:id`, (req, res) => comSessao(req, res, async (db, s, tok) => {
    const m = typeof req.query.m === 'string' ? req.query.m : undefined;
    const raw = { de: typeof req.query.de === 'string' ? req.query.de : undefined, periodo: typeof req.query.periodo === 'string' ? req.query.periodo : undefined };
    const q = agenda.trocaBuscaSchema.safeParse(raw);
    let h = null, erro: string | undefined;
    try { h = await agenda.trocaOpcoes(db, s, String(req.params.id), modo, q.success ? q.data : { periodo: 'qualquer' }); } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.status === 404) return void simples(res, 404, 'Não encontrado', 'Agendamento não encontrado.');
      erro = MSG[e.code] ? e.code : 'erro';
    }
    telaTroca(res, s, h, modo, String(req.params.id), raw, csrfDe(tok), erro ?? m);
  }));
  acaoAgenda(`/${modo}/:id`, async (db, s, req) => { await agenda.trocar(db, s, String(req.params.id), modo, agenda.trocaSchema.parse(req.body)); return TROCA[modo][1]; },
    (req) => `/portal/${modo}/${encodeURIComponent(String(req.params.id))}`);
}

portalRouter.post('/sair', (req, res) => comSessao(req, res, async (db, s, tok) => {
  if (req.body?.csrf !== csrfDe(tok)) return void simples(res, 403, 'Ação recusada', 'Abra o portal de novo e repita a ação.');
  const r = await portal.localizarSessao(db, tok);
  if (r) await portal.sair(db, r.session_id);
  gravarCookie(req, res, '', 0);
  simples(res, 200, 'Você saiu do portal', 'Para voltar, abra de novo o link que você recebeu.');
}));

