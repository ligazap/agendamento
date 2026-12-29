// Croft — recurso de negativa de autorização do convênio (ADR-710).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null, R = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const diaDe = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: G.tz() });
const SIT = { em_preparo: ['Em preparo', 'b-agendado'], enviado: ['Enviado, aguardando resposta', 'b-agendado'], deferido: ['Aceito', 'b-ok'], indeferido: ['Não aceito', 'b-atrasado'], encerrado: ['Encerrado', ''] };
const RISCO = { prazo_vencido: ['Prazo vencido', 'b-atrasado'], tratamento_ameacado: ['Resposta depois do tratamento', 'b-atrasado'], tratamento_proximo: ['Tratamento em até 7 dias', 'b-agendado'], no_prazo: ['No prazo', 'b-ok'] };
const selo = ([t, c]) => `<span class="badge ${c}">${t}</span>`;
const EV = { aberto: 'Aberto', preparo: 'Alterado', enviado: 'Enviado', andamento: 'Andamento', deferido: 'Aceito', indeferido: 'Não aceito', encerrado: 'Encerrado' };
const decide = () => ['faturamento', 'admin'].includes(G.getMe()?.papel);

export async function carregarRecursosNegativa() {
  L = await G.api('GET', `/authorization-appeals?situacao=${$('#rngSituacao').value}`); const r = L.resumo;
  $('#rngResumo').innerHTML = `<div class="${r.sem_recurso ? 'err' : ''}"><b>${r.sem_recurso}</b><span>negativas sem recurso</span></div><div><b>${r.abertos}</b><span>recursos em aberto</span></div><div class="${r.prazo_vencido ? 'err' : ''}"><b>${r.prazo_vencido}</b><span>prazo vencido</span></div>
    <div class="${r.tratamento_ameacado ? 'err' : ''}"><b>${r.tratamento_ameacado}</b><span>resposta depois do tratamento</span></div><div><b>${r.deferidos_pct == null ? '—' : `${r.deferidos_pct}%`}</b><span>aceitos em 12 meses${r.decididos_12m ? ` (de ${r.decididos_12m})` : ''}</span></div>`;
  const pac = (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)} · ${esc(x.convenio ?? '')}</div>`, ate = (x) => `${esc(x.agendamento.procedimento)}<div class="sub">${esc(x.agendamento.protocolo)} · ${quando(x.agendamento.inicio)}</div>`;
  $('#rngSem').innerHTML = L.sem_recurso.length ? G.table([['Paciente', pac], ['Atendimento', ate], ['Negativa', (x) => `${esc(x.motivo ?? 'motivo não registrado')}<div class="sub">${x.negado_em ? br(x.negado_em) : ''}${x.ultimo ? ` já houve o recurso ${esc(x.ultimo)}` : ''}</div>`],
    ['', (x) => `<button type="button" class="sm primary" data-rng-novo="${x.agendamento.id}">${x.ultimo ? 'Recorrer de novo' : 'Abrir recurso'}</button>`]], L.sem_recurso) : '<p class="muted estado-vazio">Nenhuma negativa esperando recurso.</p>';
  $('#rngLista').innerHTML = L.itens.length ? G.table([['Recurso', (x) => `<b>${esc(x.codigo)}</b><div class="sub">${esc(x.instancia_nome)}</div>`], ['Paciente', pac], ['Atendimento', ate], ['Situação', (x) => `${selo(SIT[x.situacao])}${x.risco ? `<div>${selo(RISCO[x.risco])}</div>` : ''}`],
    ['Prazo', (x) => (x.situacao === 'em_preparo' ? `enviar até ${br(x.prazo_envio)}` : x.situacao === 'enviado' ? `resposta até ${br(x.resposta_ate)}` : br(diaDe(x.resultado.em)))], ['Responsável', (x) => esc(x.responsavel)], ['', (x) => `<button type="button" class="sm" data-rng="${x.id}">Abrir</button>`]], L.itens)
    : '<p class="muted estado-vazio">Nenhum recurso nesta situação.</p>';
  document.querySelectorAll('[data-rng]').forEach((b) => { b.onclick = G.run(() => abrir(b.dataset.rng, true)); });
  document.querySelectorAll('[data-rng-novo]').forEach((b) => { b.onclick = G.run(() => novo(L.sem_recurso.find((x) => x.agendamento.id === b.dataset.rngNovo))); });
}
async function novo(x) {
  const f = await G.ask(`Recurso de ${x.paciente.nome}`, `<p class="small">${esc(x.agendamento.procedimento)}, ${quando(x.agendamento.inicio)}, ${esc(x.convenio ?? '')}. Confira o prazo na carta de negativa da operadora.</p>`, [
    { name: 'motivo_tipo', label: 'Por que negaram', options: Object.entries(L.motivos) }, { name: 'motivo', label: 'O que a operadora escreveu', type: 'textarea', rows: 3, required: true, value: x.motivo ?? '' },
    { name: 'instancia', label: 'Para onde vai o recurso', options: Object.entries(L.instancias), value: x.ultimo ? 'ouvidoria' : 'reanalise' }, { name: 'negado_em', label: 'Negado em', type: 'date', value: x.negado_em ?? G.hoje() },
    { name: 'prazo_envio', label: 'Enviar até', type: 'date', required: true, value: G.somaDias(G.hoje(), L.padrao.PRAZO_ENVIO) }, { name: 'precisa_ate', label: 'O tratamento precisa da resposta até', type: 'date', required: true, value: diaDe(x.agendamento.inicio) },
    { name: 'responsavel', label: 'Responsável', required: true, value: G.getMe()?.nome ?? '' }]);
  if (!f) return;
  const r = await G.api('POST', '/authorization-appeals', { agendamento_id: x.agendamento.id, ...f, negado_em: f.negado_em || undefined });
  G.toast(`Recurso ${r.codigo} aberto`); await carregarRecursosNegativa(); mostrar(r, true);
}
const abrir = async (id, rolar) => mostrar(await G.api('GET', `/authorization-appeals/${id}`), rolar);
function mostrar(r, rolar) {
  R = r; const prep = r.situacao === 'em_preparo', vivo = prep || r.situacao === 'enviado', ameaca = r.risco === 'tratamento_ameacado' || r.risco === 'prazo_vencido';
  $('#rngDetalhe').innerHTML = `<div class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(r.codigo)} · ${esc(r.paciente.nome)}</h3>${selo(SIT[r.situacao])}${r.risco ? ` ${selo(RISCO[r.risco])}` : ''}<button type="button" class="sm" id="rngFechar">Fechar</button></div>
    <p class="small">${esc(r.agendamento.procedimento)} em ${quando(r.agendamento.inicio)} · ${esc(r.convenio ?? '')} · ${esc(r.instancia_nome)}${r.anterior ? ` · depois do ${esc(r.anterior)}` : ''}<br>Negado em ${br(r.negativa.em)}, ${esc(r.negativa.tipo_nome)}: ${esc(r.negativa.motivo)}</p>
    ${ameaca ? `<div class="notice err" role="alert">${r.risco === 'prazo_vencido' ? (prep ? 'O prazo para enviar passou.' : 'O prazo da resposta passou: cobre a operadora.') : `O tratamento precisa da autorização até ${br(r.precisa_ate)} e a resposta pode não chegar antes. Peça urgência à operadora ou avise o médico.`}</div>` : ''}
    ${prep ? `<form id="rngForm" data-sem-rascunho><div class="rng-campos"><label>Responsável <input name="responsavel" required maxlength="120" value="${esc(r.responsavel)}"></label><label>Enviar até <input type="date" name="prazo_envio" required value="${r.prazo_envio}"></label>
      <label>O tratamento precisa até <input type="date" name="precisa_ate" required value="${r.precisa_ate}"></label><label>Relatório médico <select name="relatorio"><option value="">Nenhum</option>${r.relatorios.map((m) => `<option value="${m.id}"${m.id === r.relatorio?.id ? ' selected' : ''}>${esc(m.codigo)} · ${esc(m.medico)}</option>`).join('')}</select></label></div>
      <fieldset class="rng-docs"><legend>Documentos juntados</legend>${r.documentos.map((d, i) => `<label class="inline"><input type="checkbox" data-doc="${i}"${d.ok ? ' checked' : ''}> ${esc(d.nome)}</label>`).join('')}<label class="inline">Outro <input id="rngOutro" maxlength="120" placeholder="nome do documento"></label></fieldset>
      <label>Texto do recurso <textarea name="texto" class="ta-grow" rows="8" maxlength="5000" placeholder="Por que o tratamento é indicado e por que a negativa deve ser revista.">${esc(r.texto ?? '')}</textarea></label>
      <div class="toolbar"><button>Gravar</button><button type="button" class="primary" id="rngEnviar">Gravar e registrar envio</button><button type="button" id="rngImprimir">Imprimir</button><button type="button" id="rngNota">Anotar andamento</button><button type="button" id="rngEncerrar">Encerrar sem enviar</button></div></form>`
    : `<p class="small">Responsável: ${esc(r.responsavel)}. Enviado em ${r.enviado ? quando(r.enviado.em) : '—'}${r.protocolo_operadora ? `, protocolo ${esc(r.protocolo_operadora)}` : ''}${r.resposta_ate ? `, resposta até ${br(r.resposta_ate)}` : ''}. Tratamento precisa até ${br(r.precisa_ate)}.</p>
      ${r.texto ? `<details><summary>Texto e documentos</summary><p class="rng-texto">${esc(r.texto)}</p><p class="small">Juntados: ${esc(r.documentos.filter((d) => d.ok).map((d) => d.nome).join(', ') || 'nenhum')}${r.relatorio ? `; relatório ${esc(r.relatorio.codigo)}` : ''}</p></details>` : ''}
      ${r.resultado ? `<p><b>${SIT[r.situacao][0]}</b> em ${quando(r.resultado.em)} por ${esc(r.resultado.por)}${r.resultado.nota ? `: ${esc(r.resultado.nota)}` : ''}</p>` : ''}
      <div class="toolbar">${r.situacao === 'enviado' && decide() ? '<button type="button" class="primary" id="rngResultado">Registrar a resposta</button>' : ''}${r.texto ? '<button type="button" id="rngImprimir">Imprimir</button>' : ''}${vivo ? '<button type="button" id="rngNota">Anotar andamento</button><button type="button" id="rngEncerrar">Desistir do recurso</button>' : ''}</div>`}
    <details${prep ? '' : ' open'}><summary>Andamento (${r.andamento.length})</summary><ul class="rng-and">${r.andamento.map((e) => `<li><b>${EV[e.tipo]}</b>${e.nota ? `: ${esc(e.nota)}` : ''}<div class="sub">${quando(e.em)} · ${esc(e.por)}</div></li>`).join('')}</ul></details></div>`;
  $('#rngFechar').onclick = () => { $('#rngDetalhe').innerHTML = ''; R = null; };
  const liga = (id, f) => { if ($(id)) $(id).onclick = G.run(f); };
  if (prep) $('#rngForm').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => { mostrar(await gravar()); G.toast('Recurso gravado'); await carregarRecursosNegativa(); })(); };
  liga('#rngEnviar', enviar); liga('#rngImprimir', imprimir); liga('#rngNota', anotar); liga('#rngEncerrar', encerrar); liga('#rngResultado', resultado);
  if (rolar) { $('#rngDetalhe h3').focus({ preventScroll: true }); $('#rngDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
function gravar() {
  const f = $('#rngForm').elements, outro = $('#rngOutro').value.trim(), documentos = R.documentos.map((d, i) => ({ nome: d.nome, ok: $(`#rngForm [data-doc="${i}"]`).checked }));
  if (outro) documentos.push({ nome: outro, ok: true });
  return G.api('PUT', `/authorization-appeals/${R.id}`, { texto: f.texto.value.trim() || null, relatorio_id: f.relatorio.value || null, documentos, responsavel: f.responsavel.value.trim(), prazo_envio: f.prazo_envio.value, precisa_ate: f.precisa_ate.value });
}
const depois = async (r, aviso) => { G.toast(aviso); mostrar(r); await carregarRecursosNegativa(); };
async function enviar() {
  mostrar(await gravar());
  if (!R.texto) return G.toast('Escreva o texto do recurso antes de enviar', true);
  const faltam = R.documentos.filter((d) => !d.ok).map((d) => d.nome);
  const f = await G.ask('Registrar o envio', `<p class="small">O Croft não envia para a operadora: envie pelo canal dela e registre aqui. Depois disso o texto e os documentos não mudam.</p>${faltam.length ? `<p class="notice warn">Falta juntar: ${esc(faltam.join(', '))}. Confirmar registra o envio sem eles.</p>` : ''}`,
    [{ name: 'protocolo', label: 'Protocolo da operadora (opcional)' }, { name: 'ate', label: 'Resposta esperada até', type: 'date', required: true, value: G.somaDias(G.hoje(), L.padrao.PRAZO_RESPOSTA) }]);
  if (f) await depois(await G.api('POST', `/authorization-appeals/${R.id}/send`, { protocolo_operadora: f.protocolo || undefined, resposta_ate: f.ate, sem_documentos: faltam.length > 0 }), 'Envio registrado');
}
async function anotar() {
  const env = R.situacao === 'enviado', f = await G.ask('Anotar andamento', '', [{ name: 'nota', label: 'O que aconteceu', type: 'textarea', rows: 3, required: true }, ...(env ? [{ name: 'protocolo', label: 'Novo protocolo (opcional)' }, { name: 'ate', label: 'Novo prazo da resposta (opcional)', type: 'date' }] : [])]);
  if (!f) return;
  if (R.situacao === 'em_preparo') mostrar(await gravar());   // não perde o que estava sendo escrito
  await depois(await G.api('POST', `/authorization-appeals/${R.id}/notes`, { nota: f.nota, protocolo_operadora: f.protocolo || undefined, resposta_ate: f.ate || undefined }), 'Andamento anotado');
}
async function resultado() {
  const f = await G.ask('Resposta da operadora', '<p class="small">Aceito pede a senha, que vai para o financeiro do agendamento, e o paciente é avisado. Não aceito pede o motivo; depois dá para recorrer de novo.</p>', [{ name: 'resultado', label: 'Resposta', options: [['deferido', 'Aceito'], ['indeferido', 'Não aceito']] },
    { name: 'senha', label: 'Senha de autorização' }, { name: 'guia', label: 'Número da guia (opcional)' }, { name: 'validade', label: 'Validade (opcional)', type: 'date' }, { name: 'motivo', label: 'Motivo, se não aceitaram' }]);
  if (!f) return;
  const ok = f.resultado === 'deferido', r = await G.api('POST', `/authorization-appeals/${R.id}/result`, { resultado: f.resultado, ...(ok ? { senha: f.senha || undefined, numero_guia: f.guia || undefined, validade: f.validade || undefined } : {}), motivo: f.motivo || undefined });
  await depois(r, r.aviso ?? 'Resposta registrada');
}
async function encerrar() {
  const f = await G.ask('Encerrar o recurso', '', [{ name: 'motivo', label: 'Motivo', required: true }]);
  if (f) await depois(await G.api('POST', `/authorization-appeals/${R.id}/close`, { motivo: f.motivo }), 'Recurso encerrado');
}
async function imprimir() {
  if (R.situacao === 'em_preparo') mostrar(await gravar());
  const href = URL.createObjectURL(await G.apiBlob(`/authorization-appeals/${R.id}/print`));
  if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: `${R.codigo}.html` }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
export function iniciarRecursosNegativa(g) { G = g; $('#rngAtualizar').onclick = G.run(carregarRecursosNegativa); $('#rngSituacao').onchange = G.run(carregarRecursosNegativa); }
