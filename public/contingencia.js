// Croft — plano para queda de internet (ADR-697): pacote do dia e lançamento do que foi feito no papel.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const br = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
let G = null, dados = null;
const hora = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), dateStyle: 'short', timeStyle: 'short' });
const RES = { realizado: 'Atendido', faltou: 'Faltou' };

export async function carregarContingencia() {
  const d = $('#cgDia').value;
  dados = await G.api('GET', `/contingency${d ? `?dia=${d}` : ''}`);
  Object.assign($('#cgDia'), { value: dados.dia, min: dados.primeiro_dia, max: dados.hoje });
  Object.assign($('#cgPacDia'), { min: dados.hoje, max: dados.ultimo_dia }); $('#cgPacDia').value ||= dados.hoje;
  const pk = dados.pacotes, hoje = pk.find((p) => p.dia === dados.hoje);
  $('#cgPacotes').innerHTML = `${hoje ? '' : '<p class="aviso-faixa">O pacote de hoje ainda não foi gerado.</p>'}${pk.length ? G.table([['Dia', (p) => br(p.dia)], ['Pacientes', (p) => p.pacientes], ['Gerado', (p) => `${hora(p.em)}<div class="sub">${esc(p.por)}</div>`]], pk) : ''}`;
  $('#cgLista').innerHTML = dados.a_lancar.length ? `${G.table([
    ['Hora', (a) => `<b>${esc(a.hora)}</b>`], ['Paciente', (a) => `<b>${esc(a.paciente.nome)}</b><div class="sub">${esc(a.paciente.prontuario)}</div>`], ['Serviço', (a) => `${esc(a.servico)}<div class="sub">${esc(a.medico ?? '')}</div>`],
    ['O que aconteceu', (a) => `<select data-cg-res="${a.id}" aria-label="O que aconteceu com ${esc(a.paciente.nome)}"><option value="">Não lançar</option><option value="realizado">Atendido</option><option value="faltou">Faltou</option></select>`],
    ['Atendido às', (a) => `<input type="time" data-cg-hora="${a.id}" aria-label="Hora do atendimento de ${esc(a.paciente.nome)}">`],
    ['Observação', (a) => `<input maxlength="500" data-cg-obs="${a.id}" aria-label="Observação de ${esc(a.paciente.nome)}"><div class="error small" data-cg-erro="${a.id}"></div>`]], dados.a_lancar)}
    <div class="toolbar"><button type="button" class="primary" id="cgLancar" disabled>Lançar</button><span class="muted small">O atendimento lançado como feito dá baixa no agendamento. A evolução é escrita e assinada por quem atendeu, no prontuário.</span></div>`
    : '<p class="muted estado-vazio">Nenhum agendamento deste dia espera lançamento.</p>';
  const cont = () => { const n = [...document.querySelectorAll('[data-cg-res]')].filter((s) => s.value).length; $('#cgLancar').disabled = !n; $('#cgLancar').textContent = n ? `Lançar ${n}` : 'Lançar'; };
  document.querySelectorAll('[data-cg-res]').forEach((s) => { s.onchange = cont; });
  if ($('#cgLancar')) $('#cgLancar').onclick = G.run(lancar);
  $('#cgSem').innerHTML = dados.sem_agendamento.length ? G.table([
    ['Quando', (e) => `${br(e.dia)}${e.hora ? ` às ${esc(e.hora)}` : ''}`], ['Paciente', (e) => esc(e.paciente.nome)], ['O que foi feito', (e) => `${esc(e.obs)}<div class="sub">anotado por ${esc(e.por)}</div>`],
    ['Situação', (e) => (e.resolvido ? `Resolvido<div class="sub">${esc(e.resolvido.como)} (${esc(e.resolvido.por)})</div>` : `<button type="button" class="sm" data-cg-ok="${e.id}">Marcar como registrado</button>`)]], dados.sem_agendamento)
    : '<p class="muted estado-vazio">Nenhum atendimento sem agendamento anotado.</p>';
  document.querySelectorAll('[data-cg-ok]').forEach((b) => b.onclick = G.run(async () => {
    const r = await G.ask('Atendimento registrado', '<p class="muted">Cadastre o paciente e registre o atendimento primeiro. Depois, diga aqui onde ficou.</p>', [{ name: 'como', label: 'Onde ficou registrado', required: true }]);
    if (!r) return; await G.api('POST', `/contingency/unscheduled/${b.dataset.cgOk}/resolve`, r); G.toast('Anotação resolvida'); await carregarContingencia();
  }));
  $('#cgFeitos').innerHTML = dados.lancados.length ? `<h3>Já lançados deste dia</h3>${G.table([['Paciente', (e) => `${esc(e.paciente.nome)}<div class="sub">${esc(e.paciente.prontuario)}</div>`], ['Resultado', (e) => `${RES[e.resultado]}${e.hora ? ` às ${esc(e.hora)}` : ''}`],
    ['Observação', (e) => esc(e.obs ?? '')], ['Lançado', (e) => `${hora(e.em)}<div class="sub">${esc(e.por)}</div>`], ['', (e) => `<button type="button" class="sm" data-cg-ficha="${e.paciente.id}">Ficha e documentos</button>`]], dados.lancados)}` : '';
  document.querySelectorAll('[data-cg-ficha]').forEach((b) => b.onclick = () => { sessionStorage.setItem('lsFichaPac', b.dataset.cgFicha); G.irPara('fichapac'); });
}
async function lancar() {
  const itens = [...document.querySelectorAll('[data-cg-res]')].filter((s) => s.value).map((s) => { const id = s.dataset.cgRes, h = $(`[data-cg-hora="${id}"]`).value, o = $(`[data-cg-obs="${id}"]`).value.trim();
    return { id, resultado: s.value, ...(h && s.value === 'realizado' ? { hora: h } : {}), ...(o ? { obs: o } : {}) }; });
  const curta = itens.find((i) => i.obs && i.obs.length < 3); if (curta) throw new Error('A observação precisa de pelo menos 3 letras.');
  const b = $('#cgLancar'), falhas = [], avisos = []; let feitos = 0; b.disabled = true;
  try {
    for (let i = 0; i < itens.length; i += 5) {
      const r = await G.api('POST', '/contingency/entries', { dia: dados.dia, itens: itens.slice(i, i + 5) });
      feitos += r.feitos; falhas.push(...r.itens.filter((x) => !x.ok)); avisos.push(...r.itens.filter((x) => x.aviso).map((x) => x.aviso));
    }
  } finally { await carregarContingencia(); }
  for (const f of falhas) { const el = $(`[data-cg-erro="${f.id}"]`); if (el) el.textContent = f.erro.mensagem; }
  G.toast(`${feitos} lançado(s)${falhas.length ? `; ${falhas.length} não: veja o motivo na lista` : ''}${avisos.length ? `. ${avisos[0]}` : ''}`, !!falhas.length);
}
export function iniciarContingencia(g) {
  G = g;
  $('#cgPacForm').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    const dia = $('#cgPacDia').value, acao = ev.submitter?.value;
    const r = await fetch('/api/v1/contingency/package', { method: 'POST', headers: { authorization: `Bearer ${G.chave()}`, 'content-type': 'application/json' }, body: JSON.stringify({ dia, fichas: Number($('#cgFichas').value) }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.erro?.mensagem ?? `HTTP ${r.status}`);
    const href = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
    if (acao !== 'abrir' || !window.open(href, '_blank')) Object.assign(document.createElement('a'), { href, download: `contingencia-${dia}.html` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 600_000); G.toast('Pacote gerado'); await carregarContingencia();
  })(); };
  $('#cgDia').onchange = G.run(carregarContingencia);
  $('#cgSemForm').onsubmit = (ev) => { ev.preventDefault(); G.run(async () => {
    await G.api('POST', '/contingency/unscheduled', { dia: $('#cgDia').value || G.hoje(), paciente: $('#cgNome').value.trim(), obs: $('#cgFeito').value.trim(), ...($('#cgHora').value ? { hora: $('#cgHora').value } : {}) });
    ev.target.reset(); G.toast('Anotado'); await carregarContingencia();
  })(); };
}
