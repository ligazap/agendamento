// Liga System — padrão das telas (ADR-349): cabeçalho com área, título e descrição; favoritos e recentes no menu;
// painel "Meu dia" na tela inicial; tema claro/escuro. Não muda o comportamento das telas: só organiza o que já existe.
import { icone } from './icones.js';
import { GRUPOS } from './menu.js';

const LS_FAV = 'lsFavoritas', LS_REC = 'lsRecentes', LS_TEMA = 'lsTema';
const MAX_REC = 6;
const ler = (k) => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* modo privado: segue sem guardar */ } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GRUPO_DA_TAB = new Map(GRUPOS.flatMap(([, nome, tabs]) => tabs.map((t) => [t, nome])));

// ------------------------------------------------------------------ tema claro/escuro
export function aplicarTema(tema) {
  const escolhido = tema ?? localStorage.getItem(LS_TEMA) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro');
  document.documentElement.dataset.tema = escolhido;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', escolhido === 'escuro' ? 'dark' : 'light');
  const b = document.getElementById('temaBtn');
  if (b) {
    b.innerHTML = `${icone(escolhido === 'escuro' ? 'sol' : 'lua')}${escolhido === 'escuro' ? 'Tema claro' : 'Tema escuro'}`;
    b.setAttribute('aria-pressed', String(escolhido === 'escuro'));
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
  cab.innerHTML = `<div class="tela-cab-txt"><span class="tela-area">${esc(GRUPO_DA_TAB.get(tab) ?? 'Liga System')}</span>
    <h1 class="tela-titulo">${esc(titulo)}</h1></div>
    <div class="tela-acoes"><button type="button" class="tela-link" data-link="${esc(tab)}" title="Copiar o endereço desta tela">${icone('link')}<span>Copiar link</span></button>
    <button type="button" class="tela-imprimir" title="Imprimir esta tela com o cabeçalho do hospital">${icone('impressora')}<span>Imprimir</span></button>
    <button type="button" class="tela-fav" data-fav="${esc(tab)}" aria-pressed="false" title="Favoritar esta tela">${icone('estrela')}<span>Favoritar</span></button></div>`;
  if (desc) { desc.classList.add('tela-desc'); cab.querySelector('.tela-cab-txt').append(desc); }
  if (h2) h2.remove();
  sec.prepend(cab);
  sec.classList.add('tela-padrao');
}

// ------------------------------------------------------------------ favoritos e recentes no menu
function atalhos(nav) {
  let box = nav.querySelector('.nav-atalhos');
  if (!box) {
    box = document.createElement('div');
    box.className = 'nav-atalhos';
    (nav.querySelector('.nav-home') ?? nav.firstChild)?.after(box);
  }
  const porTab = new Map([...nav.querySelectorAll('.nav-group button[data-tab]')].map((b) => [b.dataset.tab, b]));
  const visivel = (t) => porTab.has(t) && !porTab.get(t).hidden;
  const favs = ler(LS_FAV).filter(visivel);
  const recs = ler(LS_REC).filter((t) => visivel(t) && !favs.includes(t)).slice(0, 4);
  const lista = (titulo, ico, tabs) => (tabs.length ? `<div class="nav-atalho-grupo"><span class="nav-atalho-tit">${icone(ico)}${titulo}</span>
    ${tabs.map((t) => `<button type="button" class="nav-atalho" data-ir="${esc(t)}">${esc(porTab.get(t).textContent.trim())}</button>`).join('')}</div>` : '');
  box.innerHTML = lista('Favoritas', 'estrela', favs) + lista('Recentes', 'historico', recs);
  box.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => porTab.get(b.dataset.ir)?.click()));
  box.querySelectorAll('[data-ir]').forEach((b) => b.classList.toggle('active', porTab.get(b.dataset.ir)?.classList.contains('active')));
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
  if (!d?.indicadores?.length) { alvo.hidden = true; return; }
  alvo.hidden = false;
  const resumo = d.alertas ? `<span class="md-sinal alerta">${icone('alerta')}${d.alertas} ponto(s) pedem atenção agora</span>`
    : `<span class="md-sinal ok">${icone('pulso')}Tudo em dia</span>`;
  alvo.innerHTML = `<div class="md-topo"><div><span class="md-data">${esc(d.data)}</span>
      <h1>${esc(d.saudacao)}, ${esc(String(d.nome).split(' (')[0])}</h1><p>${esc(d.hospital)} · Meu dia · <button type="button" class="md-painel" data-painel title="Tela cheia para a TV do posto, só contagens">${icone('tv')}Modo painel</button> · <span class="md-ao-vivo"><i></i>ao vivo, atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></p></div>${resumo}</div>
    <div class="md-cartoes">${d.indicadores.map((i) => `<button type="button" class="md-cartao tom-${esc(i.tom)}" data-ir="${esc(i.aba)}">
      <span class="md-ico">${icone(i.icone)}</span><span class="md-txt"><span class="md-tit">${esc(i.titulo)}</span>
      <b class="md-num">${Number(i.total)}</b><span class="md-desc">${esc(i.descricao)}</span></span></button>`).join('')}</div>${semana(d.semana)}`;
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
  for (const i of pend) {
    const b = nav.querySelector(`.nav-group button[data-tab="${i.aba}"]`);
    if (!b) continue;
    b.insertAdjacentHTML('beforeend', `<span class="nav-cont tom-${esc(i.tom)}" title="${esc(i.descricao)}" data-n="${i.total > 99 ? '99+' : Number(i.total)}"></span>`);
    const sum = b.closest('details')?.querySelector('summary');
    if (sum && !sum.querySelector('.nav-cont')) sum.insertAdjacentHTML('beforeend', `<span class="nav-cont tom-${esc(i.tom)} ponto" aria-hidden="true"></span>`);
  }
  const alertas = pend.filter((i) => i.tom === 'alerta').length;
  document.title = alertas ? `(${alertas}) ${TITULO}` : TITULO;
}

// ------------------------------------------------------------------ impressão com cabeçalho do hospital (ADR-358)
function prepararImpressao(getInfo) {
  addEventListener('beforeprint', () => {
    let c = document.getElementById('impCab');
    if (!c) { c = document.createElement('div'); c.id = 'impCab'; c.className = 'imp-cab'; document.querySelector('main')?.prepend(c); }
    const { hospital, usuario } = getInfo();
    const sec = document.querySelector('main > .tab:not([hidden])');
    c.innerHTML = `<b>${esc(hospital ?? 'Liga System')}</b><span>${esc(sec?.querySelector('.tela-titulo')?.textContent ?? 'Liga System')}</span>
      <small>Impresso por ${esc(usuario ?? '—')} em ${new Date().toLocaleString('pt-BR')} · documento interno, contém dados protegidos pela LGPD</small>`;
  });
}

/** Liga tudo depois do login. `api` é o helper de app.js; `irPara(tab)` abre uma tela. */
export function iniciarTelas({ api, irPara, getInfo = () => ({}) }) {
  const nav = document.getElementById('tabs');
  const header = document.querySelector('.topbar');
  botaoTema(header);
  prepararImpressao(getInfo);
  let ultimo = null;
  const atualizar = async () => {
    try { ultimo = await api('GET', '/meu-dia'); } catch { return; }
    contadores(nav, ultimo);
    document.dispatchEvent(new CustomEvent('ls:meudia', { detail: ultimo }));   // notificações e modo painel (ADR-361, ADR-362)
    if (nav.querySelector('button.nav-home.active')) meuDia(ultimo, document.getElementById('meuDia'), irPara);
  };
  setInterval(() => { if (document.visibilityState === 'visible' && !document.body.classList.contains('protegida')) atualizar(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizar(); });
  const ativa = (doHistorico = false) => {
    const b = nav.querySelector('.nav-group button.active, button.nav-home.active');
    if (!b) return;
    const tab = b.dataset.tab;
    // endereço por tela (ADR-359): #/agenda abre a agenda; voltar e avançar do navegador funcionam
    if (!doHistorico && location.hash !== `#/${tab}`) history.pushState({ tab }, '', `#/${tab}`);
    if (tab === 'inicio') { if (ultimo) meuDia(ultimo, document.getElementById('meuDia'), irPara); atualizar(); }
    else {
      const sec = document.getElementById(`tab-${tab}`);
      if (sec) cabecalho(sec, b);
      gravar(LS_REC, [tab, ...ler(LS_REC).filter((t) => t !== tab)].slice(0, MAX_REC));
    }
    atalhos(nav);
  };
  nav.addEventListener('click', (ev) => { if (ev.target.closest('button[data-tab]')) setTimeout(() => ativa(nav.dataset.doHistorico === '1'), 0); });
  const pelaUrl = () => {
    const t = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const b = t && nav.querySelector(`button[data-tab="${CSS.escape(t)}"]`);
    if (!b || b.hidden || b.classList.contains('active')) return false;
    nav.dataset.doHistorico = '1'; b.click(); setTimeout(() => { delete nav.dataset.doHistorico; }, 0);
    return true;
  };
  addEventListener('popstate', pelaUrl);
  document.addEventListener('click', (ev) => {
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
    atalhos(nav);
  });
  if (!pelaUrl()) { history.replaceState({}, '', `#/${nav.querySelector('button.active')?.dataset.tab ?? 'inicio'}`); ativa(true); }
  atualizar();
}
