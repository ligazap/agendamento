// Croft — resultados que ninguém leu (ADR-718): o que está pronto e espera o médico, a leitura com a conduta e a visão da chefia.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null;
const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' }) : '—');
const pode = () => ['recepcao', 'admin'].includes(G.getMe()?.papel);
const selos = (x) => [x.atrasado && ['Fora do prazo', 'b-atrasado'], x.urgente && ['Urgente', 'b-atrasado'], x.retificado && ['Laudo retificado', 'b-agendado'], x.paciente.falecido && ['Falecido', 'b-agendado']].filter(Boolean).map(([t, c]) => `<span class="badge ${c}">${t}</span>`).join(' ');

export async function carregarResultadosLer() {
  const med = $('#rnlMedico').value, b = $('#rnlBusca').value.trim(), q = new URLSearchParams({ situacao: $('#rnlSituacao').value });
  if (med) q.set('medico', med); if (b) q.set('busca', b); if ($('#rnlTipo').value) q.set('tipo', $('#rnlTipo').value); if ($('#rnlAtraso').checked) q.set('atrasados', 'sim');
  const primeira = !L; L = await G.api('GET', `/result-reads?${q}`); const r = L.resumo, lidos = $('#rnlSituacao').value === 'lidos';
  if (primeira) {
    $('#rnlTipo').insertAdjacentHTML('beforeend', Object.entries(L.opcoes.tipos).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join(''));
    $('#rnlMedico').insertAdjacentHTML('beforeend', `${L.eu ? '<option value="meus">Os meus</option>' : ''}<option value="sem">Sem médico</option>${L.opcoes.medicos.map((m) => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}`);
    if (L.eu && !med) { $('#rnlMedico').value = 'meus'; return carregarResultadosLer(); }   // quem é médico começa pelos seus
  }
  $('#rnlPrazos').hidden = G.getMe()?.papel !== 'admin';
  $('#rnlRegra').textContent = `Urgente: ${L.prazos.urgente_horas} h. Os outros: ${L.prazos.rotina_dias} dia(s).${L.prazos.desde ? ` Conta o que ficou pronto desde ${dh(L.prazos.desde)}.` : ''}`;
  $('#rnlResumo').innerHTML = `${L.eu ? `<div><b>${r.meus}</b><span>meus</span></div>` : ''}<div class="${r.atrasados ? 'err' : ''}"><b>${r.atrasados}</b><span>fora do prazo</span></div><div><b>${r.urgentes}</b><span>urgentes</span></div><div><b>${r.sem_medico}</b><span>sem médico</span></div><div><b>${r.pendentes}</b><span>sem leitura</span></div><div><b>${r.lidos_30d ? `${Math.round((r.no_prazo_30d / r.lidos_30d) * 100)}%` : '—'}</b><span>lidos no prazo em 30 dias</span></div>`;
  $('#rnlLista').innerHTML = L.itens.length ? G.table([['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>`], ['Resultado', (x) => `<b>${esc(x.titulo)}</b> ${selos(x)}<div class="sub">${esc(x.tipo_nome)} · ${esc(x.codigo)}</div>${x.resumo ? `<div class="rnl-resumo">${esc(x.resumo)}</div>` : ''}`],
    ['Médico', (x) => `${esc(x.medico?.nome ?? 'Sem médico')}${x.encaminhado ? `<div class="sub">passado: ${esc(x.encaminhado.nota)}</div>` : ''}`], ['Pronto em', (x) => `${dh(x.liberado)}${x.leitura ? '' : `<div class="sub">ler até ${dh(x.prazo)}</div>`}`],
    ...(lidos ? [['Leitura', (x) => `${esc(x.leitura.medico)}, ${dh(x.leitura.em)}<div class="sub">${esc(x.leitura.conduta_nome)}${x.leitura.nota ? `: ${esc(x.leitura.nota)}` : ''} · paciente ${x.leitura.paciente_avisado ? 'avisado' : 'ainda não avisado'}</div>`]] : []),
    ['', (x, i = L.itens.indexOf(x)) => `<div class="toolbar">${x.arquivo ? `<button type="button" class="sm" data-rnl-ver="${i}">Abrir laudo</button>` : ''}${lidos || !pode() ? '' : `<button type="button" class="sm primary" data-rnl-ler="${i}">Registrar leitura</button><button type="button" class="sm" data-rnl-passar="${i}">Passar a outro</button>`}</div>`]], L.itens)
    : `<p class="muted estado-vazio">${lidos ? 'Nenhuma leitura nos últimos 90 dias.' : b || med || $('#rnlTipo').value || $('#rnlAtraso').checked ? 'Nada com este filtro.' : 'Todos os resultados foram lidos.'}</p>`;
  $('#rnlChefia').innerHTML = !lidos && !L.eu && L.medicos.length ? `<h3>Por médico</h3>${G.table([['Médico', (m) => esc(m.nome ?? 'Sem médico')], ['Sem leitura', (m) => m.pendentes], ['Fora do prazo', (m) => (m.atrasados ? `<b class="rnl-atraso">${m.atrasados}</b>` : '0')], ['Mais antigo', (m) => dh(m.desde)]], L.medicos)}` : '';
  const liga = (at, f) => document.querySelectorAll(`[data-rnl-${at}]`).forEach((x) => { x.onclick = G.run(() => f(L.itens[Number(x.getAttribute(`data-rnl-${at}`))])); });
  liga('ver', async (x) => { const href = URL.createObjectURL(await G.apiBlob(`/report-files/${x.arquivo}/download`)); if (!window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: `${x.codigo}` }).click(); setTimeout(() => URL.revokeObjectURL(href), 60_000); });
  liga('ler', ler); liga('passar', passar);
}
const quem = (x) => `<p class="small"><b>${esc(x.titulo)}</b> de ${esc(x.paciente.nome)} (${esc(x.paciente.prontuario)}).${x.resumo ? ` ${esc(x.resumo)}` : ''}</p>`;
async function ler(x) {
  const f = await G.ask('Registrar leitura', `${quem(x)}${L.eu ? `<p class="small">A leitura sai no nome de ${esc(L.eu.nome)}.</p>` : ''}`, [...(L.eu ? [] : [{ name: 'profissional_id', label: 'Médico que leu', options: L.opcoes.medicos.map((m) => [m.id, m.nome]), value: x.medico?.id }]), { name: 'conduta', label: 'Conduta', options: Object.entries(L.opcoes.condutas) },
    { name: 'nota', label: 'O que fazer (obrigatório se algo muda)', type: 'textarea', rows: 3 }, { name: 'avisado', label: 'O paciente já foi avisado?', options: [['nao', 'Ainda não'], ['sim', 'Sim']] }]);
  if (!f) return; await G.api('POST', `/result-reads/${x.tipo}/${x.id}/read`, { ...(f.profissional_id ? { profissional_id: f.profissional_id } : {}), conduta: f.conduta, paciente_avisado: f.avisado === 'sim', ...(f.nota ? { nota: f.nota } : {}) }); G.toast('Leitura registrada'); await carregarResultadosLer();
}
async function passar(x) {
  const f = await G.ask('Passar a outro médico', quem(x), [{ name: 'profissional_id', label: 'Para', options: L.opcoes.medicos.filter((m) => m.id !== x.medico?.id).map((m) => [m.id, m.nome]) }, { name: 'nota', label: 'Motivo', required: true }]);
  if (!f) return; await G.api('POST', `/result-reads/${x.tipo}/${x.id}/forward`, f); G.toast('Resultado passado'); await carregarResultadosLer();
}
async function prazos() {
  const f = await G.ask('Prazos de leitura', '<p class="small">Urgente é achado crítico, valor crítico, malignidade ou laudo retificado que muda a conduta.</p>', [{ name: 'urgente_horas', label: 'Urgente, em horas (1 a 72)', type: 'number', required: true, value: L.prazos.urgente_horas }, { name: 'rotina_dias', label: 'Os outros, em dias (1 a 30)', type: 'number', required: true, value: L.prazos.rotina_dias }]);
  if (!f) return; await G.api('PUT', '/result-reads/settings', { urgente_horas: Number(f.urgente_horas), rotina_dias: Number(f.rotina_dias) }); G.toast('Prazos salvos'); await carregarResultadosLer();
}
/** g: base das telas + { apiBlob } */
export function iniciarResultadosLer(g) { G = g; $('#rnlFiltros').onsubmit = (ev) => { ev.preventDefault(); G.run(carregarResultadosLer)(); }; for (const i of ['Situacao', 'Tipo', 'Medico', 'Atraso']) $(`#rnl${i}`).onchange = G.run(carregarResultadosLer); $('#rnlPrazos').onclick = G.run(prazos); }
