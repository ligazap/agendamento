// Croft — rotina do setor (ADR-400 a ADR-409): checklists de abertura e fechamento, livro de ocorrências,
// achados e perdidos, controle de chaves, resumo do dia e contador no menu.
import { noPlano } from './menu.js';
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const $ = (s, r = document) => r.querySelector(s);
const MOMENTO = { abertura: 'Abertura', fechamento: 'Fechamento', outro: 'Rotina' };
const CATEG = { equipamento: 'Equipamento', estrutura: 'Estrutura', seguranca: 'Segurança', atendimento: 'Atendimento', outro: 'Outro' };

let G = null;   // { api, toast, getMe }
const erro = (e) => G.toast(e.message, true);
const admin = () => G.getMe()?.papel === 'admin';

function janela(id, titulo, ico, corpoHtml, rodape = '') {
  let d = document.getElementById(id);
  if (!d) { d = document.createElement('dialog'); d.id = id; d.className = 'sp-janela'; document.body.append(d); }
  d.innerHTML = `<h3>${icone(ico)}${esc(titulo)}</h3><div class="sp-corpo">${corpoHtml}</div>
    <div class="actions">${rodape}<button type="button" data-fechar>Fechar</button></div>`;
  d.querySelector('[data-fechar]').onclick = () => d.close();
  if (!d.open) d.showModal();
  return d;
}

// ------------------------------------------------------------------ resumo e contador (ADR-408, ADR-409)
async function resumo() {
  const r = await G.api('GET', '/routine/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#rtResumo').innerHTML = chip(r.checklists_pendentes, `de ${r.checklists} checklist(s) pendente(s) hoje`, 'aviso') + chip(r.checklists_com_falha, 'com não conformidade hoje', 'aviso')
    + chip(r.ocorrencias_abertas, 'ocorrência(s) aberta(s)', 'aviso') + chip(r.ocorrencias_altas, 'de gravidade alta', 'alerta')
    + chip(r.achados_guardados, 'achado(s) guardado(s)') + chip(r.chaves_fora, 'chave(s) fora') + chip(r.chaves_atrasadas, 'chave(s) atrasada(s)', 'alerta') + chip(r.chaves_extraviadas, 'chave(s) extraviada(s)', 'alerta');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="rotina"]'); if (!nav) return;
  nav.querySelector('.rt-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont rt-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Ocorrências graves abertas, chaves atrasadas e extraviadas"></span>`);
}

// ------------------------------------------------------------------ checklists (ADR-400, ADR-401)
let listaChecklists = [];
async function desenharChecklists() {
  const { checklists } = await G.api('GET', '/routine/checklists'); listaChecklists = checklists;
  $('#rtChecklists').innerHTML = checklists.length ? `<ul class="rt-lista">${checklists.map((c) => `<li class="${c.ativo ? '' : 'muted'}">
      <div><b>${esc(c.nome)}</b> <span class="eq-prio">${MOMENTO[c.momento]}</span><br><small class="muted">${esc(c.setor)} · ${c.itens.length} item(ns)${c.ativo ? '' : ' · desativado'}</small></div>
      <div class="rt-estado">${c.hoje ? `<span class="${c.hoje.falhas ? 'rt-falha' : 'sp-ok'}">${c.hoje.falhas ? `⚠ ${c.hoje.falhas} não conforme(s)` : '✓ feito'} ${quando(c.hoje.em)}</span>` : '<span class="muted small">pendente hoje</span>'}
        ${c.ativo ? `<button type="button" class="sm primary" data-exec="${c.id}">${c.hoje ? 'Refazer' : 'Executar'}</button>` : ''}
        <button type="button" class="sm" data-hist-ck="${c.id}">Histórico</button>
        ${admin() ? `<button type="button" class="sm" data-ck-ativo="${c.id}" data-v="${c.ativo ? 'nao' : 'sim'}">${c.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}</div></li>`).join('')}</ul>`
    : `<p class="muted estado-vazio">Nenhum checklist cadastrado${admin() ? '; crie o primeiro acima' : ' (o administrador cadastra)'}.</p>`;
}
function executar(id) {
  const c = listaChecklists.find((x) => x.id === id); if (!c) return;
  const d = janela('rtExec', `${MOMENTO[c.momento]}: ${c.nome}`, 'documento', `<p class="muted small">${esc(c.setor)}. Marque cada item; o que não estiver conforme precisa de observação.</p>
    <ol class="rt-itens">${c.itens.map((t, i) => `<li><span>${esc(t)}</span>
      <span class="rt-sn" role="group" aria-label="${esc(t)}"><button type="button" data-i="${i}" data-ok="sim" aria-pressed="true">Conforme</button><button type="button" data-i="${i}" data-ok="nao" aria-pressed="false">Não conforme</button></span>
      <input type="text" data-obs="${i}" placeholder="O que está errado?" maxlength="300" hidden></li>`).join('')}</ol>`,
    '<button type="button" class="primary" data-salvar>Registrar</button>');
  d.querySelectorAll('.rt-sn button').forEach((b) => b.onclick = () => {
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const obs = d.querySelector(`[data-obs="${b.dataset.i}"]`); obs.hidden = b.dataset.ok === 'sim'; if (!obs.hidden) obs.focus();
  });
  d.querySelector('[data-salvar]').onclick = async () => {
    const resultados = c.itens.map((_, i) => {
      const ok = d.querySelector(`.rt-sn [data-i="${i}"][aria-pressed="true"]`).dataset.ok === 'sim';
      const obs = d.querySelector(`[data-obs="${i}"]`).value.trim();
      return ok ? { ok } : { ok, obs };
    });
    const falta = resultados.findIndex((r) => !r.ok && r.obs.length < 3);
    if (falta >= 0) { const campo = d.querySelector(`[data-obs="${falta}"]`); campo.focus(); return G.toast(`Descreva o problema do item "${c.itens[falta]}".`, true); }
    try { const r = await G.api('POST', `/routine/checklists/${id}/run`, { resultados }); d.close();
      G.toast(r.falhas ? `Checklist registrado com ${r.falhas} não conformidade(s).` : 'Checklist registrado: tudo conforme.'); await Promise.all([desenharChecklists(), resumo()]); }
    catch (e) { erro(e); }
  };
}
async function historicoChecklist(id) {
  const { execucoes } = await G.api('GET', `/routine/checklists/${id}/runs`);
  janela('rtHist', 'Histórico do checklist (30 dias)', 'historico', execucoes.length ? `<ul class="sp-lista">${execucoes.map((x) => `<li><span class="sp-quando">${quando(x.em)}</span>
    <div>${esc(x.por)} · ${x.falhas ? `<b class="rt-falha">${x.falhas} não conforme(s)</b>` : '<span class="sp-ok">tudo conforme</span>'}
    ${x.resultados.filter((r) => !r.ok).map((r) => `<br><small>✗ ${esc(r.item)}: ${esc(r.obs)}</small>`).join('')}</div></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Sem execuções.</p>');
}

// ------------------------------------------------------------------ ocorrências (ADR-402, ADR-403)
async function desenharOcorrencias() {
  const sit = $('#rtOcSit').value;
  const { ocorrencias } = await G.api('GET', `/routine/occurrences?situacao=${sit}`);
  $('#rtOcorrencias').innerHTML = ocorrencias.length ? ocorrencias.map((o) => `<article class="eq-com rt-oc grav-${o.gravidade}${o.encerramento ? ' lido' : ''}">
      <header><span class="eq-prio">${esc(o.gravidade)}</span><b>${CATEG[o.categoria]} · ${esc(o.setor)}</b><small class="muted">${esc(o.por)} · ${quando(o.em)}</small></header>
      <p>${esc(o.descricao)}</p>
      <div class="eq-acoes">${o.encerramento ? `<span class="sp-ok">✓ encerrada por ${esc(o.encerramento.por)}: ${esc(o.encerramento.providencia)}</span>`
        : admin() ? `<button type="button" class="sm" data-encerrar="${o.id}">Encerrar com providência</button>` : '<span class="muted small">Aguardando a administração</span>'}</div>
    </article>`).join('') : '<p class="muted estado-vazio">Nenhuma ocorrência.</p>';
}

// ------------------------------------------------------------------ achados e perdidos (ADR-404, ADR-405)
async function desenharAchados() {
  const { achados } = await G.api('GET', `/routine/lost-found?situacao=${$('#rtAchSit').value}`);
  $('#rtAchados').innerHTML = achados.length ? `<table><thead><tr><th>Encontrado</th><th>Item</th><th>Local</th><th>Situação</th><th></th></tr></thead><tbody>
    ${achados.map((a) => `<tr><td>${quando(a.em)}${a.antigo && a.situacao === 'guardado' ? ' <span class="rt-falha small">+90 dias</span>' : ''}</td><td>${esc(a.descricao)}</td><td>${esc(a.local)}</td>
      <td>${a.situacao === 'guardado' ? 'guardado' : a.situacao === 'devolvido' ? `devolvido a ${esc(a.entregue_a)}` : `descartado: ${esc(a.nota)}`}</td>
      <td>${a.situacao === 'guardado' ? `<button type="button" class="sm" data-entregar="${a.id}">Entregar</button>${admin() ? `<button type="button" class="sm" data-descartar="${a.id}">Descartar</button>` : ''}` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nada guardado.</p>';
}

// ------------------------------------------------------------------ chaves (ADR-406, ADR-407)
async function desenharChaves() {
  const { chaves, horas_limite } = await G.api('GET', '/routine/keys');
  $('#rtChaves').innerHTML = chaves.length ? `<ul class="rt-lista">${chaves.map((k) => `<li class="${k.retirada?.atrasada || k.situacao === 'extraviada' ? 'rt-atrasada' : ''}">
      <div><b>${esc(k.chave)}</b>${k.restrita ? ' <span class="badge" title="Só quem está na lista retira">restrita</span>' : ''}<br><small class="muted">${esc(k.setor)}${k.restrita
        ? ` · pode retirar: ${k.autorizados.length ? k.autorizados.map(esc).join(', ') : 'ninguém ainda'}` : ''}</small></div>
      <div class="rt-estado">${k.situacao === 'extraviada' ? `<span class="rt-falha">extraviada: ${esc(k.obs)}</span>${admin() ? `<button type="button" class="sm primary" data-repor="${k.id}" data-restrita="${k.restrita ? 1 : ''}">Repor</button>` : ''}`
        : k.retirada ? `<span>${k.retirada.atrasada ? '⚠ passou do prazo · ' : ''}com <b>${esc(k.retirada.com)}</b> desde ${quando(k.retirada.desde)} · até ${quando(k.retirada.ate)}</span>
        <button type="button" class="sm primary" data-devolver="${k.id}">Devolução</button><button type="button" class="sm" data-extravio="${k.id}">Extravio</button>`
        : `<span class="sp-ok">disponível</span><button type="button" class="sm" data-retirar="${k.id}" data-restrita="${k.restrita ? 1 : ''}">Retirada</button>`}
        ${k.restrita && admin() ? `<button type="button" class="sm" data-autorizar="${k.id}">Lista</button>` : ''}
        <button type="button" class="sm" data-hist-ch="${k.id}">Histórico</button></div></li>`).join('')}</ul>
      <p class="muted small">Prazo padrão: ${horas_limite} h (até 24 h na retirada).</p>`
    : `<p class="muted estado-vazio">Nenhuma chave cadastrada${admin() ? '' : ' (o administrador cadastra)'}.</p>`;
}
async function retirar(id, restrita) {
  const com = prompt('Com quem fica a chave (nome completo)?'); if (!com) return false;
  const doc = prompt(restrita ? 'Chave restrita: confira o documento e digite os 4 últimos caracteres:' : 'Os 4 últimos caracteres do documento (opcional):') || '';
  const h = prompt('Devolver em quantas horas (1 a 24)?', '12'); if (h === null) return false;
  await G.api('POST', `/routine/keys/${id}/take`, { com, doc_final: doc.trim() || undefined, horas: Number(h) || 12 });
  return true;
}
async function historicoChave(id) {
  const { historico } = await G.api('GET', `/routine/keys/${id}/history`);
  janela('rtHistCh', 'Histórico da chave', 'chave', historico.length ? `<ul class="sp-lista">${historico.map((h) => `<li><span class="sp-quando">${quando(h.retirada)}</span>
    <div><b>${esc(h.com)}</b> <small class="muted">(registrou: ${esc(h.retirada_por)})</small><br>${h.extraviada ? `<span class="rt-falha">extraviada</span>: ${esc(h.obs)}` : h.devolucao ? `devolvida ${quando(h.devolucao)}${h.atrasada ? ' <span class="rt-falha">com atraso</span>' : ''} <small class="muted">(${esc(h.devolucao_por)})</small>` : '<b>ainda fora</b>'}</div></li>`).join('')}</ul>`
    : '<p class="muted estado-vazio">Sem retiradas.</p>');
}

const atualizar = () => Promise.all([resumo(), desenharChecklists(), desenharOcorrencias(), desenharAchados(), desenharChaves()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); await atualizar(); } catch (e) { erro(e); } });

/** Carrega a aba "Rotina do setor" (data-tab="rotina"). */
export async function carregarRotina() {
  if (!G) return;
  const sec = $('#tab-rotina');
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    enviar('#rtCkForm', (f) => G.api('POST', '/routine/checklists', { setor: f.setor.value, nome: f.nome.value, momento: f.momento.value,
      itens: f.itens.value.split('\n').map((x) => x.trim()).filter(Boolean) }).then(() => G.toast('Checklist criado.')));
    enviar('#rtOcForm', (f) => G.api('POST', '/routine/occurrences', { setor: f.setor.value, categoria: f.categoria.value, gravidade: f.gravidade.value, descricao: f.descricao.value })
      .then(() => G.toast('Ocorrência registrada.')));
    enviar('#rtAchForm', (f) => G.api('POST', '/routine/lost-found', { descricao: f.descricao.value, local: f.local.value }).then(() => G.toast('Item guardado.')));
    enviar('#rtChForm', (f) => G.api('POST', '/routine/keys', { chave: f.chave.value, setor: f.setor.value, restrita: f.restrita.checked }).then(() => G.toast('Chave cadastrada.')));
    $('#rtOcSit').onchange = () => desenharOcorrencias().catch(erro);
    $('#rtAchSit').onchange = () => desenharAchados().catch(erro);
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.exec) executar(d.exec);
        else if (d.histCk) await historicoChecklist(d.histCk);
        else if (d.histCh) await historicoChave(d.histCh);
        else if (d.ckAtivo) { await G.api('PATCH', `/routine/checklists/${d.ckAtivo}`, { ativo: d.v === 'sim' }); await atualizar(); }
        else if (d.encerrar) { const p = prompt('Providência tomada (obrigatória):'); if (!p) return; await G.api('POST', `/routine/occurrences/${d.encerrar}/close`, { providencia: p }); await atualizar(); }
        else if (d.entregar) { const q = prompt('Entregue a (nome de quem retirou):'); if (!q) return; await G.api('POST', `/routine/lost-found/${d.entregar}/hand-over`, { entregue_a: q }); await atualizar(); }
        else if (d.descartar) { const m = prompt('Motivo do descarte (ex.: doado após 90 dias):'); if (!m) return; await G.api('POST', `/routine/lost-found/${d.descartar}/discard`, { motivo: m }); await atualizar(); }
        else if (d.retirar) { if (await retirar(d.retirar, !!d.restrita)) await atualizar(); }
        else if (d.extravio) { const o = prompt('Como a chave foi perdida (obrigatório)?'); if (!o) return; await G.api('POST', `/routine/keys/${d.extravio}/return`, { extraviada: true, obs: o }); G.toast('Extravio registrado: a chave saiu de uso.'); await atualizar(); }
        else if (d.repor) {
          const o = prompt('O que foi feito (cópia nova, fechadura trocada…)?'); if (!o) return;
          const f = d.restrita ? confirm('A fechadura foi trocada? (obrigatório para chave restrita)') : confirm('A fechadura foi trocada?');
          await G.api('POST', `/routine/keys/${d.repor}/replace`, { obs: o, fechadura_trocada: f }); G.toast('Chave reposta.'); await atualizar();
        }
        else if (d.autorizar) {
          const p = prompt('Nome de quem pode retirar (comece com - para tirar da lista):'); if (!p) return;
          const remover = p.trim().startsWith('-');
          await G.api('POST', `/routine/keys/${d.autorizar}/holders`, { acao: remover ? 'remover' : 'incluir', pessoa: p.trim().replace(/^-\s*/, '') }); await atualizar();
        }
        else if (d.devolver) { await G.api('POST', `/routine/keys/${d.devolver}/return`, {}); G.toast('Devolução registrada.'); await atualizar(); }
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarRotina({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('rotina') && api('GET', '/routine/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 300_000);
  return [{ id: 'rotina', titulo: 'Rotina do setor', sub: 'Checklists, ocorrências, achados e chaves', icone: 'documento',
    rodar: () => document.querySelector('#tabs button[data-tab="rotina"]')?.click() }];
}
