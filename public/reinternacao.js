// Croft — reinternação em 30 dias (ADR-733): a taxa pelo mês da alta e a análise de cada volta.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, D = null;
const dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: G.tz() }), br = (d) => d.split('-').reverse().join('/'), pct = (v) => (v == null ? '<span class="muted">sem altas</span>' : `${String(v).replace('.', ',')}%`);
const nomeMes = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const EVITA = { sim: 'era evitável', nao: 'não era evitável', incerto: 'não dá para saber se era evitável' }, COR = { planejada: 'b-ok', relacionada: 'b-atrasado', sem_relacao: 'b-agendado' };
const colunas = () => [['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>`], ['Internação anterior', (x) => `${esc(x.anterior.procedimento)}<div class="sub">alta em ${dia(x.anterior.alta)}${x.anterior.medico ? `, ${esc(x.anterior.medico)}` : ''}</div>`],
  ['Voltou', (x) => `<b>${x.dias === 0 ? 'no mesmo dia' : `depois de ${x.dias} dia(s)`}</b><div class="sub">${dia(x.entrada)}, ${esc(x.procedimento)}${x.internado ? `, no leito ${esc(x.leito)}` : ''}</div>`],
  ['Análise', (x) => (x.analise ? `<span class="badge ${COR[x.analise.tipo]}">${esc(x.analise.tipo_nome)}</span>${x.analise.causa ? `<div class="sub">${esc(x.analise.causa)}, ${EVITA[x.analise.evitavel]}</div>` : ''}${x.analise.nota ? `<div class="sub pop-txt">${esc(x.analise.nota)}</div>` : ''}<div class="sub">${esc(x.analise.por)}</div>` : `<span class="badge ${x.atrasada ? 'b-atrasado' : 'b-agendado'}">${x.atrasada ? 'há mais de 7 dias' : 'a analisar'}</span>`)],
  ['', (x) => `<button type="button" class="sm${x.analise ? '' : ' primary'}" data-rin="${x.id}">${x.analise ? 'Rever' : 'Analisar'}</button>`]];

export async function carregarReinternacao() {
  const m = $('#rinMes').value; D = await G.api('GET', `/readmissions${m ? `?mes=${m}` : ''}`); $('#rinMes').value = D.mes; $('#rinMes').max = G.hoje().slice(0, 7); const r = D.resumo;
  $('#rinResumo').innerHTML = `<div><b>${r.nao_planejada_pct == null ? '—' : pct(r.nao_planejada_pct)}</b><span>não planejadas (${r.nao_planejadas} de ${r.altas} altas)</span></div><div><b>${r.taxa_pct == null ? '—' : pct(r.taxa_pct)}</b><span>todas as voltas em 30 dias (${r.voltaram})</span></div><div><b>${r.evitaveis}</b><span>evitáveis</span></div><div class="${D.analisar.length ? 'warn' : ''}"><b>${D.analisar.length}</b><span>a analisar</span></div>`;
  $('#rinAviso').textContent = `${D.em_formacao ? `Mês em formação: a taxa ainda pode subir até ${br(D.fecha_em)}, quando os 30 dias terminam.` : ''}${r.sem_analise ? ` ${r.sem_analise} volta(s) sem análise contam como não planejadas.` : ''}`.trim();
  $('#rinAnalisar').innerHTML = D.analisar.length ? G.table(colunas(), D.analisar) : '<p class="muted estado-vazio">Nenhuma reinternação a analisar nos últimos 90 dias.</p>';
  $('#rinVoltas').innerHTML = D.voltas.length ? G.table(colunas(), D.voltas) : `<p class="muted estado-vazio">Ninguém que teve alta em ${nomeMes(D.mes)} voltou a internar em 30 dias.</p>`;
  $('#rinCausas').innerHTML = D.causas.length ? `<h3>Causas</h3><ul class="acc-motivos">${D.causas.map((c) => `<li>${esc(c.causa)}: <b>${c.n}</b></li>`).join('')}</ul>` : '';
  const taxa = [['Altas', (x) => x.altas], ['Voltaram', (x) => x.voltaram], ['Não planejadas', (x) => `${pct(x.nao_planejada_pct)}${x.altas ? `<div class="sub">${x.nao_planejadas} de ${x.altas}</div>` : ''}`]];
  $('#rinTipos').innerHTML = D.por_tipo.length ? G.table([['Internação', (x) => esc(x.tipo)], ...taxa], D.por_tipo) : '<p class="muted estado-vazio">Nenhuma alta neste mês.</p>';
  $('#rinMeses').innerHTML = G.table([['Mês da alta', (x) => `${nomeMes(x.mes)}${x.em_formacao ? '<div class="sub">em formação</div>' : ''}`], ...taxa], D.meses);
  $('#rinForaBloco').hidden = !D.fora.length;
  $('#rinFora').innerHTML = D.fora.length ? G.table([['Paciente', (x) => `${esc(x.paciente.nome)}<div class="sub">${esc(x.paciente.prontuario)}</div>`], ['Cirurgia', (x) => `${esc(x.procedimento)}<div class="sub">em ${dia(x.cirurgia_em)}</div>`], ['Contou em', (x) => dia(x.soube_em)]], D.fora) : '';
  document.querySelectorAll('[data-rin]').forEach((b) => { b.onclick = G.run(() => analisar([...D.analisar, ...D.voltas].find((x) => x.id === b.dataset.rin))); });
}
async function analisar(x) {
  const op = (o) => Object.entries(o), a = x.analise;
  const f = await G.ask(`Reinternação de ${x.paciente.nome}`, `<p class="small">Alta em ${dia(x.anterior.alta)} (${esc(x.anterior.procedimento)}). Voltou em ${dia(x.entrada)} (${esc(x.procedimento)}).</p>`,
    [{ name: 'tipo', label: 'Esta volta foi', options: op(D.tipos), value: a?.tipo ?? 'relacionada' }, { name: 'nota', label: 'Observação (opcional)', type: 'textarea', rows: 2, value: a?.nota ?? '' }]);
  if (!f) return; const corpo = { tipo: f.tipo, nota: f.nota || undefined };
  if (f.tipo === 'relacionada') {
    const g = await G.ask('Qual foi a causa?', f.nota ? '' : '<p class="small">Em "Outra", volte e descreva na observação.</p>', [{ name: 'causa', label: 'Causa', options: op(D.nomes_causas).filter(([k]) => k !== 'outra' || f.nota) }, { name: 'evitavel', label: 'Dava para evitar?', options: [['sim', 'Sim'], ['nao', 'Não'], ['incerto', 'Não dá para saber']] }]);
    if (!g) return; Object.assign(corpo, g);
  }
  await G.api('POST', `/readmissions/${x.id}/review`, corpo); G.toast('Análise registrada'); await carregarReinternacao();
}
export function iniciarReinternacao(g) { G = g; $('#rinMes').onchange = G.run(carregarReinternacao); }
