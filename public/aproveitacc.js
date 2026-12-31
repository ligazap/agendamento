// Croft — aproveitamento do centro cirúrgico (ADR-732): ocupação, pontualidade, troca de sala, suspensões e os motivos.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, D = null;
const br = (d) => d.split('-').reverse().join('/'), dh = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pct = (v) => `${String(v).replace('.', ',')}%`, min = (v) => `${v} min`, int = (v) => Number(v).toLocaleString('pt-BR'), horas = (v) => { const h = Math.floor(v / 60), m = v % 60; return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`; };
const nd = '<span class="muted">sem dados</span>', val = (v, f) => (v == null ? nd : f(v)), pode = () => ['recepcao', 'admin'].includes(G.getMe()?.papel);
const SITUACAO = { cancelado: 'Cancelada', reagendado: 'Remarcada', faltou: 'Paciente não veio' };
/** [nome, campo, formato, bom, explicação]. `bom`: 1 quando subir é bom, -1 quando é ruim, 0 neutro. */
const LINHAS = [['Cirurgias realizadas', 'realizadas', int, 1], ['Ocupação das salas', 'ocupacao_pct', pct, 1, 'Tempo de sala sobre as horas de grade.'], ['Primeira cirurgia no horário', 'primeiras_no_horario_pct', pct, 1, 'Até 15 minutos depois do marcado.'], ['Atraso da primeira cirurgia', 'atraso_primeira_min', min, -1, 'Mediana.'],
  ['Troca entre cirurgias', 'troca_min', min, -1, 'Mediana entre a saída de um paciente e a entrada do seguinte.'], ['Cirurgias suspensas', 'suspensao_pct', pct, -1, 'Desmarcadas a partir da véspera.'], ['Tempo além da grade', 'hora_extra_min', horas, -1]];
function varia(a, b, bom, f) {
  if (a == null || b == null) return nd; const d = Math.round((a - b) * 10) / 10; if (!d) return 'igual';
  return `<span class="${!bom ? '' : d * bom > 0 ? 'pdp-bom' : 'pdp-ruim'}">${d > 0 ? 'subiu' : 'caiu'} ${f === pct ? `${String(Math.abs(d)).replace('.', ',')} p.p.` : f(Math.abs(d))}</span>`;
}
export async function carregarAproveitaCc() {
  if (!$('#accMes').value) $('#accMes').value = G.hoje().slice(0, 7); $('#accMes').max = G.hoje().slice(0, 7);
  D = await G.api('GET', `/surgery-performance?mes=${$('#accMes').value}`); const p = D.periodo, a = D.atual, b = D.anterior;
  $('#accPeriodo').textContent = `${br(p.de)} a ${br(p.ate)}, comparado com ${br(p.de_anterior)} a ${br(p.ate_anterior)}.${p.parcial ? ' O mês está em andamento: o anterior foi cortado no mesmo dia.' : ''}${a.realizadas ? ` Tempo de sala medido em ${a.medidas} de ${a.realizadas} cirurgia(s)${a.medidas < a.realizadas ? '; nas outras, a ocupação usa o tempo previsto' : ''}.` : ''}`;
  $('#accNumeros').innerHTML = G.table([['Indicador', (l) => `${l[0]}${l[4] ? `<div class="sub">${l[4]}</div>` : ''}`], ['Neste mês', (l) => `<b>${val(a[l[1]], l[2])}</b>`], ['Mês anterior', (l) => val(b[l[1]], l[2])], ['Mudança', (l) => varia(a[l[1]], b[l[1]], l[3], l[2])]], LINHAS);
  const mot = (t, l) => (l.length ? `<div><h4>${t}</h4><ul class="acc-motivos">${l.map((m) => `<li>${esc(m.motivo)}: <b>${m.n}</b></li>`).join('')}</ul></div>` : '');
  $('#accMotivos').innerHTML = mot('Por que atrasou', D.motivos.atraso) + mot('Por que foi suspensa', D.motivos.suspensao);
  $('#accSemMotivo').textContent = D.sem_motivo ? `${D.sem_motivo} sem motivo registrado.` : '';
  $('#accOcorrencias').innerHTML = D.ocorrencias.length ? G.table([['Cirurgia', (x) => `${dh(x.inicio)}<div class="sub">${esc(x.sala)}</div>`], ['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.procedimento)}${x.cirurgiao ? `, ${esc(x.cirurgiao)}` : ''}</div>`],
    ['O que houve', (x) => (x.tipo === 'atraso' ? `Começou ${min(x.minutos)} depois` : `${SITUACAO[x.situacao]}${x.informado ? `<div class="sub pop-txt">${esc(x.informado)}</div>` : ''}`)], ['Motivo', (x) => (x.motivo ? `${esc(D.nomes[x.motivo])}${x.nota ? `<div class="sub pop-txt">${esc(x.nota)}</div>` : ''}` : '<span class="badge b-agendado">a registrar</span>')],
    ['', (x) => (pode() ? `<button type="button" class="sm" data-acc="${x.id}" data-tipo="${x.tipo}">${x.motivo ? 'Corrigir' : 'Registrar motivo'}</button>` : '')]], D.ocorrencias) : '<p class="muted estado-vazio">Nenhum atraso na primeira cirurgia nem suspensão neste período.</p>';
  $('#accSalas').innerHTML = D.salas.length ? G.table([['Sala', (s) => esc(s.sala)], ['Cirurgias', (s) => int(s.realizadas)], ['Ocupação', (s) => (s.ocupacao_pct == null ? '<span class="muted">sem grade</span>' : `${pct(s.ocupacao_pct)}<div class="sub">${horas(s.uso_min)} de ${horas(s.grade_min)}</div>`)], ['Atraso da primeira', (s) => val(s.atraso_primeira_min, min)], ['Troca', (s) => val(s.troca_min, min)]], D.salas) : '<p class="muted estado-vazio">Nenhuma sala com grade ou cirurgia neste período.</p>';
  const tempos = [['Previsto', (x) => val(x.previsto_min, min)], ['Real', (x) => `${val(x.real_min, min)}${x.medidas < x.realizadas ? `<div class="sub">${x.medidas} de ${x.realizadas} medida(s)</div>` : ''}`]];
  $('#accProcs').innerHTML = D.procedimentos.length ? G.table([['Procedimento', (x) => esc(x.procedimento)], ['Cirurgias', (x) => int(x.realizadas)], ...tempos, ['Sugestão', (x) => (x.ajustar ? `prever ${min(x.ajustar)} de sala` : '')]], D.procedimentos) : '<p class="muted estado-vazio">Nenhuma cirurgia realizada neste período.</p>';
  $('#accCirurgioes').innerHTML = D.cirurgioes.length ? G.table([['Cirurgião', (x) => esc(x.cirurgiao)], ['Cirurgias', (x) => int(x.realizadas)], ...tempos, ['Suspensas', (x) => int(x.suspensas)]], D.cirurgioes) : '<p class="muted estado-vazio">Nenhuma cirurgia realizada neste período.</p>';
  document.querySelectorAll('[data-acc]').forEach((e) => { e.onclick = G.run(() => motivo(D.ocorrencias.find((x) => x.id === e.dataset.acc && x.tipo === e.dataset.tipo))); });
}
async function motivo(x) {
  const f = await G.ask(x.tipo === 'atraso' ? 'Por que atrasou?' : 'Por que foi suspensa?', `<p class="small">${esc(x.procedimento)}, ${dh(x.inicio)}.${x.informado ? ` Informado na agenda: ${esc(x.informado)}.` : ''}</p>`,
    [{ name: 'motivo', label: 'Motivo', options: Object.entries(D.nomes), value: x.motivo ?? (x.situacao === 'faltou' ? 'nao_veio' : undefined) }, { name: 'nota', label: 'Detalhe (obrigatório em "Outro")', value: x.nota ?? '' }]);
  if (!f) return; await G.api('POST', `/surgery-performance/${x.id}/reason`, { tipo: x.tipo, motivo: f.motivo, nota: f.nota || undefined }); G.toast('Motivo registrado'); await carregarAproveitaCc();
}
export function iniciarAproveitaCc(g) { G = g; $('#accMes').onchange = G.run(carregarAproveitaCc); }
