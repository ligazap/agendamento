// Croft — tabelas inteligentes (ADR-350): toda tabela das telas ganha, sem mexer em cada tela,
// ordenação pela coluna, filtro ao digitar, contagem de linhas e exportação em CSV (abre no Excel/LibreOffice).
// Observa o <main>: tabelas desenhadas depois (ao atualizar a tela) são melhoradas na hora.

const MIN_LINHAS = 2;   // tabela com uma linha só não precisa de filtro
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const texto = (td) => (td?.innerText ?? td?.textContent ?? '').replace(/\s*\n+\s*/g, ' · ').trim();

/** Valor comparável: número (1.234,56 / 12 fa / R$ 10), data dd/mm/aaaa (com hora), ou texto. */
function chave(s) {
  const t = s.trim();
  const d = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ ,]+(\d{2}):(\d{2}))?/);
  if (d) return [0, Number(`${d[3]}${d[2]}${d[1]}${d[4] ?? '00'}${d[5] ?? '00'}`)];
  const h = t.match(/^(\d{2}):(\d{2})/);
  if (h) return [0, Number(h[1]) * 60 + Number(h[2])];
  const n = t.replace(/^R\$\s*/, '').match(/^-?[\d.]+(,\d+)?/);
  if (n && /\d/.test(n[0])) return [0, Number(n[0].replace(/\./g, '').replace(',', '.'))];
  return [1, norm(t)];
}

function linhasDe(tb) { return [...tb.tBodies[0]?.rows ?? []].filter((r) => !(r.cells.length === 1 && r.cells[0].colSpan > 1)); }

function csv(tb, nome) {
  const ths = [...tb.tHead.rows[0].cells];
  const usar = ths.map((th) => th.textContent.trim() !== '' && !th.hidden);            // coluna de botões (sem título) fica de fora
  const cel = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const linhas = [ths.filter((_, i) => usar[i]).map((th) => cel(th.textContent.trim())).join(';')];
  linhasDe(tb).filter((r) => !r.hidden).forEach((r) => linhas.push([...r.cells].filter((_, i) => usar[i]).map((td) => cel(texto(td))).join(';')));
  const blob = new Blob(['\ufeff' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${nome}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// colunas visíveis (ADR-366): escolha guardada por tela e pelo conjunto de títulos da tabela
const LS_COLS = 'lsColunas';
const lerCols = () => { try { return JSON.parse(localStorage.getItem(LS_COLS) ?? '{}') ?? {}; } catch { return {}; } };
function colunas(tb, barra, nome) {
  const ths = [...tb.tHead.rows[0].cells];
  const titulos = ths.map((th) => th.textContent.trim());
  const chaveT = `${nome}|${titulos.join('|')}`;
  const aplicar = (ocultas) => {
    [...tb.rows].forEach((r) => { if (r.cells.length === ths.length) [...r.cells].forEach((c, i) => { c.hidden = ocultas.includes(titulos[i]) && titulos[i] !== ''; }); });
    barra.querySelector('.tb-cols').textContent = ocultas.length ? `Colunas (${ocultas.length} oculta${ocultas.length > 1 ? 's' : ''})` : 'Colunas';
  };
  let ocultas = (lerCols()[chaveT] ?? []).filter((t) => titulos.includes(t));
  aplicar(ocultas);
  const botao = barra.querySelector('.tb-cols'), menu = barra.querySelector('.tb-cols-menu');
  const nomeadas = titulos.filter(Boolean);
  if (nomeadas.length < 3) { botao.parentElement.remove(); return; }
  menu.innerHTML = nomeadas.map((t) => `<label><input type="checkbox" value="${t.replace(/"/g, '&quot;')}"> ${t.replace(/</g, '&lt;')}</label>`).join('');
  const sync = () => menu.querySelectorAll('input').forEach((c) => { c.checked = !ocultas.includes(c.value); });
  botao.addEventListener('click', () => { menu.hidden = !menu.hidden; botao.setAttribute('aria-expanded', String(!menu.hidden)); sync(); });
  menu.addEventListener('change', (ev) => {
    const t = ev.target.value;
    ocultas = ev.target.checked ? ocultas.filter((x) => x !== t) : [...ocultas, t];
    if (ocultas.length >= nomeadas.length) { ocultas = ocultas.filter((x) => x !== t); ev.target.checked = true; return; }   // ao menos uma coluna
    const todas = lerCols(); if (ocultas.length) todas[chaveT] = ocultas; else delete todas[chaveT];
    try { localStorage.setItem(LS_COLS, JSON.stringify(todas)); } catch { /* sem guardar */ }
    aplicar(ocultas);
  });
  document.addEventListener('click', (ev) => { if (!menu.hidden && !ev.target.closest('.tb-cols-box')) { menu.hidden = true; botao.setAttribute('aria-expanded', 'false'); } });
}

/** Cabeçalho fixo ao rolar a página (ADR-678): só quando nenhuma caixa em volta rola por conta própria (senão ele desceria sobre as linhas). */
function cabecalhoFixo(tb) {
  for (let el = tb.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.matches('.gaveta-corpo')) break;
    const o = getComputedStyle(el);
    if (/auto|scroll|hidden/.test(`${o.overflowX} ${o.overflowY}`)) return;
  }
  tb.dataset.cabFixo = '1';
}

function melhorar(tb) {
  if (tb.dataset.inteligente || !tb.tHead?.rows[0] || tb.closest('dialog, [data-tb-fora], .tbv-tab, .md-cartoes, .ag-grade, .ha-tabela, .aa-grade-dia')) return;
  const linhas = linhasDe(tb);
  if (linhas.length < (tb.closest('[data-tb-simples]') ? 9 : MIN_LINHAS)) return;   // lista curta dentro de um resumo (ADR-707): sem a barra
  tb.dataset.inteligente = '1';
  const sec = tb.closest('.tab');
  const nome = (sec?.id ?? 'tabela').replace(/^tab-/, '');

  const barra = document.createElement('div');
  barra.className = 'tb-barra';
  barra.innerHTML = `<label class="tb-filtro"><span class="sr-only">Filtrar a tabela</span>
      <input type="search" placeholder="Filtrar ${linhas.length} linha(s)…" autocomplete="off" data-tb-ignorar></label>
    <span class="tb-conta" aria-live="polite">${linhas.length} linha(s)</span>
    <span class="tb-cols-box"><button type="button" class="sm tb-cols" aria-expanded="false" title="Escolher as colunas visíveis">Colunas</button><span class="tb-cols-menu" hidden></span></span>
    <button type="button" class="sm tb-csv" title="Baixar o que está na tela em CSV">Exportar CSV</button>`;
  tb.before(barra);
  const campo = barra.querySelector('input');
  const conta = barra.querySelector('.tb-conta');
  campo.addEventListener('input', () => {
    const q = norm(campo.value.trim());
    let vis = 0;
    linhasDe(tb).forEach((r) => { const ok = !q || norm(r.textContent).includes(q); r.hidden = !ok; if (ok) vis += 1; });
    conta.textContent = q ? `${vis} de ${linhasDe(tb).length} linha(s)` : `${linhasDe(tb).length} linha(s)`;
  });
  cabecalhoFixo(tb);
  barra.querySelector('.tb-csv').addEventListener('click', () => csv(tb, nome));
  colunas(tb, barra, nome);

  [...tb.tHead.rows[0].cells].forEach((th, i) => {
    if (!th.textContent.trim()) return;
    th.classList.add('tb-ordena');
    th.tabIndex = 0;
    th.setAttribute('aria-sort', 'none');
    th.title = 'Ordenar por esta coluna';
    const ordenar = () => {
      const asc = th.getAttribute('aria-sort') !== 'ascending';
      [...th.parentElement.cells].forEach((x) => x.setAttribute('aria-sort', 'none'));
      th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
      const corpo = tb.tBodies[0];
      linhasDe(tb).map((r) => [chave(texto(r.cells[i])), r])
        .sort(([a], [b]) => (a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)) * (asc ? 1 : -1))
        .forEach(([, r]) => corpo.append(r));
    };
    th.addEventListener('click', ordenar);
    th.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ordenar(); } });
  });
}

/** Marca as tabelas que não cabem na largura (ADR-678); primeiro mede todas, depois marca, para não recalcular a página a cada uma. */
function marcarLargas(raiz) {
  const tbs = [...raiz.querySelectorAll('.tab:not([hidden]) table')].filter((t) => t.offsetParent !== null && !t.closest('dialog, .aa-grade-dia, .aa-tabela, .ha-tabela'));
  const antes = tbs.map((t) => 'larga' in t.dataset);
  tbs.forEach((t, i) => { if (antes[i]) delete t.dataset.larga; });
  const largas = tbs.filter((t) => {
    const e = getComputedStyle(t.parentElement);
    if (/auto|scroll/.test(e.overflowX)) return false;
    return t.offsetWidth > t.parentElement.clientWidth - parseFloat(e.paddingLeft) - parseFloat(e.paddingRight) + 1;
  });
  largas.forEach((t) => { t.dataset.larga = '1'; });
}

export function iniciarTabelas(raiz = document.querySelector('main')) {
  if (!raiz) return;
  let pendente = false;
  const varrer = () => { pendente = false; raiz.querySelectorAll('.tab table').forEach(melhorar); marcarLargas(raiz); };
  addEventListener('resize', () => { if (!pendente) { pendente = true; requestAnimationFrame(varrer); } });
  new MutationObserver(() => { if (!pendente) { pendente = true; requestAnimationFrame(varrer); } }).observe(raiz, { childList: true, subtree: true });
  varrer();
}
