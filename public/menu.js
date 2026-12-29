// Croft — menu lateral (ADR-480). Monta seções, módulos e telas a partir de navegacao.js (fonte única).
// Os botões originais de #tabs (data-tab, data-role…) continuam no DOM, guardados num contêiner oculto: app.js segue tratando
// clique, permissão e carga de cada tela por eles. O menu visível é feito de itens que chamam irPara(ir) do app.js.
// Shell (ADR-678): o `header` é a barra superior (contexto da tela, busca, alertas do dia e sessão) e o menu fica na lateral,
// que recolhe numa faixa de ícones.

import { icone } from './icones.js';
import {
  PLANOS, SECOES, MODULOS, MODULO, PERFIS, entradas, planoDoHospital, contratado, nomePlano,
} from './navegacao.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Telas internas da navegação: não entram no menu nem na checagem de licença. */
const INTERNAS = new Set(['modulo', 'naocontratado', 'historicoag', 'fichapac']);
const LS_PERFIL = 'lsPerfilVista';
const LS_MINI = 'lsMenuRecolhido';
/** Ícone das telas que aparecem soltas no menu (sem grupo): são elas que sobram na faixa recolhida. */
const ICONE_ITEM = { inicio: 'casa', meudia: 'relogio', hubdash: 'grafico', agenda: 'agenda', pacientes: 'pessoa', guiches: 'porta', sac: 'conversa',
  visitas: 'cadeado', pa: 'pulso', precheckin: 'prancheta', fila: 'fila' };
// Busca única (ADR-501): as últimas telas e os favoritos vêm do que telas.js grava.
const LS_REC = 'lsRecentes', LS_FAV = 'lsFavoritas';
const FORA_DAS_ULTIMAS = new Set(['inicio', 'meudia', 'modulo', 'naocontratado', 'historicoag', 'fichapac']);
const lerLista = (k) => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
/** Ganchos da busca: pacientes pela API, ficha rápida e a busca geral completa (paleta). */
const busca = { api: null, abrirPaciente: null, abrirPaleta: null, campo: null, aberta: false, seq: 0, timer: null, pacientes: new Map(), abrirMenu: null };
export function configurarBusca(cfg) { Object.assign(busca, cfg); }
/** Ctrl K: abre o menu (em tela estreita) e põe o cursor na busca, já mostrando as últimas telas. */
export function focarBusca() {
  if (!busca.campo) return false;
  busca.abrirMenu?.(true);
  busca.campo.focus(); busca.campo.select();
  abrirBusca();
  return true;
}

const estado = {
  nav: null, reais: null, plano: null, fonte: 'padrao', papel: '', irPara: null,
  lista: [], porTab: new Map(), ativa: null, perfil: 'todos', moduloAtual: null,
};
try { const p = localStorage.getItem(LS_PERFIL); if (PERFIS.some((x) => x.id === p)) estado.perfil = p; } catch { /* modo privado */ }

// ------------------------------------------------------------------ consultas usadas por telas.js, hub.js e paleta.js
export const botao = (tab) => estado.reais?.querySelector(`button[data-tab="${CSS.escape(String(tab))}"]`) ?? null;
/** Rótulo do botão original (sem os contadores): nome das telas filhas. */
export function rotulo(tab) {
  const b = botao(tab);
  if (!b) return tab;
  const c = b.cloneNode(true); c.querySelectorAll('.nav-cont, svg').forEach((x) => x.remove());
  return c.textContent.trim();
}
export const plano = () => ({ plano: estado.plano, fonte: estado.fonte, nome: nomePlano(estado.plano) });
export const papel = () => estado.papel;
export const moduloContratado = (m) => contratado(m.plano, estado.plano);
const doPerfil = (e) => !e.perfis || e.perfis.includes(estado.papel);
/** Entrada liberada pelo plano e pelo papel (o botão original some quando o papel não tem acesso). */
export const liberada = (e) => contratado(e.plano, estado.plano) && doPerfil(e) && Boolean(botao(e.tab)) && !botao(e.tab).hidden;
export const entradasDe = (tab) => estado.porTab.get(tab) ?? [];
export const todas = () => estado.lista;
/** Entrada que representa a tela no caminho e no menu: a principal liberada, senão a filha liberada, senão a primeira. */
export function canonica(tab) {
  const l = entradasDe(tab);
  return l.find((e) => e.principal && liberada(e) && !e.tela.ir) ?? l.find((e) => e.principal && liberada(e)) ?? l.find(liberada) ?? l[0] ?? null;
}
/** Plano mínimo que libera a tela (para "Disponível no plano…"). */
export function planoMinimo(tab) {
  const l = entradasDe(tab);
  if (!l.length) return null;
  const ordem = PLANOS.map((p) => p.id);
  return l.map((e) => e.plano).sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b))[0];
}
export const tabContratada = (tab) => { const l = entradasDe(tab); return !l.length || l.some((e) => contratado(e.plano, estado.plano)); };
export const tabVisivel = (tab) => { const b = botao(tab); return Boolean(b) && !b.hidden; };
/** A tela faz parte do plano do hospital? (a API barra o resto com 402, ADR-502) */
export const noPlano = (tab) => { const l = entradasDe(tab); return !l.length || l.some((e) => contratado(e.plano, estado.plano)); };
export const ir = (alvo) => estado.irPara?.(alvo);
export const perfilVista = () => estado.perfil;
export const moduloAtual = (id) => { if (id !== undefined) estado.moduloAtual = id; return estado.moduloAtual; };

/** Filtro por perfil (Todos, Recepção, Médico…): também esconde do menu os módulos fora do perfil. */
export function definirPerfil(id) {
  if (!PERFIS.some((p) => p.id === id)) return;
  estado.perfil = id;
  try { localStorage.setItem(LS_PERFIL, id); } catch { /* sem guardar */ }
  desenhar();
  document.dispatchEvent(new CustomEvent('ls:perfil', { detail: id }));
}
export const modulosDoPerfil = () => PERFIS.find((p) => p.id === estado.perfil)?.modulos ?? null;

// ------------------------------------------------------------------ montagem
/** Na carga da página: guarda os botões originais e põe a busca e o botão de menu no `header`. */
export function montarMenu(nav, header) {
  estado.nav = nav;
  const reais = document.createElement('div');
  reais.className = 'nav-reais';
  reais.hidden = true;
  reais.append(...nav.querySelectorAll('button[data-tab]'));
  nav.replaceChildren(reais);
  estado.reais = reais;
  estado.lista = entradas(rotulo);
  estado.porTab = new Map();
  for (const e of estado.lista) estado.porTab.set(e.tab, [...(estado.porTab.get(e.tab) ?? []), e]);
  nav.setAttribute('aria-label', 'Menu do sistema');

  // Busca única (ADR-501): telas e pacientes num campo só. Vazio e com foco (ou Ctrl K): as últimas 5 telas e os favoritos.
  const caixa = document.createElement('div');
  caixa.className = 'nav-search';
  caixa.innerHTML = `<label class="sr-only" for="navBusca">Buscar tela ou paciente</label>${icone('lupa')}
    <input type="search" id="navBusca" placeholder="Buscar tela ou paciente" autocomplete="off" role="combobox" aria-expanded="false"
      aria-controls="navResultados" aria-autocomplete="list" aria-keyshortcuts="Control+K"><kbd class="nav-kbd" aria-hidden="true">Ctrl K</kbd>`;
  nav.before(caixa);
  const campo = caixa.querySelector('input');
  busca.campo = campo;
  campo.addEventListener('focus', abrirBusca);
  campo.addEventListener('input', () => { busca.aberta = true; desenharBusca(campo.value); });
  campo.addEventListener('keydown', (ev) => {
    const itens = () => [...nav.querySelectorAll('.nav-resultados button')];
    if (ev.key === 'ArrowDown') { const b = itens()[0]; if (b) { ev.preventDefault(); b.focus(); } }
    else if (ev.key === 'Enter') { const b = itens()[0]; if (b) { ev.preventDefault(); b.click(); } }
    else if (ev.key === 'Escape') { if (campo.value) { campo.value = ''; desenharBusca(''); } else { fecharBusca(); campo.blur(); } }
  });
  // fecha ao sair do campo e da lista (o clique num resultado chega antes do fechamento)
  const sair = () => setTimeout(() => { const a = document.activeElement; if (a !== campo && !a?.closest?.('.nav-resultados')) fecharBusca(); }, 120);
  campo.addEventListener('blur', sair);
  nav.addEventListener('focusout', (ev) => { if (ev.target.closest('.nav-resultados')) sair(); });
  nav.addEventListener('keydown', (ev) => {
    if (!ev.target.closest('.nav-resultados')) return;
    const l = [...nav.querySelectorAll('.nav-resultados button')]; const i = l.indexOf(ev.target);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); l[Math.min(l.length - 1, i + 1)]?.focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); (i <= 0 ? campo : l[i - 1]).focus(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); campo.focus(); }
  });

  header.querySelector('#changePw')?.insertAdjacentHTML('afterbegin', icone('chave'));
  header.querySelector('#logout')?.insertAdjacentHTML('afterbegin', icone('sair'));

  // Botão de menu (só aparece em telas estreitas).
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'tabs');
  toggle.textContent = 'Menu';
  header.querySelector('.brand')?.after(toggle);
  montarTopo(header, nav, toggle);
  const abrirMenu = (sim) => { header.classList.toggle('is-open', sim); toggle.setAttribute('aria-expanded', String(sim)); };
  busca.abrirMenu = (sim) => { if (getComputedStyle(toggle).display !== 'none') abrirMenu(sim); };
  toggle.addEventListener('click', () => abrirMenu(!header.classList.contains('is-open')));

  nav.addEventListener('click', (ev) => {
    const pac = ev.target.closest('[data-pac]');
    if (pac) { const p = busca.pacientes.get(pac.dataset.pac); campo.value = ''; fecharBusca(); abrirMenu(false); if (p) busca.abrirPaciente?.(p); return; }
    const mais = ev.target.closest('[data-mais]');
    if (mais) { const q = campo.value; campo.value = ''; fecharBusca(); busca.abrirPaleta?.(q); return; }
    const it = ev.target.closest('.nav-item');
    if (it) {
      const e = estado.lista.find((x) => x.id === it.dataset.item);
      if (e) { estado.ativa = e.id; if (campo.value || busca.aberta) { campo.value = ''; fecharBusca(); } ir(e.ir); abrirMenu(false); }
      return;
    }
    if (ev.target.closest('[data-perfil-limpar]')) definirPerfil('todos');
  });
  // Um grupo aberto por vez.
  nav.addEventListener('toggle', (ev) => {
    const d = ev.target;
    if (d.matches?.('details.nav-group') && d.open) nav.querySelectorAll('details.nav-group[open]').forEach((x) => { if (x !== d) x.open = false; });
  }, true);
  // Contadores que os módulos põem nos botões originais (mural, facilidades…) aparecem no item do menu.
  new MutationObserver(espelharContadores).observe(reais, { childList: true, subtree: true });
}

/** Barra superior: botão que recolhe o menu, contexto (módulo e tela) e alertas do dia (dados do Meu dia, sem chamada nova). */
function montarTopo(header, nav, toggle) {
  const raiz = document.documentElement;
  const recolher = document.createElement('button');
  recolher.type = 'button'; recolher.id = 'menuRecolher'; recolher.className = 'topo-bt'; recolher.innerHTML = icone('menu');
  recolher.setAttribute('aria-controls', 'tabs');
  const aplicar = (mini) => {
    raiz.dataset.menu = mini ? 'mini' : 'cheio';
    recolher.setAttribute('aria-expanded', String(!mini));
    recolher.setAttribute('aria-label', 'Menu lateral'); recolher.title = mini ? 'Fixar o menu aberto' : 'Recolher o menu';
  };
  let pref = null; try { pref = localStorage.getItem(LS_MINI); } catch { /* modo privado */ }
  aplicar(pref === null ? innerWidth <= 1200 : pref === '1');   // em notebook pequeno já começa recolhido
  recolher.addEventListener('click', () => {
    const mini = raiz.dataset.menu !== 'mini';
    aplicar(mini);
    try { localStorage.setItem(LS_MINI, mini ? '1' : '0'); } catch { /* sem guardar */ }
  });
  header.prepend(recolher);
  // recolhido, o menu abre por cima da tela com o mouse ou o teclado (os resultados da busca, que moram no mesmo <nav>, não contam)
  const noMenu = (el) => Boolean(el?.closest?.('#tabs')) && !el.closest('.nav-resultados');
  nav.addEventListener('pointerover', (ev) => nav.classList.toggle('aberto', noMenu(ev.target)));
  nav.addEventListener('pointerleave', () => nav.classList.remove('aberto'));
  nav.addEventListener('focusin', (ev) => { if (noMenu(ev.target) && ev.target.matches(':focus-visible')) nav.classList.add('aberto'); });
  nav.addEventListener('focusout', (ev) => { if (!noMenu(ev.relatedTarget) && !nav.matches(':hover')) nav.classList.remove('aberto'); });

  const ctx = document.createElement('div');
  ctx.className = 'topo-ctx'; ctx.id = 'topoCtx';
  toggle.after(ctx);

  const caixa = document.createElement('div');
  caixa.className = 'topo-alertas';
  caixa.innerHTML = `<button type="button" class="topo-bt" id="topoAlertas" aria-expanded="false" aria-controls="topoPainel" aria-label="Alertas do dia" title="Alertas do dia">${icone('sino')}<span class="topo-alertas-n" hidden></span></button>
    <section class="topo-painel" id="topoPainel" aria-label="Alertas do dia" hidden></section>`;
  nav.after(caixa);
  const bt = caixa.querySelector('button'); const painel = caixa.querySelector('.topo-painel');
  const abrir = (sim) => { painel.hidden = !sim; bt.setAttribute('aria-expanded', String(sim)); };
  let dados = [];
  const desenharAlertas = () => {
    const pend = dados.filter((i) => i.tom !== 'ok' && Number(i.total) > 0 && tabVisivel(i.aba))
      .sort((a, b) => (a.tom === 'alerta' ? 0 : 1) - (b.tom === 'alerta' ? 0 : 1));
    const n = pend.filter((i) => i.tom === 'alerta').length;
    const cont = bt.querySelector('.topo-alertas-n');
    cont.hidden = !n; cont.textContent = n || '';
    bt.setAttribute('aria-label', n ? `Alertas do dia: ${n} pede(m) atenção agora` : 'Alertas do dia');
    painel.innerHTML = `<h2>Alertas do dia</h2>${pend.length ? `<ul>${pend.map((i) => `<li><button type="button" class="tom-${esc(i.tom)}" data-alerta-ir="${esc(i.aba)}">
      ${icone(i.icone)}<span>${esc(i.titulo)}<small>${esc(i.descricao)}</small></span><b>${Number(i.total) > 99 ? '99+' : Number(i.total)}</b></button></li>`).join('')}</ul>`
      : '<p>Nada pendente agora.</p>'}`;
  };
  desenharAlertas();
  document.addEventListener('ls:meudia', (ev) => { dados = ev.detail?.indicadores ?? []; if (!painel.contains(document.activeElement)) desenharAlertas(); });
  bt.addEventListener('click', () => { if (painel.hidden) desenharAlertas(); abrir(painel.hidden); });
  painel.addEventListener('click', (ev) => { const b = ev.target.closest('[data-alerta-ir]'); if (b) { abrir(false); ir({ tab: b.dataset.alertaIr }); } });
  caixa.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !painel.hidden) { ev.stopPropagation(); abrir(false); bt.focus(); } });
  document.addEventListener('pointerdown', (ev) => { if (!painel.hidden && !caixa.contains(ev.target)) abrir(false); });
  addEventListener('resize', posicionarBusca);
}

/** Contexto na barra superior: módulo em cima, tela embaixo. */
function mostrarContexto(tab) {
  const ctx = document.getElementById('topoCtx');
  if (!ctx) return;
  const e = canonica(tab);
  const m = tab === 'modulo' ? MODULO[estado.moduloAtual] : e?.modulo;
  const tela = tab === 'modulo' ? 'Telas do módulo' : (e?.principal ? e.nome : rotulo(tab ?? 'inicio'));
  ctx.innerHTML = tela ? `<small>${esc(m && m.id !== 'inicio' ? m.nome : 'Croft')}</small><b>${esc(tela)}</b>` : '';
}

/** Os resultados abrem logo abaixo do campo de busca. */
function posicionarBusca() {
  const nav = estado.nav; const caixa = busca.campo?.closest('.nav-search');
  if (!nav || !caixa) return;
  const r = caixa.getBoundingClientRect();
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--escala')) || 1;   // o menu acompanha o tamanho do texto
  nav.style.setProperty('--busca-x', `${Math.round(r.left / z)}px`);
  nav.style.setProperty('--busca-w', `${Math.round(Math.max(320, r.width) / z)}px`);
}

/** Depois do login (papel e licença conhecidos): aplica o plano aos botões originais e desenha o menu. */
export function atualizarMenu({ me, irPara }) {
  estado.irPara = irPara;
  estado.papel = me?.papel ?? '';
  Object.assign(estado, planoDoHospital(me));
  for (const b of estado.reais.querySelectorAll('button[data-tab]')) {
    const tab = b.dataset.tab;
    if (INTERNAS.has(tab)) continue;
    const l = entradasDe(tab);
    if (!l.length) continue;
    if (!l.some((e) => contratado(e.plano, estado.plano))) { b.hidden = true; b.dataset.semPlano = '1'; continue; }
    delete b.dataset.semPlano;
    if (!l.some(doPerfil)) b.hidden = true;
  }
  desenhar();
}

function item(e, classe = '', solta = false) {
  return `<button type="button" class="nav-item${classe}" data-item="${esc(e.id)}" data-aba="${esc(e.tab)}"${solta ? ` title="${esc(e.nome)}"` : ''}>${solta ? icone(ICONE_ITEM[e.tab] ?? e.modulo.icone ?? 'seta') : ''}${esc(e.nome)}</button>`;
}

/** Desenha as seções do menu conforme plano, papel e filtro de perfil. */
function desenhar() {
  const nav = estado.nav;
  if (!nav || !estado.plano) return;
  const filtro = modulosDoPerfil();
  const abertos = new Set([...nav.querySelectorAll('details.nav-group[open]')].map((d) => d.dataset.grupo));
  const visiveis = (m) => m.telas.map((_, i) => estado.lista.find((x) => x.id === `${m.id}:${i}`)).filter(liberada);
  const html = [];
  for (const s of SECOES) {
    if (s.perfis && !s.perfis.includes(estado.papel)) continue;
    const mods = MODULOS.filter((m) => m.secao === s.id && moduloContratado(m) && (!filtro || s.id === 'inicio' || s.id === 'config' || filtro.includes(m.id)));
    const blocos = mods.map((m) => {
      const its = visiveis(m);
      if (!its.length) return '';
      if (s.id === 'inicio') return its.map((e) => item(e, ' nav-home', true)).join('');
      if (s.plana) return `<div class="nav-items nav-plana" data-grupo="${m.id}">${its.map((e) => item(e, '', true)).join('')}</div>`;
      return `<details class="nav-group" data-grupo="${m.id}"${abertos.has(m.id) ? ' open' : ''}><summary title="${esc(m.nome)}"><span class="nav-label">${icone(m.icone)}${esc(m.nome)}</span></summary>
        <div class="nav-items">${its.map((e) => item(e)).join('')}</div></details>`;
    }).join('');
    if (!blocos) continue;
    html.push(`<div class="nav-secao" data-secao="${s.id}" role="group" aria-label="${esc(s.nome)}"><span class="nav-secao-tit" aria-hidden="true">${esc(s.nome)}</span>${blocos}</div>`);
  }
  const perfil = PERFIS.find((p) => p.id === estado.perfil);
  const aviso = filtro ? `<div class="nav-perfil" role="status">Vista: <b>${esc(perfil.nome)}</b><button type="button" class="nav-perfil-limpar" data-perfil-limpar>mostrar tudo</button></div>` : '';
  nav.querySelectorAll(':scope > :not(.nav-reais)').forEach((x) => x.remove());
  nav.insertAdjacentHTML('beforeend', aviso + html.join('') + '<div class="nav-resultados" id="navResultados" hidden role="group" aria-label="Resultados da busca"></div>');
  espelharContadores();
  marcarAtivo();
  document.dispatchEvent(new CustomEvent('ls:menu'));
}

function abrirBusca() { busca.aberta = true; posicionarBusca(); desenharBusca(busca.campo?.value ?? ''); }
function fecharBusca() { busca.aberta = false; desenharBusca(''); }

const achado = (e, extra = '') => `<button type="button" class="nav-item nav-achado${extra}" data-item="${esc(e.id)}" data-aba="${esc(e.tab)}">${esc(e.nome)}<small>${esc(e.modulo.nome)}${e.mae ? ` › ${esc(e.mae.nome)}` : ''}</small></button>`;
/** Entrada liberada de uma tela (para últimas telas e favoritos). */
const entradaDe = (tab) => { const c = canonica(tab); return c && liberada(c) ? c : null; };

function desenharBusca(valor) {
  const nav = estado.nav;
  const q = norm(valor);
  const res = nav?.querySelector('.nav-resultados');
  const mostrar = Boolean(q) || busca.aberta;
  nav?.classList.toggle('is-filtering', mostrar);
  busca.campo?.setAttribute('aria-expanded', String(mostrar));
  if (!res) return;
  res.hidden = !mostrar;
  clearTimeout(busca.timer); busca.seq++;
  if (!mostrar) { res.innerHTML = ''; return; }
  if (!q) {
    // vazio: as últimas 5 telas abertas e, se houver, os favoritos (só os que o perfil e a licença liberam)
    const favs = lerLista(LS_FAV).map(entradaDe).filter(Boolean);
    const ultimas = lerLista(LS_REC).filter((t) => !FORA_DAS_ULTIMAS.has(t)).map(entradaDe).filter(Boolean).slice(0, 5);
    const bloco = (tit, ico, l) => (l.length ? `<p class="nav-res-tit">${icone(ico)}${tit}</p>${l.map((e) => achado(e)).join('')}` : '');
    res.innerHTML = (bloco('Últimas telas', 'historico', ultimas) + bloco('Favoritos', 'estrela', favs))
      || '<p class="nav-nada">As telas que você abrir aparecem aqui. Digite para buscar uma tela ou um paciente.</p>';
    return;
  }
  const achadas = estado.lista.filter((e) => liberada(e) && e.secao.id !== 'inicio'
    && norm(`${e.nome} ${e.modulo.nome} ${e.mae?.nome ?? ''}`).includes(q));
  const vistos = new Set();
  const unicas = achadas.filter((e) => { const k = `${e.nome}|${e.tab}`; if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 12);
  const telasHtml = unicas.length ? `<p class="nav-res-tit">${icone('grade')}Telas</p>${unicas.map((e) => achado(e)).join('')}` : '';
  const mais = busca.abrirPaleta ? `<button type="button" class="nav-item nav-mais" data-mais>${icone('lupa')}<span>Mais resultados na busca geral<small>ações, ramais e protocolo do atendimento</small></span></button>` : '';
  const termo = String(valor).trim();
  const pacTit = busca.api && termo.length >= 3 ? `<div class="nav-pacs" aria-live="polite"><p class="nav-res-tit">${icone('pessoa')}Pacientes</p><p class="nav-nada">Buscando…</p></div>` : '';
  res.innerHTML = telasHtml + pacTit + (unicas.length || pacTit ? '' : '<p class="nav-nada">Nenhuma tela com esse nome. Para paciente, digite o CPF ou ao menos 3 letras do nome.</p>') + mais;
  if (!pacTit) return;
  const meu = busca.seq;
  busca.timer = setTimeout(async () => {
    let pacientes = [];
    try { ({ pacientes } = await busca.api('GET', `/patients?busca=${encodeURIComponent(termo)}`)); } catch { /* sem permissão ou sem rede: fica só com as telas */ }
    if (meu !== busca.seq) return;
    const box = res.querySelector('.nav-pacs'); if (!box) return;
    busca.pacientes = new Map(pacientes.slice(0, 6).map((p) => [String(p.id), p]));
    if (!pacientes.length) { box.remove(); if (!unicas.length) res.insertAdjacentHTML('afterbegin', '<p class="nav-nada">Nada encontrado.</p>'); return; }
    box.innerHTML = `<p class="nav-res-tit">${icone('pessoa')}Pacientes</p>${pacientes.slice(0, 6).map((p) => `<button type="button" class="nav-item nav-achado nav-pac" data-pac="${esc(p.id)}">${esc(p.nome)}<small>${p.cpf ? `CPF ***.${esc(p.cpf.slice(3, 6))}.${esc(p.cpf.slice(6, 9))}-** · ` : ''}${esc(p.prontuario)}${p.convenio ? ` · ${esc(p.convenio)}` : ''}</small></button>`).join('')}`;
  }, 250);
}

/** Item do menu que representa a tela: o da entrada clicada, o da principal ou o da tela-mãe. */
export function itemDaTab(tab) {
  const nav = estado.nav;
  if (!nav) return null;
  const sel = (id) => nav.querySelector(`.nav-secao .nav-item[data-item="${CSS.escape(id)}"]`);
  const clicada = estado.ativa && estado.lista.find((e) => e.id === estado.ativa);
  if (clicada?.tab === tab) {
    const it = sel(clicada.id) ?? (clicada.mae && sel(clicada.id.split(':').slice(0, 2).join(':')));
    if (it) return it;
  }
  const c = canonica(tab);
  if (!c) return null;
  return sel(c.id) ?? (c.mae ? sel(c.id.split(':').slice(0, 2).join(':')) : null);
}

/** Destaca o item da tela aberta e abre o grupo dele (os outros fecham). */
export function marcarAtivo(tab = estado.reais?.querySelector('button.active')?.dataset.tab) {
  const nav = estado.nav;
  if (!nav) return;
  mostrarContexto(tab);
  nav.querySelectorAll('.nav-item.active').forEach((x) => { x.classList.remove('active'); x.removeAttribute('aria-current'); });
  let it = tab === 'modulo' ? null : itemDaTab(tab);
  if (tab === 'modulo' && estado.moduloAtual) {
    const g = nav.querySelector(`details.nav-group[data-grupo="${CSS.escape(estado.moduloAtual)}"]`);
    if (g) { g.open = true; g.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  if (!it) return;
  it.classList.add('active');
  it.setAttribute('aria-current', 'page');
  const g = it.closest('details.nav-group');
  if (g && !g.open) g.open = true;
  it.scrollIntoView({ block: 'nearest' });
}

/** Abre o grupo de um módulo no menu (clique na roda). */
export function abrirGrupo(id) {
  const g = estado.nav?.querySelector(`details.nav-group[data-grupo="${CSS.escape(id)}"]`);
  if (g) g.open = true;
}

function espelharContadores() {
  const nav = estado.nav;
  if (!nav) return;
  nav.querySelectorAll('.nav-secao .nav-cont.espelho').forEach((x) => x.remove());
  for (const c of estado.reais.querySelectorAll('button[data-tab] .nav-cont.eq-cont')) {
    const it = itemDaTab(c.closest('button').dataset.tab);
    // o indicador aparece uma vez só, à direita do item (ADR-501)
    if (it && !it.querySelector('.nav-cont:not(.ponto)')) it.append(Object.assign(c.cloneNode(true), { className: `${c.className} espelho` }));
  }
}

export { MODULO };
