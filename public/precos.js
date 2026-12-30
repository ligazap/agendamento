// Croft — Tabela de Valores (ADR-728): tudo o que tem preço, em várias tabelas, com convênios ao lado, vigência, unidade, reajuste e planilha.
import { lerArquivo } from './importar.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
let G = null, D = null, X = null, pagina = 1, alerta = '', convenios = [], espera = null, pendente = null;
const brl = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })), br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const pct = (v) => `${String(v).replace('.', ',')}%`, plural = (n, a, b) => `${n.toLocaleString('pt-BR')} ${n === 1 ? a : b}`;
const ALERTAS = { sem_preco: ['Sem preço', 'b-cancelado', 'sem preço particular'], vencido: ['Vencido', 'b-pendente_autorizacao', 'com preço vencido'], abaixo_do_custo: ['Abaixo do custo', 'b-cancelado', 'abaixo do custo'], convenio_sem_preco: ['Convênio sem preço', 'b-pendente_autorizacao', 'cobertos por convênio, sem preço negociado'] };
const numero = (s) => { const t = String(s ?? '').replace(/[R$%\s]/g, ''); if (!t) return null; const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); if (Number.isNaN(n)) throw new Error(`"${s}" não é um número`); return n; };
const paraCampo = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const padrao = () => D.tabelas.find((t) => t.padrao), un = () => $('#tbvUnidade').value, nomeUn = (id) => D.unidades.find((u) => u.id === id)?.nome;
const opTabelas = () => D.tabelas.map((t) => [t.id, t.nome]), opUnidades = () => [['', 'Todas as unidades'], ...D.unidades.map((u) => [u.id, `Só em ${u.nome}`])];

// ------------------------------------------------------------------ lista
export async function carregarPrecos() {
  const q = new URLSearchParams({ pagina: String(pagina) });
  for (const [k, v] of [['busca', $('#tbvBusca').value.trim()], ['categoria', $('#tbvCategoria').value], ['unidade', un()], ['alerta', alerta], ['convenios', convenios.join(',')]]) if (v) q.set(k, v);
  const d = await G.api('GET', `/price-list?${q}`), primeira = !D; D = d;
  if (primeira) $('#tbvCategoria').innerHTML = `<option value="">Tudo</option>${Object.entries(D.categorias).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}`;
  const u = un(); $('#tbvUnidade').innerHTML = `<option value="">Preço geral</option>${D.unidades.map((x) => `<option value="${x.id}">${esc(x.nome)}</option>`).join('')}`; $('#tbvUnidade').value = u; $('#tbvUnidadeCx').hidden = !D.unidades.length;
  todos('[data-tbv-edita]').forEach((b) => { b.hidden = !D.pode_editar; }); $('#tbvRegras').hidden = G.getMe().papel !== 'admin'; $('#tbvConvenios').hidden = !D.convenios.length;
  desenhar();
}
const ORIGEM = { padrao: 'calculado da Particular', porte: 'pelo porte', vencido: 'vencido' };
const celPreco = (p) => (p?.valor ? `<b class="tbv-num">${brl(p.valor)}</b>${[ORIGEM[p.origem], p.proximo && `${brl(p.proximo.valor)} a partir de ${br(p.proximo.desde)}`, p.excecoes && !un() && `${plural(p.excecoes, 'unidade tem', 'unidades têm')} preço próprio`].filter(Boolean).map((t) => `<div class="sub">${esc(t)}</div>`).join('')}` : '<span class="muted">sem preço</span>');
const celConv = (c) => (!c ? '<span class="muted">sem regra</span>' : !c.coberto ? '<span class="muted">não cobre</span>' : c.valor ? `<span class="tbv-num">${brl(c.valor)}</span>${c.ate > c.valor ? `<div class="sub">até ${brl(c.ate)}, conforme o plano</div>` : ''}` : '<span class="muted">sem preço negociado</span>');
function desenhar() {
  const r = D.resumo;
  $('#tbvResumo').innerHTML = `<div><b>${r.total.toLocaleString('pt-BR')}</b><span>itens na tabela</span></div>${Object.entries(ALERTAS).filter(([k]) => r[k] || alerta === k).map(([k, [, , t]]) =>
    `<button type="button" class="tbv-alerta" data-tbv-alerta="${k}" aria-pressed="${alerta === k}"><b>${r[k].toLocaleString('pt-BR')}</b> <span>${t}</span></button>`).join('')}`;
  const conv = convenios.map((id) => D.convenios.find((c) => c.id === id)).filter(Boolean), paginas = Math.ceil(D.achados / D.por_pagina);
  const cab = ['Item', ...D.tabelas.map((t) => `${esc(t.nome)}${!t.padrao && t.percentual ? `<div class="sub">${t.percentual > 0 ? '+' : ''}${pct(t.percentual)}</div>` : ''}`), ...conv.map((c) => esc(c.nome)), 'Custo'];
  let cat = null;
  $('#tbvLista').innerHTML = !D.itens.length ? `<p class="muted estado-vazio">${$('#tbvBusca').value.trim() || $('#tbvCategoria').value || alerta ? 'Nenhum item com esse filtro.' : 'A tabela está vazia. Inclua um item ou importe a sua planilha.'}</p>`
    : `<div class="tbv-rolar" tabindex="0" role="region" aria-label="Tabela de valores"><table class="tbv-tab"><thead><tr>${cab.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${D.itens.map((i) => {
      const grupo = i.categoria !== cat ? `<tr class="tbv-grupo"><th scope="colgroup" colspan="${cab.length}">${esc(D.categorias[i.categoria] ?? i.categoria)}</th></tr>` : ''; cat = i.categoria;
      return `${grupo}<tr><td><button type="button" class="tbv-nome" data-tbv-item="${i.tipo}:${i.id}">${esc(i.nome)}</button><div class="sub">${[i.codigo, i.unidade_medida].filter(Boolean).map(esc).join(' · ')}</div>${i.alertas.map((a) => `<span class="badge ${ALERTAS[a][1]}">${ALERTAS[a][0]}</span>`).join(' ')}</td>${
        D.tabelas.map((t) => `<td>${celPreco(i.precos[t.id])}</td>`).join('')}${conv.map((c) => `<td>${celConv(i.convenios[c.id])}</td>`).join('')}<td>${i.custo === null ? '<span class="muted">—</span>' : `<span class="tbv-num">${brl(i.custo)}</span>`}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="tbv-pag"><span class="small muted">${plural(D.achados, 'item', 'itens')}${paginas > 1 ? `, página ${D.pagina} de ${paginas}` : ''}</span>${paginas > 1 ? `<button type="button" class="sm" id="tbvAnt"${D.pagina <= 1 ? ' disabled' : ''}>Anterior</button><button type="button" class="sm" id="tbvProx"${D.pagina >= paginas ? ' disabled' : ''}>Próxima</button>` : ''}</div>`;
  todos('[data-tbv-alerta]').forEach((b) => { b.onclick = G.run(async () => { alerta = alerta === b.dataset.tbvAlerta ? '' : b.dataset.tbvAlerta; pagina = 1; await carregarPrecos(); }); });
  todos('[data-tbv-item]').forEach((b) => { b.onclick = G.run(() => { const [tipo, id] = b.dataset.tbvItem.split(':'); return abrir(tipo, id); }); });
  for (const [id, n] of [['#tbvAnt', -1], ['#tbvProx', 1]]) if ($(id)) $(id).onclick = G.run(async () => { pagina += n; await carregarPrecos(); $('#tbvLista').scrollIntoView({ block: 'start' }); });
}

// ------------------------------------------------------------------ painel (item, reajuste, planilha, regras…): um por vez
function painel(titulo, html) {
  const p = $('#tbvPainel'); p.innerHTML = `<article class="card tbv-painel"><div class="rng-topo"><h3 tabindex="-1">${esc(titulo)}</h3><button type="button" class="sm" id="tbvFechar">Fechar</button></div>${html}</article>`;
  $('#tbvFechar').onclick = () => { p.innerHTML = ''; X = pendente = null; };
  $('#tbvPainel h3').focus({ preventScroll: true }); p.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
async function abrir(tipo, id) { X = await G.api('GET', `/price-list/${tipo}/${id}`); pintarItem(); }
const SIT = { valido: ['em vigor', 'b-confirmado'], futuro: ['marcado', 'b-agendado'], vencido: ['vencido', 'b-pendente_autorizacao'], substituido: ['substituído', 'b-cancelado'] };
function pintarItem() {
  const e = D.pode_editar, cir = X.categoria === 'cirurgia', nomePorte = (id) => X.portes.find((p) => p.id === id)?.nome;
  // de cada tabela e unidade, só o mais recente já iniciado está em vigor
  const visto = new Set(); const hist = X.historico.map((h) => { const k = `${h.tabela_id}|${h.unidade}`; if (h.situacao !== 'valido') return h; if (visto.has(k)) return { ...h, situacao: 'anterior' }; visto.add(k); return h; });
  painel(X.nome, `<p class="muted small">${[X.codigo, D.categorias[X.categoria], X.unidade_medida, X.custo !== null && `custo ${brl(X.custo)}`, !X.ativo && 'desativado'].filter(Boolean).map(esc).join(' · ')}</p>
    ${e ? `<div class="un-acoes"><button type="button" class="primary" id="tbvPreco">Definir preço</button>${X.tipo === 'pacote' ? '' : `<button type="button" id="tbvEditar">${cir ? 'Custo, porte e equipe' : X.tipo === 'item' ? 'Editar item' : 'Definir custo'}</button>`}${X.tipo === 'item' ? `<button type="button" id="tbvAtivar">${X.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}</div>` : ''}
    ${X.composicao.length ? `<h4>Composição pelo porte</h4><p class="small muted">${esc(nomePorte(X.porte_cirurgico_id) ?? '')}${X.porte_anestesico_id ? `, ${esc(nomePorte(X.porte_anestesico_id) ?? '')}` : ''}, ${plural(X.auxiliares, 'auxiliar', 'auxiliares')}</p>
      <div class="tbv-rolar" tabindex="0" role="region" aria-label="Composição pelo porte">${G.table([['Tabela', (c) => esc(c.tabela)], ['Cirurgião', (c) => brl(c.cirurgiao)], ['Auxiliares', (c) => (c.auxiliares.length ? c.auxiliares.map(brl).join(' + ') : '—')], ['Anestesista', (c) => (c.anestesista === 0 ? '—' : brl(c.anestesista))], ['Total', (c) => `<b>${brl(c.total)}</b>`],
        ['Em uso', (c) => (c.usada ? 'este total' : `preço fechado de ${brl(c.valor_em_vigor)}`)]], X.composicao)}</div>` : ''}
    <h4>Preços</h4>${hist.length ? `<ul class="pcr-itens">${hist.map((h) => { const [t, c] = SIT[h.situacao] ?? ['anterior', '']; return `<li class="pcr-item"><div><b class="tbv-num">${brl(h.valor)}</b> <span class="badge ${c}">${t}</span><div class="sub">${esc(h.tabela)}${h.unidade ? `, só em ${esc(h.unidade)}` : ''} · ${h.desde === '2000-01-01' ? 'desde o cadastro' : `desde ${br(h.desde)}`}${h.ate ? ` até ${br(h.ate)}` : ''}${h.lote ? ` · ${esc(h.lote)}` : ''}</div><div class="sub">${h.por === 'cadastro' ? 'do cadastro do hospital' : `por ${esc(h.por)}`}${h.cancelado_por ? `, substituído por ${esc(h.cancelado_por)}` : ''}</div></div>${
      e && h.situacao !== 'substituido' && h.desde >= G.hoje() ? `<button type="button" class="sm" data-tbv-cancelar="${h.id}" aria-label="Cancelar o preço de ${brl(h.valor)}">Cancelar</button>` : ''}</li>`; }).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum preço definido.</p>'}`);
  if (!e) return;
  $('#tbvPreco').onclick = G.run(definir); if ($('#tbvEditar')) $('#tbvEditar').onclick = G.run(editar);
  if ($('#tbvAtivar')) $('#tbvAtivar').onclick = G.run(async () => { X = await G.api('PATCH', `/price-items/${X.id}`, { ativo: !X.ativo }); pintarItem(); G.toast(X.ativo ? 'Item reativado' : 'Item desativado'); await carregarPrecos(); });
  todos('[data-tbv-cancelar]').forEach((b) => { b.onclick = G.run(async () => { if (!await G.ask('Cancelar este preço?', '<p>Volta a valer o preço anterior desta tabela. O registro continua no histórico.</p>')) return; X = await G.api('POST', `/prices/${b.dataset.tbvCancelar}/cancel`); pintarItem(); G.toast('Preço cancelado'); await carregarPrecos(); }); });
}
async function definir() {
  const f = await G.ask(`Preço de ${X.nome}`, '<p class="small">Os agendamentos já feitos mantêm o valor que tinham.</p>', [{ name: 'valor', label: 'Valor (R$)', required: true }, { name: 'tabela', label: 'Tabela', options: opTabelas(), value: padrao().id },
    ...(D.unidades.length ? [{ name: 'unidade', label: 'Onde vale', options: opUnidades(), value: un() }] : []), { name: 'desde', label: 'Vale a partir de', type: 'date', value: G.hoje(), required: true }, { name: 'ate', label: 'Até (deixe vazio se não tem fim)', type: 'date' }]);
  if (!f) return;
  X = await G.api('POST', '/prices', { tipo: X.tipo, id: X.id, tabela_id: f.tabela, unidade_id: f.unidade || null, valor: numero(f.valor), desde: f.desde, ate: f.ate || null }); pintarItem(); G.toast('Preço definido'); await carregarPrecos();
}
async function editar() {
  const custo = { name: 'custo', label: 'Custo (R$), para avisar quando o preço ficar abaixo', value: paraCampo(X.custo) };
  if (X.tipo === 'item') {
    const f = await G.ask(`Editar ${X.nome}`, '', [{ name: 'codigo', label: 'Código', value: X.codigo, required: true }, { name: 'nome', label: 'Nome', value: X.nome, required: true }, { name: 'unidade_medida', label: 'Unidade de medida', value: X.unidade_medida }, custo]); if (!f) return;
    X = await G.api('PATCH', `/price-items/${X.id}`, { codigo: f.codigo, nome: f.nome, unidade_medida: f.unidade_medida || null, custo: numero(f.custo) });
  } else {
    const porte = (c) => [['', 'Nenhum'], ...X.portes.filter((p) => p.categoria === c).map((p) => [p.id, `${p.codigo} · ${p.nome}`])], cir = X.categoria === 'cirurgia';
    const f = await G.ask(cir ? `Custo, porte e equipe de ${X.nome}` : `Custo de ${X.nome}`, cir ? `<p class="small">Sem preço fechado, o valor da cirurgia é a soma do cirurgião (porte), dos auxiliares e do anestesista.${X.portes.length ? '' : ' Cadastre antes os portes, em Novo item ou pela planilha.'}</p>` : '', [custo,
      ...(cir ? [{ name: 'cir', label: 'Porte cirúrgico', options: porte('porte_cirurgico'), value: X.porte_cirurgico_id ?? '' }, { name: 'ane', label: 'Porte anestésico', options: porte('porte_anestesico'), value: X.porte_anestesico_id ?? '' }, { name: 'aux', label: 'Auxiliares', options: [0, 1, 2, 3, 4].map((n) => [n, String(n)]), value: X.auxiliares }] : [])]); if (!f) return;
    X = await G.api('PUT', `/procedures/${X.id}/pricing`, { custo: numero(f.custo), ...(cir ? { porte_cirurgico_id: f.cir || null, porte_anestesico_id: f.ane || null, auxiliares: Number(f.aux) } : {}) });
  }
  pintarItem(); G.toast('Salvo'); await carregarPrecos();
}
async function novoItem() {
  const cats = ['taxa', 'diaria', 'material', 'medicamento', 'honorario', 'porte_cirurgico', 'porte_anestesico', 'outro'];
  const f = await G.ask('Novo item', '<p class="small">Consultas, exames, cirurgias, infusões e pacotes entram sozinhos pelo cadastro. Aqui você inclui o resto.</p>', [{ name: 'codigo', label: 'Código', required: true }, { name: 'nome', label: 'Nome', required: true }, { name: 'categoria', label: 'Categoria', options: cats.map((c) => [c, D.categorias[c]]) },
    { name: 'unidade_medida', label: 'Unidade de medida (ex.: diária, un, ml)' }, { name: 'preco', label: 'Preço particular (R$)' }, { name: 'custo', label: 'Custo (R$)' }]); if (!f) return;
  const p = numero(f.preco); X = await G.api('POST', '/price-items', { codigo: f.codigo, nome: f.nome, categoria: f.categoria, unidade_medida: f.unidade_medida || undefined, custo: numero(f.custo), ...(p ? { preco: p } : {}) }); pintarItem(); G.toast('Item incluído'); await carregarPrecos();
}

// ------------------------------------------------------------------ reajuste em lote
const onde = (u) => (u ? `, só em ${esc(nomeUn(u))}` : '');
async function reajuste() {
  const f = await G.ask('Reajuste em lote', '<p class="small">Primeiro aparece a simulação. Nada muda até você aplicar. Preço calculado (por percentual ou porte) acompanha sozinho.</p>', [{ name: 'percentual', label: 'Percentual (ex.: 8,5 ou -10)', required: true }, { name: 'tabela', label: 'Tabela', options: opTabelas(), value: padrao().id },
    { name: 'categorias', label: 'Categorias (nenhuma marcada = todas)', type: 'checks', options: Object.entries(D.categorias) }, ...(D.unidades.length ? [{ name: 'unidade', label: 'Onde vale', options: opUnidades(), value: '' }] : []),
    { name: 'desde', label: 'Vale a partir de', type: 'date', value: G.hoje(), required: true }, { name: 'arredondar', label: 'Arredondar', options: [['centavo', 'Centavo'], ['real', 'Real inteiro'], ['cinco', 'Múltiplo de R$ 5'], ['dez', 'Múltiplo de R$ 10']] }]);
  if (!f) return;
  const corpo = { tabela_id: f.tabela, percentual: numero(f.percentual), categorias: f.categorias, unidade_id: f.unidade || null, desde: f.desde, arredondar: f.arredondar }, s = await G.api('POST', '/prices/adjust', corpo);
  pendente = { corpo, s };
  painel('Simulação do reajuste', s.total ? `<p>${corpo.percentual > 0 ? '+' : ''}${esc(pct(corpo.percentual))} em ${esc(D.tabelas.find((t) => t.id === f.tabela).nome)}${onde(f.unidade)}, a partir de ${br(f.desde)}: <b>${plural(s.total, 'preço muda', 'preços mudam')}</b>. A soma vai de ${brl(s.soma_de)} para ${brl(s.soma_para)}.</p>
    ${s.com_preco_futuro ? `<p class="tbv-aviso">${plural(s.com_preco_futuro, 'item já tem', 'itens já têm')} outro preço marcado para depois dessa data. Esse preço não é reajustado.</p>` : ''}
    <div class="un-acoes"><button type="button" class="primary" id="tbvAplicar">Aplicar reajuste</button></div>
    <div class="tbv-rolar" tabindex="0" role="region" aria-label="Preços que mudam">${G.table([['Item', (i) => `${esc(i.nome)}<div class="sub">${esc(i.codigo)}${i.unidade ? ` · só em ${esc(i.unidade)}` : ''}${i.depois ? ' · tem preço marcado para depois' : ''}</div>`], ['De', (i) => brl(i.de)], ['Para', (i) => `<b>${brl(i.para)}</b>`]], s.itens)}</div>${s.total > s.itens.length ? `<p class="small muted">Mostrando os primeiros ${s.itens.length}.</p>` : ''}`
    : '<p class="muted estado-vazio">Nenhum preço muda com esse reajuste.</p>');
  if (s.total) $('#tbvAplicar').onclick = G.run(async () => { const r = await G.api('POST', '/prices/adjust', { ...pendente.corpo, aplicar: true, conferencia: pendente.s.conferencia }); G.toast(`${plural(r.total, 'preço reajustado', 'preços reajustados')}`); await carregarPrecos(); await verLotes(); });
}
async function verLotes() {
  const { lotes } = await G.api('GET', '/price-batches');
  painel('Reajustes e planilhas', lotes.length ? `<ul class="pcr-itens">${lotes.map((l) => `<li class="pcr-item"><div><b>${esc(l.descricao)}</b> ${l.cancelado_em ? '<span class="badge b-cancelado">desfeito</span>' : ''}<div class="sub">${plural(l.itens, 'item', 'itens')}, a partir de ${br(l.desde)} · por ${esc(l.por)}</div></div>${l.pode_desfazer ? `<button type="button" class="sm" data-tbv-lote="${l.id}" aria-label="Desfazer ${esc(l.descricao)}">Desfazer</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum reajuste ou planilha até agora.</p>');
  todos('[data-tbv-lote]').forEach((b) => { b.onclick = G.run(async () => { if (!await G.ask('Desfazer este lote?', '<p>Os preços dele saem e voltam os anteriores. Agendamentos já feitos não mudam.</p>')) return; await G.api('POST', `/price-batches/${b.dataset.tbvLote}/cancel`); G.toast('Lote desfeito'); await carregarPrecos(); await verLotes(); }); });
}

// ------------------------------------------------------------------ planilha
function planilha() {
  painel('Importar planilha', `<p class="small">Arquivo .xlsx ou .csv com as colunas <b>Código</b> e <b>Preço</b>. Também lê Nome, Categoria, Unidade de medida, Custo, Porte cirúrgico, Porte anestésico, Auxiliares e Válido até. O jeito mais fácil é exportar, mudar os preços e importar de volta. Código novo com categoria (taxa, diária, material, porte cirúrgico…) cria o item. A CBHPM não vem no sistema: importe aqui a que a clínica assina.</p>
    <form id="tbvImp" class="tbv-form"><label>Planilha<input type="file" id="tbvArq" accept=".xlsx,.csv,.txt" required></label><label>Tabela<select id="tbvImpTab">${opTabelas().map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('')}</select></label>
      ${D.unidades.length ? `<label>Onde vale<select id="tbvImpUn">${opUnidades().map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('')}</select></label>` : ''}<label>Vale a partir de<input type="date" id="tbvImpDesde" value="${G.hoje()}" min="${G.hoje()}" required></label><button type="submit" class="primary">Conferir planilha</button></form><div id="tbvImpRes" aria-live="polite"></div>`);
  $('#tbvImpTab').value = padrao().id;
  $('#tbvImp').onsubmit = (ev) => { ev.preventDefault(); G.run(conferir)(); };
}
const SITL = { novo: ['item novo', 'b-confirmado'], muda: ['muda', 'b-agendado'], erro: ['erro', 'b-cancelado'] };
async function conferir() {
  const arq = $('#tbvArq').files[0]; if (!arq) throw new Error('Escolha a planilha');
  const linhas = (await lerArquivo(arq)).map((l) => l.slice(0, 40).map((c) => String(c ?? '').slice(0, 500)));
  while (linhas.length && !linhas.at(-1).some((c) => c.trim())) linhas.pop();
  if (linhas.length < 2) throw new Error('A planilha está vazia');
  if (linhas.length > 5001) throw new Error(`A planilha tem ${linhas.length - 1} linhas: envie até 5.000 por vez.`);
  const corpo = { tabela_id: $('#tbvImpTab').value, unidade_id: $('#tbvImpUn')?.value || null, desde: $('#tbvImpDesde').value, arquivo: arq.name.slice(-120), linhas }, s = await G.api('POST', '/prices/import', corpo), r = s.resumo, ok = r.novos + r.mudam;
  $('#tbvImpRes').innerHTML = `<p><b>${plural(r.mudam, 'item muda', 'itens mudam')}</b>, ${plural(r.novos, 'novo', 'novos')}, ${plural(r.iguais, 'igual', 'iguais')} e <b>${plural(r.erros, 'linha com erro', 'linhas com erro')}</b>.${s.colunas_ignoradas.length ? ` Colunas que não uso: ${s.colunas_ignoradas.map(esc).join(', ')}.` : ''}</p>
    ${ok ? `<div class="un-acoes"><button type="button" class="primary" id="tbvImpOk">${r.erros ? `Importar só as ${ok} certas` : 'Importar'}</button></div>` : ''}
    ${s.linhas.length ? `<div class="tbv-rolar" tabindex="0" role="region" aria-label="Conferência da planilha">${G.table([['Linha', (l) => l.linha], ['Item', (l) => `${esc(l.nome || '—')}<div class="sub">${esc(l.codigo)}</div>`], ['De', (l) => brl(l.de)], ['Para', (l) => brl(l.para)], ['Situação', (l) => `<span class="badge ${SITL[l.situacao][1]}">${SITL[l.situacao][0]}</span>${l.erros.length ? `<div class="sub tbv-erro">${l.erros.map(esc).join('; ')}</div>` : ''}`]], s.linhas)}</div>` : ''}`;
  if (ok) $('#tbvImpOk').onclick = G.run(async () => { await G.api('POST', '/prices/import', { ...corpo, aplicar: true, ignorar_erros: r.erros > 0 }); G.toast('Planilha importada'); await carregarPrecos(); await verLotes(); });
}
async function exportar() {
  const f = await G.ask('Exportar planilha', '<p class="small">Sai no formato que a importação lê.</p>', [{ name: 'tabela', label: 'Tabela', options: opTabelas(), value: padrao().id }]); if (!f) return;
  await G.baixarCsv(`/price-list.csv?tabela_id=${f.tabela}${un() ? `&unidade=${un()}` : ''}`);
}

// ------------------------------------------------------------------ tabelas, pacientes e regras
async function verTabelas() {
  const { tabelas } = await G.api('GET', '/price-tables');
  const { pacientes } = await G.api('GET', '/price-patients');
  painel('Tabelas e pacientes', `<p class="small">Cada tabela parte dos preços da Particular com o percentual que você definir. Um preço próprio, gravado nela, vale mais que o percentual.</p>
    <div class="un-acoes"><button type="button" class="primary" id="tbvTabNova">Nova tabela</button></div><ul class="pcr-itens">${tabelas.map((t) => `<li class="pcr-item"><div><b>${esc(t.nome)}</b> ${t.padrao ? '<span class="badge b-confirmado">padrão</span>' : ''}${t.ativa ? '' : '<span class="badge b-cancelado">desativada</span>'}<div class="sub">${t.padrao ? 'Vale para todo paciente particular sem tabela própria' : t.percentual ? `${esc(pct(Math.abs(t.percentual)))} ${t.percentual < 0 ? 'abaixo' : 'acima'} da Particular` : 'Mesmos preços da Particular'}${t.descricao ? ` · ${esc(t.descricao)}` : ''}</div></div>
      <div class="un-acoes"><button type="button" class="sm" data-tbv-tab="${t.id}" aria-label="Editar ${esc(t.nome)}">Editar</button>${t.padrao ? '' : `<button type="button" class="sm" data-tbv-tabat="${t.id}" aria-label="${t.ativa ? 'Desativar' : 'Reativar'} ${esc(t.nome)}">${t.ativa ? 'Desativar' : 'Reativar'}</button>`}</div></li>`).join('')}</ul>
    <h4>Pacientes com tabela própria</h4><p class="small muted">O agendamento, o orçamento e o portal usam a tabela do paciente sozinhos.</p><div class="un-acoes"><button type="button" id="tbvPac">Definir tabela de um paciente</button></div>
    ${pacientes.length ? `<ul class="pcr-itens">${pacientes.map((p) => `<li class="pcr-item"><div><b>${esc(p.nome)}</b><div class="sub">${esc(p.prontuario)} · ${esc(p.tabela)}</div></div><button type="button" class="sm" data-tbv-tirar="${esc(p.prontuario)}" aria-label="Voltar ${esc(p.nome)} para a Particular">Voltar para a Particular</button></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Todos usam a Particular.</p>'}`);
  const campos = (t = {}) => [{ name: 'nome', label: 'Nome', required: true, value: t.nome }, { name: 'descricao', label: 'Descrição', value: t.descricao }, ...(t.padrao ? [] : [{ name: 'percentual', label: 'Percentual sobre a Particular (ex.: -30 para 30% mais barata)', value: paraCampo(t.percentual ?? 0) }])];
  const corpo = (f) => ({ nome: f.nome, descricao: f.descricao, ...(f.percentual !== undefined ? { percentual: numero(f.percentual) ?? 0 } : {}) }), fim = async (m) => { G.toast(m); await carregarPrecos(); await verTabelas(); }, achar = (id) => tabelas.find((t) => t.id === id);
  $('#tbvTabNova').onclick = G.run(async () => { const f = await G.ask('Nova tabela', '', campos()); if (f) { await G.api('POST', '/price-tables', corpo(f)); await fim('Tabela criada'); } });
  todos('[data-tbv-tab]').forEach((b) => { b.onclick = G.run(async () => { const t = achar(b.dataset.tbvTab), f = await G.ask(`Editar ${t.nome}`, '', campos(t)); if (f) { await G.api('PATCH', `/price-tables/${t.id}`, corpo(f)); await fim('Tabela atualizada'); } }); });
  todos('[data-tbv-tabat]').forEach((b) => { b.onclick = G.run(async () => { const t = achar(b.dataset.tbvTabat); await G.api('PATCH', `/price-tables/${t.id}`, { ativa: !t.ativa }); await fim(t.ativa ? 'Tabela desativada' : 'Tabela reativada'); }); });
  $('#tbvPac').onclick = G.run(async () => { const f = await G.ask('Tabela do paciente', '', [{ name: 'paciente', label: 'CPF, nome completo ou prontuário', required: true }, { name: 'tabela', label: 'Tabela', options: opTabelas() }]); if (f) { await G.api('PUT', '/price-patients', { paciente: f.paciente, tabela_id: f.tabela }); await fim('Tabela do paciente definida'); } });
  todos('[data-tbv-tirar]').forEach((b) => { b.onclick = G.run(async () => { await G.api('PUT', '/price-patients', { paciente: b.dataset.tbvTirar, tabela_id: null }); await fim('Voltou para a Particular'); }); });
}
async function verRegras() {
  const r = await G.api('GET', '/price-rules');
  const f = await G.ask('Regras de preço', '<p class="small">O acréscimo de horário especial vale só para o particular e entra sozinho no agendamento e no portal.</p>', [{ name: 'especial', label: 'Acréscimo de horário especial (%; 0 desliga)', value: paraCampo(r.especial_pct) },
    { name: 'tipos', label: 'Vale para', type: 'checks', options: [['consulta', 'Consultas'], ['exame', 'Exames'], ['cirurgia', 'Cirurgias'], ['medicacao', 'Infusões']], value: r.tipos }, { name: 'dias', label: 'Dias', type: 'checks', options: [['sabado', 'Sábado'], ['domingo', 'Domingo'], ['feriado', 'Feriado']], value: ['sabado', 'domingo', 'feriado'].filter((k) => r[k]) },
    { name: 'de', label: 'Noite, das', type: 'time', value: r.noite_de, required: true }, { name: 'ate', label: 'às (horas iguais desligam a noite)', type: 'time', value: r.noite_ate, required: true }, ...r.auxiliares_pct.map((v, i) => ({ name: `aux${i}`, label: `${i + 1}º auxiliar (% do cirurgião)`, value: paraCampo(v), required: true })),
    { name: 'recepcao', label: 'Desconto máximo da recepção (%; vazio = 20)', value: paraCampo(r.desconto_max.recepcao) }, { name: 'faturamento', label: 'Desconto máximo do faturamento (%; vazio = 20 no orçamento e 30 na conta)', value: paraCampo(r.desconto_max.faturamento) }]); if (!f) return;
  const max = Object.fromEntries(['recepcao', 'faturamento'].map((k) => [k, numero(f[k])]).filter(([, v]) => v !== null));
  await G.api('PUT', '/price-rules', { especial_pct: numero(f.especial) ?? 0, noite_de: f.de.slice(0, 5), noite_ate: f.ate.slice(0, 5), sabado: f.dias.includes('sabado'), domingo: f.dias.includes('domingo'), feriado: f.dias.includes('feriado'), tipos: f.tipos, auxiliares_pct: [0, 1, 2, 3].map((i) => numero(f[`aux${i}`]) ?? 0), desconto_max: max }); G.toast('Regras salvas');
}
async function escolherConvenios() {
  const f = await G.ask('Comparar convênios', '<p class="small">Escolha até 4 para ver ao lado das tabelas. Os preços de convênio mudam em Administração de Contratos.</p>', [{ name: 'c', label: 'Convênios', type: 'checks', options: D.convenios.map((c) => [c.id, c.nome]), value: convenios }]); if (!f) return;
  if (f.c.length > 4) throw new Error('Escolha no máximo 4 convênios'); convenios = f.c; await carregarPrecos();
}
export function iniciarPrecos(g) {
  G = g; const recarrega = G.run(async () => { pagina = 1; await carregarPrecos(); });
  $('#tbvBusca').oninput = () => { clearTimeout(espera); espera = setTimeout(recarrega, 300); }; $('#tbvCategoria').onchange = recarrega; $('#tbvUnidade').onchange = recarrega;
  for (const [id, f] of [['tbvConvenios', escolherConvenios], ['tbvNovo', novoItem], ['tbvReajuste', reajuste], ['tbvImportar', planilha], ['tbvExportar', exportar], ['tbvTabelas', verTabelas], ['tbvLotes', verLotes], ['tbvRegras', verRegras]]) $(`#${id}`).onclick = G.run(f);
}
