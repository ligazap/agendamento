// Croft — cuidador e luto (ADR-714): sobrecarga de quem cuida e os contatos com a família depois do óbito.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, A = null, F = null, P = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const NIVEL = { leve: ['Leve', 'b-ok'], moderada: ['Moderada', 'b-agendado'], alta: ['Alta', 'b-atrasado'] };
const selo = ([t, c]) => `<span class="badge ${c}">${t}</span>`;
const pac = (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>`;
const quem = (x) => `${esc(x.cuidador.nome)}<div class="sub">${esc(x.cuidador.parentesco)}</div>`;
const total = (x) => `${selo(NIVEL[x.nivel])} <b>${x.total}</b> de 100${x.anterior == null ? '' : `<div class="sub">antes, ${x.anterior}</div>`}`;
const respostas = (x) => `<details><summary>Respostas</summary><ul class="qdv-resp">${x.respostas.map((r) => `<li>${esc(r.texto)}: <b>${esc(r.resposta)}</b></li>`).join('')}</ul></details>${x.observacao ? `<div class="sub">"${esc(x.observacao)}"</div>` : ''}`;

export async function carregarCuidador() {
  [A, F] = await Promise.all([G.api('GET', '/family-care/assessments'), G.api('GET', '/family-care/bereavement')]);
  const a = A.resumo, l = F.resumo;
  $('#cdlResumo').innerHTML = `<div class="${a.a_revisar ? 'err' : ''}"><b>${a.a_revisar}</b><span>cuidadores a revisar</span></div><div><b>${a.reavaliar}</b><span>a avaliar de novo</span></div><div class="${l.atrasados ? 'err' : ''}"><b>${l.hoje}</b><span>famílias a contatar hoje${l.atrasados ? ` (${l.atrasados} em atraso)` : ''}</span></div><div><b>${l.familias}</b><span>famílias acompanhadas</span></div><div><b>${l.sem_acompanhamento}</b><span>óbitos sem acompanhamento</span></div>`;
  $('#cdlRevisar').innerHTML = A.revisar.length ? G.table([['Cuidador', quem], ['Paciente', (x) => `${pac(x)}${x.paciente.telefone ? `<div class="sub">${esc(x.paciente.telefone)}</div>` : ''}`], ['Sobrecarga', total], ['Por que revisar', (x) => `${x.risco ? '<b>Risco: falar hoje</b><br>' : ''}${x.motivos.map(esc).join('<br>')}${respostas(x)}<div class="sub">${quando(x.em)}</div>`],
    ['', (x) => `<div class="actions"><button type="button" class="sm primary" data-cdl-rev="${x.id}">Registrar conduta</button><button type="button" class="sm" data-cdl-pac="${esc(x.paciente.prontuario)}">Ver paciente</button></div>`]], A.revisar) : '<p class="muted estado-vazio">Nenhum cuidador a revisar.</p>';
  $('#cdlReavaliar').innerHTML = A.reavaliar.length ? `<h3>Avaliar de novo</h3><p class="muted small">Sobrecarga moderada ou alta há mais de ${A.regras.REAVALIAR_DIAS} dias.</p>${G.table([['Cuidador', quem], ['Paciente', pac], ['Última', (x) => `${total(x)}<div class="sub">${quando(x.em)}</div>`], ['', (x) => `<button type="button" class="sm" data-cdl-ava="${x.id}">Avaliar</button>`]], A.reavaliar)}` : '';
  luto();
  document.querySelectorAll('#tab-cuidador [data-cdl-pac]').forEach((b) => { b.onclick = G.run(() => ver(b.dataset.cdlPac)); });
  document.querySelectorAll('[data-cdl-ava]').forEach((b) => { b.onclick = G.run(() => { const x = A.reavaliar.find((i) => i.id === b.dataset.cdlAva); return aplicar(x.paciente.prontuario, x.paciente.nome, { nome: x.cuidador.nome, parentesco: x.cuidador.parentesco_id }); }); });
  document.querySelectorAll('[data-cdl-rev]').forEach((b) => { b.onclick = G.run(async () => { const x = A.revisar.find((i) => i.id === b.dataset.cdlRev);
    const f = await G.ask(`Conduta: ${x.cuidador.nome}`, `<p class="small">${x.motivos.map(esc).join('; ')}</p>`, [{ name: 'conduta', label: 'O que a equipe fez', type: 'textarea', rows: 3, required: true }]); if (!f) return;
    await G.api('POST', `/family-care/assessments/${x.id}/review`, f); G.toast('Conduta registrada'); await carregarCuidador(); if (P) await ver(P, false); }); });
}
async function ver(pront, rolar = true) {
  if (!pront) return G.toast('Escolha o paciente', true);
  const d = await G.api('GET', `/family-care/patient?prontuario=${encodeURIComponent(pront)}`); P = pront;
  $('#cdlPaciente').innerHTML = `<div class="card"><h3 tabindex="-1">Cuidadores de ${esc(d.paciente.nome)} <span class="sub">${esc(d.paciente.prontuario)}</span></h3>${d.series.length ? `<p class="muted small">Maior é mais pesado.</p><div class="fi-grafs">${d.series.map(G.grafico).join('')}</div>` : ''}
    ${d.avaliacoes.length ? G.table([['Avaliação', (x) => `${quando(x.em)}<div class="sub">${esc(x.codigo)}</div>`], ['Cuidador', quem], ['Sobrecarga', total], ['Respostas', respostas], ['Revisão', (x) => (x.revisao ? `${esc(x.revisao.conduta)}<div class="sub">${esc(x.revisao.por)}</div>` : x.motivos.length ? 'a revisar' : 'não precisa')]], d.avaliacoes) : '<p class="muted estado-vazio">Nenhum cuidador avaliado.</p>'}</div>`;
  if (!rolar) return;
  $('#cdlPaciente h3').focus({ preventScroll: true }); $('#cdlPaciente').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
async function aplicar(pront, nome, cuidador) {
  if (!pront) return G.toast('Escolha o paciente no campo ao lado', true);
  const d = await G.api('GET', `/family-care/patient?prontuario=${encodeURIComponent(pront)}`), { perguntas, sim_nao, opcoes, parentesco } = A.formulario, c = cuidador ?? (d.avaliacoes[0] ? { nome: d.avaliacoes[0].cuidador.nome, parentesco: d.avaliacoes[0].cuidador.parentesco_id } : d.responsaveis[0]);
  $('#cdlForm').innerHTML = `<form class="card" data-sem-rascunho><h3 tabindex="-1">Como tem sido cuidar</h3><p class="sub">Paciente: ${esc(nome ?? d.paciente.nome)}. Faça as perguntas a quem cuida, de preferência longe do paciente.</p>
    <div class="rng-campos"><label>Nome de quem cuida <input name="cuidador" required minlength="3" maxlength="120" value="${esc(c?.nome ?? '')}"></label><label>Parentesco <select name="parentesco">${Object.entries(parentesco).map(([k, t]) => `<option value="${k}"${k === c?.parentesco ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div><h4>Nas últimas duas semanas…</h4>
    ${perguntas.map((p) => `<fieldset class="qdv-p"><legend>${esc(p.texto)}</legend>${opcoes.map((o, i) => `<label class="inline"><input type="radio" name="${p.id}" value="${i}" required> ${esc(o)}</label>`).join('')}</fieldset>`).join('')}
    ${sim_nao.map((p) => `<fieldset class="qdv-p"><legend>${esc(p.texto)}</legend>${[['nao', 'Não'], ['sim', 'Sim']].map(([v, t]) => `<label class="inline"><input type="radio" name="${p.id}" value="${v}" required> ${t}</label>`).join('')}</fieldset>`).join('')}
    <label>Observação (opcional) <textarea name="observacao" class="ta-grow" rows="2" maxlength="1000"></textarea></label><div class="toolbar"><button class="primary">Gravar avaliação</button><button type="button" data-fecha>Cancelar</button></div></form>`;
  const fm = $('#cdlForm form'); fm.querySelector('h3').focus({ preventScroll: true }); $('#cdlForm').scrollIntoView({ block: 'start', behavior: 'smooth' }); fm.querySelector('[data-fecha]').onclick = () => { $('#cdlForm').innerHTML = ''; };
  fm.onsubmit = (ev) => { ev.preventDefault(); const b = fm.querySelector('button.primary'), v = new FormData(fm); b.disabled = true;
    G.run(async () => { try {
      const r = await G.api('POST', '/family-care/assessments', { prontuario: pront, cuidador: String(v.get('cuidador')).trim(), parentesco: v.get('parentesco'), observacao: String(v.get('observacao')).trim() || undefined,
        respostas: { ...Object.fromEntries(perguntas.map((p) => [p.id, Number(v.get(p.id))])), ...Object.fromEntries(sim_nao.map((p) => [p.id, v.get(p.id) === 'sim'])) } });
      $('#cdlForm').innerHTML = ''; G.toast(`Sobrecarga ${r.nivel}: ${r.total} de 100${r.motivos.length ? '. Entrou na lista de revisão' : ''}`); await carregarCuidador(); await ver(pront);
    } finally { b.disabled = false; } })(); };
}

// ------------------------------------------------------------------ luto
function luto() {
  const prox = (x) => x.contatos.find((c) => c.situacao === 'previsto');
  $('#cdlSem').innerHTML = F.sem_acompanhamento.length ? G.table([['Paciente', pac], ['Óbito', (x) => br(x.obito)], ['', (x) => `<div class="actions"><button type="button" class="sm primary" data-cdl-abrir="${x.obito_id}">Acompanhar a família</button><button type="button" class="sm" data-cdl-rec="${x.obito_id}">Não acompanhar</button></div>`]], F.sem_acompanhamento) : '<p class="muted estado-vazio">Nenhum óbito recente sem acompanhamento.</p>';
  $('#cdlFamilias').innerHTML = F.itens.length ? F.itens.map((x) => { const p = prox(x); return `<article class="card cdl-fam"><div class="rng-topo"><h4>${esc(x.familiar.nome)}</h4><span class="sub">${esc(x.familiar.parentesco)} de ${esc(x.paciente.nome)} · óbito em ${br(x.obito)} · ${esc(x.familiar.telefone)}</span>${p?.atrasado ? selo(['Contato atrasado', 'b-atrasado']) : p && p.previsto === G.hoje() ? selo(['Contatar hoje', 'b-agendado']) : ''}</div>
    <ol class="cdl-linha">${x.contatos.map((c) => `<li class="is-${c.situacao}${c.atrasado ? ' is-atrasado' : ''}"><b>${esc(c.nome)}</b><small>${c.situacao === 'feito' ? `feito em ${br(new Date(c.feito.em).toLocaleDateString('sv-SE', { timeZone: G.tz() }))}` : c.situacao === 'cancelado' ? 'dispensado' : `previsto ${br(c.previsto)}`}${c.situacao === 'previsto' && c.tentativas ? `, ${c.tentativas} tentativa(s)` : ''}</small>${c.sinais.length ? `<small>${esc(c.sinais.join('; '))}</small>` : ''}${c.nota ? `<small>${esc(c.nota)}</small>` : ''}${c.encaminhamento ? `<small>Encaminhado: ${esc(c.encaminhamento)}</small>` : ''}</li>`).join('')}</ol>
    <div class="toolbar">${p ? `<button type="button" class="${p.previsto <= G.hoje() ? 'primary' : ''}" data-cdl-ct="${p.id}">Registrar contato (${esc(p.nome)})</button>` : ''}<button type="button" data-cdl-ex="${x.id}">Marcar outro contato</button><button type="button" data-cdl-fim="${x.id}">Encerrar</button></div></article>`; }).join('') : '<p class="muted estado-vazio">Nenhuma família em acompanhamento.</p>';
  const cada = (sel, f) => document.querySelectorAll(`#tab-cuidador [${sel}]`).forEach((b) => { b.onclick = G.run(() => f(b.getAttribute(sel))); });
  cada('data-cdl-abrir', async (id) => { const x = F.sem_acompanhamento.find((i) => i.obito_id === id), s = x.sugestao;
    const f = await G.ask('Acompanhar a família', `<p class="small">Paciente: ${esc(x.paciente.nome)}, óbito em ${br(x.obito)}. O sistema agenda contatos com 7 dias, 1, 3 e 6 meses e 1 ano. Quem liga é a equipe: nenhuma mensagem sai sozinha.</p>`, [{ name: 'familiar', label: 'Quem será contatado', required: true, value: s?.nome ?? '' },
      { name: 'parentesco', label: 'Parentesco', options: Object.entries(F.parentesco), value: s?.parentesco }, { name: 'telefone', label: 'Telefone', type: 'tel', required: true, value: s?.telefone ?? '' }]);
    if (!f) return; const r = await G.api('POST', '/family-care/bereavement', { obito_id: id, ...f }); G.toast(`${r.codigo}: contatos agendados`); await carregarCuidador(); });
  cada('data-cdl-rec', async (id) => { const f = await G.ask('Não acompanhar esta família', '<p class="small">Use quando a família recusou ou não há a quem ligar. O óbito sai da lista.</p>', [{ name: 'nota', label: 'Motivo', required: true }]); if (!f) return; await G.api('POST', '/family-care/bereavement', { obito_id: id, recusado: true, nota: f.nota }); G.toast('Registrado'); await carregarCuidador(); });
  cada('data-cdl-ct', async (id) => {
    const f = await G.ask('Contato com a família', '<p class="small">Se a pessoa falou em morrer, não desligue sem apoio: acione a equipe de plantão, o CVV (188) ou o SAMU (192) e registre o encaminhamento.</p>', [{ name: 'resultado', label: 'Resultado', options: [['feito', 'Conversamos'], ['nao_atendeu', `Não atendeu (tentar em ${F.tentativa_dias} dias)`], ['dispensado', 'Dispensar este contato']] },
      { name: 'sinais', label: 'Sinais de atenção', type: 'checks', options: Object.entries(F.sinais) }, { name: 'nota', label: 'Como foi', type: 'textarea', rows: 3 }, { name: 'encaminhamento', label: 'Encaminhamento (se houve)' }]);
    if (!f) return; const r = await G.api('POST', `/family-care/contacts/${id}`, { resultado: f.resultado, sinais: f.sinais, nota: f.nota || undefined, encaminhamento: f.encaminhamento || undefined });
    G.toast(f.resultado === 'nao_atendeu' ? 'Nova tentativa marcada' : r.restam ? 'Contato registrado' : 'Contato registrado. Não há outro previsto: encerre quando quiser'); await carregarCuidador(); });
  cada('data-cdl-ex', async (id) => { const f = await G.ask('Marcar outro contato', '', [{ name: 'data', label: 'Quando', type: 'date', required: true, value: G.somaDias(G.hoje(), 15) }]); if (!f) return; await G.api('POST', `/family-care/bereavement/${id}/contacts`, f); G.toast('Contato marcado'); await carregarCuidador(); });
  cada('data-cdl-fim', async (id) => { const f = await G.ask('Encerrar o acompanhamento', '<p class="small">Os contatos que faltam são cancelados.</p>', [{ name: 'motivo', label: 'Por que', options: [['concluido', 'Concluído'], ['recusado', 'A família pediu para parar'], ['encerrado', 'Outro motivo']] }, { name: 'nota', label: 'Observação', required: true }]); if (!f) return; await G.api('POST', `/family-care/bereavement/${id}/close`, f); G.toast('Acompanhamento encerrado'); await carregarCuidador(); });
}
export function iniciarCuidador(g) { G = g; $('#cdlAtualizar').onclick = G.run(carregarCuidador); $('#cdlVer').onclick = G.run(() => ver($('#cdlBusca').value.trim())); $('#cdlNova').onclick = G.run(async () => { if (!A) await carregarCuidador(); await aplicar($('#cdlBusca').value.trim()); }); }
