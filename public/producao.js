// Croft — produção por profissional (ADR-703): o mês contra o anterior, com o detalhe de cada um. Só leitura.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), pct = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);
const br = (d) => d.split('-').reverse().join('/'), nomeMes = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
let G = null, aberto = null;
/** Variação com texto, não só cor. `bom`: 1 quando subir é bom, -1 quando é ruim, 0 quando é neutro. */
function varia(a, b, bom, f = (x) => x.toLocaleString('pt-BR'), pontos = false) {
  if (a == null || b == null) return '<div class="sub">sem base no mês anterior</div>';
  const d = Math.round((a - b) * 100) / 100; if (!d) return `<div class="sub">igual a antes (${f(b)})</div>`;
  const cls = !bom ? '' : d * bom > 0 ? ' pdp-bom' : ' pdp-ruim', txt = pontos ? `${String(Math.abs(Math.round(d * 10) / 10)).replace('.', ',')} p.p.` : b ? `${Math.round(Math.abs(d / b) * 100)}%` : '';
  return `<div class="sub${cls}">${d > 0 ? 'subiu' : 'caiu'} ${txt} (era ${f(b)})</div>`;
}
const colunas = (a, b) => [
  ['Realizados', (x) => `<b>${a(x).realizados}</b>${b ? varia(a(x).realizados, b(x).realizados, 1) : ''}`],
  ['Faltas', (x) => `${a(x).faltas} <span class="sub">${pct(a(x).faltas_pct)}</span>${b ? varia(a(x).faltas_pct, b(x).faltas_pct, -1, pct, true) : ''}`],
  ['Tempo mediano', (x) => `${a(x).minutos == null ? '—' : `${a(x).minutos} min`}${b && a(x).minutos != null ? varia(a(x).minutos, b(x).minutos, 0, (v) => `${v} min`) : ''}`],
  ['Receita prevista', (x) => `<b>${reais(a(x).receita)}</b>${b ? varia(a(x).receita, b(x).receita, 1, reais) : ''}`],
  ['Já recebido', (x) => reais(a(x).recebido)]];

export async function carregarProducao() {
  if (!$('#pdpMes').value) $('#pdpMes').value = G.hoje().slice(0, 7); $('#pdpMes').max = G.hoje().slice(0, 7);
  const r = await G.api('GET', `/professional-output?mes=${$('#pdpMes').value}`), t = r.total, p = r.periodo;
  $('#pdpPeriodo').textContent = `${br(p.de)} a ${br(p.ate)}, comparado com ${br(p.de_anterior)} a ${br(p.ate_anterior)}.${p.parcial ? ' O mês está em andamento: o anterior foi cortado no mesmo dia, e o repasse é do mês inteiro.' : ''}`;
  $('#pdpResumo').innerHTML = `<div><b>${t.atual.realizados}</b><span>realizados</span>${varia(t.atual.realizados, t.anterior.realizados, 1)}</div><div><b>${pct(t.atual.faltas_pct)}</b><span>de faltas</span>${varia(t.atual.faltas_pct, t.anterior.faltas_pct, -1, pct, true)}</div>
    <div><b>${reais(t.atual.receita)}</b><span>receita prevista</span>${varia(t.atual.receita, t.anterior.receita, 1, reais)}</div><div><b>${reais(t.repasse.apurado + t.repasse.a_apurar)}</b><span>repasse</span><div class="sub">${reais(t.repasse.a_apurar)} a apurar</div></div>`;
  $('#pdpLista').innerHTML = r.profissionais.length ? G.table([['Profissional', (x) => `<b>${esc(x.nome)}</b><div class="sub">${esc([x.especialidade, x.conselho].filter(Boolean).join(' · '))}</div>`], ...colunas((x) => x.atual, (x) => x.anterior),
    ['Repasse', (x) => `<b>${reais(x.repasse.apurado + x.repasse.a_apurar)}</b><div class="sub">${reais(x.repasse.apurado)} apurado, ${reais(x.repasse.a_apurar)} a apurar</div>${x.repasse.anterior ? `<div class="sub">mês anterior: ${reais(x.repasse.anterior)}</div>` : ''}`],
    ['', (x) => `<button type="button" class="sm" data-pdp="${x.id}">Detalhar</button>`]], r.profissionais) : '<p class="muted estado-vazio">Nenhum atendimento com profissional neste mês nem no anterior.</p>';
  $('#pdpSemRegra').textContent = r.sem_regra_repasse ? `${r.sem_regra_repasse} atendimento(s) do mês sem regra de repasse: cadastre em Repasses Médicos.` : '';
  document.querySelectorAll('[data-pdp]').forEach((b) => b.onclick = G.run(() => detalhar(b.dataset.pdp, true)));
  if (aberto) await detalhar(aberto);
}
async function detalhar(id, rolar) {
  aberto = id; const r = await G.api('GET', `/professional-output/${id}?mes=${$('#pdpMes').value}`), bloco = (titulo, l) => `<h4>${titulo}</h4>${l.length ? G.table([['Nome', (x) => esc(x.nome)], ...colunas((x) => x)], l) : '<p class="muted estado-vazio">Nada neste mês.</p>'}`;
  const serie = (campo, unidade, k) => ({ campo, unidade, ficha: 'últimos 6 meses', pontos: r.meses.map((m) => ({ em: `${m.mes}-15T12:00:00Z`, valor: m[k], codigo: nomeMes(m.mes) })) });
  $('#pdpDetalhe').innerHTML = `<div class="card"><h3>${esc(r.profissional.nome)}</h3>${r.meses.some((m) => m.agendados) ? `<div class="fi-grafs">${[serie('Atendimentos realizados', '', 'realizados'), serie('Receita prevista', 'R$', 'receita')].map(G.grafico).join('')}</div>` : ''}
    ${bloco('Por procedimento', r.procedimentos)}${bloco('Por convênio', r.convenios)}<h4>Mês a mês</h4>${G.table([['Mês', (m) => nomeMes(m.mes)], ...colunas((m) => m)], r.meses)}</div>`;
  if (rolar) $('#pdpDetalhe').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
/** g: base das telas + { grafico } */
export function iniciarProducao(g) { G = g; $('#pdpMes').onchange = G.run(carregarProducao); }
