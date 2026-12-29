// Croft — sobrevida (ADR-712): curvas de Kaplan-Meier das fichas do RHC, quem está sem contato e o registro do último contato.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, C = null, L = null, P = null, olho = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const num = (v) => String(v).replace('.', ',');
const pct = (v) => (v == null ? '—' : `${num(v)}%`);
const est = (e) => (e === 'desconhecido' ? 'estádio desconhecido' : e === 'nao_se_aplica' ? 'estádio não se aplica' : e ? `estádio ${e}` : 'sem estádio');
const podeRegistrar = () => ['recepcao', 'admin'].includes(G.getMe()?.papel);

export async function carregarSobrevida() {
  const f = $('#sbvFiltros').elements, q = new URLSearchParams({ comparar: f.comparar.value });
  for (const k of ['tumor', 'estadio', 'de', 'ate']) if (f[k].value && !f[k].disabled) q.set(k, f[k].value);
  [C, L] = await Promise.all([G.api('GET', `/survival?${q}`), G.api('GET', '/survival/overdue')]);
  const antes = f.tumor.value; f.tumor.innerHTML = `<option value="">Todos</option>${C.tumores.map((t) => `<option value="${t.codigo}">${t.codigo} (${t.n})</option>`).join('')}`; f.tumor.value = antes;
  desenhar(); listas();
}
function desenhar() {
  $('#sbvResumo').innerHTML = `<div><b>${C.casos}</b><span>casos na análise</span></div><div><b>${C.obitos}</b><span>óbitos</span></div><div><b>${C.em_dia_pct == null ? '—' : `${C.em_dia_pct}%`}</b><span>dos vivos com contato em dia</span></div><div class="${C.vivos_sem_contato ? 'err' : ''}"><b>${C.vivos_sem_contato}</b><span>vivos sem contato há mais de 1 ano</span></div>`;
  const fora = [[C.fora.in_situ, 'in situ'], [C.fora.autopsia, 'diagnosticado(s) por autópsia'], [C.fora.data_incoerente, 'com óbito antes do diagnóstico'], [C.fora.sem_estadio, 'sem estádio'], [C.fora.outros_tumores, 'de outros tumores']].filter(([n]) => n);
  const poucos = C.grupos.filter((g) => g.poucos).map((g) => g.nome);
  $('#sbvCurvas').innerHTML = C.grupos.length ? `<figure class="card sbv-fig"><figcaption><b>Sobrevida global desde o diagnóstico</b><span class="sub">Pacientes vivos (%), por meses. O traço na curva marca quem estava vivo no último contato.</span></figcaption>
      ${C.grupos.length > 1 ? `<ul class="sbv-leg">${C.grupos.map((g) => `<li class="sbv-s${g.ordem + 1}"><i aria-hidden="true"></i>${esc(g.nome)} <span class="sub">${g.n} caso(s)</span></li>`).join('')}</ul>` : ''}<div id="sbvGraf" class="sbv-graf"></div></figure>
      ${poucos.length ? `<p class="notice warn">Poucos casos (menos de ${C.regras.MIN_GRUPO}) em: ${esc(poucos.join(', '))}. A curva pode mudar muito com um único óbito.</p>` : ''}
      ${C.em_dia_pct != null && C.em_dia_pct < 80 ? `<p class="notice warn">Só ${C.em_dia_pct}% dos vivos têm contato no último ano. Como os óbitos chegam e os vivos sem contato somem, a curva tende a parecer pior do que é.</p>` : ''}
      ${G.table([['Grupo', (g) => esc(g.nome)], ['Casos', (g) => g.n], ['Óbitos', (g) => g.obitos], ['Mediana', (g) => (g.mediana_meses == null ? 'não atingida' : `${num(g.mediana_meses)} meses`)],
        ...[12, 24, 36, 60].map((m, i) => [`${m} meses`, (g) => { const x = g.marcos[i]; return `${pct(x.sobrevida)}<div class="sub">${x.ic ? `${num(x.ic[0])} a ${num(x.ic[1])}; ` : ''}${x.em_risco} em risco</div>`; }])], C.grupos)}
      <p class="muted small">Abaixo da porcentagem, o intervalo de confiança de 95%. "Em risco" é quantos ainda estavam em observação.${fora.length ? ` Fora ${C.fora.sem_estadio || C.fora.outros_tumores ? 'destas curvas' : 'da análise'}: ${fora.map(([n, t]) => `${n} ${t}`).join(', ')}.` : ''} A comparação é descritiva: não prova que um grupo vive mais por causa do tratamento.</p>`
    : '<p class="muted estado-vazio">Nenhum caso com estes filtros. As curvas usam as fichas de Estadiamento e RHC.</p>';
  olho?.disconnect(); const alvo = $('#sbvGraf'); if (!alvo) return;
  let larg = 0; const medir = () => { const w = Math.round(alvo.clientWidth); if (w && Math.abs(w - larg) > 4) { larg = w; pintar(alvo, w); } };
  medir(); olho = new ResizeObserver(medir); olho.observe(alvo);
}
/** Curva em degraus. O eixo vai até o último contato, com teto de 10 anos. */
function pintar(el, W) {
  const H = W < 520 ? 260 : 320, E = 40, D = C.grupos.length > 1 ? 66 : 18, T = 12, B = 40, maior = Math.max(12, ...C.grupos.map((g) => g.seguimento_meses)), fim = Math.min(120, Math.ceil(maior / 12) * 12);
  const x = (m) => E + (Math.min(m, fim) / fim) * (W - E - D), y = (s) => T + (1 - s / 100) * (H - T - B), passo = fim <= 36 ? 6 : fim <= 72 ? 12 : 24;
  const em = (g, m) => { let v = 100; for (const p of g.curva) if (p.meses <= m) v = p.sobrevida; else break; return v; };
  const linha = (g) => { let d = `M${x(0)},${y(100)}`; for (const p of g.curva) { if (p.meses > fim) break; d += `H${x(p.meses).toFixed(1)}V${y(p.sobrevida).toFixed(1)}`; } return `${d}H${x(Math.min(g.seguimento_meses, fim)).toFixed(1)}`; };
  // rótulos no fim de cada curva, afastados para não encostar
  const rot = C.grupos.map((g) => ({ g, y: y(em(g, fim)) + 4, x: x(Math.min(g.seguimento_meses, fim)) + 6 })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < rot.length; i++) if (rot[i].y - rot[i - 1].y < 14) rot[i].y = rot[i - 1].y + 14;
  const sobra = rot.length ? rot[rot.length - 1].y - (H - B + 2) : 0; if (sobra > 0) for (const r of rot) r.y -= sobra;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Curvas de sobrevida: ${esc(C.grupos.map((g) => `${g.nome}, ${pct(g.marcos[1].sobrevida)} vivos em 24 meses`).join('; '))}">
    ${[0, 25, 50, 75, 100].map((v) => `<line class="sbv-grade" x1="${E}" x2="${W - D}" y1="${y(v)}" y2="${y(v)}"/><text class="sbv-eixo" x="${E - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    ${Array.from({ length: Math.floor(fim / passo) + 1 }, (_, i) => i * passo).map((m) => `<text class="sbv-eixo" x="${x(m)}" y="${H - B + 18}" text-anchor="middle">${m}</text>`).join('')}<text class="sbv-eixo" x="${(E + W - D) / 2}" y="${H - 4}" text-anchor="middle">meses desde o diagnóstico</text>
    ${C.grupos.map((g) => `<g class="sbv-s${g.ordem + 1}"><path class="sbv-linha" d="${linha(g)}"/>${[...new Set(g.censuras.filter((m) => m <= fim))].map((m) => `<line class="sbv-cens" x1="${x(m).toFixed(1)}" x2="${x(m).toFixed(1)}" y1="${(y(em(g, m)) - 4).toFixed(1)}" y2="${(y(em(g, m)) + 4).toFixed(1)}"/>`).join('')}</g>`).join('')}
    ${C.grupos.length > 1 ? rot.map((r) => `<text class="sbv-rot" x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}">${esc(r.g.nome.replace('Estádio ', 'Est. '))}</text>`).join('') : ''}<line class="sbv-mira" y1="${T}" y2="${H - B}" hidden/></svg><div class="sbv-dica" hidden></div>`;
  const svg = el.querySelector('svg'), mira = el.querySelector('.sbv-mira'), dica = el.querySelector('.sbv-dica'), some = () => { mira.setAttribute('hidden', ''); dica.hidden = true; };
  svg.onpointermove = (ev) => {
    const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W; if (px < E || px > W - D) return some();
    const m = Math.round(((px - E) / (W - E - D)) * fim); mira.removeAttribute('hidden'); mira.setAttribute('x1', x(m)); mira.setAttribute('x2', x(m));
    dica.innerHTML = `<b>${m} meses</b>${C.grupos.map((g) => `<div class="sbv-s${g.ordem + 1}"><i aria-hidden="true"></i>${esc(g.nome)}: <b>${m > g.seguimento_meses ? 'sem dados' : pct(em(g, m))}</b></div>`).join('')}`; dica.hidden = false;
    dica.style.left = `${Math.max(0, Math.min(W - dica.offsetWidth, x(m) > W / 2 ? x(m) - dica.offsetWidth - 10 : x(m) + 10))}px`;
  };
  svg.onpointerleave = some;
}
const quem = (c) => `${esc(c.paciente.nome)}<div class="sub">${esc(c.paciente.prontuario)}${c.paciente.telefone ? ` · ${esc(c.paciente.telefone)}` : ''}</div>`;
function listas() {
  $('#sbvSem').innerHTML = L.itens.length ? `<p class="muted small">${L.total} de ${L.vivos} pacientes vivos sem contato há mais de 12 meses${L.nunca_localizados ? `; ${L.nunca_localizados} com três tentativas ou mais` : ''}.</p>${G.table([['Paciente', quem], ['Tumor', (c) => `${esc(c.topografia)}<div class="sub">${est(c.estadio)}</div>`], ['Diagnóstico', (c) => br(c.diagnostico)],
    ['Último contato', (c) => `${br(c.ultimo_contato)}<div class="sub">há ${Math.floor(c.dias_sem_contato / 30.4)} meses</div>`], ['Tentativas', (c) => (c.tentativas ? `${c.tentativas}<div class="sub">última em ${br(c.ultima_tentativa)}</div>` : 'nenhuma')],
    ['', (c) => `<div class="actions">${podeRegistrar() ? `<button type="button" class="sm primary" data-sbv-reg="${c.id}">Registrar contato</button>` : ''}<button type="button" class="sm" data-sbv-ver="${esc(c.paciente.prontuario)}">Ver ficha</button></div>`]], L.itens)}` : '<p class="muted estado-vazio">Todos os pacientes vivos têm contato no último ano.</p>';
  $('#sbvObito').innerHTML = L.obito_sem_registro.length ? `<h3>Ficha com óbito, sem o registro de óbito</h3><p class="muted small">A curva conta estes pacientes como vivos até o último contato. Confirme e registre em Óbitos.</p>${G.table([['Paciente', quem], ['Ficha', (c) => esc(c.codigo)], ['Tumor', (c) => esc(c.topografia)], ['Último contato', (c) => br(c.ultimo_contato)]], L.obito_sem_registro)}` : '';
  document.querySelectorAll('#tab-sobrevida [data-sbv-ver]').forEach((b) => { b.onclick = G.run(() => ver(b.dataset.sbvVer)); });
  document.querySelectorAll('#sbvSem [data-sbv-reg]').forEach((b) => { b.onclick = G.run(() => registrar(L.itens.find((c) => c.id === b.dataset.sbvReg))); });
}
async function registrar(c) {
  const f = await G.ask(`Contato com ${c.paciente.nome}`, `<p class="small">Ficha ${esc(c.codigo)}, ${esc(c.topografia)}. Se o paciente faleceu, registre em Óbitos: a curva usa a data de lá.</p>`, [
    { name: 'data', label: 'Data do contato', type: 'date', required: true, value: G.hoje() }, { name: 'situacao', label: 'Situação', options: Object.entries(L.desfechos) }, { name: 'fonte', label: 'Como soube', options: Object.entries(L.fontes), value: 'telefone' },
    { name: 'observacao', label: 'Observação (opcional)', type: 'textarea', rows: 2 }]);
  if (!f) return; await G.api('POST', `/survival/cases/${c.id}/contacts`, { ...f, observacao: f.observacao || undefined });
  G.toast(f.situacao === 'nao_localizado' ? 'Tentativa registrada: o paciente continua na lista' : 'Contato registrado'); await carregarSobrevida(); if (P) await ver(P, false);
}
async function ver(pront, rolar = true) {
  if (!pront) return G.toast('Escolha o paciente', true);
  const d = await G.api('GET', `/survival/patient?prontuario=${encodeURIComponent(pront)}`); P = pront;
  $('#sbvPaciente').innerHTML = `<div class="card"><h3 tabindex="-1">${esc(d.paciente.nome)} <span class="sub">${esc(d.paciente.prontuario)}</span></h3>${d.fichas.length ? d.fichas.map((c) => `<article class="sbv-ficha"><div class="toolbar"><b>${esc(c.codigo)} · ${esc(c.topografia)}, ${est(c.estadio)}</b>${podeRegistrar() ? `<button type="button" class="sm" data-reg="${c.id}">Registrar contato</button>` : ''}</div>
      <p class="small">Diagnóstico em ${br(c.diagnostico)}. ${c.obito ? `Óbito em ${br(c.obito)}.` : `${esc(c.situacao)}; último contato em ${br(c.ultimo_contato)}${c.origem === 'atendimento' ? ' (atendimento no hospital)' : c.origem === 'ficha' ? ' (data da ficha)' : ''}.${c.atrasado ? ' <b>Sem contato há mais de 12 meses.</b>' : ''}`}</p>
      ${c.contatos.length ? `<ul class="sbv-cont">${c.contatos.map((x) => `<li${x.anulado ? ' class="is-anulado"' : ''}><b>${br(x.data)}</b> ${esc(x.situacao_nome)} <span class="sub">${esc(x.fonte)} · ${esc(x.por)}</span>${x.observacao ? `<div class="sub">${esc(x.observacao)}</div>` : ''}${x.anulado ? `<div class="sub">Anulado por ${esc(x.anulado.por)}: ${esc(x.anulado.motivo)}</div>` : podeRegistrar() ? ` <button type="button" class="sm" data-anular="${x.id}">Anular</button>` : ''}</li>`).join('')}</ul>` : ''}</article>`).join('') : '<p class="muted estado-vazio">Este paciente não tem ficha no registro de câncer. Abra em Estadiamento e RHC.</p>'}</div>`;
  const cx = $('#sbvPaciente'); cx.querySelectorAll('[data-reg]').forEach((b) => { b.onclick = G.run(() => registrar(d.fichas.find((c) => c.id === b.dataset.reg))); });
  cx.querySelectorAll('[data-anular]').forEach((b) => { b.onclick = G.run(async () => { const f = await G.ask('Anular o contato', '<p class="small">O registro continua visível, riscado, e deixa de contar na curva.</p>', [{ name: 'motivo', label: 'Motivo', required: true }]); if (!f) return;
    await G.api('POST', `/survival/contacts/${b.dataset.anular}/void`, f); G.toast('Contato anulado'); await carregarSobrevida(); await ver(pront, false); }); });
  if (rolar) { cx.querySelector('h3').focus({ preventScroll: true }); cx.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
export function iniciarSobrevida(g) {
  G = g; const f = $('#sbvFiltros'), ajusta = () => { f.elements.estadio.disabled = f.elements.comparar.value === 'estadio'; f.elements.tumor.disabled = f.elements.comparar.value === 'tumor'; };
  ajusta(); f.onsubmit = (ev) => { ev.preventDefault(); G.run(carregarSobrevida)(); }; f.onchange = () => { ajusta(); G.run(carregarSobrevida)(); }; $('#sbvVer').onclick = G.run(() => ver($('#sbvBusca').value.trim()));
}
