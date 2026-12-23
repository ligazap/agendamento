// Liga System — menu lateral (ADR-480). Monta seções, módulos e telas a partir de navegacao.js (fonte única).
// Os botões originais de #tabs (data-tab, data-role…) continuam no DOM, guardados num contêiner oculto: app.js segue tratando
// clique, permissão e carga de cada tela por eles. O menu visível é feito de itens que chamam irPara(ir) do app.js.

import { icone } from './icones.js';
import {
  PLANOS, SECOES, MODULOS, MODULO, PERFIS, entradas, planoDoHospital, contratado, nomePlano,
} from './navegacao.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Telas internas da navegação: não entram no menu nem na checagem de licença. */
const INTERNAS = new Set(['modulo', 'naocontratado']);
const LS_PERFIL = 'lsPerfilVista';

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

  // Busca de telas: lista as telas que batem (principais e filhas), Enter abre a primeira.
  const busca = document.createElement('label');
  busca.className = 'nav-search';
  busca.innerHTML = '<span class="sr-only">Buscar tela</span><input type="search" id="navBusca" placeholder="Buscar tela…" autocomplete="off" aria-controls="tabs">';
  nav.before(busca);
  const campo = busca.querySelector('input');
  campo.addEventListener('input', () => desenharBusca(campo.value));
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { const b = nav.querySelector('.nav-resultados .nav-item'); if (b) { ev.preventDefault(); b.click(); } }
    else if (ev.key === 'Escape' && campo.value) { campo.value = ''; desenharBusca(''); }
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
  const abrirMenu = (sim) => { header.classList.toggle('is-open', sim); toggle.setAttribute('aria-expanded', String(sim)); };
  toggle.addEventListener('click', () => abrirMenu(!header.classList.contains('is-open')));

  nav.addEventListener('click', (ev) => {
    const it = ev.target.closest('.nav-item');
    if (it) {
      const e = estado.lista.find((x) => x.id === it.dataset.item);
      if (e) { estado.ativa = e.id; if (campo.value) { campo.value = ''; desenharBusca(''); } ir(e.ir); abrirMenu(false); }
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

function item(e, classe = '') {
  return `<button type="button" class="nav-item${classe}" data-item="${esc(e.id)}" data-aba="${esc(e.tab)}">${esc(e.nome)}</button>`;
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
      if (s.id === 'inicio') return its.map((e) => item(e, ' nav-home')).join('');
      if (s.plana) return `<div class="nav-items nav-plana" data-grupo="${m.id}">${its.map((e) => item(e)).join('')}</div>`;
      return `<details class="nav-group" data-grupo="${m.id}"${abertos.has(m.id) ? ' open' : ''}><summary><span class="nav-label">${icone(m.icone)}${esc(m.nome)}</span></summary>
        <div class="nav-items">${its.map((e) => item(e)).join('')}</div></details>`;
    }).join('');
    if (!blocos) continue;
    html.push(`<div class="nav-secao" data-secao="${s.id}" role="group" aria-label="${esc(s.nome)}"><span class="nav-secao-tit" aria-hidden="true">${esc(s.nome)}</span>${blocos}</div>`);
    if (s.id === 'inicio') html.push('<div class="nav-atalhos"></div>');
  }
  const perfil = PERFIS.find((p) => p.id === estado.perfil);
  const aviso = filtro ? `<div class="nav-perfil" role="status">Vista: <b>${esc(perfil.nome)}</b><button type="button" class="nav-perfil-limpar" data-perfil-limpar>mostrar tudo</button></div>` : '';
  nav.querySelectorAll(':scope > :not(.nav-reais)').forEach((x) => x.remove());
  nav.insertAdjacentHTML('beforeend', aviso + html.join('') + '<div class="nav-resultados" hidden role="list" aria-label="Telas encontradas"></div>');
  espelharContadores();
  marcarAtivo();
  document.dispatchEvent(new CustomEvent('ls:menu'));
}

function desenharBusca(valor) {
  const nav = estado.nav;
  const q = norm(valor);
  const res = nav.querySelector('.nav-resultados');
  nav.classList.toggle('is-filtering', Boolean(q));
  if (!res) return;
  res.hidden = !q;
  if (!q) { res.innerHTML = ''; return; }
  const achadas = estado.lista.filter((e) => liberada(e) && e.secao.id !== 'inicio'
    && norm(`${e.nome} ${e.modulo.nome} ${e.mae?.nome ?? ''}`).includes(q));
  const vistos = new Set();
  const unicas = achadas.filter((e) => { const k = `${e.nome}|${e.tab}`; if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 25);
  res.innerHTML = unicas.length
    ? unicas.map((e) => `<button type="button" class="nav-item nav-achado" data-item="${esc(e.id)}" data-aba="${esc(e.tab)}">${esc(e.nome)}<small>${esc(e.modulo.nome)}${e.mae ? ` › ${esc(e.mae.nome)}` : ''}</small></button>`).join('')
    : '<p class="nav-nada">Nenhuma tela com esse nome.</p>';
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
    if (it) it.append(Object.assign(c.cloneNode(true), { className: `${c.className} espelho` }));
  }
}

export { MODULO };
