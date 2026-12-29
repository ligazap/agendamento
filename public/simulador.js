// Croft — simulador de agenda (ADR-705): novo turno, férias ou outra duração, com vagas e pacientes afetados. Só aplica com confirmação.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const br = (d) => d.split('-').reverse().join('/'), sinal = (n) => (n > 0 ? `+${n}` : String(n));
let G = null, pedido = null, R = null;
const DIAS = [[1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [7, 'Dom']];
const op = (l, vazio) => `<option value="">${vazio}</option>${l.map((x) => `<option value="${x.id}">${esc(x.nome)}</option>`).join('')}`;

export function carregarSimulador() {
  if (!$('#smaProf').options.length) {
    const c = G.catalogo() ?? {};
    $('#smaProf').innerHTML = op((c.profissionais ?? []).filter((p) => p.categoria === 'medico' || !p.categoria), 'Escolha…'); $('#smaSala').innerHTML = op(c.salas ?? [], 'Escolha…');
    $('#smaDias').innerHTML = DIAS.map(([v, n]) => `<label class="inline"><input type="checkbox" value="${v}"> ${n}</label>`).join('');
    for (const i of ['#smaDe', '#smaAte', '#smaVig']) $(i).min = G.hoje();
  }
  mostrar();
}
function mostrar() { const c = $('#smaCenario').value; document.querySelectorAll('[data-sma]').forEach((e) => { const v = e.dataset.sma.split(' ').includes(c); e.hidden = !v; e.querySelectorAll('input, select').forEach((x) => { x.disabled = !v; }); }); limpar(); }
function limpar() { R = null; pedido = null; $('#smaResultado').innerHTML = ''; }
function montar() {
  const c = $('#smaCenario').value, v = (i) => $(i).value, prof = v('#smaProf'), semanas = Number(v('#smaSemanas'));
  if (c === 'ferias') return { cenario: c, profissional_id: prof, de: v('#smaDe'), ate: v('#smaAte'), motivo: v('#smaMotivo').trim() || 'Férias' };
  if (c === 'duracao') return { cenario: c, semanas, profissional_id: prof, intervalo_minutos: Number(v('#smaDuracao')) };
  const dias = [...document.querySelectorAll('#smaDias input:checked')].map((x) => Number(x.value)); if (!dias.length) throw new Error('Escolha ao menos um dia da semana');
  return { cenario: c, semanas, grade: { profissional_id: prof, tipo: 'consulta', dias, inicio: v('#smaIni'), fim: v('#smaFim'), intervalo_minutos: Number(v('#smaDuracao')), sala_id: v('#smaSala'), ...(v('#smaVig') ? { vigencia_de: v('#smaVig') } : {}) } };
}
async function simular() { pedido = montar(); R = await G.api('POST', '/schedule-simulator', pedido); desenhar(); $('#smaResultado h3').focus({ preventScroll: true }); $('#smaResultado').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
const COMO = { ferias: { t: 'Pacientes que ficariam sem o médico', d: 'Aplicar não desmarca ninguém: remarque cada um com a recepção ou em Remarcação em lote.', n: 'Nenhum paciente marcado no período.' },
  duracao: { t: 'Marcados que saem do encaixe', d: 'Continuam valendo no mesmo horário, mas podem ocupar duas vagas da nova grade.', n: 'Todos os marcados continuam começando junto com uma vaga.' } };
function desenhar() {
  const r = R, q = COMO[r.cenario], cartao = (t, a, d) => `<div><span>${t}</span><b>${d}</b><span class="sub ${d > a ? 'pdp-bom' : d < a ? 'pdp-ruim' : ''}">${d === a ? 'não muda' : `${sinal(d - a)} (hoje ${a})`}</span></div>`;
  $('#smaResultado').innerHTML = `<div class="card"><h3 tabindex="-1">${esc(r.titulo)}</h3><p class="small">De ${br(r.periodo.de)} a ${br(r.periodo.ate)}. Simulação: nada mudou na agenda.</p>
    ${r.impedimentos.map((x) => `<div class="notice err">${esc(x)}</div>`).join('')}${r.avisos.map((x) => `<div class="notice">${esc(x)}</div>`).join('')}
    <div class="ld-resumo sma-resumo">${cartao('Vagas na grade', r.antes.vagas, r.depois.vagas)}${cartao('Vagas livres', r.antes.livres, r.depois.livres)}${q ? `<div class="${r.afetados.length ? 'err' : ''}"><span>${r.cenario === 'ferias' ? 'Pacientes a remarcar' : 'Fora do encaixe'}</span><b>${r.afetados.length}</b></div>` : ''}${r.fila_espera != null ? `<div><span>Na fila de espera que serve</span><b>${r.fila_espera}</b></div>` : ''}</div>
    ${r.mudanca.blocos ? `<p class="small">Turnos que mudam: ${r.mudanca.blocos.map((b) => `${esc(b.dia)} ${b.inicio} às ${b.fim} (de ${b.de} para ${b.para} min)`).join('; ')}.</p>` : ''}
    <h4>Semana a semana</h4>${G.table([['Período', (s) => `${br(s.de).slice(0, 5)} a ${br(s.ate).slice(0, 5)}`], ['Vagas hoje', (s) => s.antes], ['Vagas depois', (s) => `<b>${s.depois}</b>`], ['Livres hoje', (s) => s.livres_antes], ['Livres depois', (s) => `<b>${s.livres_depois}</b>`]], r.semanas)}
    ${q ? `<h4>${q.t}</h4><p class="muted small">${r.afetados.length ? q.d : q.n}</p>${r.afetados.length ? G.table([['Data', (a) => new Date(a.inicio).toLocaleString('pt-BR', { timeZone: G.tz(), weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })], ['Paciente', (a) => `<b>${esc(a.paciente)}</b><div class="sub">${esc(a.protocolo)}</div>`], ['Serviço', (a) => esc(a.servico)]], r.afetados) : ''}` : ''}
    ${r.colegas ? `<h4>Quem pode receber</h4>${r.colegas.length ? `<p class="small">Vagas livres no período, na mesma especialidade: ${r.colegas.map((c) => `${esc(c.nome)} (${c.livres})`).join(', ')}.</p>` : '<p class="muted small">Nenhum colega da especialidade com vaga livre no período.</p>'}` : ''}
    <p class="muted small">A vaga é o intervalo da grade: um procedimento mais longo ocupa mais de uma.</p>
    <div class="toolbar"><button type="button" id="smaAplicar" class="primary"${r.pode_aplicar ? '' : ' disabled'}>Aplicar na agenda</button><button type="button" id="smaDescartar">Descartar</button></div></div>`;
  $('#smaDescartar').onclick = () => { limpar(); $('#smaCenario').focus(); }; $('#smaAplicar').onclick = G.run(aplicar);
}
async function aplicar() {
  const f = await G.ask('Aplicar na agenda', `<p>${esc(R.titulo)}, de ${br(R.periodo.de)}${R.cenario === 'ferias' ? ` a ${br(R.periodo.ate)}` : ' em diante'}. Vagas: ${sinal(R.diferenca.vagas)} no período simulado.</p>${R.cenario === 'ferias' && R.afetados.length ? `<p><b>${R.afetados.length} paciente(s) continuam marcados</b> e precisam ser remarcados.</p>` : ''}${R.cenario === 'turno' ? '<p>Quem espera na fila por esse médico recebe o aviso de novos horários.</p>' : ''}`);
  if (!f) return;
  const r = await G.api('POST', '/schedule-simulator/apply', { pedido, conferencia: R.conferencia }), c = pedido.cenario; limpar();
  $('#smaResultado').innerHTML = `<div class="notice ok" role="status"><b>Aplicado: ${esc(r.titulo)}.</b> ${c === 'ferias' && r.afetados.length ? `${r.afetados.length} paciente(s) a remarcar. <button type="button" class="sm" id="smaIr" data-ir="remarcacao">Abrir a remarcação em lote</button>` : '<button type="button" class="sm" id="smaIr" data-ir="gradeagenda">Ver a grade</button>'}</div>`;
  $('#smaIr').onclick = () => G.irPara($('#smaIr').dataset.ir); G.toast('Agenda atualizada');
}
/** g: base das telas + { catalogo, irPara } */
export function iniciarSimulador(g) {
  G = g; $('#smaCenario').onchange = mostrar; $('#smaForm').onsubmit = (ev) => { ev.preventDefault(); G.run(simular)(); }; $('#smaForm').oninput = (ev) => { if (ev.target.id !== 'smaCenario' && R) limpar(); };
}
