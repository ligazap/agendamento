// Liga System — mapa de módulos da tela inicial. Vanilla JS, sem dependências.
// As 10 áreas ficam em círculos ao redor do logo, cada uma com a lista dos seus módulos à vista.
// Dados em modules.js; a navegação para as abas fica com quem chama (app.js → initHub).
import { MODULOS } from './modules.js';
import { icone } from './icones.js';

/** Ordem no mapa, no sentido horário a partir do topo. Áreas novas no modules.js entram no fim. */
const ORDEM = ['sadt', 'hotelaria', 'apoio', 'suprimentos', 'faturamento', 'financeiro', 'controladoria', 'gerencial', 'atendimento', 'assistencial'];
/** Perfis da fileira de botões: destacam as áreas que cada um mais usa (só visual; permissões ficam na API).
 *  Médico e Gestor ainda não são papéis de login, mas servem para destacar as áreas deles. */
const PERFIS = [
  ['todos', 'Todos', []],
  ['recepcao', 'Recepção', ['atendimento', 'hotelaria', 'faturamento']],
  ['medico', 'Médico', ['assistencial', 'sadt', 'atendimento']],
  ['farmacia', 'Farmácia', ['suprimentos', 'sadt', 'assistencial']],
  ['faturamento', 'Faturamento', ['faturamento', 'financeiro', 'controladoria']],
  ['gestor', 'Gestor', ['gerencial', 'controladoria', 'financeiro', 'hotelaria']],
  ['admin', 'Administrador', []],
];
const NOME_PAPEL = Object.fromEntries(PERFIS.map(([k, n]) => [k, n]));

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Busca sem acento e sem caixa: "farmacia" acha "Farmácia". */
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Nome curto para caber no círculo; o nome inteiro fica no title e no painel. */
const curto = (n) => n.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+\/\s+(Médicos|Camas|Guias|Acreditação|Emergência Interna)$/, '').replace(/\s+/g, ' ').trim();

const AREAS = [...ORDEM.map((id) => MODULOS.find((m) => m.id === id)).filter(Boolean), ...MODULOS.filter((m) => !ORDEM.includes(m.id))];
const TOTAL_SUBS = AREAS.reduce((n, m) => n + m.subs.length, 0);
const TOTAL_INTEGRADOS = AREAS.reduce((n, m) => n + m.subs.filter((s) => s.status === 'integrado').length, 0);

// Geometria do mapa (unidades do viewBox 0 0 100 102).
const R = 39, CX = 50, CY = 51;   // raio do anel: 39% deixa um respiro entre círculos vizinhos
const angulo = (i) => -90 + (360 / AREAS.length) * i;
function pos(i) {
  const a = angulo(i) * (Math.PI / 180);
  return { x: +(CX + R * Math.cos(a)).toFixed(2), y: +((CY + R * Math.sin(a)) / 1.02).toFixed(2) };
}

/**
 * Desenha o mapa em `root`.
 *  navigate(ir): leva à aba/filtro do submódulo integrado.
 *  getRole(): papel de quem está logado (submódulos com role diferente aparecem como restritos).
 */
export function initHub(root, { navigate, getRole }) {
  const papel = () => getRole?.() ?? '';
  let perfil = 'todos';

  const petalas = AREAS.map((_, i) => `<ellipse cx="${CX}" cy="${CY - 30}" rx="7.5" ry="15" transform="rotate(${angulo(i + 0.5) + 90} ${CX} ${CY})"/>`).join('');

  root.innerHTML = `
    <div class="hub">
      <h1 class="sr-only">Módulos do Liga System: ${AREAS.length} áreas, ${TOTAL_SUBS} módulos, ${TOTAL_INTEGRADOS} em uso</h1>
      <div class="hub-head">
        <label class="hub-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <span class="sr-only">Buscar módulo</span>
          <input id="hubBusca" type="search" placeholder="Buscar módulo, ex.: glosas" autocomplete="off">
        </label>
        <div class="hub-roles" id="hubPerfis" role="group" aria-label="Destacar as áreas do perfil">
          ${PERFIS.map(([k, n]) => `<button type="button" data-perfil="${k}" aria-pressed="${k === 'todos'}">${esc(n)}</button>`).join('')}
        </div>
      </div>
      <p class="hub-hint" id="hubDica" aria-live="polite"></p>
      <div class="hub-stage">
        <div class="hub-map" id="hubMapa">
          <svg class="hub-petals" viewBox="0 0 100 102" aria-hidden="true"><circle class="hub-ring" cx="${CX}" cy="${CY}" r="${R}"/>${petalas}</svg>
          <div class="hub-core">
            <div>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="7" fill="#1a86bd"/><path d="M12 6v12M6 12h12" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>
              <b>Liga System</b>
              <span>Gestão hospitalar</span>
            </div>
          </div>
          ${AREAS.map((m, i) => { const p = pos(i); return `
          <section class="hub-area${m.subs.length > 8 ? ' is-big' : ''}" data-area="${m.id}" style="left:${p.x}%;top:${p.y}%" aria-labelledby="hubA_${m.id}">
            <h2 id="hubA_${m.id}" title="${esc(m.descricao)}">${icone(m.icone, 'hub-ico')}<span>${esc(m.nome)}</span></h2>
            <ul>${m.subs.map((s, k) => `<li><button type="button" data-area="${m.id}" data-k="${k}" class="${estado(s)}" title="${esc(`${s.nome}: ${s.desc}`)}">${esc(curto(s.nome))}</button></li>`).join('')}</ul>
          </section>`; }).join('')}
        </div>
      </div>
      <p class="hub-legend"><span><i class="dot dot-ok"></i> Em uso: abre a tela</span><span><i class="dot dot-soon"></i> Em breve</span></p>
      <dialog class="hub-dialog" id="hubDialogo" aria-labelledby="hubDTit">
        <div class="hub-dialog-head"><p id="hubDArea"></p><h3 id="hubDTit"></h3></div>
        <div class="hub-dialog-body">
          <p id="hubDDesc"></p>
          <p class="hub-dialog-note" id="hubDNota"></p>
          <p class="hub-dialog-sub">Outros módulos da área</p>
          <div class="hub-sibs" id="hubDIrmaos"></div>
          <div class="hub-dialog-btns">
            <button type="button" class="primary" id="hubDAbrir">Abrir módulo</button>
            <button type="button" id="hubDFechar">Fechar</button>
          </div>
        </div>
      </dialog>
    </div>`;

  function estado(s) {
    if (s.status !== 'integrado') return 'st-soon';
    return s.role && s.role !== papel() ? 'st-locked' : 'st-ok';
  }

  const $ = (s) => root.querySelector(s);
  const porId = Object.fromEntries(AREAS.map((m) => [m.id, m]));
  const dialogo = $('#hubDialogo');
  let atual = null;   // { m, k } do painel aberto

  /** Um clique: módulo em uso abre a tela; em breve ou restrito mostra o painel com o porquê. */
  function escolher(id, k) {
    const m = porId[id]; const s = m?.subs[k];
    if (!s) return;
    if (estado(s) === 'st-ok') { fechar(); navigate(s.ir); return; }
    mostrar(m, k);
  }

  function mostrar(m, k) {
    const s = m.subs[k];
    const st = estado(s);
    atual = { m, k };
    $('#hubDArea').textContent = m.nome;
    $('#hubDTit').textContent = s.nome;
    $('#hubDDesc').textContent = s.desc;
    $('#hubDNota').textContent = st === 'st-ok' ? ''
      : st === 'st-locked' ? `Só para o perfil ${NOME_PAPEL[s.role] ?? s.role}. Peça acesso ao administrador do hospital.`
      : 'Módulo previsto no roteiro do Liga System. Ainda sem tela no sistema.';
    $('#hubDNota').hidden = st === 'st-ok';
    $('#hubDAbrir').hidden = st !== 'st-ok';
    $('#hubDIrmaos').innerHTML = m.subs.map((o, j) => (j === k ? '' : `<button type="button" class="${estado(o)}" data-area="${m.id}" data-k="${j}">${esc(curto(o.nome))}</button>`)).join('');
    if (!dialogo.open) { if (dialogo.showModal) dialogo.showModal(); else dialogo.setAttribute('open', ''); }
    (st === 'st-ok' ? $('#hubDAbrir') : $('#hubDFechar')).focus();
  }

  function fechar() {
    if (dialogo.open) { if (dialogo.close) dialogo.close(); else dialogo.removeAttribute('open'); }
    atual = null;
  }

  $('#hubMapa').addEventListener('click', (ev) => {
    const b = ev.target.closest('li button');
    if (b) escolher(b.dataset.area, Number(b.dataset.k));
  });
  $('#hubDIrmaos').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b) escolher(b.dataset.area, Number(b.dataset.k));
  });
  $('#hubDAbrir').addEventListener('click', () => { const a = atual; fechar(); if (a) navigate(a.m.subs[a.k].ir); });
  $('#hubDFechar').addEventListener('click', fechar);
  dialogo.addEventListener('click', (ev) => { if (ev.target === dialogo) fechar(); });

  // ---------------------------------------------------------------- busca e destaque por papel
  const busca = $('#hubBusca');

  function aplicar() {
    const q = norm(busca.value);
    const areasPapel = PERFIS.find(([k]) => k === perfil)?.[2] ?? [];
    let achados = 0;
    root.querySelectorAll('.hub-area').forEach((el) => {
      const m = porId[el.dataset.area];
      let algum = false;
      el.querySelectorAll('li button').forEach((b) => {
        const s = m.subs[Number(b.dataset.k)];
        const hit = Boolean(q) && norm(`${s.nome} ${s.desc}`).includes(q);
        b.classList.toggle('is-hit', hit);
        if (hit) { algum = true; achados += 1; }
      });
      const areaBate = Boolean(q) && norm(`${m.nome} ${m.descricao}`).includes(q);
      el.classList.toggle('is-dim', q ? !(algum || areaBate) : areasPapel.length > 0 && !areasPapel.includes(m.id));
    });
    const texto = busca.value.trim();
    $('#hubDica').textContent = q
      ? (achados ? `${achados} módulo${achados > 1 ? 's' : ''} com “${texto}”. Enter abre o primeiro.` : `Nenhum módulo com “${texto}”.`)
      : areasPapel.length ? `Destacando as áreas que o perfil ${NOME_PAPEL[perfil]} mais usa.` : '';
  }

  busca.addEventListener('input', aplicar);
  busca.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const b = root.querySelector('.hub-area li button.is-hit');
      if (b) escolher(b.dataset.area, Number(b.dataset.k));
    } else if (ev.key === 'Escape' && busca.value) { ev.stopPropagation(); busca.value = ''; aplicar(); }
  });

  $('#hubPerfis').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-perfil]');
    if (!b) return;
    perfil = b.dataset.perfil;
    root.querySelectorAll('#hubPerfis [data-perfil]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    aplicar();
  });

  aplicar();
  return { fechar };
}
