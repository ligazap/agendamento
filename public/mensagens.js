// Croft — mensagens do portal do paciente (ADR-704): fila da equipe, conversa, respostas prontas e quem responde.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null, aberta = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const SIT = { aguardando: 'Aguardando a equipe', respondida: 'Respondida', encerrada: 'Encerrada' };
const situacao = (c) => `<span class="badge ${c.situacao === 'aguardando' ? (c.atrasada ? 'b-atrasado' : 'b-agendado') : c.situacao === 'respondida' ? 'b-ok' : ''}">${SIT[c.situacao]}</span>`;
const adm = () => G.getMe()?.papel === 'admin';

export async function carregarMensagens() {
  const qs = new URLSearchParams({ situacao: $('#mpoSituacao').value, minhas: $('#mpoMinhas').checked ? 'sim' : 'nao' }); if ($('#mpoAssunto').value) qs.set('assunto', $('#mpoAssunto').value);
  L = await G.api('GET', `/portal-messages?${qs}`); const r = L.resumo;
  if ($('#mpoAssunto').options.length === 1) $('#mpoAssunto').insertAdjacentHTML('beforeend', Object.entries(L.assuntos).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  $('#mpoMinhas').closest('label').hidden = !L.eu; $('#mpoConfig').hidden = !adm();
  $('#mpoRegra').textContent = L.config.ativo ? `Prazo de ${L.config.dias_uteis} dia${L.config.dias_uteis > 1 ? 's úteis' : ' útil'}. Quem responde: ${L.config.perfis.map((p) => L.perfis[p]).join(', ')} e administrador.` : 'As mensagens pelo portal estão desligadas: o paciente não consegue escrever.';
  $('#mpoResumo').innerHTML = `<div><b>${r.aguardando}</b><span>aguardando</span></div><div class="${r.atrasadas ? 'err' : ''}"><b>${r.atrasadas}</b><span>fora do prazo</span></div><div class="${r.alarme ? 'err' : ''}"><b>${r.alarme}</b><span>com sinal de alarme</span></div>
    <div><b>${r.respondidas}</b><span>respondidas, em aberto</span></div><div><b>${r.mediana_h == null ? '—' : `${String(r.mediana_h).replace('.', ',')} h`}</b><span>tempo mediano da 1ª resposta (30 dias)</span></div>`;
  $('#mpoLista').innerHTML = L.itens.length ? `<ul class="mpo-l">${L.itens.map((c) => `<li><button type="button" data-mpo="${c.id}" aria-pressed="${c.id === aberta}"><span class="mpo-topo"><b>${esc(c.paciente.nome)}</b><span class="sub">${quando(c.ultima_em)}</span></span>
    <span class="mpo-tags">${c.alarme && c.situacao === 'aguardando' ? '<span class="badge b-atrasado">⚠ sinal de alarme</span> ' : ''}${situacao(c)} <span class="sub">${esc(c.assunto)}</span></span><span class="mpo-tr">${c.ultima_de === 'equipe' ? 'Equipe: ' : ''}${esc(c.ultima)}</span>
    <span class="sub">${c.situacao === 'aguardando' ? `${c.atrasada ? 'venceu' : 'responder até'} ${quando(c.prazo)} · ` : ''}${c.responsavel ? esc(c.responsavel.nome) : 'sem responsável'}</span></button></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhuma mensagem nesta situação.</p>';
  document.querySelectorAll('[data-mpo]').forEach((b) => { b.onclick = G.run(() => abrir(b.dataset.mpo, true)); });
  // a resposta que está sendo escrita não se perde quando a lista recarrega
  if (aberta && !$('#mpoTexto')?.value) await abrir(aberta); else if (!aberta) $('#mpoConversa').innerHTML = '<p class="muted estado-vazio">Escolha uma mensagem para ler e responder.</p>';
}
const rascunho = () => ($('#mpoTexto')?.value.trim() && !confirm('A resposta que você está escrevendo ainda não foi enviada. Descartar?'));
async function abrir(id, rolar) {
  if (rolar && id !== aberta && rascunho()) return;
  desenhar(await G.api('GET', `/portal-messages/${id}`));
  if (rolar) { $('#mpoConversa h3')?.focus({ preventScroll: true }); if (matchMedia('(max-width: 900px)').matches) $('#mpoConversa').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
function desenhar(c) {
  aberta = c.id; document.querySelectorAll('[data-mpo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mpo === c.id)));
  const prontas = L.modelos.filter((m) => !m.assunto || L.assuntos[m.assunto] === c.assunto), viva = c.situacao !== 'encerrada', resp = c.responsavel, lista = L.responsaveis.some((u) => u.id === resp?.id) || !resp ? L.responsaveis : [...L.responsaveis, resp];
  $('#mpoConversa').innerHTML = `<div class="card"><h3 tabindex="-1">${esc(c.paciente.nome)} <span class="sub">${esc(c.paciente.prontuario)}</span></h3><p class="small">${esc(c.assunto)} · ${situacao(c)}${c.situacao === 'aguardando' ? ` · ${c.atrasada ? 'venceu' : 'responder até'} ${quando(c.prazo)}` : ''}</p>
    ${c.alarme && viva ? '<div class="notice err" role="alert"><b>O texto fala de um sinal de alarme.</b> O portal já orientou o paciente a ligar 192 ou ir ao pronto atendimento. Ligue para ele e confirme.</div>' : ''}
    ${viva ? `<label class="inline">Responsável <select id="mpoResp"><option value="">Ninguém</option>${lista.map((u) => `<option value="${u.id}"${u.id === resp?.id ? ' selected' : ''}>${esc(u.nome)}${u.id === L.eu ? ' (eu)' : ''}</option>`).join('')}</select></label>` : ''}
    <ul class="mpo-falas">${c.historico.map((m) => `<li class="${m.autor === 'equipe' ? 'mpo-eq' : ''}"><div class="sub">${m.autor === 'equipe' ? `${esc(m.nome)} (equipe)` : esc(m.nome)} · ${quando(m.em)}</div>${esc(m.texto)}</li>`).join('')}</ul>
    ${c.historico.at(-1)?.autor === 'equipe' ? `<p class="sub">${c.lida_em && new Date(c.lida_em) > new Date(c.historico.at(-1).em) ? `Lida pelo paciente em ${quando(c.lida_em)}` : 'O paciente ainda não abriu a resposta'}</p>` : ''}
    ${viva ? `<form id="mpoForm" data-sem-rascunho>${prontas.length ? `<label>Resposta pronta <select id="mpoPronta"><option value="">Escolha para preencher…</option>${prontas.map((m) => `<option value="${m.id}">${esc(m.titulo)}</option>`).join('')}</select></label>` : ''}
      <label>Resposta <textarea id="mpoTexto" class="ta-grow" rows="5" required maxlength="2000"></textarea></label><p class="muted small">O paciente lê no portal. O WhatsApp só avisa que há resposta, sem o texto.</p>
      <div class="toolbar"><button class="primary">Responder</button><button value="fim">Responder e encerrar</button>${c.situacao === 'respondida' ? '<button type="button" id="mpoFim">Encerrar sem responder</button>' : ''}</div></form>` : `<p class="small">Encerrada em ${quando(c.encerrada.em)} por ${esc(c.encerrada.por)}.</p>`}</div>`;
  if (!viva) return;
  $('#mpoResp').onchange = G.run(async () => { const r = await G.api('POST', `/portal-messages/${c.id}/assign`, { usuario_id: $('#mpoResp').value || null }); G.toast(r.responsavel ? `Responsável: ${r.responsavel.nome}` : 'Sem responsável'); await carregarMensagens(); });
  if ($('#mpoPronta')) $('#mpoPronta').onchange = () => { const m = prontas.find((x) => x.id === $('#mpoPronta').value), t = $('#mpoTexto'); if (m) { t.value = t.value.trim() ? `${t.value.trim()}\n\n${m.texto}` : m.texto; t.dispatchEvent(new Event('input', { bubbles: true })); t.focus(); } $('#mpoPronta').value = ''; };
  if ($('#mpoFim')) $('#mpoFim').onclick = G.run(async () => { const r = await G.api('POST', `/portal-messages/${c.id}/close`); G.toast('Conversa encerrada'); $('#mpoTexto').value = ''; desenhar(r); await carregarMensagens(); });
  $('#mpoForm').onsubmit = (ev) => { ev.preventDefault(); const bts = [...ev.target.querySelectorAll('button')], fim = ev.submitter?.value === 'fim'; bts.forEach((b) => { b.disabled = true; });
    G.run(async () => {
      try {
        const r = await G.api('POST', `/portal-messages/${c.id}/reply`, { texto: $('#mpoTexto').value, encerrar: fim, ultima_vista: c.historico.at(-1).id }); $('#mpoTexto').value = '';
        G.toast(r.avisado ? 'Resposta enviada. O paciente foi avisado pelo WhatsApp.' : 'Resposta gravada no portal, mas sem aviso: o paciente não tem telefone ou link do portal ativo.'); desenhar(r); await carregarMensagens();
      } finally { bts.forEach((b) => { b.disabled = false; }); }
    })(); };
}
async function prontas() {
  await G.ask('Respostas prontas', `<p class="small">Texto que a equipe usa para começar a resposta. Dá para ajustar antes de enviar.</p><div id="mpoModelos"></div><button type="button" id="mpoNovoModelo">Nova resposta pronta</button>`);
}
function ligarModelos() {
  const m = $('#mpoModelos'); if (!m) return;
  m.innerHTML = L.modelos.length ? G.table([['Título', (x) => `<b>${esc(x.titulo)}</b><div class="sub">${esc(x.assunto ? L.assuntos[x.assunto] : 'Todos os assuntos')}</div>`], ['Texto', (x) => esc(x.texto.slice(0, 120))],
    ['', (x) => `<button type="button" class="sm" data-mpo-ed="${x.id}">Editar</button> <button type="button" class="sm" data-mpo-rm="${x.id}">Retirar</button>`]], L.modelos) : '<p class="muted estado-vazio">Nenhuma resposta pronta.</p>';
  const editar = (x) => { $('#modal').close(); setTimeout(G.run(async () => { const f = await G.ask(x ? 'Editar resposta pronta' : 'Nova resposta pronta', '', [{ name: 'titulo', label: 'Título', required: true, value: x?.titulo }, { name: 'assunto', label: 'Assunto', options: [['', 'Todos os assuntos'], ...Object.entries(L.assuntos)], value: x?.assunto ?? '' }, { name: 'texto', label: 'Texto', type: 'textarea', required: true, value: x?.texto }]);
    if (f) { L.modelos = (await G.api(x ? 'PUT' : 'POST', `/portal-messages/templates${x ? `/${x.id}` : ''}`, { ...f, assunto: f.assunto || null })).modelos; G.toast('Resposta pronta gravada'); } abrirModelos(); }), 0); };
  m.querySelectorAll('[data-mpo-ed]').forEach((b) => { b.onclick = () => editar(L.modelos.find((x) => x.id === b.dataset.mpoEd)); });
  m.querySelectorAll('[data-mpo-rm]').forEach((b) => { b.onclick = G.run(async () => { L.modelos = (await G.api('POST', `/portal-messages/templates/${b.dataset.mpoRm}/remove`)).modelos; G.toast('Resposta pronta retirada'); ligarModelos(); }); });
  $('#mpoNovoModelo').onclick = () => editar(null);
}
const abrirModelos = () => { G.run(prontas)().then(() => { if (!$('#modal').open) G.run(carregarMensagens)(); }); ligarModelos(); };
async function configurar() {
  const c = L.config, f = await G.ask('Quem responde e em quanto tempo', '<p class="small">O prazo aparece para o paciente. O administrador sempre responde.</p>', [{ name: 'ativo', label: 'Receber mensagens pelo portal', options: [['sim', 'Sim'], ['nao', 'Não']], value: c.ativo ? 'sim' : 'nao' },
    { name: 'dias', label: 'Prazo em dias úteis (1 a 10)', type: 'number', required: true, value: c.dias_uteis }, { name: 'perfis', label: 'Perfis que respondem', type: 'checks', options: Object.entries(L.perfis), value: c.perfis }]);
  if (!f) return;
  await G.api('PUT', '/portal-messages/settings', { ativo: f.ativo === 'sim', dias_uteis: Number(f.dias), perfis: f.perfis }); G.toast('Configuração gravada'); await carregarMensagens();
}
export function iniciarMensagens(g) {
  G = g; const r = G.run(carregarMensagens);
  $('#mpoSituacao').onchange = r; $('#mpoAssunto').onchange = r; $('#mpoMinhas').onchange = r; $('#mpoAtualizar').onclick = r; $('#mpoConfig').onclick = G.run(configurar); $('#mpoProntas').onclick = abrirModelos;
}
