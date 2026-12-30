// Croft — material entre unidades (ADR-729): pedir, separar e enviar, receber conferindo, cancelar.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
let G = null, L = null, O = null, aberta = null; const qtds = new Map();
const br = (d) => String(d).slice(0, 10).split('-').reverse().join('/'), num = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const dh = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const numero = (v) => { const t = String(v).trim(); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); }, norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const SIT = { solicitada: ['a separar', 'b-agendado'], enviada: ['a caminho', 'b-alerta'], recebida: ['recebida', 'b-ok'], cancelada: ['cancelada', 'b-cancelado'] };
const pode = () => ['farmacia', 'admin'].includes(G.getMe()?.papel), lote = (l) => `${esc(l.lote ? `Lote ${l.lote}` : 'Sem lote')}${l.validade ? `, vale até ${br(l.validade)}` : ''}`;

export async function carregarEstoqueUnidades() {
  L = await G.api('GET', `/stock-transfers?situacao=${$('#teuSituacao').value}`);
  const uma = L.unidades.length < 2; $('#teuUma').hidden = !uma; $('#teuTudo').hidden = uma; if (uma) return;
  $('#teuNovo').hidden = !pode(); if (pode()) unidades();
  $('#teuLista').innerHTML = L.transferencias.length ? L.transferencias.map(cartao).join('') : '<p class="muted estado-vazio">Nenhuma transferência nesta situação.</p>';
  ligar($('#teuLista')); if (aberta) await abrir(aberta, false);
}
const cartao = (t) => `<article class="card un-card"><div class="rng-topo"><h4>${esc(t.origem.nome)} para ${esc(t.destino.nome)}</h4><span class="badge ${SIT[t.situacao][1]}">${SIT[t.situacao][0]}</span>${t.urgente && ['solicitada', 'enviada'].includes(t.situacao) ? '<span class="badge b-urgente">urgente</span>' : ''}${t.atrasada ? '<span class="badge b-alerta">há mais de 2 dias</span>' : ''}</div>
  <p>${esc(t.codigo)}, ${t.itens_n} ${t.itens_n === 1 ? 'item' : 'itens'}</p><p class="small muted">${t.enviada_em ? `Enviada em ${dh(t.enviada_em)}` : `Pedida em ${dh(t.criada_em)}`} por ${esc(t.enviada_por ?? t.solicitante ?? t.criada_por)}</p>
  <div class="un-acoes"><button type="button" class="sm${pode() && (t.pode_enviar || t.pode_receber) ? ' primary' : ''}" data-teu-ver="${t.id}" aria-label="${rotulo(t)} ${esc(t.codigo)}">${rotulo(t)}</button>${pode() && t.pode_cancelar ? `<button type="button" class="sm" data-teu-can="${t.id}" aria-label="Cancelar ${esc(t.codigo)}">Cancelar</button>` : ''}</div></article>`;
const rotulo = (t) => (pode() && t.pode_enviar ? 'Separar e enviar' : pode() && t.pode_receber ? 'Conferir e receber' : 'Ver');
function ligar(raiz) {
  raiz.querySelectorAll('[data-teu-ver]').forEach((b) => { b.onclick = G.run(() => abrir(b.dataset.teuVer, true)); });
  raiz.querySelectorAll('[data-teu-can]').forEach((b) => { b.onclick = G.run(() => cancelar(b.dataset.teuCan)); });
}

// ------------------------------------------------------------------ pedido
function unidades() {
  const op = (s, v) => { s.innerHTML = L.unidades.map((u) => `<option value="${u.id}">${esc(u.nome)}</option>`).join(''); s.value = v; }, de = $('#teuDe').value, para = $('#teuPara').value, tem = (v) => L.unidades.some((u) => u.id === v);
  if (tem(de) && tem(para)) { op($('#teuDe'), de); op($('#teuPara'), para); return; }
  const vendo = L.unidades.filter((u) => u.vendo), destino = vendo.length === 1 ? vendo[0].id : L.unidades[1].id;   // quem está numa unidade costuma pedir para ela
  op($('#teuPara'), destino); op($('#teuDe'), L.unidades.find((u) => u.id !== destino).id);
}
async function montar() {
  if ($('#teuDe').value === $('#teuPara').value) { O = null; $('#teuItens').innerHTML = '<p class="muted">Escolha duas unidades diferentes.</p>'; $('#teuAcoes').hidden = true; return; }
  O = await G.api('GET', `/stock-transfers/options?${new URLSearchParams({ origem_id: $('#teuDe').value, destino_id: $('#teuPara').value })}`); qtds.clear(); $('#teuAcoes').hidden = false; itens();
}
function itens() {
  const b = norm($('#teuBusca').value.trim()), ls = O.itens.filter((i) => (b ? norm(i.nome).includes(b) : i.sugestao > 0 || qtds.has(i.id))), vis = (ls.length || b ? ls : O.itens).slice(0, 40), sug = O.itens.filter((i) => i.sugestao > 0).length;
  $('#teuSugerir').hidden = !sug; $('#teuSugerir').textContent = `Usar a sugestão (${sug})`;
  $('#teuItens').innerHTML = vis.length ? `<p class="muted small">${b ? `${ls.length} encontrado(s)` : sug ? 'O que está abaixo do mínimo no destino. Busque para incluir outros.' : 'Nada abaixo do mínimo no destino. Busque o item.'}</p>${G.table([['Item', (i) => esc(i.nome)],
    ['Quantidade', (i) => `<input type="text" inputmode="decimal" class="teu-q" data-teu-q="${i.id}" value="${qtds.get(i.id) ?? ''}" placeholder="${i.sugestao ? `sugerido ${num(i.sugestao)}` : ''}" aria-label="Quantidade de ${esc(i.nome)}">`], ['Livre na origem', (i) => `${num(i.livre)} ${esc(i.unidade)}`],
    ['No destino', (i) => `${num(i.no_destino)}<div class="sub">mínimo ${num(i.minimo_destino)}${i.a_caminho ? `, ${num(i.a_caminho)} a caminho` : ''}</div>`]], vis)}` : '<p class="muted estado-vazio">Nenhum item com saldo na origem com esse nome.</p>';
  todos('[data-teu-q]').forEach((x) => { x.oninput = () => { if (x.value.trim()) qtds.set(x.dataset.teuQ, x.value.trim()); else qtds.delete(x.dataset.teuQ); conta(); }; }); conta();
}
const conta = () => { $('#teuPedir').disabled = !qtds.size; $('#teuPedir').textContent = qtds.size ? `Pedir ${qtds.size} ${qtds.size === 1 ? 'item' : 'itens'}` : 'Pedir'; };
async function pedir() {
  const xs = [...qtds].map(([item_id, q]) => ({ item_id, quantidade: numero(q) })), ruim = xs.find((x) => !(x.quantidade > 0)); if (ruim) throw new Error(`Quantidade inválida em ${O.itens.find((i) => i.id === ruim.item_id).nome}`);
  const t = await G.api('POST', '/stock-transfers', { origem_id: $('#teuDe').value, destino_id: $('#teuPara').value, urgente: $('#teuUrgente').checked, observacao: $('#teuObs').value.trim() || undefined, itens: xs });
  G.toast(`${t.codigo} pedida a ${t.origem.nome}`); $('#teuObs').value = $('#teuBusca').value = ''; $('#teuUrgente').checked = false; $('#teuNovo').open = false; O = null; $('#teuSituacao').value = 'abertas'; aberta = t.pode_enviar ? t.id : null; await carregarEstoqueUnidades();
}

// ------------------------------------------------------------------ separar, conferir, ver
async function abrir(id, focar) {
  const t = await G.api('GET', `/stock-transfers/${id}`), env = pode() && t.pode_enviar, rec = pode() && t.pode_receber; aberta = id;
  const passos = [`Pedida por ${esc(t.solicitante ?? t.criada_por)} em ${dh(t.criada_em)}`, t.enviada_em && `Enviada por ${esc(t.enviada_por)} em ${dh(t.enviada_em)}${t.transportador ? `, com ${esc(t.transportador)}` : ''}`, t.recebida_em && `Recebida por ${esc(t.recebida_por)} em ${dh(t.recebida_em)}`, t.cancelada_em && `Cancelada por ${esc(t.cancelada_por)} em ${dh(t.cancelada_em)}: ${esc(t.motivo_cancelamento)}`].filter(Boolean);
  const linhas = env ? t.itens.map((i) => `<li class="teu-item"><b>${esc(i.nome)}</b>${i.lista ? ' <span class="badge">controlado</span>' : ''}<div class="sub">Pedido: ${num(i.pedido)} ${esc(i.unidade)}. Livre na origem: ${num(i.livre)}.</div>${i.na_origem.length ? i.na_origem.map((l) => `<label class="teu-lote"><span>${lote(l)}<small>${num(l.saldo)} em estoque</small></span><input type="text" inputmode="decimal" class="teu-q" data-teu-l="${l.id}" value="${l.sugerido ? num(l.sugerido).replace(/\./g, '') : ''}" aria-label="Enviar de ${esc(i.nome)}, ${lote(l)}"></label>`).join('') : '<p class="error small">Sem lote com saldo na origem.</p>'}</li>`)
    : rec ? t.itens.filter((i) => i.lotes.length).map((i) => `<li class="teu-item"><b>${esc(i.nome)}</b><div class="sub">Pedido: ${num(i.pedido)} ${esc(i.unidade)}. Enviado: ${num(i.enviado)}.</div>${i.lotes.map((l) => `<label class="teu-lote"><span>${lote(l)}<small>${num(l.enviado)} enviado(s)</small></span><input type="text" inputmode="decimal" class="teu-q" data-teu-r="${l.id}" data-env="${l.enviado}" value="${num(l.enviado).replace(/\./g, '')}" aria-label="Recebido de ${esc(i.nome)}, ${lote(l)}"></label><label class="teu-motivo" hidden>O que houve com o que faltou<input type="text" maxlength="300" data-teu-m="${l.id}" placeholder="Ex.: 2 ampolas quebradas"></label>`).join('')}</li>`)
      : t.itens.map((i) => `<li class="teu-item"><b>${esc(i.nome)}</b><div class="sub">Pedido: ${num(i.pedido)} ${esc(i.unidade)}${i.lotes.length ? `. Enviado: ${num(i.enviado)}` : t.enviada_em ? '. Não foi enviado' : ''}${i.recebido !== null && i.lotes.length ? `. Recebido: ${num(i.recebido)}` : ''}.</div>${i.lotes.map((l) => `<div class="small">${lote(l)}: ${num(l.enviado)}${l.motivo ? `, chegou ${num(l.recebido)} (${esc(l.motivo)})` : ''}</div>`).join('')}</li>`);
  $('#teuDetalhe').innerHTML = `<article class="card un-card"><div class="rng-topo"><h3 tabindex="-1">${esc(t.codigo)}: ${esc(t.origem.nome)} para ${esc(t.destino.nome)}</h3><button type="button" class="sm" id="teuFechar">Fechar</button></div>
    ${passos.map((p) => `<p class="small muted">${p}</p>`).join('')}${t.observacao ? `<p>${esc(t.observacao)}</p>` : ''}
    ${env ? '<p>Confira os lotes. Já vem marcado o que vence primeiro, até o que está livre.</p>' : rec ? '<p>Confira o que chegou. Se veio menos, corrija a quantidade e diga o motivo.</p>' : ''}<ul class="teu-itens">${linhas.join('')}</ul>
    ${env ? '<label>Quem leva (opcional)<input type="text" id="teuLeva" maxlength="120"></label><button type="button" class="primary" id="teuEnviar">Enviar</button>' : rec ? '<button type="button" class="primary" id="teuReceber">Confirmar recebimento</button>' : ''}</article>`;
  $('#teuFechar').onclick = () => { aberta = null; $('#teuDetalhe').innerHTML = ''; };
  if (env) $('#teuEnviar').onclick = G.run(async () => {
    const lotes = todos('[data-teu-l]').filter((x) => x.value.trim() && numero(x.value) !== 0).map((x) => ({ lote_id: x.dataset.teuL, quantidade: numero(x.value) }));
    if (!lotes.length || lotes.some((l) => !(l.quantidade > 0))) throw new Error('Informe a quantidade de pelo menos um lote');
    const r = await G.api('POST', `/stock-transfers/${id}/send`, { lotes, transportador: $('#teuLeva').value.trim() || undefined }); G.toast(`${r.codigo} enviada a ${r.destino.nome}`); aberta = r.pode_receber ? id : null; if (!aberta) $('#teuDetalhe').innerHTML = ''; await carregarEstoqueUnidades();
  });
  if (rec) {
    todos('[data-teu-r]').forEach((x) => { x.oninput = () => { x.closest('label').nextElementSibling.hidden = !(numero(x.value || 0) < Number(x.dataset.env)); }; });
    $('#teuReceber').onclick = G.run(async () => {
      const diferencas = todos('[data-teu-r]').filter((x) => numero(x.value || 0) !== Number(x.dataset.env)).map((x) => ({ id: x.dataset.teuR, recebido: numero(x.value || 0), motivo: $(`[data-teu-m="${x.dataset.teuR}"]`).value.trim() })), sem = diferencas.find((d) => d.motivo.length < 5);
      if (diferencas.some((d) => Number.isNaN(d.recebido) || d.recebido > Number($(`[data-teu-r="${d.id}"]`).dataset.env))) throw new Error('A quantidade recebida não pode passar da enviada');
      if (sem) { $(`[data-teu-m="${sem.id}"]`).focus(); throw new Error('Diga o que houve com o que faltou'); }
      const r = await G.api('POST', `/stock-transfers/${id}/receive`, { diferencas }); G.toast(`${r.codigo} recebida: já está no estoque de ${r.destino.nome}`); aberta = null; $('#teuDetalhe').innerHTML = ''; await carregarEstoqueUnidades();
    });
  }
  if (focar) { $('#teuDetalhe h3').focus({ preventScroll: true }); $('#teuDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
async function cancelar(id) {
  const t = L.transferencias.find((x) => x.id === id), f = await G.ask(`Cancelar ${t.codigo}`, t.situacao === 'enviada' ? `<p>O material volta ao estoque de ${esc(t.origem.nome)}. Só cancele se ele voltou mesmo.</p>` : '', [{ name: 'motivo', label: 'Motivo', required: true }]); if (!f) return;
  await G.api('POST', `/stock-transfers/${id}/cancel`, f); G.toast('Transferência cancelada'); if (aberta === id) { aberta = null; $('#teuDetalhe').innerHTML = ''; } await carregarEstoqueUnidades();
}
export function iniciarEstoqueUnidades(g) {
  G = g; $('#teuSituacao').onchange = G.run(carregarEstoqueUnidades); $('#teuNovo').ontoggle = G.run(async () => { if ($('#teuNovo').open && !O) await montar(); });
  $('#teuDe').onchange = $('#teuPara').onchange = G.run(montar); $('#teuBusca').oninput = () => { if (O) itens(); };
  $('#teuSugerir').onclick = () => { for (const i of O.itens) if (i.sugestao > 0) qtds.set(i.id, num(i.sugestao).replace(/\./g, '')); itens(); };
  $('#teuPedir').onclick = G.run(pedir);
}
