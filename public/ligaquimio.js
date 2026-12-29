// Croft — ligação depois da quimioterapia (ADR-715): quem falta ligar entre 24 e 72 horas e o roteiro de sintomas.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, D = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const selo = (t, c) => `<span class="badge ${c}">${esc(t)}</span>`;
const SIT = { atrasada: ['Fora do prazo', 'b-atrasado'], ligar: ['Ligar agora', 'b-agendado'], aguardar: ['Ainda não', 'b-ok'] };
const RES = { falou: 'Conversou', sem_contato: 'Sem contato', dispensada: 'Dispensada' };
const pode = () => ['recepcao', 'farmacia', 'admin'].includes(G.getMe()?.papel);
const alarme = (s) => (s === 'urgente' ? selo('Alarme urgente', 'b-atrasado') : s === 'moderado' ? selo('Alarme moderado', 'b-agendado') : '');

export async function carregarLigaQuimio() {
  D = await G.api('GET', '/chemo-calls'); const r = D.resumo, m = D.mes;
  $('#lqmResumo').innerHTML = `<div class="${r.atrasadas ? 'err' : ''}"><b>${r.atrasadas}</b><span>fora do prazo</span></div><div><b>${r.ligar}</b><span>para ligar agora</span></div><div><b>${r.aguardar}</b><span>infusão há menos de 24 h</span></div>${m.total ? `<div><b>${Math.round(m.no_prazo / m.total * 100)}%</b><span>feitas no prazo no último mês (${m.no_prazo} de ${m.total})</span></div><div><b>${m.com_alarme}</b><span>acharam sinal de alarme</span></div>` : ''}`;
  $('#lqmLista').innerHTML = D.pendentes.length ? G.table([['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>${x.paciente.telefone ? `<a href="tel:${esc(x.paciente.telefone)}">${esc(x.paciente.telefone)}</a>` : '<span class="sub">sem telefone</span>'}`],
    ['Infusão', (x) => `${esc(x.protocolo ?? 'Infusão')}${x.ciclo ? `, ciclo ${x.ciclo}` : ''}<div class="sub">terminou em ${quando(x.terminou)}</div>${x.primeira ? selo('Primeira infusão', 'b-agendado') : ''}`],
    ['Ligar', (x) => `${selo(...SIT[x.situacao])}<div class="sub">${x.situacao === 'aguardar' ? `a partir de ${quando(x.ligar_de)}` : `até ${quando(x.ligar_ate)}`}</div>${x.tentativas ? `<div class="sub">${x.tentativas} tentativa(s), a última em ${quando(x.ultima_tentativa)}</div>` : ''}`],
    ['Diário', (x) => (x.relato ? `${alarme(x.relato.severidade) || 'sem alarme'}<div class="sub">relatou em ${quando(x.relato.em)}${x.relato.motivos.length ? `: ${esc(x.relato.motivos.join('; '))}` : ''}</div>` : '<span class="sub">nada relatado</span>')],
    ['', (x) => (pode() ? `<div class="actions"><button type="button" class="sm${x.situacao === 'aguardar' ? '' : ' primary'}" data-lqm="${x.id}">Registrar conversa</button><button type="button" class="sm" data-lqm-na="${x.id}">Não atendeu</button><button type="button" class="sm" data-lqm-fim="${x.id}">Não ligar</button></div>` : '')]], D.pendentes) : '<p class="muted estado-vazio">Nenhuma ligação pendente.</p>';
  $('#lqmFeitas').innerHTML = D.feitas.length ? G.table([['Quando', (x) => `${quando(x.em)}<div class="sub">${esc(x.por)}</div>`], ['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}, infusão em ${quando(x.infusao)}</div>`],
    ['Resultado', (x) => `${esc(RES[x.resultado])}${x.com === 'cuidador' ? ' com quem cuida' : ''}${x.severidade ? `<div>${alarme(x.severidade) || '<span class="sub">sem alarme</span>'}${x.severidade !== 'sem_alarme' ? ` <span class="sub">${x.tratado ? 'conduta registrada' : 'conduta pendente em Sintomas'}</span>` : ''}</div>` : ''}`],
    ['Observação', (x) => [x.motivos.join('; '), x.faltou.length ? `Precisou de orientação: ${x.faltou.join('; ').toLowerCase()}` : '', x.nota].filter(Boolean).map(esc).join('<br>') || '—']], D.feitas) : '<p class="muted estado-vazio">Nenhuma ligação nos últimos 30 dias.</p>';
  const cada = (sel, f) => document.querySelectorAll(`[${sel}]`).forEach((b) => { b.onclick = G.run(() => f(D.pendentes.find((x) => x.id === b.getAttribute(sel)))); });
  cada('data-lqm', conversa);
  cada('data-lqm-na', async (x) => { const r2 = await G.api('POST', `/chemo-calls/${x.id}`, { resultado: 'nao_atendeu' }); G.toast(`Tentativa ${r2.tentativas} registrada. O paciente continua na lista`); await carregarLigaQuimio(); });
  cada('data-lqm-fim', async (x) => { const da = x.tentativas >= D.regras.TENTATIVAS;
    const f = await G.ask(`Não ligar: ${x.paciente.nome}`, `<p class="small">O paciente sai da lista desta infusão.${da ? '' : ` "Sem contato" aparece depois de ${D.regras.TENTATIVAS} tentativas.`}</p>`, [{ name: 'resultado', label: 'Por que', options: [...(da ? [['sem_contato', 'Sem contato após as tentativas']] : []), ['dispensada', 'Não precisa (explique)']] }, { name: 'nota', label: 'Observação', required: true }]);
    if (!f) return; await G.api('POST', `/chemo-calls/${x.id}`, f); G.toast('Registrado'); await carregarLigaQuimio(); });
}
function conversa(x) {
  const { sintomas, graus, orientacoes } = D.formulario, cap = (s) => s[0].toUpperCase() + s.slice(1);
  $('#lqmForm').innerHTML = `<form class="card" data-sem-rascunho><h3 tabindex="-1">Ligação: ${esc(x.paciente.nome)}</h3><p class="sub">${esc(x.protocolo ?? 'Infusão')}${x.ciclo ? `, ciclo ${x.ciclo}` : ''}, terminou em ${quando(x.terminou)}. ${x.paciente.telefone ? `Telefone ${esc(x.paciente.telefone)}.` : ''}</p>
    <div class="rng-campos"><label>Falou com <select name="com"><option value="paciente">o paciente</option><option value="cuidador">quem cuida</option></select></label><label>Temperatura, se mediu (°C) <input name="temperatura" inputmode="decimal" placeholder="36,5"></label></div>
    <h4>Desde a infusão, como está…</h4><div class="lqm-sint">${Object.entries(sintomas).map(([k, t]) => `<fieldset class="qdv-p"><legend>${esc(t)}</legend>${graus.map((g, i) => `<label class="inline"><input type="radio" name="s_${k}" value="${i}" required> ${esc(cap(g))}</label>`).join('')}</fieldset>`).join('')}</div>
    <h4>Orientações</h4><div class="lqm-sint">${Object.entries(orientacoes).map(([k, t]) => `<fieldset class="qdv-p"><legend>${esc(t)}</legend>${[['sim', 'Sim'], ['nao', 'Não, orientei agora']].map(([v, r]) => `<label class="inline"><input type="radio" name="o_${k}" value="${v}" required> ${r}</label>`).join('')}</fieldset>`).join('')}</div>
    <label>Observação (opcional) <textarea name="nota" class="ta-grow" rows="2" maxlength="1000"></textarea></label><div class="toolbar"><button class="primary">Gravar ligação</button><button type="button" data-fecha>Cancelar</button></div></form>`;
  const fm = $('#lqmForm form'); fm.querySelector('h3').focus({ preventScroll: true }); $('#lqmForm').scrollIntoView({ block: 'start', behavior: 'smooth' }); fm.querySelector('[data-fecha]').onclick = () => { $('#lqmForm').innerHTML = ''; };
  fm.onsubmit = (ev) => { ev.preventDefault(); const b = fm.querySelector('button.primary'), v = new FormData(fm), t = String(v.get('temperatura')).trim().replace(',', '.'); if (t && !(Number(t) >= 34 && Number(t) <= 43)) return G.toast('Confira a temperatura: entre 34 e 43 °C', true); b.disabled = true;
    G.run(async () => { try {
      const nota = String(v.get('nota')).trim() || undefined;
      const r = await G.api('POST', `/chemo-calls/${x.id}`, { resultado: 'falou', com: v.get('com'), nota, orientacoes: Object.fromEntries(Object.keys(orientacoes).map((k) => [k, v.get(`o_${k}`) === 'sim'])),
        relato: { temperatura: t ? Number(t) : undefined, itens: Object.keys(sintomas).map((k) => ({ sintoma: k, grau: Number(v.get(`s_${k}`)) })) } });
      $('#lqmForm').innerHTML = ''; await carregarLigaQuimio();
      if (r.relato.severidade === 'sem_alarme') return G.toast('Ligação registrada, sem sinal de alarme');
      // a pessoa ainda está na linha: a conduta pode ser registrada já; se não, fica na fila de Sintomas com o prazo
      const f = await G.ask(r.relato.severidade === 'urgente' ? 'Sinal de alarme urgente' : 'Sinal de alarme', `<p class="small"><b>${r.relato.motivos.map(esc).join('<br>')}</b></p><p class="small">Registre a conduta agora ou cancele: o alerta fica em Sintomas, com prazo até ${quando(r.relato.prazo)}.</p>`,
        [{ name: 'desfecho', label: 'Conduta', options: [['orientado', 'Orientado por telefone'], ['consulta_antecipada', 'Consulta antecipada'], ['pronto_atendimento', 'Encaminhado ao pronto atendimento'], ['internacao', 'Internação']] }, { name: 'nota', label: 'O que foi feito e orientado', type: 'textarea', rows: 3, required: true }]);
      if (!f) return G.toast('O alerta ficou em Sintomas', true);
      await G.api('POST', `/symptom-reports/${r.relato.id}/contact`, f); G.toast('Ligação e conduta registradas'); await carregarLigaQuimio();
    } finally { b.disabled = false; } })(); };
}
export function iniciarLigaQuimio(g) { G = g; $('#lqmAtualizar').onclick = G.run(carregarLigaQuimio); }
