// Croft — recolhimento de lote (ADR-724): procura o lote no hospital, separa o saldo e acompanha o aviso a cada paciente.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s), todos = (s) => [...document.querySelectorAll(s)];
let G = null, L = null, R = null, A = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—'), num = (n) => Number(n).toLocaleString('pt-BR'), dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: G.tz() });
const gere = () => ['farmacia', 'admin'].includes(G.getMe()?.papel), campo = (name, label, o = {}) => ({ name, label, ...o }), limpo = (f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
const selo = (r) => `<span class="badge ${r.situacao === 'aberto' ? 'b-agendado' : r.situacao === 'encerrado' ? 'b-ok' : ''}">${esc(r.situacao_nome)}</span>`, risco = (r) => `<span class="badge ${r.risco === 'alto' ? 'b-atrasado' : r.risco === 'medio' ? 'b-agendado' : ''}">risco ${esc(r.risco_nome.toLowerCase())}</span>`;

export async function carregarRecolhimentos() {
  L = await G.api('GET', `/lot-recalls?situacao=${$('#rclSituacao').value}`); const r = L.resumo; $('#rclProcurar').hidden = !gere();
  $('#rclResumo').innerHTML = `<div class="${r.pendentes ? 'err' : ''}"><b>${r.pendentes}</b><span>pacientes por avisar</span></div><div class="${r.bolsas_prontas ? 'err' : ''}"><b>${r.bolsas_prontas}</b><span>bolsas prontas a descartar</span></div><div><b>${r.reacoes}</b><span>com reação</span></div><div><b>${r.abertos}</b><span>recolhimentos em andamento</span></div>`;
  $('#rclLista').innerHTML = L.itens.length ? G.table([['Lote', (x) => `<b>${esc(x.lote)}</b><div class="sub">${esc(x.produto)}</div>`], ['Alerta', (x) => `${risco(x)}<div class="sub">${esc(x.origem_nome)}, ${dia(x.aberto.em)}</div>`],
    ['Situação', (x) => `${selo(x)}${x.situacao === 'aberto' && x.pendentes ? `<div class="rcl-grave">falta avisar ${x.pendentes} de ${x.pacientes} paciente(s)</div>` : `<div class="sub">${x.pacientes} paciente(s) receberam</div>`}${x.situacao === 'aberto' && x.bolsas_prontas ? `<div class="rcl-grave">${x.bolsas_prontas} bolsa(s) pronta(s) a descartar</div>` : ''}`], ['', (x) => `<button type="button" class="sm" data-rcl="${x.id}">Abrir</button>`]], L.itens) : '<p class="muted estado-vazio">Nenhum lote recolhido.</p>';
  todos('[data-rcl]').forEach((b) => { b.onclick = G.run(async () => mostrar(await G.api('GET', `/lot-recalls/${b.dataset.rcl}`), true)); });
}
const vazio = () => { A = null; $('#rclAchados').innerHTML = ''; };
async function procurar() {
  A = await G.api('GET', `/lot-recalls/search?lote=${encodeURIComponent($('#rclLote').value.trim())}`);
  const ja = A.recolhimentos.length ? `<div class="notice warn">Este lote já tem recolhimento: ${A.recolhimentos.map((r) => `${esc(r.codigo)}, ${esc(r.produto)} (${esc(r.situacao.toLowerCase())})`).join('; ')}.</div>` : '';
  $('#rclAchados').innerHTML = `<article class="card"><div class="rng-topo"><h3 tabindex="-1">Lote ${esc(A.lote)}</h3><button type="button" class="sm" id="rclLimpar">Fechar</button></div>${ja}${A.itens.length
    ? `<p class="small">Marque o que faz parte do alerta. Outro produto pode ter o mesmo número de lote.</p><ul class="rcl-achados">${A.itens.map((i, n) => `<li><label><input type="checkbox" data-rcl-item="${n}"${i.contraste ? ' disabled' : ''}> <span><b>${esc(i.nome)}</b><span class="sub">${esc(i.onde)}${i.validade ? ` · validade ${br(i.validade)}` : ''}${i.fonte === 'registro' ? '' : ` · saldo ${num(i.saldo)} ${esc(i.unidade)}`} · ${i.pacientes} paciente(s) receberam${i.bolsas ? ` · ${i.bolsas} bolsa(s) pronta(s)` : ''}</span>${i.contraste ? '<span class="sub">O contraste é recolhido na tela Lote do contraste.</span>' : ''}</span></label></li>`).join('')}</ul>`
    : '<p class="muted">O lote não aparece no estoque, nas vacinas nem no que foi dado aos pacientes. Você pode registrar o alerta mesmo assim: a entrada e o uso deste lote ficam barrados.</p>'}<div class="toolbar"><button type="button" class="primary" id="rclAbrir">Recolher o lote</button></div></article>`;
  $('#rclLimpar').onclick = vazio; $('#rclAbrir').onclick = G.run(abrir); $('#rclAchados h3').focus();
}
async function abrir() {
  const sel = todos('[data-rcl-item]:checked').map((c) => A.itens[Number(c.dataset.rclItem)]);
  if (A.itens.some((i) => !i.contraste) && !sel.length) throw new Error('Marque ao menos um produto do alerta');
  const op = L.opcoes, saldo = sel.filter((i) => i.saldo > 0);
  const f = await G.ask(`Recolher o lote ${A.lote}`, `<p class="small">${saldo.length ? `Sai do estoque agora e fica separado: ${saldo.map((i) => `${esc(i.nome)}, ${num(i.saldo)} ${esc(i.unidade)}`).join('; ')}.` : 'Não há saldo no hospital.'} Ninguém poderá dar entrada nem usar este lote.</p>`, [campo('produto', 'Produto', { required: true, value: sel[0]?.nome ?? '' }), campo('origem', 'Quem avisou', { options: Object.entries(op.origens) }), campo('alerta', 'Número do alerta (opcional)'), campo('risco', 'Risco para o paciente', { options: Object.entries(op.riscos) }), campo('motivo', 'Motivo do recolhimento', { type: 'textarea', rows: 3, required: true }),
    campo('avisar', 'Avisar os pacientes que receberam?', { options: [['sim', 'Sim'], ['nao', 'Não, o alerta não pede']] }), campo('orientacao', 'O que dizer ao paciente (opcional)', { type: 'textarea', rows: 2 })]); if (!f) return;
  const { avisar, ...c } = limpo(f); const r = await G.api('POST', '/lot-recalls', { ...c, lote: A.lote, avisar_pacientes: avisar === 'sim', itens: sel.map((i) => (i.fonte === 'registro' ? { fonte: 'registro', nome: i.nome } : { fonte: i.fonte, id: i.id })) });
  vazio(); $('#rclLote').value = ''; mostrar(r, true); G.toast('Lote recolhido'); await carregarRecolhimentos();
}
function mostrar(r, rolar = false) {
  R = r; const ab = r.situacao === 'aberto', cuida = ab && G.getMe()?.papel !== 'faturamento', dado = (n, v) => (v ? `<div><dt>${n}</dt><dd>${esc(v)}</dd></div>` : '');
  const contato = (p) => { const c = p.contatos[0]; return c ? `<span class="badge ${c.desfecho === 'reacao' || c.desfecho === 'nao_localizado' ? 'b-atrasado' : 'b-ok'}">${esc(c.desfecho_nome)}</span><div class="sub">${br(c.data)}, ${esc(c.por)}${p.contatos.length > 1 ? ` · ${p.contatos.length} contatos` : ''}</div>${c.nota ? `<div class="small">${esc(c.nota)}</div>` : ''}` : r.avisar_pacientes ? '<span class="badge b-agendado">por avisar</span>' : '<span class="muted">não pede aviso</span>'; };
  $('#rclDetalhe').innerHTML = `<article class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(r.produto)}, lote ${esc(r.lote)}</h3>${selo(r)}${risco(r)}<button type="button" class="sm" id="rclFechar">Fechar</button></div><p class="sub">${esc(r.codigo)} · aberto em ${dia(r.aberto.em)} por ${esc(r.aberto.por)}</p>
    <dl class="pe-dl">${dado('Quem avisou', r.origem_nome)}${dado('Número do alerta', r.alerta)}${dado('Motivo', r.motivo)}${dado('O que dizer ao paciente', r.orientacao)}${dado('Destino', r.destino)}${dado('Encerramento', r.encerrado && `${r.nota_final} (${dia(r.encerrado.em)}, ${r.encerrado.por})`)}</dl>
    ${ab ? `<div class="toolbar">${gere() ? '<button type="button" class="primary" id="rclEncerrar">Encerrar</button>' : ''}${r.lista_pacientes.length ? '<button type="button" id="rclCsv">Baixar a lista</button>' : ''}</div>` : ''}
    ${r.itens.length ? `<h4>Produtos</h4>${G.table([['Produto', (i) => `<b>${esc(i.nome)}</b>${i.validade ? `<div class="sub">validade ${br(i.validade)}</div>` : ''}`], ['Separado do estoque', (i) => (i.fonte === 'registro' ? '<span class="muted">sem saldo no sistema</span>' : `${num(i.separado)} ${esc(i.unidade)}${ab && i.falta_para_reservas ? `<div class="rcl-grave">faltam ${num(i.falta_para_reservas)} para o que já está reservado</div>` : ''}`)]], r.itens)}` : ''}
    ${r.bolsas.length ? `<h4>Bolsas prontas com o lote</h4>${ab ? '<p class="small">Descarte ou devolva em Manipulação de QT. Elas não podem ser administradas.</p>' : ''}${G.table([['Bolsa', (b) => `<b>${esc(b.codigo)}</b><div class="sub">${esc(b.droga)}, ${br(b.em)}</div>`], ['Paciente', (b) => `${esc(b.paciente.nome)}<div class="sub">${esc(b.paciente.prontuario)}</div>`]], r.bolsas)}` : ''}
    ${r.tambem.length && ab ? `<div class="notice">O mesmo número de lote também está em ${r.tambem.map((t) => `${esc(t.nome)} (${t.pacientes} paciente(s))`).join(', ')}, fora deste recolhimento. Se for o mesmo alerta, procure o lote de novo e recolha.</div>` : ''}
    <h4>Quem recebeu</h4>${r.lista_pacientes.length ? `<ul class="pcr-itens">${r.lista_pacientes.map((p) => `<li class="pcr-item"><div><b>${esc(p.nome)}</b><div class="sub">${esc(p.prontuario)}${p.telefone ? ` · ${esc(p.telefone)}` : ''}</div>${p.obito ? `<div class="small">Falecido em ${br(p.obito)}: fale com a família com cuidado</div>` : ''}${p.usos.map((u) => `<div class="small">${br(u.em)}, ${esc(u.nome)}, ${num(u.qtd)} ${esc(u.unidade)}<span class="sub"> · ${esc(u.onde)}${u.ref ? ` · ${esc(u.ref)}` : ''}</span></div>`).join('')}</div><div class="rcl-contato">${contato(p)}</div>${cuida ? `<button type="button" class="sm" data-rcl-contato="${esc(p.prontuario)}" aria-label="Registrar contato com ${esc(p.nome)}">Registrar contato</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nenhum paciente com registro deste lote.</p>'}
    ${r.outras_saidas.length ? `<h4>Saídas sem paciente</h4><p class="small">Estas saídas não dizem quem recebeu. Confira com o setor.</p>${G.table([['Quando', (m) => dia(m.em)], ['Item', (m) => `${esc(m.item)}<div class="sub">${num(m.quantidade)}</div>`], ['Observação', (m) => esc(m.nota ?? '—')]], r.outras_saidas)}` : ''}</article>`;
  $('#rclFechar').onclick = () => { R = null; $('#rclDetalhe').innerHTML = ''; };
  if ($('#rclEncerrar')) $('#rclEncerrar').onclick = G.run(encerrar); if ($('#rclCsv')) $('#rclCsv').onclick = csv;
  todos('[data-rcl-contato]').forEach((b) => { b.onclick = G.run(() => contato2(b.dataset.rclContato)); });
  if (rolar) { $('#rclDetalhe h3').focus({ preventScroll: true }); $('#rclDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
const depois = async (r, aviso) => { mostrar(r); G.toast(aviso); await carregarRecolhimentos(); };
async function contato2(prontuario) {
  const p = R.lista_pacientes.find((x) => x.prontuario === prontuario);
  const f = await G.ask(`Contato com ${p.nome}`, `<p class="small">${p.telefone ? `Telefone ${esc(p.telefone)}. ` : 'Sem telefone no cadastro. '}${esc(R.orientacao ?? '')}</p>`, [campo('desfecho', 'O que aconteceu', { options: Object.entries(L.opcoes.contatos) }), campo('data', 'Data', { type: 'date', value: G.hoje(), required: true }), campo('nota', 'Anotação (obrigatória se teve reação ou se não precisa avisar)', { type: 'textarea', rows: 2 })]);
  if (f) await depois(await G.api('POST', `/lot-recalls/${R.id}/contacts`, { prontuario, ...limpo(f) }), 'Contato registrado');
}
async function encerrar() {
  const f = await G.ask('Encerrar o recolhimento', `<p class="small">${R.pendentes ? `<b>Falta avisar ${R.pendentes} paciente(s).</b> ` : ''}Liberado devolve o saldo separado ao estoque e permite usar o lote de novo.</p>`, [campo('destino', 'Destino do lote', { options: Object.entries(L.opcoes.destinos).filter(([k]) => k === 'liberado' || (R.separado ? k !== 'sem_saldo' : k === 'sem_saldo')) }), campo('nota', R.pendentes ? 'Conclusão, com o motivo de encerrar sem avisar todos' : 'Conclusão', { type: 'textarea', rows: 3, required: true }), ...(R.pendentes ? [campo('com_pendentes', 'Encerrar sem avisar todos?', { options: [['', 'Não'], ['sim', 'Sim']] })] : [])]);
  if (!f) return; const { com_pendentes: cp, ...c } = limpo(f); await depois(await G.api('POST', `/lot-recalls/${R.id}/close`, { ...c, ...(cp ? { com_pendentes: true } : {}) }), 'Recolhimento encerrado');
}
function csv() {
  const cel = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const linhas = [['Paciente', 'Prontuário', 'Telefone', 'Recebeu em', 'Produto', 'Contato', 'Data do contato'], ...R.lista_pacientes.map((p) => [p.nome, p.prontuario, p.telefone, [...new Set(p.usos.map((u) => br(u.em)))].join(', '), [...new Set(p.usos.map((u) => u.nome))].join(', '), p.contatos[0]?.desfecho_nome ?? 'por avisar', p.contatos[0] ? br(p.contatos[0].data) : ''])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\ufeff${linhas.map((l) => l.map(cel).join(';')).join('\r\n')}`], { type: 'text/csv' })); a.download = `${R.codigo}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function iniciarRecolhimentos(g) { G = g; $('#rclSituacao').onchange = G.run(carregarRecolhimentos); $('#rclProcurar').onsubmit = (ev) => { ev.preventDefault(); G.run(procurar)(); }; }
