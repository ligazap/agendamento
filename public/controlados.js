// Croft — livro de medicamentos controlados (ADR-699) e previsão de compra (ADR-700).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const num = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
let G = null, P = null, aberto = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const TIPO = { abertura: 'Abertura', entrada: 'Entrada', saida: 'Saída', perda: 'Perda', ajuste: 'Acerto', encerramento: 'Encerramento' };
const numero = (t) => { const s = String(t ?? '').trim(), n = Number((/,/.test(s) ? s.replace(/\./g, '') : s).replace(',', '.')); if (!s || !(n > 0)) throw new Error('Informe uma quantidade maior que zero'); return n; };
const periodo = () => ({ de: $('#ctDe').value, ate: $('#ctAte').value });
const qtd = (l) => `<b>${l.quantidade > 0 ? '+' : ''}${num(l.quantidade)}</b>`;
const lote = (l) => `${esc(l.lote ?? '—')}${l.validade ? `<div class="sub">val. ${br(l.validade)}</div>` : ''}`;

export async function carregarControlados() {
  if (!$('#ctAte').value) { $('#ctAte').value = G.hoje(); $('#ctDe').value = `${G.hoje().slice(0, 7)}-01`; }
  P = await G.api('GET', '/controlled');
  const adm = G.getMe()?.papel === 'admin';
  $('#ctItens').innerHTML = P.itens.length ? G.table([
    ['Medicamento', (i) => `<b>${esc(i.nome)}</b><div class="sub">${esc(i.codigo)}</div>`], ['Lista', (i) => `<span title="${esc(P.listas[i.lista])}">${esc(i.lista)}</span>`],
    ['Saldo', (i) => `<b>${num(i.saldo)}</b> ${esc(i.unidade)}${i.reservado ? `<div class="sub">${num(i.reservado)} reservado(s)</div>` : ''}${i.confere ? '' : `<div class="error small">livro: ${num(i.saldo_livro)}</div>`}`],
    ['A conferir', (i) => i.pendentes || '—'], ['Avisos', (i) => [i.ressalvas && `${i.ressalvas} ressalva(s)`, i.saidas_sem_saldo && `${i.saidas_sem_saldo} saída(s) sem saldo`].filter(Boolean).join('<br>') || '—'],
    ['', (i) => `<div class="actions"><button type="button" class="sm" data-ct-ver="${i.id}">Abrir livro</button> <button type="button" class="sm" data-ct-lista="${i.id}">Lista</button>${adm ? ` <button type="button" class="sm" data-ct-fim="${i.id}">Encerrar</button>` : ''}</div>`]], P.itens)
    : '<p class="muted estado-vazio">Nenhum medicamento com livro aberto. Escolha o primeiro acima.</p>';
  $('#ctNovoItem').innerHTML = `<option value="">Escolha o item do estoque…</option>${P.outros.map((o) => `<option value="${o.id}">${esc(o.nome)} (${esc(o.codigo)})</option>`).join('')}`;
  $('#ctNovaLista').innerHTML = `<option value="">Lista…</option>${Object.entries(P.listas).map(([k, v]) => `<option value="${k}">${k}: ${esc(v)}</option>`).join('')}`;
  desenharPendentes();
  todos('[data-ct-ver]').forEach((b) => b.onclick = G.run(() => abrirItem(b.dataset.ctVer, true)));
  todos('[data-ct-lista]').forEach((b) => b.onclick = G.run(async () => {
    const i = P.itens.find((x) => x.id === b.dataset.ctLista), r = await G.ask(`Lista de ${i.nome}`, '', [{ name: 'lista', label: 'Lista da Portaria 344', options: Object.entries(P.listas).map(([k, v]) => [k, `${k}: ${v}`]), value: i.lista }]);
    if (!r) return; await G.api('PUT', `/controlled/items/${i.id}`, r); G.toast('Lista alterada'); await carregarControlados();
  }));
  todos('[data-ct-fim]').forEach((b) => b.onclick = G.run(async () => {
    const i = P.itens.find((x) => x.id === b.dataset.ctFim), r = await G.ask(`Encerrar o livro de ${i.nome}`, '<p>As próximas movimentações deixam de ser escrituradas. O que já está no livro continua guardado.</p>', [{ name: 'motivo', label: 'Motivo', required: true }]);
    if (!r) return; await G.api('PUT', `/controlled/items/${i.id}`, { lista: null, motivo: r.motivo }); G.toast('Livro encerrado'); if (aberto === i.id) { aberto = null; $('#ctLivro').innerHTML = ''; } await carregarControlados();
  }));
  if (aberto) await abrirItem(aberto);
}
function desenharPendentes() {
  const ps = P.pendentes, posso = P.pode_conferir ? ps.filter((l) => !l.minha) : [];
  $('#ctPend').innerHTML = ps.length ? `${P.pode_conferir ? '' : '<p class="aviso-faixa">A conferência é pessoal: entre com o seu e-mail e senha para conferir.</p>'}${posso.length ? '<div class="toolbar"><label class="inline"><input type="checkbox" id="ctTodas"> Marcar todas</label><button type="button" class="primary" id="ctConf" disabled>Conferir</button></div>' : ''}${G.table([
    ['', (l) => (l.minha || !P.pode_conferir ? '' : `<input type="checkbox" data-ct-l="${l.id}" aria-label="Marcar a linha ${l.numero} de ${esc(l.item.nome)}">`)], ['Medicamento', (l) => `<b>${esc(l.item.nome)}</b><div class="sub">linha ${l.numero}${l.local ? `, ${esc(l.local)}` : ''}</div>`],
    ['Movimento', (l) => `${TIPO[l.tipo]} ${qtd(l)}<div class="sub">${esc(l.historico)}</div>`], ['Lote', lote], ['Saldo depois', (l) => num(l.saldo)], ['Lançou', (l) => `${esc(l.por)}<div class="sub">${quando(l.em)}</div>`],
    ['', (l) => (l.minha ? '<span class="sub">você lançou: outra pessoa confere</span>' : P.pode_conferir ? `<button type="button" class="sm" data-ct-res="${l.id}">Com ressalva</button>` : '')]], ps)}${ps.length === 200 ? '<p class="muted small">Mostrando as 200 mais antigas.</p>' : ''}`
    : '<p class="muted estado-vazio">Todas as linhas foram conferidas.</p>';
  const marc = () => todos('[data-ct-l]:checked').map((c) => Number(c.dataset.ctL)), b = $('#ctConf');
  const conta = () => { const n = marc().length; b.disabled = !n; b.textContent = n ? `Conferir ${n}` : 'Conferir'; };
  todos('[data-ct-l]').forEach((c) => { c.onchange = conta; });
  if ($('#ctTodas')) $('#ctTodas').onchange = (ev) => { todos('[data-ct-l]').forEach((c) => { c.checked = ev.target.checked && c.offsetParent !== null; }); conta(); };
  const enviar = async (corpo) => { const r = await G.api('POST', '/controlled/check', corpo); G.toast(`${r.conferidas} linha(s) conferida(s)`); await carregarControlados(); };
  if (b) b.onclick = G.run(async () => { const linhas = marc(); if (await G.ask('Conferir', `<p>Você confirma que olhou o documento e o saldo físico de ${linhas.length} linha(s)? Fica registrado no seu nome e não se desfaz.</p>`)) await enviar({ linhas }); });
  todos('[data-ct-res]').forEach((x) => x.onclick = G.run(async () => {
    const r = await G.ask('Conferir com ressalva', '<p class="muted">Use quando algo não bate. A linha não muda; o acerto do saldo é feito pela contagem de estoque.</p>', [{ name: 'ressalva', label: 'O que não confere', required: true }]);
    if (r) await enviar({ linhas: [Number(x.dataset.ctRes)], ressalva: r.ressalva });
  }));
}
async function abrirItem(id, rolar) {
  aberto = id; const r = await G.api('GET', `/controlled/items/${id}?${new URLSearchParams(periodo())}`), i = r.item, b = i.balanco, un = P.itens.find((x) => x.id === id)?.unidade ?? i.unidade ?? '';
  $('#ctLivro').innerHTML = `<div class="card"><h3>Livro: ${esc(i.nome)}</h3>${b ? `<div class="ld-resumo"><div><b>${num(b.anterior)}</b>saldo anterior</div><div><b>${num(b.entradas + b.abertura)}</b>entradas${b.abertura ? ' e abertura' : ''}</div><div><b>${num(b.saidas)}</b>saídas</div><div><b>${num(b.perdas)}</b>perdas</div>${b.ajustes ? `<div><b>${num(b.ajustes)}</b>acertos</div>` : ''}<div><b>${num(b.final)}</b>saldo final</div></div>` : ''}
    <h4>Lotes com saldo</h4>${r.lotes.length ? G.table([['Lote', (l) => `${esc(l.lote ?? 'sem número')}${l.local ? `<div class="sub">${esc(l.local)}</div>` : ''}`], ['Validade', (l) => br(l.validade) || '—'], ['Saldo', (l) => `${num(l.saldo)} ${esc(un)}`],
      ['', (l) => `<div class="actions"><button type="button" class="sm" data-ct-sai="${l.id}">Registrar saída</button> <button type="button" class="sm" data-ct-per="${l.id}">Registrar perda</button></div>`]], r.lotes) : '<p class="muted">Sem saldo. A entrada é feita em Estoque ou no recebimento da compra.</p>'}
    <h4>Movimentos de ${br(r.de)} a ${br(r.ate)}</h4>${i.linhas.length ? G.table([['Nº', (l) => l.numero], ['Data', (l) => `${quando(l.em)}<div class="sub">${esc(l.por)}</div>`], ['Movimento', (l) => `${TIPO[l.tipo]} ${qtd(l)}<div class="sub">${esc(l.historico)}</div>`], ['Lote', lote],
      ['Saldo do lote', (l) => (l.saldo_lote == null ? '—' : num(l.saldo_lote))], ['Saldo', (l) => `<b>${num(l.saldo)}</b>`], ['Conferência', (l) => (l.conferida ? `${esc(l.conferida.por)}<div class="sub">${quando(l.conferida.em)}</div>${l.conferida.ressalva ? `<div class="error small">Ressalva: ${esc(l.conferida.ressalva)}</div>` : ''}` : 'Pendente')]], i.linhas) : '<p class="muted estado-vazio">Nenhum movimento neste período.</p>'}</div>`;
  if (rolar) $('#ctLivro').scrollIntoView({ block: 'start', behavior: 'smooth' });
  const L = (x) => r.lotes.find((l) => l.id === x), ops = (o) => Object.entries(o);
  todos('[data-ct-sai]').forEach((x) => x.onclick = G.run(async () => {
    const l = L(x.dataset.ctSai), f = await G.ask(`Saída do lote ${l.lote ?? 'sem número'}`, '<p class="muted">Atendimento agendado já dá baixa sozinho. Use para o que sai fora dele. Na dispensação, o prontuário e o prescritor são obrigatórios.</p>', [{ name: 'destino', label: 'Destino', options: ops(P.destinos) }, { name: 'quantidade', label: `Quantidade (${un})`, required: true },
      { name: 'documento', label: 'Número da receita, requisição ou nota', required: true }, { name: 'prontuario', label: 'Prontuário do paciente' }, { name: 'prescritor', label: 'Prescritor e CRM' }, { name: 'descricao', label: 'Observação' }]);
    if (!f) return; await G.api('POST', `/controlled/lots/${l.id}/output`, { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), quantidade: numero(f.quantidade) }); G.toast('Saída registrada'); await carregarControlados();
  }));
  todos('[data-ct-per]').forEach((x) => x.onclick = G.run(async () => {
    const l = L(x.dataset.ctPer), f = await G.ask(`Perda no lote ${l.lote ?? 'sem número'}`, '<p class="muted">Extravio, roubo ou furto: o boletim de ocorrência é obrigatório.</p>', [{ name: 'causa', label: 'Causa', options: ops(P.causas) }, { name: 'quantidade', label: `Quantidade (${un})`, required: true },
      { name: 'descricao', label: 'O que aconteceu', required: true }, { name: 'boletim', label: 'Boletim de ocorrência' }]);
    if (!f) return; await G.api('POST', `/controlled/lots/${l.id}/loss`, { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), quantidade: numero(f.quantidade) }); G.toast('Perda registrada'); await carregarControlados();
  }));
}

// ------------------------------------------------------------------ previsão de compra (tela Compras)
const SIT = { comprar_agora: '<span class="badge b-urgente">comprar agora</span>', em_breve: '<span class="badge b-alerta">em breve</span>', ja_pedido: '<span class="badge b-agendado">já pedido</span>', ok: '<span class="badge b-ok">coberto</span>' };
const ORIGEM = { definido: 'definido', entregas: 'média das entregas', padrao: 'padrão' };
export async function previsaoCompra(aoPedir) {
  const sug = await G.api('GET', `/purchase-orders/suggestion?cobertura=${$('#pcCobertura').value}${$('#pcTodos').checked ? '&todos=1' : ''}`);
  $('#pcCriterio').textContent = `Critério: ${sug.criterio}.`;
  $('#pcSug').innerHTML = sug.itens.length ? `${G.table([
    ['', (i) => (i.sugerido ? `<input type="checkbox" data-pv-l="${i.item_id}" aria-label="Pedir ${esc(i.nome)}"${i.situacao === 'comprar_agora' ? ' checked' : ''}>` : '')],
    ['Item', (i) => `<b>${esc(i.nome)}</b><div class="sub">${esc(i.codigo)} · ${esc(i.categoria)}</div>`], ['Situação', (i) => `${SIT[i.situacao]}${i.pedir_ate ? `<div class="sub">pedir até ${br(i.pedir_ate)}</div>` : ''}`],
    ['Disponível', (i) => `<b>${num(i.disponivel)}</b> ${esc(i.unidade)}<div class="sub">mínimo ${num(i.minimo)}${i.a_receber ? ` · a receber ${num(i.a_receber)}${i.pedido_atrasado ? ' (atrasado)' : ''}` : ''}</div>`],
    ['Consumo', (i) => `${i.consumo_mes ? `${num(i.consumo_mes)} por mês` : 'sem consumo'}${i.agenda ? `<div class="sub">${num(i.agenda)} na agenda</div>` : ''}`],
    ['Acaba em', (i) => `${i.acaba_em ? br(i.acaba_em) : 'mais de 6 meses'}${i.vence_sem_uso ? `<div class="sub">${num(i.vence_sem_uso)} vence(m) antes de usar</div>` : ''}`],
    ['Prazo', (i) => `${i.prazo.dias} dia(s)<div class="sub">${ORIGEM[i.prazo.origem]}${i.cobertura.propria ? ` · cobrir ${i.cobertura.dias}` : ''}</div>`],
    ['Comprar', (i) => (i.sugerido ? `<input type="number" class="pv-q" min="1" step="1" value="${i.sugerido}" data-pv-q="${i.item_id}" aria-label="Quantidade de ${esc(i.nome)}"> ${esc(i.unidade)}` : '—')],
    ['', (i) => `<button type="button" class="sm" data-pv-aj="${i.item_id}">Ajustar</button>`]], sug.itens)}${sug.itens.some((i) => i.sugerido) ? '<div class="toolbar"><button type="button" id="pcPedirSug" class="primary">Pedir os marcados</button></div>' : ''}`
    : `<p class="muted estado-vazio">Nada para comprar agora: os ${sug.resumo.itens} itens ativos estão cobertos.</p>`;
  const marc = () => todos('[data-pv-l]:checked').map((c) => c.dataset.pvL), b = $('#pcPedirSug');
  const conta = () => { const n = marc().length; b.disabled = !n; b.textContent = n ? `Pedir ${n} item(ns)` : 'Pedir os marcados'; };
  if (b) { conta(); todos('[data-pv-l]').forEach((c) => { c.onchange = conta; });
    b.onclick = G.run(async () => {
      const itens = marc().map((id) => ({ item_id: id, quantidade: numero($(`[data-pv-q="${id}"]`).value) }));
      const f = await G.ask('Pedir os itens marcados', `<p>${itens.length} item(ns). O admin escolhe o fornecedor e os preços na aprovação.</p>`, [...G.campoUnidade(), { name: 'urgente', label: 'Urgente?', options: [['nao', 'Não'], ['sim', 'Sim']] }, { name: 'observacao', label: 'Observação (opcional)' }]);
      if (!f) return;
      const p = await G.api('POST', '/purchase-orders', { itens, urgente: f.urgente === 'sim', observacao: f.observacao || undefined, unidade_id: f.unidade_id }); G.toast(`${p.codigo} solicitado`); aoPedir();
    }); }
  todos('[data-pv-aj]').forEach((x) => x.onclick = G.run(async () => {
    const i = sug.itens.find((k) => k.item_id === x.dataset.pvAj);
    const f = await G.ask(`Reposição de ${i.nome}`, `<p class="muted">Pelo consumo, o mínimo para não faltar enquanto o fornecedor entrega é ${num(i.minimo_sugerido)} ${esc(i.unidade)}. Prazo e cobertura vazios voltam ao automático.${G.unidade() ? ' O mínimo vale só para a unidade escolhida no topo; prazo e cobertura valem para todas.' : ''}</p>`, [
      { name: 'minimo', label: `Estoque mínimo (${i.unidade})`, type: 'number', step: 'any', required: true, value: i.minimo }, { name: 'prazo', label: 'Prazo do fornecedor (dias)', type: 'number', step: '1', value: i.prazo.origem === 'definido' ? i.prazo.dias : '' },
      { name: 'cobertura', label: 'Comprar para quantos dias', type: 'number', step: '1', value: i.cobertura.propria ? i.cobertura.dias : '' }]);
    if (!f) return;
    const un = G.unidade();   // com uma unidade escolhida no topo, o mínimo é o dela (ADR-729)
    if (un && Number(f.minimo) !== i.minimo) await G.api('PATCH', `/inventory/${i.item_id}`, { minimo: Number(f.minimo), unidade_id: un });
    await G.api('PATCH', `/inventory/${i.item_id}`, { minimo: un ? undefined : Number(f.minimo), prazo_dias: f.prazo === '' ? null : Number(f.prazo), cobertura_dias: f.cobertura === '' ? null : Number(f.cobertura) }); G.toast('Reposição ajustada'); await previsaoCompra(aoPedir);
  }));
}

export function iniciarControlados(g) {
  G = { ...g, api: (...a) => g.api(...a).catch((e) => { const m = e.code === 'VALIDACAO' && e.details?.[0]?.mensagem; if (m) { e.message = m; e.code = undefined; } throw e; }) };
  $('#ctAbrir').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    await G.api('PUT', `/controlled/items/${$('#ctNovoItem').value}`, { lista: $('#ctNovaLista').value }); G.toast('Livro aberto com o saldo atual'); await carregarControlados();
  })(); };
  $('#ctPeriodo').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    if (ev.submitter?.value === 'ver') { await carregarControlados(); return; }
    const resp = $('#ctResp').value.trim(), r = await fetch('/api/v1/controlled/book', { method: 'POST', headers: { authorization: `Bearer ${G.chave()}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...periodo(), ...(resp ? { responsavel: resp } : {}) }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.erro?.mensagem ?? `HTTP ${r.status}`);
    const href = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
    if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: `livro-controlados-${periodo().de}-${periodo().ate}.html` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 600_000); G.toast('Livro gerado');
  })(); };
}
