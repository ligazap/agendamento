// Liga System — roda de módulos da tela inicial e página de cada módulo (ADR-480). Vanilla JS, sem dependências.
// Os 11 módulos ficam em círculos ao redor do logo, só com nome e ícone. O clique abre #/modulo/<id>: a página do módulo
// com as telas em cartões; o mesmo grupo abre no menu. Módulo fora do plano fica cinza, com cadeado, e não abre.
// Dados em navegacao.js; plano, papel e filtro de perfil em menu.js.
import { RODA, MODULO, SECAO, PERFIS, nomePlano, contratado } from './navegacao.js';
import { icone } from './icones.js';
import {
  norm, todas, liberada, moduloContratado, definirPerfil, perfilVista, modulosDoPerfil, ir, rotulo, abrirGrupo, plano,
} from './menu.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Geometria do mapa (unidades do viewBox 0 0 100 102).
const R = 39, CX = 50, CY = 51;
const angulo = (i) => -90 + (360 / RODA.length) * i;
function pos(i) {
  const a = angulo(i) * (Math.PI / 180);
  return { x: +(CX + R * Math.cos(a)).toFixed(2), y: +((CY + R * Math.sin(a)) / 1.02).toFixed(2) };
}

export const abrirModulo = (id) => { location.hash = `#/modulo/${id}`; };

/** Desenha a roda em `root`. */
export function initHub(root) {
  const petalas = RODA.map((_, i) => `<ellipse cx="${CX}" cy="${CY - 30}" rx="7.5" ry="15" transform="rotate(${angulo(i + 0.5) + 90} ${CX} ${CY})"/>`).join('');
  root.innerHTML = `
    <div class="hub">
      <h1 class="sr-only">Módulos do Liga System</h1>
      <div class="hub-head">
        <label class="hub-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <span class="sr-only">Buscar módulo ou tela</span>
          <input id="hubBusca" type="search" placeholder="Buscar módulo, ex.: glosas" autocomplete="off">
        </label>
        <div class="hub-roles" id="hubPerfis" role="group" aria-label="Filtrar módulos e menu por perfil">
          ${PERFIS.map((p) => `<button type="button" data-perfil="${p.id}" aria-pressed="false">${esc(p.nome)}</button>`).join('')}
        </div>
      </div>
      <div class="hub-hint" id="hubDica" aria-live="polite"></div>
      <div class="hub-stage">
        <div class="hub-map" id="hubMapa">
          <svg class="hub-petals" viewBox="0 0 100 102" aria-hidden="true"><circle class="hub-ring" cx="${CX}" cy="${CY}" r="${R}"/>${petalas}</svg>
          <div class="hub-core"><div>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="7" fill="#1a86bd"/><path d="M12 6v12M6 12h12" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>
            <b>Liga System</b><span>Gestão hospitalar</span>
          </div></div>
          ${RODA.map((m, i) => { const p = pos(i); return `<button type="button" class="hub-area" data-area="${m.id}" style="left:${p.x}%;top:${p.y}%">
            ${icone(m.icone, 'hub-ico')}<span class="hub-nome">${esc(m.nome)}</span><span class="hub-plano"></span></button>`; }).join('')}
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const busca = $('#hubBusca');

  /** Licença em cada círculo: fora do plano fica cinza, com cadeado e o plano que libera. */
  function licencas() {
    root.querySelectorAll('.hub-area').forEach((el) => {
      const m = MODULO[el.dataset.area];
      const ok = moduloContratado(m);
      el.classList.toggle('is-locked', !ok);
      el.setAttribute('aria-disabled', String(!ok));
      el.querySelector('.hub-plano').innerHTML = ok ? '' : `${icone('cadeado', 'hub-cadeado')}Disponível no plano ${esc(nomePlano(m.plano))}`;
      el.setAttribute('aria-label', ok ? `Abrir o módulo ${m.nome}` : `${m.nome}: não contratado. Disponível no plano ${nomePlano(m.plano)}`);
      el.title = ok ? m.descricao : `Disponível no plano ${nomePlano(m.plano)}`;
    });
  }

  function aplicar() {
    const q = norm(busca.value);
    const filtro = modulosDoPerfil();
    root.querySelectorAll('#hubPerfis [data-perfil]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.perfil === perfilVista())));
    // telas que batem com a busca (só de módulos contratados e liberadas para o papel)
    const telas = q ? todas().filter((e) => e.modulo.roda && liberada(e) && norm(`${e.nome} ${e.mae?.nome ?? ''}`).includes(q)) : [];
    const vistos = new Set();
    const unicas = telas.filter((e) => { const k = `${e.nome}|${e.modulo.id}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
    root.querySelectorAll('.hub-area').forEach((el) => {
      const m = MODULO[el.dataset.area];
      const ok = moduloContratado(m);
      const bate = ok && (norm(`${m.nome} ${m.descricao}`).includes(q) || unicas.some((e) => e.modulo.id === m.id));
      el.classList.toggle('is-hit', Boolean(q) && bate);
      el.classList.toggle('is-dim', q ? !bate : Boolean(filtro) && !filtro.includes(m.id));
    });
    const texto = busca.value.trim();
    if (q) {
      $('#hubDica').innerHTML = unicas.length
        ? `<span>${unicas.length} tela(s) com “${esc(texto)}”. Enter abre a primeira:</span> ${unicas.slice(0, 8).map((e) => `<button type="button" class="hub-tela" data-item="${esc(e.id)}">${esc(e.nome)}<small>${esc(e.modulo.nome)}</small></button>`).join('')}`
        : `Nenhuma tela com “${esc(texto)}” nos módulos contratados.`;
    } else {
      const p = PERFIS.find((x) => x.id === perfilVista());
      $('#hubDica').textContent = filtro ? `Destacando os módulos que o perfil ${p.nome} mais usa; o menu mostra só eles.` : '';
    }
  }

  $('#hubMapa').addEventListener('click', (ev) => {
    const el = ev.target.closest('.hub-area');
    if (!el || el.classList.contains('is-locked')) return;
    abrirModulo(el.dataset.area);
  });
  $('#hubDica').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-item]');
    const e = b && todas().find((x) => x.id === b.dataset.item);
    if (e) ir(e.ir);
  });
  busca.addEventListener('input', aplicar);
  busca.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const b = $('#hubDica [data-item]');
      if (b) { b.click(); return; }
      const m = root.querySelector('.hub-area.is-hit:not(.is-locked)');
      if (m) abrirModulo(m.dataset.area);
    } else if (ev.key === 'Escape' && busca.value) { ev.stopPropagation(); busca.value = ''; aplicar(); }
  });
  $('#hubPerfis').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-perfil]');
    if (b) definirPerfil(b.dataset.perfil);
  });
  document.addEventListener('ls:perfil', aplicar);
  document.addEventListener('ls:menu', () => { licencas(); aplicar(); });
  licencas();
  aplicar();
}

/** Página do módulo em `alvo`: caminho, descrição e as telas principais em cartões (as filhas logo abaixo de cada uma). */
export function paginaModulo(alvo, id) {
  const m = MODULO[id];
  if (!m || !alvo) return false;
  const filhasLiberadas = (i) => todas().filter((e) => !e.principal && e.id.startsWith(`${m.id}:${i}:`) && liberada(e));
  const cartoes = m.telas.map((t, i) => {
    const e = todas().find((x) => x.id === `${m.id}:${i}`);
    if (!e) return '';
    if (!liberada(e)) {
      // fora do plano: cinza, com cadeado; sem acesso pelo papel: não aparece
      if (moduloContratado(m) && !contratado(e.plano, plano().plano)) {
        return `<div class="mod-cartao is-locked" aria-disabled="true"><span class="mod-tit">${icone('cadeado')}${esc(t.nome)}</span>
          <span class="mod-desc">Disponível no plano ${esc(nomePlano(e.plano))}</span></div>`;
      }
      return '';
    }
    const filhas = filhasLiberadas(i);
    return `<div class="mod-cartao"><button type="button" class="mod-abrir" data-item="${esc(e.id)}"><span class="mod-tit">${esc(t.nome)}</span>
      <span class="mod-desc">${esc(t.desc ?? '')}</span></button>
      ${filhas.length ? `<details class="mod-filhas"><summary>Mais ${filhas.length} tela${filhas.length > 1 ? 's' : ''}</summary>
        <div class="mod-chips">${filhas.map((f) => `<button type="button" data-item="${esc(f.id)}">${esc(rotulo(f.tab))}</button>`).join('')}</div></details>` : ''}</div>`;
  }).join('');
  alvo.innerHTML = `<header class="mod-cab">
      <nav class="tela-trilha" aria-label="Você está em"><ol><li><a href="#/inicio">Liga System</a></li><li>${esc(SECAO[m.secao]?.nome ?? '')}</li><li aria-current="page">${esc(m.nome)}</li></ol></nav>
      <h1 class="mod-titulo">${icone(m.icone)}${esc(m.nome)}</h1>
      <p class="muted small">${esc(m.descricao ?? '')}</p></header>
    <div class="mod-grade">${cartoes || '<p class="muted">Nenhuma tela deste módulo liberada para o seu perfil.</p>'}</div>`;
  alvo.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', () => {
    const e = todas().find((x) => x.id === b.dataset.item);
    if (e) ir(e.ir);
  }));
  abrirGrupo(id);
  return true;
}
