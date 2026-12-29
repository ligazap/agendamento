// Croft — descrição cirúrgica e implantes (ADR-706): lista das cirurgias feitas, formulário com modelos e a busca de recolhimento.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const br = (d) => d.split('-').reverse().join('/');
let G = null, C = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const local = (d) => new Date(d).toLocaleString('sv-SE', { timeZone: G.tz() }).slice(0, 16).replace(' ', 'T');
/** O campo de data e hora está no fuso do hospital, que pode não ser o do computador. */
function instante(v) { const base = Date.parse(`${v}:00Z`), visto = Date.parse(`${new Date(base).toLocaleString('sv-SE', { timeZone: G.tz() }).replace(' ', 'T')}Z`); return new Date(base - (visto - base)).toISOString(); }

export async function carregarDescricoes() {
  if (!$('#dcrAte').value) { $('#dcrAte').value = G.hoje(); $('#dcrDe').value = G.somaDias(G.hoje(), -30); }
  const r = await G.api('GET', `/surgical-notes?${new URLSearchParams({ de: $('#dcrDe').value, ate: $('#dcrAte').value, situacao: $('#dcrSituacao').value })}`), s = r.resumo;
  $('#dcrResumo').innerHTML = `<div><b>${s.cirurgias}</b><span>cirurgias feitas</span></div><div class="${s.pendentes ? 'err' : ''}"><b>${s.pendentes}</b><span>sem descrição</span></div><div class="${s.pendentes_24h ? 'err' : ''}"><b>${s.pendentes_24h}</b><span>há mais de 24 h</span></div><div><b>${s.implantes}</b><span>implantes registrados</span></div>`;
  $('#dcrLista').innerHTML = r.itens.length ? G.table([['Cirurgia', (x) => `<b>${quando(x.inicio)}</b><div class="sub">${esc(x.sala)} · ${esc(x.protocolo)}</div>`], ['Paciente', (x) => `<b>${esc(x.paciente.nome)}</b><div class="sub">${esc(x.paciente.prontuario)}</div>`], ['Procedimento', (x) => `${esc(x.procedimento)}<div class="sub">${esc(x.profissional ?? '')}</div>`],
    ['Descrição', (x) => (x.nota ? `<span class="badge b-ok">${esc(x.nota.codigo)}</span><div class="sub">${esc(x.nota.cirurgiao)}${x.nota.implantes ? ` · ${x.nota.implantes} implante(s)` : ''}</div>` : `<span class="badge b-atrasado">sem descrição</span>${x.tem_cancelada ? '<div class="sub">a anterior foi cancelada</div>' : ''}${x.opme ? '<div class="sub">marcada com OPME</div>' : ''}`)],
    ['', (x) => `<button type="button" class="sm${x.nota ? '' : ' primary'}" data-dcr="${x.id}">${x.nota ? 'Ver' : 'Descrever'}</button>`]], r.itens) : '<p class="muted estado-vazio">Nenhuma cirurgia feita no período com essa situação.</p>';
  document.querySelectorAll('[data-dcr]').forEach((b) => { b.onclick = G.run(() => abrir(b.dataset.dcr)); });
}
async function abrir(id) {
  if ($('#dcrForm') && $('#dcrForm').dataset.mexeu && !confirm('A descrição que você está escrevendo ainda não foi emitida. Descartar?')) return;
  C = await G.api('GET', `/surgeries/${id}/note`); if (C.nota) verNota(); else formulario();
  $('#dcrPainel').scrollIntoView({ block: 'start', behavior: 'smooth' }); $('#dcrPainel h3').focus({ preventScroll: true });
}
const cabeca = (t) => `<h3 tabindex="-1">${t}</h3><p class="small"><b>${esc(C.paciente.nome)}</b> · ${esc(C.paciente.prontuario)} · ${esc(C.procedimento)}${C.lateralidade && C.lateralidade !== 'nao_se_aplica' ? ` (${esc(C.lateralidade)})` : ''} · ${esc(C.protocolo)}</p>`;
const anteriores = () => (C.anteriores.length ? `<details><summary>Descrições canceladas (${C.anteriores.length})</summary><ul>${C.anteriores.map((n) => `<li>${esc(n.codigo)}, cancelada em ${quando(n.cancelamento.em)} por ${esc(n.cancelamento.por)}: ${esc(n.cancelamento.motivo)} <button type="button" class="sm" data-dcr-imp="${n.id}">Abrir</button></li>`).join('')}</ul></details>` : '');
const imprimir = async (id) => { const href = URL.createObjectURL(new Blob([await (await G.apiBlob(`/surgical-notes/${id}/print`)).text()], { type: 'text/html' })); if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: 'descricao-cirurgica.html' }).click(); setTimeout(() => URL.revokeObjectURL(href), 60_000); };
const ligarImprimir = () => document.querySelectorAll('[data-dcr-imp]').forEach((b) => { b.onclick = G.run(() => imprimir(b.dataset.dcrImp)); });
const fechar = () => { $('#dcrPainel').innerHTML = ''; C = null; };
function verNota() {
  const n = C.nota;
  $('#dcrPainel').innerHTML = `<div class="card">${cabeca(`Descrição ${esc(n.codigo)}`)}<div class="dcr-texto">${esc(n.texto)}</div><p class="sub">Emitida em ${quando(n.emitida_em)} por ${esc(n.emitida_por)} · verificação ${esc(n.verificacao)}</p>
    <div class="toolbar"><button type="button" class="primary" data-dcr-imp="${n.id}">Imprimir</button><button type="button" id="dcrCancelar">Cancelar para corrigir</button><button type="button" id="dcrFechar">Fechar</button></div>${anteriores()}</div>`;
  ligarImprimir(); $('#dcrFechar').onclick = fechar;
  $('#dcrCancelar').onclick = G.run(async () => { const f = await G.ask('Cancelar a descrição', `<p class="small">${esc(n.codigo)} continua guardada como cancelada. O formulário abre preenchido para você corrigir e emitir outra.</p>`, [{ name: 'motivo', label: 'Motivo', required: true }]);
    if (!f) return; C = await G.api('POST', `/surgical-notes/${n.id}/cancel`, f); G.toast('Descrição cancelada: corrija e emita de novo'); formulario(); await carregarDescricoes(); });
}
const CAMPOS = [['diagnostico_pre', 'Diagnóstico pré-operatório', 2, 1000, true], ['diagnostico_pos', 'Diagnóstico pós-operatório', 2, 1000, true], ['realizado', 'Procedimento realizado', 2, 1000, true], ['achados', 'Achados (opcional)', 3, 4000], ['tecnica', 'Descrição da técnica', 8, 8000, true]];
const linhaImp = (i = {}) => { const it = C.itens_opme.find((x) => x.id === i.item_id), lista = `dcrLotes${it?.id ?? ''}`, c = (n, r, v, x = '') => `<label>${r} <input data-i="${n}" value="${esc(v ?? '')}" ${x}></label>`;
  return `<fieldset class="dcr-imp"><legend>Implante</legend><label>Item do estoque <select data-i="item_id"><option value="">Fora do estoque</option>${C.itens_opme.map((x) => `<option value="${x.id}"${x.id === i.item_id ? ' selected' : ''}>${esc(x.nome)} (saldo ${x.saldo})</option>`).join('')}</select></label>
    ${c('nome', 'Nome', i.nome, 'required minlength="2" maxlength="200"')}${c('fabricante', 'Fabricante', i.fabricante, 'maxlength="120"')}${c('anvisa', 'Registro na Anvisa', i.anvisa, 'inputmode="numeric" maxlength="20"')}${c('lote', 'Lote', i.lote, `maxlength="60" list="${lista}"`)}<datalist id="${lista}">${(it?.lotes ?? []).map((l) => `<option value="${esc(l.lote)}">${l.validade ? `validade ${br(l.validade)}` : ''}</option>`).join('')}</datalist>
    ${c('serie', 'Número de série', i.serie, 'maxlength="60"')}${c('validade', 'Validade', i.validade, 'type="date"')}${c('quantidade', 'Quantidade', i.quantidade ?? 1, 'type="number" min="1" max="99" required')}${c('local', 'Onde foi colocado', i.local, 'maxlength="120"')}
    <div class="dcr-marcas"><label class="inline"${i.item_id ? '' : ' hidden'}><input type="checkbox" data-i="baixar_estoque"${i.baixou_estoque ? ' checked' : ''}> Dar baixa no estoque</label><label class="inline" data-venc hidden><input type="checkbox" data-i="vencido_ciente"${i.vencido ? ' checked' : ''}> Foi usado vencido: registrar assim</label></div><button type="button" class="sm" data-dcr-tira>Retirar</button></fieldset>`; };
function ligarImp(f) {
  const v = (n) => f.querySelector(`[data-i="${n}"]`), venc = () => { const x = !!v('validade').value && v('validade').value < ($('#dcrForm').elements.inicio.value || local(C.inicio)).slice(0, 10); f.querySelector('[data-venc]').hidden = !x; if (!x) v('vencido_ciente').checked = false; };
  const lote = () => { const l = C.itens_opme.find((x) => x.id === v('item_id').value)?.lotes.find((x) => x.lote === v('lote').value); if (l?.validade && !v('validade').value) { v('validade').value = l.validade; venc(); } };
  v('item_id').onchange = () => { const it = C.itens_opme.find((x) => x.id === v('item_id').value); if (it) v('nome').value = it.nome; else v('baixar_estoque').checked = false; v('baixar_estoque').closest('label').hidden = !it; const d = f.querySelector('datalist'); d.id = `dcrLotes${it?.id ?? ''}${Math.random().toString(36).slice(2, 7)}`; v('lote').setAttribute('list', d.id); d.innerHTML = (it?.lotes ?? []).map((l) => `<option value="${esc(l.lote)}">${l.validade ? `validade ${br(l.validade)}` : ''}</option>`).join(''); };
  v('lote').onchange = lote; v('validade').onchange = venc; f.querySelector('[data-dcr-tira]').onclick = () => { f.remove(); semImplante(); $('#dcrMais').focus(); }; venc();
}
const semImplante = () => { const tem = !!document.querySelector('.dcr-imp'), l = $('#dcrSemImp'); l.closest('label').hidden = tem || !C.opme; if (tem) l.checked = false; };
function maisImplante(i) { $('#dcrImps').insertAdjacentHTML('beforeend', linhaImp(i)); const f = $('#dcrImps').lastElementChild; ligarImp(f); semImplante(); return f; }
function formulario() {
  const b = C.anteriores[0] ?? null, meds = (G.catalogo()?.profissionais ?? []).filter((p) => ['medico', 'anestesista'].includes(p.categoria)), cir = b?.cirurgiao.id ?? C.cirurgiao_id, v = (k) => esc(b?.[k] ?? '');
  const area = ([n, r, linhas, max, obrig]) => `<label class="fd-largo">${r} <textarea name="${n}" class="ta-grow" rows="${linhas}" maxlength="${max}"${obrig ? ' required' : ''}>${v(n) || (n === 'realizado' ? esc(C.procedimento) : '')}</textarea></label>`;
  $('#dcrPainel').innerHTML = `<div class="card">${cabeca(b ? 'Corrigir a descrição' : 'Nova descrição cirúrgica')}${C.equipe.length ? `<p class="small">Equipe: ${C.equipe.map((e) => `${esc(e.nome)} (${esc(e.papel.toLowerCase())})`).join(', ')}.${C.anestesia ? ` Anestesia: ${esc(C.anestesia)}.` : ''}</p>` : ''}
    ${C.feita ? '' : '<div class="notice err">A cirurgia ainda não começou: registre a entrada do paciente na sala antes de descrever.</div>'}
    <form id="dcrForm"><div class="fd-campos"><label>Cirurgião <select name="cirurgiao_id" required><option value="">Escolha…</option>${meds.map((p) => `<option value="${p.id}"${p.id === cir ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></label>
      <label>Início <input type="datetime-local" name="inicio" required value="${local(b?.inicio ?? C.sala_inicio)}"></label><label>Fim <input type="datetime-local" name="fim" required value="${b ? local(b.fim) : C.sala_fim ? local(C.sala_fim) : ''}"></label>
      ${C.modelos.length ? `<label>Modelo <select id="dcrModelo"><option value="">Começar em branco</option>${C.modelos.map((m) => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}</select></label>` : ''}${CAMPOS.map(area).join('')}
      <label class="inline fd-largo"><input type="checkbox" name="sem_intercorrencias"${b && !b.intercorrencias ? ' checked' : ''}> Sem intercorrências</label><label class="fd-largo" id="dcrInterc">Intercorrências <textarea name="intercorrencias" class="ta-grow" rows="2" maxlength="2000">${v('intercorrencias')}</textarea></label>
      <label>Perda sanguínea (ml) <input type="number" name="perda_ml" min="0" max="30000" value="${v('perda_ml')}"></label><label>Peças enviadas <input name="pecas" maxlength="1000" value="${v('pecas')}"></label><label>Drenos e cateteres <input name="drenos" maxlength="1000" value="${v('drenos')}"></label>
      <label class="fd-largo">Cuidados no pós-operatório (opcional) <textarea name="pos_operatorio" class="ta-grow" rows="3" maxlength="3000">${v('pos_operatorio')}</textarea></label></div>
      <h4>Implantes</h4><p class="muted small">Lote ou número de série é obrigatório: é por ele que o hospital acha o paciente num recolhimento.</p><div id="dcrImps"></div><button type="button" id="dcrMais">Incluir implante</button>
      <label class="inline"><input type="checkbox" id="dcrSemImp"> Nenhum implante foi usado (a cirurgia foi marcada com OPME)</label>
      <div class="toolbar"><button class="primary"${C.feita ? '' : ' disabled'}>Emitir descrição</button><button type="button" id="dcrFechar">Fechar</button></div><p class="muted small">Depois de emitida, a descrição não muda: para corrigir, cancele e emita outra.</p></form>${anteriores()}</div>`;
  const f = $('#dcrForm'), e = f.elements, inter = () => { const s = e.sem_intercorrencias.checked; $('#dcrInterc').hidden = s; e.intercorrencias.required = !s; e.intercorrencias.disabled = s; };
  ligarImprimir(); (b?.implantes ?? []).forEach(maisImplante); semImplante(); inter(); e.sem_intercorrencias.onchange = inter; f.oninput = () => { f.dataset.mexeu = '1'; };
  $('#dcrMais').onclick = () => maisImplante().querySelector('select').focus(); $('#dcrFechar').onclick = () => { if (!f.dataset.mexeu || confirm('Descartar o que você escreveu?')) fechar(); };
  if ($('#dcrModelo')) $('#dcrModelo').onchange = () => { const m = C.modelos.find((x) => x.id === $('#dcrModelo').value); if (!m) return; if (e.tecnica.value.trim() && !confirm('Trocar a técnica escrita pela do modelo?')) { $('#dcrModelo').value = ''; return; }
    e.tecnica.value = m.tecnica; if (m.achados) e.achados.value = m.achados; if (m.pos_operatorio) e.pos_operatorio.value = m.pos_operatorio; [e.tecnica, e.achados, e.pos_operatorio].forEach((t) => t.dispatchEvent(new Event('input', { bubbles: true }))); };
  f.onsubmit = (ev) => { ev.preventDefault(); const bt = ev.submitter; if (bt) bt.disabled = true;
    G.run(async () => {
      try {
        const t = (k) => (e[k].disabled ? undefined : e[k].value.trim() || undefined);
        const implantes = [...document.querySelectorAll('.dcr-imp')].map((l) => { const x = (n) => l.querySelector(`[data-i="${n}"]`), s = (n) => x(n).value.trim() || undefined; return { ...Object.fromEntries(['item_id', 'nome', 'fabricante', 'anvisa', 'lote', 'serie', 'validade', 'local'].map((n) => [n, s(n)])), quantidade: Number(x('quantidade').value), baixar_estoque: x('baixar_estoque').checked, vencido_ciente: x('vencido_ciente').checked }; });
        C = await G.api('POST', `/surgeries/${C.id}/note`, { cirurgiao_id: e.cirurgiao_id.value, inicio: instante(e.inicio.value), fim: instante(e.fim.value), ...Object.fromEntries([...CAMPOS.map(([n]) => n), 'intercorrencias', 'pecas', 'drenos', 'pos_operatorio'].map((k) => [k, t(k)])),
          sem_intercorrencias: e.sem_intercorrencias.checked, perda_ml: e.perda_ml.value === '' ? undefined : Number(e.perda_ml.value), implantes, sem_implante: $('#dcrSemImp').checked });
        G.toast(`Descrição ${C.nota.codigo} emitida`); verNota(); $('#dcrPainel').scrollIntoView({ block: 'start', behavior: 'smooth' }); await carregarDescricoes();
      } finally { if (bt) bt.disabled = false; }
    })(); };
}
async function modelos() {
  const { modelos: l } = await G.api('GET', '/surgical-notes/templates');
  $('#dcrPainel').innerHTML = `<div class="card"><h3 tabindex="-1">Modelos de descrição</h3><p class="small">O modelo do procedimento aparece só nas cirurgias dele; o geral, em todas.</p>${l.length ? G.table([['Modelo', (m) => `<b>${esc(m.nome)}</b><div class="sub">${esc(m.procedimento ?? 'Todos os procedimentos')}</div>`], ['Técnica', (m) => `${esc(m.tecnica.slice(0, 140))}${m.tecnica.length > 140 ? '…' : ''}`],
    ['', (m) => `<button type="button" class="sm" data-dcr-ed="${m.id}">Editar</button> <button type="button" class="sm" data-dcr-rm="${m.id}">Retirar</button>`]], l) : '<p class="muted estado-vazio">Nenhum modelo cadastrado.</p>'}<div class="toolbar"><button type="button" class="primary" id="dcrNovo">Novo modelo</button><button type="button" id="dcrFechar">Fechar</button></div></div>`;
  const procs = (G.catalogo()?.procedimentos ?? []).filter((p) => p.tipo === 'cirurgia');
  const editar = async (m) => { const f = await G.ask(m ? 'Editar modelo' : 'Novo modelo', '', [{ name: 'nome', label: 'Nome do modelo', required: true, value: m?.nome }, { name: 'procedimento_id', label: 'Procedimento', options: [['', 'Todos os procedimentos'], ...procs.map((p) => [p.id, p.nome])], value: m?.procedimento_id ?? '' },
      { name: 'achados', label: 'Achados (opcional)', type: 'textarea', rows: 3, value: m?.achados }, { name: 'tecnica', label: 'Descrição da técnica', type: 'textarea', rows: 8, required: true, value: m?.tecnica }, { name: 'pos_operatorio', label: 'Cuidados no pós-operatório (opcional)', type: 'textarea', rows: 3, value: m?.pos_operatorio }]);
    if (!f) return; await G.api(m ? 'PUT' : 'POST', `/surgical-notes/templates${m ? `/${m.id}` : ''}`, { ...f, procedimento_id: f.procedimento_id || null, achados: f.achados || null, pos_operatorio: f.pos_operatorio || null }); G.toast('Modelo gravado'); await modelos(); };
  $('#dcrNovo').onclick = G.run(() => editar(null)); $('#dcrFechar').onclick = fechar;
  document.querySelectorAll('[data-dcr-ed]').forEach((b) => { b.onclick = G.run(() => editar(l.find((m) => m.id === b.dataset.dcrEd))); });
  document.querySelectorAll('[data-dcr-rm]').forEach((b) => { b.onclick = G.run(async () => { const m = l.find((x) => x.id === b.dataset.dcrRm); if (!await G.ask('Retirar modelo', `<p>${esc(m.nome)}: as descrições já emitidas não mudam.</p>`)) return; await G.api('POST', `/surgical-notes/templates/${m.id}/remove`); G.toast('Modelo retirado'); await modelos(); }); });
}

// ------------------------------------------------------------------ busca de recolhimento
const filtro = () => { const q = new URLSearchParams({ termo: $('#imrTermo').value.trim() }); if ($('#imrDe').value) q.set('de', $('#imrDe').value); if ($('#imrAte').value) q.set('ate', $('#imrAte').value); return q; };
async function buscar() {
  const r = await G.api('GET', `/implants?${filtro()}`);
  $('#imrCsv').disabled = !r.itens.length;
  $('#imrLista').innerHTML = r.itens.length ? `<p role="status"><b>${r.pacientes} paciente(s)</b> com implante que combina com "${esc(r.termo)}".${r.incompleta ? ' Mostrando os primeiros 1.000: use um termo mais específico.' : ''}</p>${G.table([['Paciente', (i) => `<b>${esc(i.paciente.nome)}</b><div class="sub">${esc(i.paciente.prontuario)} · ${esc(i.paciente.telefone ?? 'sem telefone')}</div>`],
    ['Implante', (i) => `${i.quantidade} × ${esc(i.nome)}<div class="sub">${esc([i.fabricante, i.anvisa && `Anvisa ${i.anvisa}`, i.local].filter(Boolean).join(' · '))}</div>`], ['Lote e série', (i) => `${[i.lote && `lote <b>${esc(i.lote)}</b>`, i.serie && `série <b>${esc(i.serie)}</b>`].filter(Boolean).join('<br>')}${i.exato ? ' <span class="badge b-ok">exato</span>' : ''}<div class="sub">${i.validade ? `validade ${br(i.validade)}` : ''}${i.vencido ? ' · usado vencido' : ''}</div>`],
    ['Cirurgia', (i) => `${quando(i.cirurgia.em)}<div class="sub">${esc(i.cirurgia.cirurgiao)} · ${esc(i.cirurgia.descricao)}${i.cirurgia.em_correcao ? ' (em correção)' : ''}</div>`]], r.itens)}` : '<p class="muted estado-vazio" role="status">Nenhum implante registrado combina com a busca.</p>';
}
export function carregarImplantes() { if (!$('#imrLista').innerHTML) $('#imrLista').innerHTML = '<p class="muted estado-vazio">Digite o lote, a série, o nome, o fabricante ou o registro na Anvisa.</p>'; }

/** g: base das telas + { catalogo, apiBlob, baixarArquivo } */
export function iniciarDescricao(g) {
  G = g; const r = G.run(carregarDescricoes);
  $('#dcrDe').onchange = r; $('#dcrAte').onchange = r; $('#dcrSituacao').onchange = r; $('#dcrModelos').onclick = G.run(async () => { if ($('#dcrForm')?.dataset.mexeu && !confirm('A descrição que você está escrevendo ainda não foi emitida. Descartar?')) return; await modelos(); $('#dcrPainel').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
  $('#imrForm').onsubmit = (ev) => { ev.preventDefault(); G.run(buscar)(); }; $('#imrCsv').onclick = G.run(async () => { await G.baixarArquivo(`/implants.csv?${filtro()}`, 'implantes-recolhimento.csv'); G.toast('Planilha baixada'); });
}
