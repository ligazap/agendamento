// Croft — qualidade de vida do paciente (ADR-711): quem piorou, o questionário no consultório e a curva do paciente.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, L = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const pac = (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}${x.ciclo ? ` · ciclo ${x.ciclo}` : ''}</div>`;
const nota = (x) => `<b>${x.total}</b> de 100${x.anterior == null ? '' : `<div class="sub">antes, ${x.anterior}</div>`}`;
const respostas = (x) => `<details><summary>Respostas</summary><ul class="qdv-resp">${x.respostas.map((r) => `<li>${esc(r.texto)}: <b>${esc(r.resposta)}</b></li>`).join('')}<li>Nota geral: <b>${x.nota_geral}</b></li></ul></details>${x.observacao ? `<div class="sub">"${esc(x.observacao)}"</div>` : ''}`;

export async function carregarQualidadeVida() {
  L = await G.api('GET', '/quality-of-life'); const r = L.resumo;
  $('#qdvResumo').innerHTML = `<div class="${r.a_revisar ? 'err' : ''}"><b>${r.a_revisar}</b><span>a revisar</span></div><div><b>${r.respostas_30d}</b><span>respostas em 30 dias</span></div><div><b>${r.pacientes_30d}</b><span>pacientes</span></div><div><b>${r.portal_30d}</b><span>pelo portal</span></div>`;
  $('#qdvRevisar').innerHTML = L.revisar.length ? G.table([['Paciente', (x) => `${pac(x)}${x.paciente.telefone ? `<div class="sub">${esc(x.paciente.telefone)}</div>` : ''}`], ['Respondeu', (x) => `${quando(x.em)}<div class="sub">${x.canal === 'portal' ? 'pelo portal' : 'com a equipe'}</div>`], ['Total', nota],
    ['O que piorou', (x) => `${x.motivos.map(esc).join('<br>')}${respostas(x)}`], ['', (x) => `<div class="actions"><button type="button" class="sm primary" data-qdv-rev="${x.id}">Registrar conduta</button><button type="button" class="sm" data-qdv-pac="${esc(x.paciente.prontuario)}">Ver curva</button></div>`]], L.revisar) : '<p class="muted estado-vazio">Ninguém piorou sem revisão.</p>';
  $('#qdvRecentes').innerHTML = L.recentes.length ? G.table([['Paciente', pac], ['Respondeu', (x) => quando(x.em)], ['Total', nota], ['Piora', (x) => (x.piora ? (x.revisao ? 'revisada' : 'a revisar') : 'não')], ['', (x) => `<button type="button" class="sm" data-qdv-pac="${esc(x.paciente.prontuario)}">Ver curva</button>`]], L.recentes) : '<p class="muted estado-vazio">Nenhuma resposta nos últimos 30 dias.</p>';
  document.querySelectorAll('#tab-qualidadevida [data-qdv-pac]').forEach((b) => { b.onclick = G.run(() => ver(b.dataset.qdvPac)); });
  document.querySelectorAll('[data-qdv-rev]').forEach((b) => { b.onclick = G.run(async () => {
    const x = L.revisar.find((i) => i.id === b.dataset.qdvRev), f = await G.ask(`Conduta: ${x.paciente.nome}`, `<p class="small">${x.motivos.map(esc).join('; ')}</p>`, [{ name: 'conduta', label: 'O que a equipe fez', type: 'textarea', rows: 3, required: true }]);
    if (!f) return; await G.api('POST', `/quality-of-life/${x.id}/review`, f); G.toast('Conduta registrada'); await carregarQualidadeVida();
  }); });
}
async function ver(pront) {
  if (!pront) return G.toast('Escolha o paciente', true);
  const d = await G.api('GET', `/quality-of-life/patient?prontuario=${encodeURIComponent(pront)}`);
  $('#qdvPaciente').innerHTML = `<div class="card"><h3 tabindex="-1">${esc(d.paciente.nome)} <span class="sub">${esc(d.paciente.prontuario)}</span></h3>${d.series.length ? `<div class="fi-grafs">${d.series.map(G.grafico).join('')}</div>` : d.respostas.length ? '<p class="muted small">A curva aparece a partir da segunda resposta.</p>' : ''}
    ${d.respostas.length ? G.table([['Respondeu', (x) => `${quando(x.em)}<div class="sub">${esc(x.codigo)}${x.ciclo ? ` · ciclo ${x.ciclo}` : ''}</div>`], ['Total', nota], ['Respostas', respostas], ['Piora', (x) => `${x.motivos.map(esc).join('<br>') || 'não'}${x.revisao ? `<div class="sub">${esc(x.revisao.por)}: ${esc(x.revisao.conduta)}</div>` : ''}`]], d.respostas) : '<p class="muted estado-vazio">Este paciente ainda não respondeu.</p>'}</div>`;
  $('#qdvPaciente h3').focus({ preventScroll: true }); $('#qdvPaciente').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function aplicar() {
  const pront = $('#qdvBusca').value.trim(); if (!pront) return G.toast('Escolha o paciente no campo ao lado', true);
  const { perguntas, opcoes } = L.formulario;
  const quem = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call($('#qdvBusca')) || pront;   // o campo mostra o nome (ADR-708)
  $('#qdvForm').innerHTML = `<form class="card" data-sem-rascunho><h3 tabindex="-1">Nos últimos 7 dias…</h3><p class="sub">Paciente: ${esc(quem)}</p>${perguntas.map((p) => `<fieldset class="qdv-p"><legend>${esc(p.texto)}</legend>${opcoes.map((o, i) => `<label class="inline"><input type="radio" name="${p.id}" value="${i}" required> ${esc(o)}</label>`).join('')}</fieldset>`).join('')}
    <label class="qdv-geral">Nota de 0 (péssima) a 10 (ótima) para a qualidade de vida na semana <select name="geral" required><option value="">Escolha…</option>${Array.from({ length: 11 }, (_, i) => `<option>${i}</option>`).join('')}</select></label>
    <label>Observação (opcional) <textarea name="observacao" class="ta-grow" rows="2" maxlength="1000"></textarea></label><div class="toolbar"><button class="primary">Gravar respostas</button><button type="button" data-fecha>Cancelar</button></div></form>`;
  const fm = $('#qdvForm form'); fm.querySelector('h3').focus(); fm.querySelector('[data-fecha]').onclick = () => { $('#qdvForm').innerHTML = ''; };
  fm.onsubmit = (ev) => { ev.preventDefault(); const b = fm.querySelector('button.primary'), v = new FormData(fm); b.disabled = true;
    G.run(async () => { try {
      const r = await G.api('POST', '/quality-of-life', { prontuario: pront, respostas: { ...Object.fromEntries(perguntas.map((p) => [p.id, Number(v.get(p.id))])), geral: Number(v.get('geral')) }, observacao: String(v.get('observacao')).trim() || undefined });
      $('#qdvForm').innerHTML = ''; G.toast(`Gravado: ${r.total} de 100${r.piora ? '. Piorou, entrou na lista de revisão' : ''}`); await carregarQualidadeVida(); await ver(pront);
    } finally { b.disabled = false; } })(); };
}
export function iniciarQualidadeVida(g) { G = g; $('#qdvAtualizar').onclick = G.run(carregarQualidadeVida); $('#qdvVer').onclick = G.run(() => ver($('#qdvBusca').value.trim())); $('#qdvNova').onclick = G.run(async () => { if (!L) await carregarQualidadeVida(); aplicar(); }); }
