/**
 * Conferência pública de atestado e declaração de comparecimento (ADR-096): página sem script e sem login.
 *  - GET /verificar → campo para digitar o código (o formulário volta por GET ?c=...).
 *  - GET /verificar/:codigo → válido ou cancelado, com o nome do paciente abreviado, sem CID e sem o texto completo.
 *    O mesmo código serve para a receita (ADR-097): mostra a validade e os itens, para a farmácia notar rasura.
 *    E para o encaminhamento (ADR-101): destino, prioridade e médico, sem o motivo nem o CID.
 *    E para o pedido de exames (ADR-102): os exames pedidos, para notar acréscimo, sem a indicação nem o CID.
 *    E para o relatório médico (ADR-103): finalidade, destinatário e médico, sem o texto nem o CID.
 *    E para o comprovante de agendamento (ADR-183): data, hora e situação atual, sem procedimento nem profissional.
 */
import express from 'express';
import { conectar, withTenantTx } from '../db.js';
import * as atd from '../services/atestados.js';
import * as rec from '../services/receituario.js';
import * as encm from '../services/encaminhamentos.js';
import * as pex from '../services/pedidoExames.js';
import * as rlm from '../services/relatorioMedico.js';
import * as encd from '../services/encaminhadores.js';
import * as alta from '../services/sumarioAlta.js';
import * as cirg from '../services/descricaoCirurgica.js';
import * as cmp from '../services/comprovante.js';
import { esc, pagina } from './assinar.js';

export const verificarRouter = express.Router();

const dia = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });
const hora = (d: Date | string, tz: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
const isoBR = (d: string) => d.split('-').reverse().join('/');

const formulario = (valor = '', erro?: string) => `<h1>Conferir atestado, declaração, receita, encaminhamento, pedido de exames, relatório médico, carta de retorno, descrição cirúrgica ou comprovante de agendamento</h1>
<p class="muted">Digite o código de verificação impresso no rodapé do documento (10 letras e números).</p>
${erro ? `<div class="card aviso">${esc(erro)}</div>` : ''}
<form method="get" action="/verificar" class="card"><label for="c">Código de verificação</label>
<input type="text" id="c" name="c" value="${esc(valor)}" required maxlength="20" autocomplete="off" style="text-transform:uppercase">
<button type="submit">Conferir</button></form>`;

async function conferir(res: express.Response, codigo: string) {
  try {
    const c = await conectar();
    let r: Awaited<ReturnType<typeof atd.localizar>>, rc: Awaited<ReturnType<typeof rec.localizar>> = null, en: Awaited<ReturnType<typeof encm.localizar>> = null;
    let px: Awaited<ReturnType<typeof pex.localizar>> = null, rl: Awaited<ReturnType<typeof rlm.localizar>> = null;
    let cp: Awaited<ReturnType<typeof cmp.localizar>> = null, al: Awaited<ReturnType<typeof alta.localizar>> = null, cr: Awaited<ReturnType<typeof encd.localizar>> = null, ci: Awaited<ReturnType<typeof cirg.localizar>> = null;
    try {
      r = await atd.localizar(c, codigo);
      if (!r) rc = await rec.localizar(c, codigo);
      if (!r && !rc) en = await encm.localizar(c, codigo);
      if (!r && !rc && !en) px = await pex.localizar(c, codigo);
      if (!r && !rc && !en && !px) rl = await rlm.localizar(c, codigo);
      if (!r && !rc && !en && !px && !rl) cp = await cmp.localizar(c, codigo);
      if (!r && !rc && !en && !px && !rl && !cp) al = await alta.localizar(c, codigo);
      if (!r && !rc && !en && !px && !rl && !cp && !al) cr = await encd.localizar(c, codigo);
      if (!r && !rc && !en && !px && !rl && !cp && !al && !cr) ci = await cirg.localizar(c, codigo);
    } finally { c.release(); }
    if (rc) return await receita(res, rc);
    if (en) return await encaminhamento(res, en);
    if (px) return await pedidoExames(res, px);
    if (rl) return await relatorio(res, rl);
    if (cp) return await comprovante(res, cp);
    if (al) return await sumarioAlta(res, al);
    if (cr) return await cartaRetorno(res, cr);
    if (ci) return await descricaoCirurgica(res, ci);
    if (!r) return pagina(res, 404, 'Documento não encontrado', formulario(codigo, 'Nenhum documento com esse código. Confira se digitou igual ao impresso.'));
    const d = await withTenantTx(r.tenant_id, (db) => atd.conferencia(db, r!.document_id, r!.tenant_id), 'verificar');
    const linhas: [string, string][] = [
      ['Documento', `${atd.TITULO[d.tipo as keyof typeof atd.TITULO]} ${d.codigo}`],
      ['Hospital', d.hospital],
      ['Emitido em', dia(d.emitido_em, d.tz)],
      [d.acompanhante ? 'Acompanhante' : 'Paciente', d.acompanhante ?? d.paciente],
      ...(d.acompanhante ? [['Paciente', d.paciente] as [string, string]] : []),
      ...(d.medico ? [['Médico', `${d.medico.nome} · ${d.medico.conselho ?? ''}`] as [string, string]] : []),
      ...(d.dias ? [['Afastamento', `${d.dias} dia${d.dias > 1 ? 's' : ''} a partir de ${isoBR(d.inicio!)}`] as [string, string]] : []),
      ...(d.periodo ? [['Comparecimento', `${dia(d.periodo.de, d.tz)}, das ${hora(d.periodo.de, d.tz)} às ${hora(d.periodo.ate, d.tz)}`] as [string, string]] : []),
    ];
    const situacao = d.situacao === 'valido'
      ? '<div class="card ok"><b>Documento válido.</b> Emitido por este hospital e não cancelado.</div>'
      : `<div class="card erro"><b>Documento cancelado</b> em ${esc(dia(d.cancelado_em!, d.tz))}. Não tem mais validade.</div>`;
    pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de documento</h1>${situacao}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. O diagnóstico não aparece aqui (sigilo médico). Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
  } catch (e) {
    console.error('[verificar]', e);
    pagina(res, 500, 'Erro', '<h1>Não foi possível conferir agora</h1><p class="muted">Tente de novo em instantes.</p>');
  }
}

const SIT_REC: Record<string, string> = {
  valida: '<div class="card ok"><b>Receita válida.</b> Emitida por este hospital, no prazo e não cancelada.</div>',
  vencida: '<div class="card aviso"><b>Receita vencida.</b> O prazo de validade já passou.</div>',
};
async function receita(res: express.Response, rc: NonNullable<Awaited<ReturnType<typeof rec.localizar>>>) {
  const d = await withTenantTx(rc.tenant_id, (db) => rec.conferencia(db, rc.prescription_id, rc.tenant_id), 'verificar.receita');
  const linhas: [string, string][] = [
    ['Documento', `${rec.TITULO[d.tipo]} ${d.codigo}`], ['Hospital', d.hospital], ['Emitida em', dia(d.emitida_em, d.tz)],
    ...(d.validade ? [['Válida até', isoBR(d.validade)] as [string, string]] : []),
    ['Paciente', d.paciente], ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.situacao === 'cancelada' ? `<div class="card erro"><b>Receita cancelada</b> em ${esc(dia(d.cancelada_em!, d.tz))}. Não tem mais validade.</div>` : SIT_REC[d.situacao];
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de receita</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<div class="card"><b>O que foi receitado</b><ol>${d.itens.map((i) => `<li><b>${esc(i.medicamento)}</b> · ${esc(i.quantidade)}<br><span class="muted">${esc(i.via)}: ${esc(i.posologia)}${i.duracao_dias ? ` (por ${i.duracao_dias} dia${i.duracao_dias > 1 ? 's' : ''})` : ''}</span></li>`).join('')}</ol></div>
<p class="muted">Confira se o papel traz exatamente estes itens e quantidades: qualquer diferença indica rasura. Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function encaminhamento(res: express.Response, en: NonNullable<Awaited<ReturnType<typeof encm.localizar>>>) {
  const d = await withTenantTx(en.tenant_id, (db) => encm.conferencia(db, en.referral_id, en.tenant_id), 'verificar.encaminhamento');
  const linhas: [string, string][] = [
    ['Documento', `Guia de encaminhamento ${d.codigo}`], ['Hospital', d.hospital], ['Emitido em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente], ['Encaminhado para', d.destino], ['Prioridade', d.prioridade], ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.cancelado_em ? `<div class="card erro"><b>Encaminhamento cancelado</b> em ${esc(dia(d.cancelado_em, d.tz))}. Não tem mais validade.</div>`
    : '<div class="card ok"><b>Encaminhamento válido.</b> Emitido por este hospital e não cancelado.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de encaminhamento</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. O motivo e o diagnóstico não aparecem aqui (sigilo médico). Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function pedidoExames(res: express.Response, px: NonNullable<Awaited<ReturnType<typeof pex.localizar>>>) {
  const d = await withTenantTx(px.tenant_id, (db) => pex.conferencia(db, px.exam_request_id, px.tenant_id), 'verificar.pedido_exames');
  const linhas: [string, string][] = [
    ['Documento', `Solicitação de exames ${d.codigo}${d.urgente ? ' (urgente)' : ''}`], ['Hospital', d.hospital], ['Emitido em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente], ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.cancelado_em ? `<div class="card erro"><b>Pedido cancelado</b> em ${esc(dia(d.cancelado_em, d.tz))}. Não tem mais validade.</div>`
    : '<div class="card ok"><b>Pedido válido.</b> Emitido por este hospital e não cancelado.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de pedido de exames</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<div class="card"><b>Exames pedidos</b><ol>${d.exames.map((e) => `<li>${esc(e)}</li>`).join('')}</ol></div>
<p class="muted">Confira se o papel traz exatamente estes exames: qualquer acréscimo indica rasura. A indicação clínica e o diagnóstico não aparecem aqui (sigilo médico). Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function relatorio(res: express.Response, rl: NonNullable<Awaited<ReturnType<typeof rlm.localizar>>>) {
  const d = await withTenantTx(rl.tenant_id, (db) => rlm.conferencia(db, rl.medical_report_id, rl.tenant_id), 'verificar.relatorio');
  const linhas: [string, string][] = [
    ['Documento', `Relatório médico ${d.codigo}`], ['Hospital', d.hospital], ['Emitido em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente], ['Atendido em', isoBR(d.atendido_em)], ['Finalidade', d.finalidade],
    ...(d.destinatario ? [['Destinatário', d.destinatario] as [string, string]] : []),
    ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.cancelado_em ? `<div class="card erro"><b>Relatório cancelado</b> em ${esc(dia(d.cancelado_em, d.tz))}. Não tem mais validade.</div>`
    : '<div class="card ok"><b>Relatório válido.</b> Emitido por este hospital e não cancelado.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de relatório médico</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. O texto do relatório e o diagnóstico não aparecem aqui (sigilo médico): para conferir o conteúdo, compare o hash do rodapé impresso. Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function cartaRetorno(res: express.Response, cr: NonNullable<Awaited<ReturnType<typeof encd.localizar>>>) {
  const d = await withTenantTx(cr.tenant_id, (db) => encd.conferencia(db, cr.letter_id, cr.tenant_id), 'verificar.carta');
  const linhas: [string, string][] = [
    ['Documento', `Carta de retorno ${d.codigo}`], ['Hospital', d.hospital], ['Emitida em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente], ['Atendido em', isoBR(d.atendido_em)], ['Para', d.destinatario], ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.cancelado_em ? `<div class="card erro"><b>Carta cancelada</b> em ${esc(dia(d.cancelado_em, d.tz))}. Não tem mais validade.</div>`
    : '<div class="card ok"><b>Carta válida.</b> Emitida por este hospital e não cancelada.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de carta de retorno</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. O texto da carta e o diagnóstico não aparecem aqui (sigilo médico). Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function comprovante(res: express.Response, cp: NonNullable<Awaited<ReturnType<typeof cmp.localizar>>>) {
  const d = await withTenantTx(cp.tenant_id, (db) => cmp.conferencia(db, cp.receipt_id, cp.tenant_id), 'verificar.comprovante');
  const linhas: [string, string][] = [
    ['Documento', `Comprovante de agendamento ${d.codigo}`], ['Hospital', d.hospital], ['Emitido em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente], ['Agendado para', `${dia(d.inicio, d.tz)} às ${hora(d.inicio, d.tz)}`], ['Protocolo', d.protocolo],
  ];
  const SIT: Record<string, string> = {
    valido: '<div class="card ok"><b>Agendamento confirmado no sistema.</b> O comprovante foi emitido por este hospital e o agendamento segue de pé.</div>',
    realizado: '<div class="card ok"><b>Atendimento realizado.</b> O paciente compareceu ao agendamento deste comprovante.</div>',
    nao_compareceu: '<div class="card erro"><b>O paciente não compareceu</b> a este agendamento.</div>',
    cancelado: '<div class="card erro"><b>Agendamento cancelado.</b> O comprovante não tem mais validade.</div>',
    remarcado: '<div class="card erro"><b>Agendamento remarcado.</b> Este comprovante não vale mais: peça o comprovante da nova data.</div>',
  };
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de comprovante de agendamento</h1>${SIT[d.situacao]}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">O procedimento e o profissional não aparecem aqui (sigilo). Para conferir o papel, compare o hash do rodapé. Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function descricaoCirurgica(res: express.Response, ci: NonNullable<Awaited<ReturnType<typeof cirg.localizar>>>) {
  const d = await withTenantTx(ci.tenant_id, (db) => cirg.conferencia(db, ci.surgical_note_id, ci.tenant_id), 'verificar.descricao_cirurgica');
  const linhas: [string, string][] = [['Documento', `Descrição cirúrgica ${d.codigo}`], ['Hospital', d.hospital], ['Emitida em', dia(d.emitida_em, d.tz)], ['Paciente', d.paciente], ['Cirurgia em', dia(d.operado_em, d.tz)], ['Cirurgião', `${d.cirurgiao.nome} · ${d.cirurgiao.conselho}`]];
  const sit = d.cancelada_em ? `<div class="card erro"><b>Descrição cirúrgica cancelada</b> em ${esc(dia(d.cancelada_em, d.tz))}. Não tem mais validade.</div>` : '<div class="card ok"><b>Descrição cirúrgica válida.</b> Emitida por este hospital e não cancelada.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de descrição cirúrgica</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. O procedimento, os implantes e o texto não aparecem aqui (sigilo médico): para conferir o conteúdo, compare o hash do rodapé impresso. Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

async function sumarioAlta(res: express.Response, al: NonNullable<Awaited<ReturnType<typeof alta.localizar>>>) {
  const d = await withTenantTx(al.tenant_id, (db) => alta.conferencia(db, al.discharge_summary_id, al.tenant_id), 'verificar.sumario_alta');
  const linhas: [string, string][] = [
    ['Documento', `Sumário de alta ${d.codigo}`], ['Hospital', d.hospital], ['Emitido em', dia(d.emitido_em, d.tz)],
    ['Paciente', d.paciente],
    ...(d.internado_de ? [['Internação', `${isoBR(d.internado_de)} a ${isoBR(d.alta_em)}`] as [string, string]]
                       : [['Atendido em', isoBR(d.atendido_em)] as [string, string], ['Alta em', isoBR(d.alta_em)] as [string, string]]),
    ['Médico', `${d.medico.nome} · ${d.medico.conselho}`],
  ];
  const sit = d.cancelado_em ? `<div class="card erro"><b>Sumário de alta cancelado</b> em ${esc(dia(d.cancelado_em, d.tz))}. Não tem mais validade.</div>`
    : '<div class="card ok"><b>Sumário de alta válido.</b> Emitido por este hospital e não cancelado.</div>';
  pagina(res, 200, `Conferência ${d.codigo}`, `<h1>Conferência de sumário de alta</h1>${sit}
<div class="card"><table style="width:100%;border-collapse:collapse">${linhas.map(([k, v]) => `<tr><td class="muted" style="padding:6px 8px 6px 0;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table></div>
<p class="muted">Confira se os dados batem com o papel. Os diagnósticos, as medicações e o texto não aparecem aqui (sigilo médico): para conferir o conteúdo, compare o hash do rodapé impresso. Hash do conteúdo: <code style="word-break:break-all">${esc(d.hash)}</code></p>
<p><a href="/verificar">Conferir outro código</a></p>`);
}

verificarRouter.get(['/', ''], (req, res) => {
  const c = typeof req.query.c === 'string' ? req.query.c.trim() : '';
  if (!c) return pagina(res, 200, 'Conferir documento', formulario());
  return conferir(res, c);
});
verificarRouter.get('/:codigo', (req, res) => conferir(res, String(req.params.codigo)));
