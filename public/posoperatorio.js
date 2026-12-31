// Croft — acompanhamento depois da cirurgia (ADR-731): quem contatar, o roteiro e os sinais de alarme sem conduta.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, D = null;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: G.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: G.tz() });
const selo = (t, c) => `<span class="badge ${c}">${esc(t)}</span>`;
const SIT = { atrasada: ['Fora do prazo', 'b-atrasado'], ligar: ['Ligar agora', 'b-agendado'], aguardar: ['Ainda não', 'b-ok'] };
const RES = { falou: 'Conversou', sem_contato: 'Sem contato', dispensada: 'Dispensado' };
const DESF = { orientado: 'Orientado por telefone', consulta_antecipada: 'Consulta antecipada', pronto_atendimento: 'Encaminhado ao pronto atendimento', internacao: 'Internação', sem_contato: 'Não atendeu mais' };
const CCIH = { investigacao: 'em investigação', confirmada: 'confirmada', descartada: 'descartada' };
const alarme = (s) => (s === 'urgente' ? selo('Alarme urgente', 'b-atrasado') : s === 'moderado' ? selo('Alarme moderado', 'b-agendado') : '');
const fone = (p) => (p.telefone ? `<a href="tel:${esc(p.telefone)}">${esc(p.telefone)}</a>` : '<span class="sub">sem telefone</span>');
const quem = (p) => `${esc(p.nome)}<div class="sub">${esc(p.prontuario)}</div>`;

export async function carregarPosOperatorio() {
  D = await G.api('GET', '/post-op'); const r = D.resumo, v = D.vigilancia;
  $('#popResumo').innerHTML = `<div class="${r.alertas ? 'err' : ''}"><b>${r.alertas}</b><span>alarme(s) sem conduta</span></div><div class="${r.atrasadas ? 'err' : ''}"><b>${r.atrasadas}</b><span>fora do prazo</span></div><div><b>${r.ligar}</b><span>para ligar agora</span></div><div><b>${r.aguardar}</b><span>em casa há menos de 24 h</span></div>`;
  $('#popVigilancia').textContent = v.cirurgias ? `Infecção da ferida nas cirurgias de 45 a 135 dias atrás: ${v.confirmadas} confirmada(s) em ${v.cirurgias} (${String(v.taxa_pct).replace('.', ',')}%)${v.investigando ? `, ${v.investigando} em investigação` : ''}. A equipe falou com ${v.contatadas} no contato dos 30 dias: sem esse contato, a infecção pode passar sem ser vista.` : '';
  $('#popAlertasBloco').hidden = !D.alertas.length;
  $('#popAlertas').innerHTML = D.alertas.length ? G.table([['Paciente', (x) => `${quem(x.paciente)}${fone(x.paciente)}`], ['Cirurgia', (x) => `${esc(x.procedimento)}<div class="sub">em ${dia(x.cirurgia_em)}</div>`],
    ['Sinais', (x) => `${alarme(x.severidade)}${x.infeccao ? ` ${selo('Suspeita de infecção', 'b-atrasado')}` : ''}<div class="sub pop-txt">${esc(x.motivos.join('; '))}</div>`], ['Prazo', (x) => `${x.atrasada ? selo('Vencido', 'b-atrasado') : ''}<div class="sub">até ${quando(x.prazo)}</div>`],
    ['', (x) => `<button type="button" class="sm primary" data-pop-cd="${x.id}">Registrar conduta</button>`]], D.alertas) : '';
  $('#popLista').innerHTML = D.pendentes.length ? G.table([['Paciente', (x) => `${quem(x.paciente)}${fone(x.paciente)}`], ['Cirurgia', (x) => `${esc(x.procedimento)}${x.implante ? ` ${selo('com implante', 'b-ok')}` : ''}<div class="sub">há ${x.dias} dia(s)${x.cirurgiao ? `, ${esc(x.cirurgiao)}` : ''}</div>`],
    ['Contato', (x) => `<b>${esc(x.marco_nome)}</b> ${selo(...SIT[x.situacao])}<div class="sub">${x.situacao === 'aguardar' ? `a partir de ${quando(x.ligar_de)}` : `até ${quando(x.ligar_ate)}`}</div>${x.tentativas ? `<div class="sub">${x.tentativas} tentativa(s), a última em ${quando(x.ultima_tentativa)}</div>` : ''}`],
    ['', (x) => `<div class="actions"><button type="button" class="sm${x.situacao === 'aguardar' ? '' : ' primary'}" data-pop="${x.id}">Registrar conversa</button><button type="button" class="sm" data-pop-na="${x.id}">Não atendeu</button><button type="button" class="sm" data-pop-fim="${x.id}">Não ligar</button></div>`]], D.pendentes) : '<p class="muted estado-vazio">Nenhum contato pendente.</p>';
  $('#popFeitas').innerHTML = D.feitas.length ? G.table([['Quando', (x) => `${quando(x.em)}<div class="sub">${esc(x.por)}</div>`], ['Paciente', (x) => `${quem(x.paciente)}<div class="sub">${esc(x.procedimento)}, ${dia(x.cirurgia_em)}</div>`],
    ['Contato', (x) => `${esc(x.marco_nome)}<div class="sub">${esc(RES[x.resultado])}${x.com === 'cuidador' ? ' com quem cuida' : ''}</div>${alarme(x.severidade)}`],
    ['O que foi dito e feito', (x) => `<div class="pop-txt">${[x.motivos.join('; '), x.orientar.length ? `Orientado no contato: ${x.orientar.join('; ')}` : '', x.nota, x.conduta ? `Conduta: ${DESF[x.conduta.desfecho].toLowerCase()}. ${x.conduta.nota}` : x.prazo ? 'Conduta pendente' : '', x.conduta?.ccih ? `CCIH: ${x.conduta.ccih.codigo}, ${CCIH[x.conduta.ccih.situacao]}` : ''].filter(Boolean).map(esc).join('<br>') || 'Sem queixas'}</div>`]], D.feitas) : '<p class="muted estado-vazio">Nenhum contato nos últimos 30 dias.</p>';
  const cada = (sel, l, f) => document.querySelectorAll(`#tab-posoperatorio [${sel}]`).forEach((b) => { b.onclick = G.run(() => f(l.find((x) => x.id === b.getAttribute(sel)))); });
  cada('data-pop', D.pendentes, conversa); cada('data-pop-cd', D.alertas, (x) => conduta(x));
  cada('data-pop-na', D.pendentes, async (x) => { const t = await G.api('POST', `/post-op/${x.id}/calls`, { marco: x.marco, resultado: 'nao_atendeu' }); G.toast(`Tentativa ${t.tentativas} registrada. O paciente continua na lista`); await carregarPosOperatorio(); });
  cada('data-pop-fim', D.pendentes, async (x) => { const da = x.tentativas >= D.regras.TENTATIVAS;
    const f = await G.ask(`Não ligar: ${x.paciente.nome}`, `<p class="small">Sai da lista só o contato "${esc(x.marco_nome)}".${da ? '' : ` "Sem contato" aparece depois de ${D.regras.TENTATIVAS} tentativas.`}</p>`, [{ name: 'resultado', label: 'Por que', options: [...(da ? [['sem_contato', 'Sem contato após as tentativas']] : []), ['dispensada', 'Não precisa (explique)']] }, { name: 'nota', label: 'Observação', required: true }]);
    if (!f) return; await G.api('POST', `/post-op/${x.id}/calls`, { marco: x.marco, ...f }); G.toast('Registrado'); await carregarPosOperatorio(); });
}
async function conduta(x) {
  const f = await G.ask(x.severidade === 'urgente' ? 'Sinal de alarme urgente' : 'Sinal de alarme', `<p class="small"><b>${x.motivos.map(esc).join('<br>')}</b></p><p class="small">Até ${quando(x.prazo)}. Se você cancelar, o alarme fica na lista.</p>`,
    [{ name: 'desfecho', label: 'Conduta', options: Object.entries(DESF) }, { name: 'nota', label: 'O que foi feito e orientado', type: 'textarea', rows: 3, required: true },
      ...(x.infeccao ? [{ name: 'ccih', label: 'Notificar a suspeita de infecção à CCIH?', options: [['sim', 'Sim, notificar agora'], ['nao', 'Não']] }] : [])]);
  if (!f) return false;
  const r = await G.api('POST', `/post-op/calls/${x.id}/action`, { desfecho: f.desfecho, nota: f.nota, notificar_ccih: f.ccih === 'sim' });
  G.toast(r.conduta.ccih ? `Conduta registrada. CCIH avisada: ${r.conduta.ccih.codigo}` : 'Conduta registrada'); await carregarPosOperatorio(); return true;
}
function conversa(x) {
  const { ferida, geral, orientacoes } = D.formulario, marcas = (nome, o) => `<div class="pop-marcas">${Object.entries(o).map(([k, t]) => `<label class="inline"><input type="checkbox" name="${nome}" value="${k}"> ${esc(t)}</label>`).join('')}</div>`;
  const radios = (nome, t, ops) => `<fieldset class="qdv-p"><legend>${esc(t)}</legend>${ops.map(([v, r]) => `<label class="inline"><input type="radio" name="${nome}" value="${v}" required> ${esc(r)}</label>`).join('')}</fieldset>`;
  $('#popForm').innerHTML = `<form class="card" data-sem-rascunho><h3 tabindex="-1">Contato: ${esc(x.paciente.nome)}</h3><p class="sub">${esc(x.procedimento)} em ${dia(x.cirurgia_em)}, ${esc(x.marco_nome.toLowerCase())}. ${x.paciente.telefone ? `Telefone ${esc(x.paciente.telefone)}.` : ''}</p>
    <div class="rng-campos"><label>Falou com <select name="com"><option value="paciente">o paciente</option><option value="cuidador">quem cuida</option></select></label><label>Temperatura, se mediu (°C) <input name="temperatura" inputmode="decimal" placeholder="36,5"></label><label>Dor agora, de 0 a 10 <input name="dor" type="number" min="0" max="10" required></label></div>
    <fieldset class="qdv-p"><legend>Como está a ferida? Marque o que houver.</legend>${marcas('ferida', ferida)}</fieldset><fieldset class="qdv-p"><legend>E o resto do corpo? Marque o que houver.</legend>${marcas('geral', geral)}</fieldset>
    <div class="lqm-sint">${radios('dreno', 'Dreno', [['nao_tem', 'Não tem'], ['bem', 'Funcionando bem'], ['problema', 'Com problema']])}${radios('antibiotico', 'Alguém receitou antibiótico por causa da ferida?', [['nao', 'Não'], ['sim', 'Sim']])}${radios('outro_servico', 'Procurou outro serviço depois da alta?', [['nao', 'Não'], ['pronto_atendimento', 'Pronto atendimento'], ['internado', 'Ficou internado']])}
      ${Object.entries(orientacoes).map(([k, t]) => radios(`o_${k}`, t, [['sim', 'Sim'], ['nao', 'Não, orientei agora']])).join('')}</div>
    <label>Observação (opcional) <textarea name="nota" class="ta-grow" rows="2" maxlength="1000"></textarea></label><div class="toolbar"><button class="primary">Gravar contato</button><button type="button" data-fecha>Cancelar</button></div></form>`;
  const fm = $('#popForm form'); fm.querySelector('h3').focus({ preventScroll: true }); $('#popForm').scrollIntoView({ block: 'start', behavior: 'smooth' }); fm.querySelector('[data-fecha]').onclick = () => { $('#popForm').innerHTML = ''; };
  fm.onsubmit = (ev) => { ev.preventDefault(); const b = fm.querySelector('button.primary'), v = new FormData(fm), t = String(v.get('temperatura')).trim().replace(',', '.'); if (t && !(Number(t) >= 34 && Number(t) <= 43)) return G.toast('Confira a temperatura: entre 34 e 43 °C', true); b.disabled = true;
    G.run(async () => { try {
      const r = await G.api('POST', `/post-op/${x.id}/calls`, { marco: x.marco, resultado: 'falou', com: v.get('com'), nota: String(v.get('nota')).trim() || undefined, respostas: { temperatura: t ? Number(t) : undefined, dor: Number(v.get('dor')), ferida: v.getAll('ferida'), geral: v.getAll('geral'), dreno: v.get('dreno'), antibiotico: v.get('antibiotico') === 'sim', outro_servico: v.get('outro_servico'), orientacoes: Object.fromEntries(Object.keys(orientacoes).map((k) => [k, v.get(`o_${k}`) === 'sim'])) } });
      $('#popForm').innerHTML = ''; await carregarPosOperatorio();
      if (!r.alarme) return G.toast('Contato registrado, sem sinal de alarme');
      // a pessoa ainda está na linha: a conduta pode ser registrada já
      if (!await conduta({ id: r.id, ...r.alarme })) G.toast('O alarme ficou na lista, com o prazo', true);
    } finally { b.disabled = false; } })(); };
}
export function iniciarPosOperatorio(g) { G = g; $('#popAtualizar').onclick = G.run(carregarPosOperatorio); }
