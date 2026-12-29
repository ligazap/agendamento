// Croft — atendimentos sem desfecho e falta automática (ADR-709).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const SIT = { agendado: 'Agendado', confirmado: 'Confirmado', em_atendimento: 'Em atendimento', faltou: 'Faltou', realizado: 'Realizado' };
const marcados = () => [...document.querySelectorAll('#sdfLista [data-sdf]:checked')].map((c) => c.dataset.sdf);
const cols = () => [['Dia e hora', (a) => `${quando(a.inicio)}<div class="sub">${a.dias === 1 ? 'ontem' : `há ${a.dias} dias`}</div>`],
  ['Paciente', (a) => `${esc(a.paciente.nome)}<div class="sub">${esc(a.paciente.prontuario)} · ${esc(a.protocolo)}</div>`], ['Serviço', (a) => `${esc(a.servico)}${a.medico ? `<div class="sub">${esc(a.medico.nome)}</div>` : ''}`]];

function botoes() { const n = marcados().length; for (const [id, t] of [['#sdfRealizado', 'Marcar realizado'], ['#sdfFalta', 'Marcar falta']]) { $(id).disabled = !n; $(id).textContent = n ? `${t} (${n})` : t; } }
function desenhar() {
  const md = $('#sdfMedico').value, l = L.itens.filter((a) => !md || a.medico?.id === md);
  $('#sdfLista').innerHTML = l.length ? G.table([[`<input type="checkbox" id="sdfTodos" aria-label="Marcar todos">`, (a) => `<input type="checkbox" data-sdf="${a.id}" aria-label="Marcar ${esc(a.paciente.nome)}">`], ...cols(),
    ['Situação', (a) => `${esc(SIT[a.situacao])}<div class="sub">${a.sinal ? `sinal: ${esc(a.sinal)}` : 'nenhum sinal de que veio'}</div>`]], l) : '<p class="muted estado-vazio">Nenhum atendimento de dia passado em aberto.</p>';
  document.querySelectorAll('#sdfLista [data-sdf]').forEach((c) => { c.onchange = botoes; });
  if ($('#sdfTodos')) $('#sdfTodos').onchange = (ev) => { document.querySelectorAll('#sdfLista [data-sdf]').forEach((c) => { c.checked = ev.target.checked; }); botoes(); };
  botoes();
}
export async function carregarSemDesfecho() {
  L = await G.api('GET', '/unresolved-appointments'); const r = L.resumo, c = L.config, antes = $('#sdfMedico').value;
  const ms = [...new Map(L.itens.filter((a) => a.medico).map((a) => [a.medico.id, a.medico.nome])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  $('#sdfMedico').innerHTML = `<option value="">Todos</option>${ms.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('')}`; $('#sdfMedico').value = ms.some(([id]) => id === antes) ? antes : '';
  $('#sdfConfig').hidden = G.getMe()?.papel !== 'admin';
  $('#sdfRegra').innerHTML = c.ligada ? `Falta automática <b>ligada</b>. ${c.avisar ? 'O paciente recebe a mensagem de falta entre 8h e 20h.' : 'O paciente não recebe mensagem.'}${c.desde ? ` O que é anterior a ${esc(c.desde.split('-').reverse().join('/'))} vira falta sem mensagem e sem taxa.` : ''}`
    : 'Falta automática <b>desligada</b>: tudo o que passou do dia fica nesta lista.';
  $('#sdfResumo').innerHTML = `<div><b>${r.total}</b><span>em aberto</span></div><div><b>${r.em_atendimento}</b><span>ficaram em atendimento</span></div><div><b>${r.com_sinal}</b><span>com outro sinal de que vieram</span></div><div class="${r.mais_de_7_dias ? 'err' : ''}"><b>${r.mais_de_7_dias}</b><span>há mais de 7 dias</span></div>`;
  desenhar();
  $('#sdfAuto').innerHTML = L.faltas_automaticas.length ? G.table([...cols(), ['Marcada em', (a) => `${quando(a.marcada_em)}<div class="sub">${a.avisado ? 'paciente avisado' : 'sem mensagem ao paciente'}</div>`],
    ['', (a) => (a.correcao ? `<span class="sub">corrigida por ${esc(a.correcao.por)}: ${esc(a.correcao.motivo)}</span>` : a.reagendado ? '<span class="sub">reagendado</span>' : a.pode_corrigir ? `<button type="button" class="sm" data-sdf-veio="${a.id}">O paciente veio</button>` : '')]], L.faltas_automaticas)
    : '<p class="muted estado-vazio">Nenhuma falta marcada pelo sistema.</p>';
  document.querySelectorAll('[data-sdf-veio]').forEach((b) => { b.onclick = G.run(() => corrigir(L.faltas_automaticas.find((a) => a.id === b.dataset.sdfVeio))); });
}
async function corrigir(a) {
  const f = await G.ask('O paciente veio', `<p><b>${esc(a.paciente.nome)}</b>, ${quando(a.inicio)}. A falta vira realizado e a taxa pendente fica isenta.${a.avisado ? ' O paciente já recebeu a mensagem de falta: vale avisar que foi engano.' : ''}</p>`, [{ name: 'motivo', label: 'Motivo', required: true }]);
  if (!f) return;
  const r = await G.api('POST', `/unresolved-appointments/${a.id}/correct`, { motivo: f.motivo });
  G.toast(`Falta corrigida${r.taxa_isenta ? ', taxa isenta' : ''}${r.conferir_estoque ? '. Confira a baixa do material no estoque' : ''}`); await carregarSemDesfecho();
}
async function marcar(desfecho) {
  const ids = marcados().slice(0, 50), itens = L.itens.filter((a) => ids.includes(a.id)), falta = desfecho === 'falta', com = falta ? itens.filter((a) => a.sinal).length : 0;
  const f = await G.ask(falta ? `Marcar ${ids.length} falta(s)` : `Marcar ${ids.length} como realizado(s)`, `<p>${falta ? 'Cada falta segue a regra de sempre, com a taxa.' : 'O atendimento entra no faturamento pela regra de sempre.'} Quem é de mais de ${L.dias_aviso} dias atrás não recebe mensagem.</p>${com ? `<p class="notice warn">${com} tem sinal de que veio. Confira antes.</p>` : ''}`,
    [{ name: 'motivo', label: 'Motivo', required: true, value: falta ? 'Paciente não compareceu' : 'Atendimento feito e não encerrado no dia' }]);
  if (!f) return;
  const r = await G.api('POST', '/unresolved-appointments/batch', { ids, desfecho, motivo: f.motivo }), erros = r.itens.filter((i) => !i.ok);
  G.toast(`${r.feitos} marcado(s)${erros.length ? `, ${erros.length} não` : ''}`, !!erros.length); await carregarSemDesfecho();
  if (erros.length) await G.ask('Não foi possível marcar', `<ul>${erros.map((i) => `<li><b>${esc(i.paciente ?? i.id)}</b>: ${esc(i.erro.mensagem)}</li>`).join('')}</ul>`);
}
async function configurar() {
  const c = L.config, f = await G.ask('Falta automática', '<p class="small">Depois que o dia acaba, quem não veio vira falta. Ao religar, a regra vale de hoje em diante: o que ficou para trás vira falta sem mensagem e sem taxa.</p>',
    [{ name: 'ligada', label: 'Marcar falta sozinho', options: [['sim', 'Sim'], ['nao', 'Não']], value: c.ligada ? 'sim' : 'nao' }, { name: 'avisar', label: 'Avisar o paciente pelo WhatsApp', options: [['sim', 'Sim'], ['nao', 'Não']], value: c.avisar ? 'sim' : 'nao' }]);
  if (!f) return;
  await G.api('PUT', '/unresolved-appointments/settings', { ligada: f.ligada === 'sim', avisar: f.avisar === 'sim' }); G.toast('Configuração gravada'); await carregarSemDesfecho();
}
export function iniciarSemDesfecho(g) {
  G = g; $('#sdfAtualizar').onclick = G.run(carregarSemDesfecho); $('#sdfMedico').onchange = desenhar; $('#sdfConfig').onclick = G.run(configurar);
  $('#sdfRealizado').onclick = G.run(() => marcar('realizado')); $('#sdfFalta').onclick = G.run(() => marcar('falta'));
}
