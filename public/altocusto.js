// Croft — medicamento de alto custo por outra via (ADR-716): pedido, documentos, resposta, entregas, usos e o aviso antes de faltar.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null, R = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const SIT = { montando: ['Juntando documentos', 'b-agendado'], enviado: ['Aguardando resposta', 'b-agendado'], aprovado: ['Aprovado', 'b-ok'], negado: ['Negado', 'b-atrasado'], encerrado: ['Encerrado', 'b-ok'] };
const TIPO = { andamento: 'Andamento', entrega: 'Entrega', uso: 'Uso', acerto: 'Acerto' };
const ORIGEM = { agenda: 'próxima infusão marcada', intervalo: 'pelo último uso e o intervalo', informado: 'data informada no pedido' };
const selo = ([t, c]) => `<span class="badge ${c}">${esc(t)}</span>`;
const pode = () => ['recepcao', 'farmacia', 'admin'].includes(G.getMe()?.papel);
const alertas = (x) => x.alertas.map((a) => `<div class="${a.grave ? 'acm-grave' : 'acm-aviso'}">${esc(a.texto)}</div>`).join('');
const nn = (v) => (v === '' ? null : Number(v));

export async function carregarAltoCusto() {
  const b = $('#acmBusca').value.trim(), v = $('#acmVia').value;
  L = await G.api('GET', `/drug-access?situacao=${$('#acmSituacao').value}${v ? `&via=${v}` : ''}${b ? `&busca=${encodeURIComponent(b)}` : ''}`); const r = L.resumo;
  $('#acmNovo').hidden = !pode();
  if ($('#acmVia').options.length < 2) $('#acmVia').insertAdjacentHTML('beforeend', Object.entries(L.vias).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join(''));
  $('#acmResumo').innerHTML = `<div class="${r.falta ? 'err' : ''}"><b>${r.falta}</b><span>com remédio para faltar</span></div><div><b>${r.cobrar}</b><span>respostas a cobrar</span></div><div><b>${r.renovar}</b><span>aprovações a renovar</span></div><div><b>${r.lote}</b><span>com lote vencendo</span></div><div><b>${r.abertos}</b><span>pedidos abertos</span></div>`;
  $('#acmLista').innerHTML = L.itens.length ? G.table([['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>`], ['Medicamento', (x) => `<b>${esc(x.medicamento)}</b><div class="sub">${esc(x.via_nome)} · ${esc(x.codigo)}</div>`],
    ['Situação', (x) => `${selo(SIT[x.situacao])}${x.situacao === 'enviado' && x.prazo_resposta ? `<div class="sub">resposta até ${br(x.prazo_resposta)}</div>` : ''}${x.situacao === 'aprovado' && x.validade ? `<div class="sub">vale até ${br(x.validade)}</div>` : ''}${x.situacao === 'montando' && x.documentos_faltam ? `<div class="sub">faltam ${x.documentos_faltam} documento(s)</div>` : ''}`],
    ['Saldo', (x) => `${x.saldo} ${esc(x.unidade_nome)}<div class="sub">${x.proximo ? `próximo uso ${br(x.proximo.data)}` : 'sem próximo uso'}</div>`], ['O que fazer', (x) => alertas(x) || '—'], ['', (x) => `<button type="button" class="sm" data-acm="${x.id}">Abrir</button>`]], L.itens) : `<p class="muted estado-vazio">${b || v ? 'Nada encontrado.' : 'Nenhum pedido nesta situação.'}</p>`;
  document.querySelectorAll('[data-acm]').forEach((x) => { x.onclick = G.run(async () => mostrar(await G.api('GET', `/drug-access/${x.dataset.acm}`), true)); });
}
const depois = async (r, aviso) => { mostrar(r); G.toast(aviso); await carregarAltoCusto(); };
function mostrar(r, rolar = false) {
  R = r; const p = pode() && r.situacao !== 'encerrado', bt = (acao, t, cls = '') => `<button type="button" class="${cls}" data-acm-ac="${acao}">${t}</button>`;
  const passos = { montando: r.via === 'doacao' ? bt('aprovar', 'Aceitar doação', 'primary') + bt('enviar', 'Registrar envio') : bt('enviar', 'Registrar envio', 'primary'), enviado: bt('aprovar', 'Aprovado', 'primary') + bt('negar', 'Negado'), aprovado: `${bt('entrega', 'Registrar entrega', 'primary')}${r.saldo ? bt('uso', 'Registrar uso') : ''}${bt('renovar', 'Renovar')}`, negado: bt('enviar', 'Enviar de novo', 'primary') };
  $('#acmDetalhe').innerHTML = `<article class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(r.medicamento)}</h3>${selo(SIT[r.situacao])}<button type="button" class="sm" id="acmFechar">Fechar</button></div>
    <p class="sub">${esc(r.paciente.nome)}, ${esc(r.paciente.prontuario)} · ${esc(r.via_nome)} · ${esc(r.codigo)}${r.numero ? ` · nº ${esc(r.numero)}` : ''}</p>${alertas(r)}
    <dl class="pe-dl"><div><dt>Saldo</dt><dd>${r.saldo} ${esc(r.unidade_nome)}${r.saldo ? `, cobre ${r.usos_cobertos} uso(s)` : ''}</dd></div><div><dt>Cada uso</dt><dd>${r.por_uso} ${esc(r.unidade_nome)}${r.intervalo_dias ? `, a cada ${r.intervalo_dias} dias` : ''}</dd></div>
      <div><dt>Próximo uso</dt><dd>${r.proximo ? `${br(r.proximo.data)} <span class="sub">${ORIGEM[r.proximo.origem]}</span>` : '—'}</dd></div><div><dt>Enviado</dt><dd>${br(r.enviado_em)}</dd></div><div><dt>Resposta até</dt><dd>${br(r.prazo_resposta)}</dd></div><div><dt>Aprovação vale até</dt><dd>${br(r.validade)}</dd></div><div><dt>Responsável</dt><dd>${esc(r.responsavel ?? '—')}</dd></div></dl>
    ${r.observacao ? `<p class="small">${esc(r.observacao)}</p>` : ''}
    <fieldset class="acm-docs"><legend>Documentos</legend>${r.documentos.map((d, i) => `<label class="inline"><input type="checkbox" data-acm-doc="${i}"${d.ok ? ' checked' : ''}${p ? '' : ' disabled'}> ${esc(d.nome)}</label>`).join('')}${p ? '<button type="button" class="sm" id="acmDocNovo">Incluir documento</button>' : ''}<p class="muted small">Lista sugerida. Confira a exigida pelo órgão, pelo advogado ou pelo laboratório.</p></fieldset>
    ${p ? `<div class="toolbar">${passos[r.situacao] ?? ''}${bt('anotar', 'Anotar contato')}${r.saldo ? bt('acerto', 'Acertar saldo') : ''}${bt('editar', 'Editar')}${bt('encerrar', 'Encerrar')}</div>` : ''}
    <h4>Histórico</h4>${G.table([['Data', (l) => br(l.data)], ['O que', (l) => `${TIPO[l.tipo]}${l.situacao ? `: ${esc(SIT[l.situacao][0].toLowerCase())}` : ''}${l.quantidade ? ` de ${Math.abs(l.quantidade)} ${esc(r.unidade_nome)}${l.tipo === 'acerto' ? (l.quantidade > 0 ? ' a mais' : ' a menos') : ''}` : ''}${l.lote ? `<div class="sub">lote ${esc(l.lote)}, validade ${br(l.validade)}</div>` : ''}`], ['Observação', (l) => esc(l.nota ?? '—')], ['Quem', (l) => esc(l.por)]], r.historico)}</article>`;
  $('#acmFechar').onclick = () => { R = null; $('#acmDetalhe').innerHTML = ''; };
  document.querySelectorAll('[data-acm-ac]').forEach((b) => { b.onclick = G.run(() => ACOES[b.dataset.acmAc]()); });
  document.querySelectorAll('[data-acm-doc]').forEach((c) => { c.onchange = G.run(async () => { const i = Number(c.dataset.acmDoc); await depois(await G.api('PATCH', `/drug-access/${r.id}`, { documentos: r.documentos.map((d, j) => (j === i ? { ...d, ok: c.checked } : d)) }), 'Documento atualizado'); $(`[data-acm-doc="${i}"]`)?.focus(); }); });
  if ($('#acmDocNovo')) $('#acmDocNovo').onclick = G.run(async () => { const f = await G.ask('Incluir documento', '', [{ name: 'nome', label: 'Documento', required: true }]); if (f) await depois(await G.api('PATCH', `/drug-access/${r.id}`, { documentos: [...r.documentos, { nome: f.nome, ok: false }] }), 'Documento incluído'); });
  if (rolar) { $('#acmDetalhe h3').focus({ preventScroll: true }); $('#acmDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
const data = () => ({ name: 'data', label: 'Data', type: 'date', required: true, value: G.hoje() }), nota = (obrig = false, label = 'Observação') => ({ name: 'nota', label: `${label}${obrig ? '' : ' (opcional)'}`, type: 'textarea', rows: 2, required: obrig });
const limpo = (f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
async function passo(acao, titulo, html, campos, aviso) { const f = await G.ask(titulo, html, campos); if (f) await depois(await G.api('POST', `/drug-access/${R.id}/steps`, { acao, ...limpo(f) }), aviso); }
async function mover(tipo, titulo, html, campos, aviso) { const f = await G.ask(titulo, html, campos); if (f) await depois(await G.api('POST', `/drug-access/${R.id}/moves`, { tipo, ...limpo(f), quantidade: Number(f.quantidade) }), aviso); }
const quantidade = (v, label = 'Quantidade') => ({ name: 'quantidade', label: `${label} (${R.unidade_nome})`, type: 'number', required: true, value: v });
const ACOES = {
  enviar: () => passo('enviar', 'Registrar envio', R.documentos_faltam ? `<p class="small">Ainda faltam ${R.documentos_faltam} documento(s) na lista.</p>` : '', [data(), { name: 'numero', label: 'Número do protocolo ou processo (opcional)', value: R.numero ?? '' }, { name: 'prazo', label: 'Resposta esperada até (opcional)', type: 'date' }, nota()], 'Envio registrado'),
  aprovar: () => passo('aprovar', 'Pedido aprovado', '', [data(), { name: 'validade', label: 'Aprovação vale até (opcional)', type: 'date' }, nota()], 'Aprovação registrada'),
  negar: () => passo('negar', 'Pedido negado', '<p class="small">O pedido pode ser enviado de novo.</p>', [data(), nota(true, 'Motivo da negativa')], 'Negativa registrada'),
  renovar: () => passo('renovar', 'Renovar a aprovação', '', [data(), { name: 'validade', label: 'Nova validade', type: 'date', required: true }, nota()], 'Aprovação renovada'),
  anotar: () => passo('anotar', 'Anotar contato', '', [data(), nota(true, 'Com quem falou e o que ficou combinado'), ...(R.situacao === 'enviado' ? [{ name: 'prazo', label: 'Nova data para a resposta (opcional)', type: 'date' }] : [])], 'Contato anotado'),
  encerrar: () => passo('encerrar', 'Encerrar o pedido', '<p class="small">Encerrado não muda mais. Se sobrou remédio, registre antes o destino em "Acertar saldo".</p>', [data(), nota(true, 'Motivo')], 'Pedido encerrado'),
  entrega: () => mover('entrega', 'Registrar entrega', '<p class="small">O remédio é do paciente: não entra no estoque do hospital.</p>', [data(), quantidade(R.por_uso), { name: 'lote', label: 'Lote', required: true }, { name: 'validade', label: 'Validade', type: 'date', required: true }, nota()], 'Entrega registrada'),
  uso: () => mover('uso', 'Registrar uso', '', [data(), quantidade(R.por_uso), nota()], 'Uso registrado'),
  acerto: async () => { const f = await G.ask('Acertar saldo', `<p class="small">Hoje: ${R.saldo} ${esc(R.unidade_nome)}. Informe quanto há de verdade. Use também para devolução, perda ou descarte.</p>`, [data(), quantidade(R.saldo, 'Saldo certo'), nota(true, 'O que aconteceu')]); if (!f) return;
    const dif = Number(f.quantidade) - R.saldo; if (!dif) return G.toast('O saldo já é esse'); await depois(await G.api('POST', `/drug-access/${R.id}/moves`, { tipo: 'acerto', data: f.data, quantidade: dif, nota: f.nota }), 'Saldo acertado'); },
  editar: async () => { const f = await G.ask('Editar pedido', '', [{ name: 'medicamento', label: 'Medicamento e apresentação', required: true, value: R.medicamento }, { name: 'por_uso', label: `Quantidade por uso (${R.unidade_nome})`, type: 'number', required: true, value: R.por_uso }, { name: 'intervalo_dias', label: 'Intervalo entre usos, em dias (opcional)', type: 'number', value: R.intervalo_dias ?? '' },
    { name: 'precisa_em', label: 'Precisa estar aqui em (opcional)', type: 'date', value: R.precisa_em ?? '' }, { name: 'responsavel', label: 'Responsável (opcional)', value: R.responsavel ?? '' }, { name: 'observacao', label: 'Observação (opcional)', type: 'textarea', rows: 2, value: R.observacao ?? '' }]);
    if (f) await depois(await G.api('PATCH', `/drug-access/${R.id}`, { medicamento: f.medicamento, por_uso: Number(f.por_uso), intervalo_dias: nn(f.intervalo_dias), precisa_em: f.precisa_em || null, responsavel: f.responsavel || null, observacao: f.observacao || null }), 'Pedido atualizado'); },
};
async function novo() {
  if (!L) await carregarAltoCusto();
  const f = await G.ask('Novo pedido de medicamento', '<p class="small">Para remédio que vem da farmácia do Estado, de ação judicial, de doação ou do laboratório. Pelo convênio, use a autorização.</p>', [{ name: 'prontuario', label: 'Prontuário', required: true, value: $('#acmBusca').value.trim().toUpperCase().startsWith('PT') ? $('#acmBusca').value.trim() : '' }, { name: 'medicamento', label: 'Medicamento e apresentação', required: true, placeholder: 'Trastuzumabe 440 mg' },
    { name: 'via', label: 'De onde vem', options: Object.entries(L.vias) }, { name: 'unidade', label: 'Contado em', options: Object.entries(L.unidades) }, { name: 'por_uso', label: 'Quantidade por uso', type: 'number', required: true, value: '1' }, { name: 'intervalo_dias', label: 'Intervalo entre usos, em dias (opcional)', type: 'number' },
    { name: 'precisa_em', label: 'Precisa estar aqui em (opcional)', type: 'date' }, { name: 'responsavel', label: 'Responsável (opcional)' }]);
  if (!f) return; const r = await G.api('POST', '/drug-access', { ...limpo(f), por_uso: Number(f.por_uso), ...(f.intervalo_dias ? { intervalo_dias: Number(f.intervalo_dias) } : {}) }); G.toast(`${r.codigo} aberto`); mostrar(r, true); await carregarAltoCusto();
}
export function iniciarAltoCusto(g) { G = g; $('#acmFiltros').onsubmit = (ev) => { ev.preventDefault(); G.run(carregarAltoCusto)(); }; $('#acmSituacao').onchange = $('#acmVia').onchange = G.run(carregarAltoCusto); $('#acmNovo').onclick = G.run(novo); }
