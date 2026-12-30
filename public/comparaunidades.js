// Croft — comparar unidades (ADR-730): o mês de cada unidade lado a lado, contra o anterior. Só leitura.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const inteiro = (v) => Number(v).toLocaleString('pt-BR'), reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), pct = (v) => `${String(v).replace('.', ',')}%`, min = (v) => `${v} min`;
const br = (d) => d.split('-').reverse().join('/'), nomeMes = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
let G = null, D = null;
/** Linhas da comparação: [nome, campo, formato, bom, explicação]. `bom`: 1 quando subir é bom, -1 quando é ruim, 0 neutro. */
const tipo = (t) => (n) => n.por_tipo[t];
const GRUPOS = [
  ['Atendimento', [
    ['Atendimentos realizados', 'realizados', inteiro, 1], ['Consultas', tipo('consulta'), inteiro, 1], ['Exames', tipo('exame'), inteiro, 1], ['Cirurgias', tipo('cirurgia'), inteiro, 1], ['Infusões', tipo('medicacao'), inteiro, 1],
    ['Pacientes atendidos', 'pacientes', inteiro, 1, 'Quem foi a duas unidades conta uma vez no conjunto.'], ['Faltas', 'faltas_pct', pct, -1, 'Sobre realizados e faltas.'], ['Cancelamentos', 'cancelados_pct', pct, -1, 'Sobre os agendados.'],
    ['Ocupação da agenda', 'ocupacao_pct', pct, 1, 'Horas agendadas sobre as horas de grade. Encaixes podem passar de 100%.'], ['Ocupação dos leitos', 'leitos_pct', pct, 0], ['Duração do atendimento', 'minutos', min, 0, 'Mediana entre o início e o fim.'],
    ['Satisfação (NPS)', 'nps', inteiro, 1, 'De -100 a 100, pelas respostas do mês.']]],
  ['Financeiro', [
    ['Receita prevista', 'receita', reais, 1, 'Das contas dos atendimentos realizados.'], ['Receita por atendimento', 'ticket', reais, 1], ['Já recebido dessa receita', 'recebido', reais, 0], ['Recebido no caixa', 'caixa', reais, 1, 'Particular e coparticipação, menos estornos.'],
    ['Faturado a convênios', 'faturado', reais, 1], ['Glosa', 'glosa_pct', pct, -1, 'Sobre o faturado no mês.']]]];
const GRAFICO = { realizados: ['Atendimentos realizados', inteiro], receita: ['Receita prevista', reais], faltas_pct: ['Faltas', pct] };
const valor = (n, c) => (typeof c === 'function' ? c(n) : n[c]);

/** Variação com texto, não só cor. Percentual varia em pontos (p.p.). */
function varia(a, b, bom, f) {
  if (a == null || b == null) return '';
  const d = Math.round((a - b) * 100) / 100; if (!d) return '<div class="sub">igual</div>';
  const quanto = f === pct ? `${String(Math.abs(Math.round(d * 10) / 10)).replace('.', ',')} p.p.` : b > 0 && f !== min ? `${Math.round(Math.abs(d / b) * 100)}%` : f(Math.abs(d));
  return `<div class="sub${!bom ? '' : d * bom > 0 ? ' pdp-bom' : ' pdp-ruim'}">${d > 0 ? 'subiu' : 'caiu'} ${quanto}</div>`;
}
const nomeTotal = () => (D.restrito ? 'Suas unidades' : 'Todas');
const cabeca = (primeira) => `<thead><tr><th scope="col">${primeira}</th>${D.unidades.map((u) => `<th scope="col">${esc(u.nome)}${u.ativa ? '' : '<div class="sub">desativada</div>'}</th>`).join('')}<th scope="col">${nomeTotal()}</th></tr></thead>`;

export async function carregarComparaUnidades() {
  if (!$('#cunMes').value) $('#cunMes').value = G.hoje().slice(0, 7); $('#cunMes').max = G.hoje().slice(0, 7);
  D = await G.api('GET', `/branches/compare?mes=${$('#cunMes').value}`); const p = D.periodo, uma = D.unidades.length < 2;
  $('#cunUma').hidden = !uma; $('#cunTudo').hidden = $('#cunCsv').hidden = uma; if (uma) return;
  $('#cunPeriodo').textContent = `${br(p.de)} a ${br(p.ate)}, comparado com ${br(p.de_anterior)} a ${br(p.ate_anterior)}.${p.parcial ? ' O mês está em andamento: o anterior foi cortado no mesmo dia.' : ''}`;
  $('#cunAtencao').innerHTML = D.atencao.length ? `<ul class="cun-atencao">${D.atencao.map((a) => `<li><b>${esc(a.unidade)}:</b> ${esc(a.texto)}</li>`).join('')}</ul>` : '<p class="muted small">Nenhuma diferença grande entre as unidades neste mês.</p>';
  tabela(); grafico();
}
/** Só as linhas em que alguma unidade tem número: clínica sem leito ou sem cirurgia não vê linha vazia. */
const usadas = (ls) => ls.filter(([, c]) => [...D.unidades, D.total].some((u) => valor(u.atual, c) || valor(u.anterior, c)));
function tabela() {
  const cel = (u, [, c, f, bom]) => { const a = valor(u.atual, c), b = valor(u.anterior, c); return `<td>${a == null ? '<span class="muted">sem dados</span>' : `<b>${f(a)}</b>`}${varia(a, b, bom, f)}</td>`; };
  const estoque = [['Itens abaixo do mínimo', 'abaixo'], ['Lotes que vencem em 30 dias', 'vencendo']];
  $('#cunTabela').innerHTML = `<div class="cun-rola" tabindex="0" role="region" aria-label="Comparação entre as unidades"><table data-tb-fora class="cun-tab">${cabeca('Indicador')}
    ${GRUPOS.map(([g, ls]) => [g, usadas(ls)]).filter(([, ls]) => ls.length).map(([g, ls]) => `<tbody><tr class="cun-grupo"><th scope="rowgroup" colspan="${D.unidades.length + 2}">${g}</th></tr>
      ${ls.map((l) => `<tr><th scope="row">${l[0]}${l[4] ? `<div class="sub">${l[4]}</div>` : ''}</th>${D.unidades.map((u) => cel(u, l)).join('')}${cel(D.total, l)}</tr>`).join('')}</tbody>`).join('')}
    <tbody><tr class="cun-grupo"><th scope="rowgroup" colspan="${D.unidades.length + 2}">Estoque hoje</th></tr>${estoque.map(([n, c]) => `<tr><th scope="row">${n}</th>${D.unidades.map((u) => `<td>${inteiro(u.estoque[c])}</td>`).join('')}<td>${inteiro(D.unidades.reduce((s, u) => s + u.estoque[c], 0))}</td></tr>`).join('')}</tbody></table></div>`;
}
/** Barras do mês escolhido e a tabela dos seis meses do mesmo indicador. */
function grafico() {
  const k = $('#cunIndicador').value, [nome, f] = GRAFICO[k], us = D.unidades.map((u) => ({ nome: u.nome, v: u.atual[k] })), maior = Math.max(...us.map((u) => u.v ?? 0), 0);
  $('#cunBarras').innerHTML = `<ul class="cun-barras" aria-label="${nome} por unidade">${us.map((u) => `<li><span>${esc(u.nome)}</span><span class="cun-trilho"><i style="width:${maior && u.v ? Math.max((u.v / maior) * 100, 0.5) : 0}%"></i></span><b>${u.v == null ? 'sem dados' : f(u.v)}</b></li>`).join('')}</ul>`;
  $('#cunMeses').innerHTML = `<div class="cun-rola" tabindex="0" role="region" aria-label="${nome} nos últimos seis meses"><table data-tb-fora class="cun-tab"><thead><tr><th scope="col">Mês</th>${D.unidades.map((u) => `<th scope="col">${esc(u.nome)}</th>`).join('')}</tr></thead>
    <tbody>${D.meses.map((m, i) => `<tr><th scope="row">${nomeMes(m.mes)}${i === D.meses.length - 1 && D.periodo.parcial ? '<div class="sub">em andamento</div>' : ''}</th>${D.unidades.map((u) => { const v = m.unidades[u.id][k]; return `<td>${v == null ? '<span class="muted">sem dados</span>' : f(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function planilha() {
  // nome que começa com = + - @ viraria fórmula no Excel
  const cel = (v) => { const t = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return `"${t.replace(/"/g, '""')}"`; }, us = [...D.unidades, { nome: nomeTotal(), ...D.total }];
  const ls = [['Indicador', ...us.flatMap((u) => [u.nome, `${u.nome} (período anterior)`])], ...GRUPOS.flatMap(([, l]) => usadas(l)).map(([n, c, f]) => [f === pct ? `${n} (%)` : f === reais ? `${n} (R$)` : f === min ? `${n} (min)` : n, ...us.flatMap((u) => [valor(u.atual, c), valor(u.anterior, c)])])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\ufeff${ls.map((l) => l.map(cel).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' })); a.download = `unidades-${D.periodo.mes}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function iniciarComparaUnidades(g) { G = g; $('#cunMes').onchange = G.run(carregarComparaUnidades); $('#cunIndicador').onchange = grafico; $('#cunCsv').onclick = planilha; }
