// Croft — padrão das telas (ADR-349): cabeçalho com área, título e descrição; favoritos e recentes no menu;
// painel "Meu dia" (rota própria #/meu-dia, ADR-480); tema claro/escuro. Não muda o comportamento das telas: só organiza o que já existe.
// Rotas (ADR-480): #/<tela>, #/meu-dia, #/modulo/<id>; tela fora do plano mostra "Módulo não contratado". Caminho e Relacionados
// saem de navegacao.js.
import { icone } from './icones.js';
import { MODULO, RELACOES, PLANOS, MODULOS, nomePlano, planosQueIncluem, contratado } from './navegacao.js';
import {
  botao, rotulo, canonica, tabVisivel, ir, marcarAtivo, moduloAtual, planoMinimo, plano, papel, itemDaTab,
  moduloContratado,
} from './menu.js';
import { paginaModulo } from './hub.js';

const LS_FAV = 'lsFavoritas', LS_REC = 'lsRecentes', LS_TEMA = 'lsTema';
const MAX_REC = 6;
const ler = (k) => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* modo privado: segue sem guardar */ } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Telas da navegação que não ganham o cabeçalho padrão (têm o seu próprio). */
const ALIAS = { agenda: 'novo' };
const SEM_CABECALHO = new Set(['inicio', 'meudia', 'modulo', 'naocontratado', 'historicoag', 'fichapac']);
/** Rotas antigas que levam ao Início (ADR-501): a tela "Croft" e o Meu dia agora são uma tela só. */
const PARA_O_INICIO = { 'liga-system': '', ligasystem: '', hub: '', home: '' };
const ROTA_TAB = { 'meu-dia': 'meudia' };   // o Meu dia tem página própria (ADR-523)

/** Caminho da tela: Croft › Seção › Módulo (link para a página dele) › tela-mãe › tela. */
function trilha(tab) {
  const e = canonica(tab);
  if (!e) return '<nav class="tela-trilha" aria-label="Você está em"><ol><li><a href="#/inicio">Início</a></li></ol></nav>';
  const partes = [`<li><a href="#/inicio">Início</a></li>`, `<li>${esc(e.secao.nome)}</li>`];
  if (e.secao.id !== 'atendimento' || e.modulo.id !== 'atendimento') partes.push(`<li><a href="#/modulo/${esc(e.modulo.id)}">${esc(e.modulo.nome)}</a></li>`);
  if (e.mae) partes.push(`<li>${esc(e.mae.nome)}</li>`);
  partes.push(`<li aria-current="page">${esc(e.principal ? e.nome : rotulo(tab))}</li>`);
  return `<nav class="tela-trilha" aria-label="Você está em"><ol>${partes.join('')}</ol></nav>`;
}

// ------------------------------------------------------------------ tema claro/escuro
export function aplicarTema(tema) {
  const escolhido = tema ?? localStorage.getItem(LS_TEMA) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro');
  document.documentElement.dataset.tema = escolhido;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', escolhido === 'escuro' ? 'dark' : 'light');
  const b = document.getElementById('temaBtn');
  if (b) {
    b.innerHTML = `${icone(escolhido === 'escuro' ? 'sol' : 'lua')}${escolhido === 'escuro' ? 'Tema claro' : 'Tema escuro'}`;
    b.removeAttribute('aria-pressed');   // o texto já diz o tema para o qual muda; item de menu não aceita aria-pressed
  }
  return escolhido;
}

function botaoTema(header) {
  const acoes = header.querySelector('.user-acoes');
  if (!acoes || document.getElementById('temaBtn')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'temaBtn'; b.className = 'link';
  acoes.prepend(b);
  b.addEventListener('click', () => {
    const novo = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
    try { localStorage.setItem(LS_TEMA, novo); } catch { /* sem guardar */ }
    aplicarTema(novo);
  });
  aplicarTema();
}

// ------------------------------------------------------------------ cabeçalho padrão de cada tela
function cabecalho(sec, botao) {
  if (sec.querySelector(':scope > .tela-cab')) return;
  const tab = botao.dataset.tab;
  const h2 = sec.querySelector(':scope > h2:first-child');
  const titulo = h2?.textContent.trim() || botao.textContent.trim();
  // a primeira explicação da tela (p.muted.small logo no topo) vira a descrição do cabeçalho
  const desc = [...sec.children].slice(0, 3).find((el) => el.matches('p.muted.small, p.small.muted'));
  const cab = document.createElement('header');
  cab.className = 'tela-cab';
  cab.innerHTML = `<div class="tela-cab-txt">${trilha(tab)}
    <h1 class="tela-titulo">${esc(titulo)}</h1></div>
    <div class="tela-acoes"><button type="button" class="tela-link" data-link="${esc(tab)}" title="Copiar o endereço desta tela">${icone('link')}<span>Copiar link</span></button>
    <button type="button" class="tela-imprimir" title="Imprimir esta tela com o cabeçalho do hospital">${icone('impressora')}<span>Imprimir</span></button>
    <button type="button" class="tela-fav" data-fav="${esc(tab)}" aria-pressed="false" title="Favoritar esta tela">${icone('estrela')}<span>Favoritar</span></button></div>`;
  if (desc) { desc.classList.add('tela-desc'); cab.querySelector('.tela-cab-txt').append(desc); }
  if (h2) h2.remove();
  sec.prepend(cab);
  sec.classList.add('tela-padrao');
}

/** Painel de atalhos à direita (ADR-524), no lugar da linha de "Relacionados": as telas da mesma área e as que costumam ser usadas
 *  junto, com o ícone do módulo e as pendências do dia (do Meu dia). Recolhe numa faixa estreita; abaixo de 1100 px vai para o topo. */
const LS_ATALHOS = 'lsAtalhosRecolhidos';
let pendPorTab = new Map();
function gruposAtalhos(tab) {
  const e = canonica(tab);
  const mesma = (t) => t === tab || (ALIAS[t] ?? t) === (ALIAS[tab] ?? tab);
  const vistos = new Set();
  const lista = (ts) => ts.filter((t) => t && !mesma(t) && !vistos.has(t) && tabVisivel(t) && vistos.add(t));
  const area = lista(e?.mae ? [e.mae.tab, ...e.mae.filhas] : (e?.tela?.filhas ?? []));
  const junto = lista(RELACOES.filter((g) => g.includes(tab)).flat());
  return [{ tit: e?.mae?.nome ?? e?.tela?.nome ?? 'Nesta área', itens: area.slice(0, 12) }, { tit: 'Usadas junto', itens: junto.slice(0, 8) }]
    .filter((g) => g.itens.length);
}
function blocoRelacionados(sec, tab) {
  sec.querySelector(':scope > .tela-rel')?.remove();
  sec.classList.remove('com-atalhos');
  const grupos = gruposAtalhos(tab);
  const cfg = (tab === 'agenda' || tab === 'novo') && papel() === 'admin';   // a Agenda abre na tela do Novo agendamento (ADR-513)
  if (!grupos.length && !cfg) return;
  const nome = (t) => { const c = canonica(t); return c?.principal ? c.nome : rotulo(t); };
  const ico = (t) => icone(canonica(t)?.modulo?.icone ?? 'seta');
  const item = (t) => { const n = pendPorTab.get(t);
    return `<li><button type="button" class="tela-rel-item" data-rel="${esc(t)}" title="${esc(nome(t))}" aria-label="${esc(nome(t))}${n ? ` ${n.total > 99 ? '99+' : n.total} pendente(s)` : ''}">${ico(t)}<span class="ta-nome">${esc(nome(t))}</span>${
      n ? ` <span class="ta-cont tom-${esc(n.tom)}" aria-label="${n.total} pendente(s)">${n.total > 99 ? '99+' : n.total}</span>` : ''}</button></li>`; };
  // sem escolha guardada, em notebook e celular o painel já começa recolhido (a tela vem primeiro); na agenda, a grade precisa de mais largura
  let recolhido = innerWidth < (tab === 'novo' || tab === 'agenda' ? 1700 : 1400); try { recolhido = (localStorage.getItem(LS_ATALHOS) ?? (recolhido ? '1' : '0')) === '1'; } catch { /* sem localStorage */ }
  const div = document.createElement('aside');
  div.className = `tela-rel tela-atalhos${recolhido ? ' recolhido' : ''}`;
  div.setAttribute('aria-label', 'Atalhos: telas relacionadas');
  div.innerHTML = `<div class="ta-cab"><span class="tela-rel-tit">Atalhos</span>
      <button type="button" class="ta-recolher" aria-expanded="${!recolhido}" title="${recolhido ? 'Mostrar os atalhos' : 'Recolher os atalhos'}">${recolhido ? '‹' : '›'}<span class="sr-only">${recolhido ? 'Mostrar os atalhos' : 'Recolher os atalhos'}</span></button></div>
    <div class="ta-corpo">${grupos.map((g) => `<div class="ta-grupo"><span class="ta-gtit">${esc(g.tit)}</span><ul>${g.itens.map(item).join('')}</ul></div>`).join('')}
    ${cfg ? `<a class="tela-rel-item tela-rel-cfg" href="#/modulo/cfg_agenda" title="Configurar agenda" aria-label="Configurar agenda">${icone('ajustes')}<span class="ta-nome">Configurar agenda</span></a>` : ''}</div>`;
  div.querySelectorAll('[data-rel]').forEach((b) => b.addEventListener('click', () => abrirGaveta(b.dataset.rel, nome(b.dataset.rel), b)));
  div.querySelector('.ta-recolher').addEventListener('click', () => {
    const r = !div.classList.contains('recolhido');
    try { localStorage.setItem(LS_ATALHOS, r ? '1' : '0'); } catch { /* idem */ }
    blocoRelacionados(sec, tab);
    sec.querySelector('.ta-recolher')?.focus();
  });
  sec.querySelector(':scope > .tela-cab')?.after(div);
  sec.classList.add('com-atalhos');
}

// ------------------------------------------------------------------ painel lateral (ADR-514)
// O Relacionado abre numa gaveta à direita, por cima da tela atual, que continua lá e preenchida. A seção da outra tela
// é levada para a gaveta e devolvida ao lugar ao fechar (ou ao trocar de tela pelo menu).
let carregarTela = () => {};
let gaveta = null;   // { sec, marca, tab, foco }
function montarGaveta() {
  let el = document.getElementById('gaveta');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'gaveta'; el.className = 'gaveta'; el.hidden = true;
  el.innerHTML = `<div class="gaveta-fundo" data-gaveta-fechar></div>
    <aside class="gaveta-painel" role="dialog" aria-modal="false" aria-labelledby="gavetaTit">
      <header class="gaveta-cab"><span class="gaveta-sobre">Relacionado</span><h2 id="gavetaTit"></h2>
        <button type="button" class="sm" data-gaveta-cheia>Abrir em tela cheia</button>
        <button type="button" class="gaveta-x" data-gaveta-fechar aria-label="Fechar e voltar">✕</button></header>
      <div class="gaveta-corpo"></div></aside>`;
  document.body.append(el);
  el.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-gaveta-fechar]')) fecharGaveta();
    else if (ev.target.closest('[data-gaveta-cheia]')) { const t = gaveta?.tab; fecharGaveta(false); if (t) ir({ tab: t }); }
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && gaveta && !document.querySelector('dialog[open]')) fecharGaveta(); });
  return el;
}
/** Fecha o painel lateral: a tela volta ao lugar (escondida) e o foco volta ao Relacionado que o abriu. */
export function fecharGaveta(focar = true) {
  if (!gaveta) return;
  const { sec, marca, foco } = gaveta;
  gaveta = null;
  sec.hidden = true; sec.classList.remove('na-gaveta');
  marca.replaceWith(sec);
  document.getElementById('gaveta').hidden = true;
  document.body.classList.remove('com-gaveta');
  if (focar) foco?.focus?.();
}
function abrirGaveta(tab, nome, origem) {
  const sec = document.getElementById(`tab-${tab}`);
  if (!sec || SEM_CABECALHO.has(tab) || ALIAS[tab]) { ir({ tab }); return; }
  fecharGaveta(false);
  const el = montarGaveta();
  const marca = document.createComment(`gaveta:${tab}`);
  sec.replaceWith(marca);
  gaveta = { sec, marca, tab, foco: origem };
  el.querySelector('#gavetaTit').textContent = nome;
  const corpo = el.querySelector('.gaveta-corpo');
  corpo.append(sec); corpo.scrollTop = 0;
  sec.hidden = false; sec.classList.add('na-gaveta');
  el.hidden = false; document.body.classList.add('com-gaveta');
  try { carregarTela(tab); } catch (e) { console.error(e); }
  el.querySelector('.gaveta-x').focus();
}

// ------------------------------------------------------------------ favoritos (as últimas telas e os favoritos aparecem na busca do menu, ADR-501)
function atalhos() {
  const favs = ler(LS_FAV).filter(tabVisivel);
  document.querySelectorAll('.tela-fav').forEach((b) => {
    const sim = favs.includes(b.dataset.fav);
    b.setAttribute('aria-pressed', String(sim));
    b.title = sim ? 'Tirar dos favoritos' : 'Favoritar esta tela';
    b.querySelector('span').textContent = sim ? 'Favorita' : 'Favoritar';
  });
}

// ------------------------------------------------------------------ Meu dia
function meuDia(d, alvo, irPara) {
  if (!alvo) return;
  // só os cartões das telas que o plano e o perfil liberam (ADR-480)
  const indicadores = (d?.indicadores ?? []).filter((i) => tabVisivel(i.aba));
  d = { ...d, indicadores, alertas: indicadores.filter((i) => i.tom === 'alerta' && i.total > 0).length };
  const vazio = document.getElementById('mdVazio');
  if (vazio) vazio.hidden = indicadores.length > 0;
  if (!indicadores.length) { alvo.hidden = true; return; }
  alvo.hidden = false;
  const resumo = d.alertas ? `<span class="md-sinal alerta">${icone('alerta')}${d.alertas} ponto(s) pedem atenção agora</span>`
    : `<span class="md-sinal ok">${icone('pulso')}Tudo em dia</span>`;
  alvo.innerHTML = `<div class="md-topo"><div><span class="md-data">${esc(d.data)}</span>
      <h1>${esc(d.saudacao)}, ${esc(String(d.nome).split(' (')[0])}</h1><p>${esc(d.hospital)} · Meu dia · <button type="button" class="md-painel" data-painel title="Tela cheia para a TV do posto, só contagens">${icone('tv')}Modo painel</button> · <span class="md-ao-vivo"><i></i>ao vivo, atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></p></div>${resumo}</div>
    <div class="md-cartoes">${d.indicadores.map((i) => `<button type="button" class="md-cartao tom-${esc(i.tom)}" data-ir="${esc(i.aba)}">
      <span class="md-ico">${icone(i.icone)}</span><span class="md-txt"><span class="md-tit">${esc(i.titulo)}</span>
      <b class="md-num">${Number(i.total)}</b><span class="md-desc">${esc(i.descricao)}</span></span></button>`).join('')}</div>${tabVisivel('agenda') ? semana(d.semana) : ''}`;
  alvo.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => irPara({ tab: b.dataset.ir })));
}

// Faixa do Início (ADR-523): saudação e só os indicadores que pedem atenção, cada um leva à sua tela; o resto fica no Meu dia
function faixaInicio(d, alvo, irPara) {
  if (!alvo || !d) return;
  const pend = (d.indicadores ?? []).filter((i) => tabVisivel(i.aba) && i.tom !== 'ok' && Number(i.total) > 0)
    .sort((a, b) => (a.tom === 'alerta' ? -1 : 0) - (b.tom === 'alerta' ? -1 : 0));
  alvo.hidden = false;
  alvo.innerHTML = `<div class="if-txt"><span class="md-data">${esc(d.data)}</span><h1>${esc(d.saudacao)}, ${esc(String(d.nome).split(' (')[0])}</h1></div>
    <div class="if-alertas" role="list" aria-label="Pontos do dia">${pend.length ? pend.map((i) => `<button type="button" role="listitem" class="if-chip tom-${esc(i.tom)}" data-ir="${esc(i.aba)}" title="${esc(i.descricao)}">
      ${icone(i.icone)}<b>${Number(i.total)}</b>${esc(i.titulo)}</button>`).join('') : `<span class="md-sinal ok" role="listitem">${icone('pulso')}Tudo em dia</span>`}</div>
    <a class="if-meudia" href="#/meu-dia">Meu dia <span aria-hidden="true">›</span></a>`;
  alvo.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => irPara({ tab: b.dataset.ir })));
}

// carga da semana (ADR-363): barras de hoje até daqui a 6 dias; o maior dia em destaque
function semana(sem) {
  if (!sem?.length) return '';
  const max = Math.max(1, ...sem.map((x) => x.total));
  const total = sem.reduce((a, x) => a + x.total, 0);
  return `<section class="md-semana" aria-label="Carga da agenda nos próximos 7 dias"><div class="md-semana-cab"><b>Carga da agenda · 7 dias</b>
    <span>${total} atendimento(s) · pico ${max} em um dia</span></div><div class="md-barras">${sem.map((x, i) => `<div class="md-barra${x.total === max && total ? ' pico' : ''}${i === 0 ? ' hoje' : ''}"
      title="${esc(x.dia)} ${esc(x.data.split('-').reverse().slice(0, 2).join('/'))}: ${x.total} atendimento(s)"><span class="md-barra-n">${x.total}</span>
      <i style="height:${Math.round((x.total / max) * 100)}%"></i><small>${i === 0 ? 'hoje' : esc(x.dia)}</small></div>`).join('')}</div></section>`;
}

// ------------------------------------------------------------------ alertas ao vivo (ADR-352)
const TITULO = document.title;
function contadores(nav, d) {
  nav.querySelectorAll('.nav-cont:not(.eq-cont)').forEach((x) => x.remove());   // o do mural é do equipe.js (ADR-398)
  const pend = (d?.indicadores ?? []).filter((i) => i.tom !== 'ok' && i.total > 0);
  // um indicador só por item, à direita (ADR-501): somados quando dois cartões levam à mesma tela; alerta prevalece
  const porItem = new Map();
  for (const i of pend) {
    const b = itemDaTab(i.aba);
    if (!b || !tabVisivel(i.aba)) continue;
    const x = porItem.get(b) ?? { total: 0, tom: i.tom, desc: [] };
    x.total += Number(i.total); if (i.tom === 'alerta') x.tom = 'alerta'; x.desc.push(i.descricao);
    porItem.set(b, x);
  }
  for (const [b, i] of porItem) {
    b.querySelectorAll('.nav-cont.espelho').forEach((x) => x.remove());
    b.insertAdjacentHTML('beforeend', `<span class="nav-cont tom-${esc(i.tom)}" title="${esc(i.desc.join(' · '))}" data-n="${i.total > 99 ? '99+' : i.total}"></span>`);
    const sum = b.closest('details')?.querySelector('summary');
    if (sum && !sum.querySelector('.nav-cont')) sum.insertAdjacentHTML('beforeend', `<span class="nav-cont tom-${esc(i.tom)} ponto" aria-hidden="true"></span>`);
  }
  const alertas = pend.filter((i) => i.tom === 'alerta' && tabVisivel(i.aba)).length;
  document.title = alertas ? `(${alertas}) ${TITULO}` : TITULO;
}

// ------------------------------------------------------------------ impressão com cabeçalho do hospital (ADR-358)
function prepararImpressao(getInfo) {
  addEventListener('beforeprint', () => {
    let c = document.getElementById('impCab');
    if (!c) { c = document.createElement('div'); c.id = 'impCab'; c.className = 'imp-cab'; document.querySelector('main')?.prepend(c); }
    const { hospital, usuario } = getInfo();
    const sec = document.querySelector('main > .tab:not([hidden])');
    c.innerHTML = `<b>${esc(hospital ?? 'Croft')}</b><span>${esc(sec?.querySelector('.tela-titulo')?.textContent ?? 'Croft')}</span>
      <small>Impresso por ${esc(usuario ?? '—')} em ${new Date().toLocaleString('pt-BR')} · documento interno, contém dados protegidos pela LGPD</small>`;
  });
}

// ------------------------------------------------------------------ Módulo não contratado e Licenças (ADR-480)
function naoContratado(alvo, { tab, modulo }) {
  const m = modulo ? MODULO[modulo] : canonica(tab)?.modulo;
  const minimo = modulo ? m?.plano : planoMinimo(tab);
  const nome = modulo ? m?.nome : (canonica(tab)?.principal ? canonica(tab).nome : rotulo(tab));
  const { nome: atual } = plano();
  alvo.innerHTML = `<div class="nc-caixa" role="status">
    <span class="nc-ico">${icone('cadeado')}</span>
    <h1>Módulo não contratado</h1>
    <p><b>${esc(nome ?? 'Esta tela')}</b>${m && !modulo ? ` faz parte do módulo <b>${esc(m.nome)}</b> e` : ''} está disponível no plano <b>${esc(nomePlano(minimo))}</b>${planosQueIncluem(minimo).length > 1 ? ` (e nos planos ${esc(planosQueIncluem(minimo).slice(1).join(', '))})` : ''}.</p>
    <p class="muted">O plano atual do hospital é ${esc(atual)}. Para contratar, fale com o administrador do hospital.</p>
    <a class="nc-voltar" href="#/inicio">${icone('casa')}Voltar ao início</a></div>`;
}

function telaLicencas(alvo) {
  if (!alvo) return;
  const { plano: p, fonte, nome } = plano();
  const linhas = MODULOS.filter((m) => m.roda).map((m) => {
    const ok = moduloContratado(m);
    const telasFora = m.telas.filter((t) => !contratado(t.plano ?? m.plano, p));
    return `<tr><td><b>${esc(m.nome)}</b>${ok && telasFora.length ? `<div class="sub">fora do plano: ${esc(telasFora.map((t) => t.nome).join(', '))}</div>` : ''}</td>
      <td>${ok ? '<span class="badge ok">ativo</span>' : '<span class="badge">não contratado</span>'}</td>
      <td>${esc(planosQueIncluem(m.plano).join(', '))}</td></tr>`;
  }).join('');
  alvo.innerHTML = `<div class="lc-plano"><span>Plano contratado</span><b>${esc(nome)}</b>
      <small>${fonte === 'cadastro' ? 'Lido do cadastro do hospital.' : 'Padrão do sistema: o cadastro do hospital ainda não informa o plano.'}</small></div>
    <p class="muted small">Planos, do menor para o maior (cada um inclui o anterior): ${PLANOS.map((x) => `<b${x.id === p ? ' class="lc-atual"' : ''}>${esc(x.nome)}</b>`).join(' › ')}.</p>
    <table><thead><tr><th>Módulo</th><th>Situação</th><th>Planos que incluem</th></tr></thead><tbody>${linhas}</tbody></table>`;
}

/** Agenda: a barra de filtros fica fixa ao rolar; mede o que há acima da linha de filtros (paciente e resultados) para essa parte sair da tela. */
function filtrosFixos() {
  const form = document.getElementById('searchForm');
  const linha = form?.querySelector('.aa-linha:not(.aa-linha-pac)');
  if (!linha || !('ResizeObserver' in window)) return;
  const medir = () => { if (form.offsetParent !== null) form.style.setProperty('--aa-acima', `${Math.max(0, linha.offsetTop - 2)}px`); };
  const ro = new ResizeObserver(medir);
  ro.observe(form);
  form.querySelectorAll('.aa-linha-pac, .aa-pacres, .aa-pacsel').forEach((x) => ro.observe(x));
  let pend = false;
  addEventListener('scroll', () => {
    if (pend || form.offsetParent === null) return;
    pend = true;
    requestAnimationFrame(() => { pend = false; form.classList.toggle('is-preso', getComputedStyle(form).position === 'sticky' && linha.getBoundingClientRect().top < 70 && scrollY > 40); });
  }, { passive: true });
}

/** Liga tudo depois do login. `api` é o helper de app.js; `irPara(ir)` abre uma tela. */
export function iniciarTelas({ api, irPara, carregar, getInfo = () => ({}) }) {
  if (carregar) carregarTela = carregar;
  const nav = document.getElementById('tabs');
  const header = document.querySelector('.topbar');
  botaoTema(header);
  prepararImpressao(getInfo);
  filtrosFixos();
  let ultimo = null;
  let bloqueada = null;   // { tab } ou { modulo } da página "Módulo não contratado"
  const ativo = () => nav.querySelector('.nav-reais button.active')?.dataset.tab;
  const atualizar = async () => {
    try { ultimo = await api('GET', '/meu-dia'); } catch { return; }
    contadores(nav, ultimo);
    pendPorTab = new Map((ultimo?.indicadores ?? []).filter((i) => i.tom !== 'ok' && Number(i.total) > 0).map((i) => [i.aba, { total: Number(i.total), tom: i.tom }]));
    document.dispatchEvent(new CustomEvent('ls:meudia', { detail: ultimo }));   // notificações e modo painel (ADR-361, ADR-362)
    if (ativo() === 'inicio') faixaInicio(ultimo, document.getElementById('inicioFaixa'), irPara);
    if (ativo() === 'meudia') meuDia(ultimo, document.getElementById('meuDia'), irPara);
  };
  setInterval(() => { if (document.visibilityState === 'visible' && !document.body.classList.contains('protegida')) atualizar(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizar(); });
  const rotaDe = (tab) => (tab === 'modulo' ? `modulo/${moduloAtual()}`
    : tab === 'naocontratado' ? (bloqueada?.modulo ? `modulo/${bloqueada.modulo}` : bloqueada?.tab ?? 'inicio') : tab);
  // Início (ADR-501): Meu dia e módulos numa tela; a âncora (#/inicio#meu-dia, #/inicio#modulos) rola até o bloco
  let ancora = '';
  const rolar = (id) => { const el = id && document.getElementById(id); if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  const irAoInicio = (alvo, doHistorico) => {
    if (alvo === 'meu-dia') return abrirInterna('meudia', doHistorico);   // endereço antigo #/inicio#meu-dia (ADR-523)
    ancora = alvo;
    const b = botao('inicio');
    if (b?.classList.contains('active')) { ativa(true); return true; }
    return abrirInterna('inicio', doHistorico);
  };
  const ativa = (doHistorico = false) => {
    const tab = ativo();
    if (!tab) return;
    // endereço por tela (ADR-359): #/agenda abre a agenda; voltar e avançar do navegador funcionam
    const rota = (tab === 'meudia' ? 'meu-dia' : rotaDe(tab)) + (tab === 'inicio' && ancora ? `#${ancora}` : '');
    if (!doHistorico && location.hash !== `#/${rota}`) history.pushState({ tab }, '', `#/${rota}`);
    else if (doHistorico && tab === 'inicio' && location.hash !== `#/${rota}`) history.replaceState({ tab }, '', `#/${rota}`);
    if (tab === 'meudia') { if (ultimo) meuDia(ultimo, document.getElementById('meuDia'), irPara); atualizar(); }
    else if (tab === 'inicio') { if (ultimo) faixaInicio(ultimo, document.getElementById('inicioFaixa'), irPara); atualizar(); rolar(ancora); const a = ancora; setTimeout(() => { if (ancora === a) ancora = ''; }, 400); }   // a âncora vale para esta abertura
    else if (tab === 'licencas') { const sec = document.getElementById('tab-licencas'); cabecalho(sec, botao(tab)); telaLicencas(document.getElementById('lcRoot')); }
    else if (!SEM_CABECALHO.has(tab)) {
      const sec = document.getElementById(`tab-${tab}`);
      if (sec) { cabecalho(sec, botao(tab)); blocoRelacionados(sec, tab); }
      gravar(LS_REC, [tab, ...ler(LS_REC).filter((t) => t !== tab)].slice(0, MAX_REC));
    }
    marcarAtivo(tab);
    atalhos();
  };
  nav.addEventListener('click', (ev) => { if (ev.target.closest('.nav-reais button[data-tab]')) setTimeout(() => ativa(nav.dataset.doHistorico === '1'), 0); });
  document.addEventListener('ls:menu', () => { marcarAtivo(ativo()); atalhos(); if (ultimo) contadores(nav, ultimo); });
  /** Abre uma tela interna (módulo, não contratado) pelo botão original, sem mexer no histórico quando vem da URL. */
  const abrirInterna = (tab, doHistorico) => {
    const b = botao(tab);
    if (!b) return false;
    if (b.classList.contains('active')) { ativa(doHistorico); return true; }
    if (doHistorico) nav.dataset.doHistorico = '1';
    b.click();
    setTimeout(() => { delete nav.dataset.doHistorico; }, 0);
    return true;
  };
  const pelaUrl = () => {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    if (!h) return false;
    if (h.startsWith('modulo/')) {
      const id = h.slice(7);
      const m = MODULO[id];
      if (!m || (m.perfis && !m.perfis.includes(papel()))) return false;
      if (!moduloContratado(m)) { bloqueada = { modulo: id }; naoContratado(document.getElementById('ncRoot'), bloqueada); return abrirInterna('naocontratado', true); }
      moduloAtual(id);
      paginaModulo(document.getElementById('moduloRoot'), id);
      return abrirInterna('modulo', true);
    }
    const [rota, alvo = ''] = h.split('#');
    if (rota in PARA_O_INICIO || rota === 'inicio') return irAoInicio(rota === 'inicio' ? alvo : PARA_O_INICIO[rota], true);
    const tab = ROTA_TAB[rota] ?? rota;
    const b = botao(tab);
    if (!b) return false;
    if (b.dataset.semPlano) { bloqueada = { tab }; naoContratado(document.getElementById('ncRoot'), bloqueada); return abrirInterna('naocontratado', true); }
    if (b.hidden || b.classList.contains('active')) return false;
    return abrirInterna(tab, true);
  };
  addEventListener('popstate', pelaUrl);
  addEventListener('hashchange', pelaUrl);   // links do caminho, da roda e do "Configurar agenda"
  document.addEventListener('click', (ev) => {
    const r = ev.target.closest('[data-rolar]');
    if (r) { history.replaceState({ tab: 'inicio' }, '', `#/inicio#${r.dataset.rolar}`); rolar(r.dataset.rolar); return; }
    if (ev.target.closest('.tela-imprimir')) { print(); return; }
    const l = ev.target.closest('.tela-link');
    if (!l) return;
    const url = `${location.origin}${location.pathname}#/${l.dataset.link}`;
    navigator.clipboard?.writeText(url).then(() => { l.querySelector('span').textContent = 'Link copiado'; setTimeout(() => { l.querySelector('span').textContent = 'Copiar link'; }, 2000); })
      .catch(() => prompt('Copie o endereço da tela:', url));
  });
  document.addEventListener('click', (ev) => {
    const f = ev.target.closest('.tela-fav');
    if (!f) return;
    const t = f.dataset.fav; const favs = ler(LS_FAV);
    gravar(LS_FAV, favs.includes(t) ? favs.filter((x) => x !== t) : [...favs, t].slice(0, 12));
    atalhos();
  });
  if (['modulo', 'naocontratado'].includes(ativo()) && !location.hash.startsWith('#/modulo/')) botao('inicio')?.click();
  if (!pelaUrl()) { history.replaceState({}, '', `#/${rotaDe(ativo() ?? 'inicio')}`); ativa(true); }
  atualizar();
}
