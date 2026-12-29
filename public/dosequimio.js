// Croft — dose planejada e dose realizada (ADR-717): quanto da quimioterapia prevista foi dado, e no tempo certo.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
let G = null, D = null, P = null;
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const num = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }), pct = (n) => (n == null ? '—' : `${n}%`);
const pode = () => ['recepcao', 'farmacia', 'admin'].includes(G.getMe()?.papel);
export const barra = (t) => { const n = t.intensidade_pct; return n == null ? `<span class="sub">${t.intervalo_dias ? 'sem prescrição no sistema' : 'falta o intervalo do ciclo'}</span>` : `<div class="dzr-barra${t.abaixo ? ' is-baixa' : ''}"><b>${n}%</b><span class="dzr-trilho" aria-hidden="true"><i style="width:${Math.min(100, n)}%"></i></span></div>`; };
const TIPO = { atraso: 'Atraso', reducao: 'Dose menor', omissao: 'Infusão não feita' };

export async function carregarDoseQuimio() {
  const pr = $('#dzrProtocolo').value; D = await G.api('GET', `/dose-intensity?dias=${$('#dzrDias').value}${pr ? `&protocolo=${pr}` : ''}&abaixo=${$('#dzrAbaixo').checked ? 'sim' : 'nao'}`); const r = D.resumo;
  if ($('#dzrProtocolo').options.length < 2) $('#dzrProtocolo').insertAdjacentHTML('beforeend', D.opcoes.protocolos.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join(''));
  $('#dzrResumo').innerHTML = `<div><b>${r.tratamentos}</b><span>tratamentos no período</span></div><div class="${r.abaixo ? 'err' : ''}"><b>${r.abaixo}</b><span>abaixo de ${D.regras.ALVO}%, de ${r.medidos} medidos</span></div><div><b>${pct(r.mediana)}</b><span>mediana da intensidade</span></div><div><b>${r.sem_motivo}</b><span>desvios sem motivo registrado</span></div>`;
  $('#dzrAviso').innerHTML = r.sem_intervalo ? `<div class="notice warn">${r.sem_intervalo} tratamento(s) sem o intervalo do ciclo no protocolo: só a dose é medida. A farmácia define o intervalo em Plano de ciclos.</div>` : '';
  $('#dzrLista').innerHTML = D.itens.length ? G.table([['Paciente', (t) => `${esc(t.paciente.nome)}<div class="sub">${esc(t.paciente.prontuario)}</div>`], ['Protocolo', (t) => `${esc(t.protocolo.nome)}<div class="sub">${t.ciclos.length} ciclo(s), último em ${br(t.ultima)}</div>`], ['Intensidade', barra], ['Dose', (t) => pct(t.dose_pct)], ['Tempo', (t) => pct(t.ciclos.length > 1 ? t.tempo_pct : null)],
    ['Motivos', (t) => [...new Set(t.ciclos.flatMap((c) => Object.values(c.motivos).filter(Boolean).map((m) => m.texto)))].map(esc).join('<br>') + (t.sem_motivo ? `<div class="sub">${t.sem_motivo} sem motivo</div>` : '') || '—'], ['', (t) => `<button type="button" class="sm" data-dzr="${esc(t.paciente.prontuario)}">Abrir</button>`]], D.itens) : '<p class="muted estado-vazio">Nenhum tratamento com infusão realizada neste filtro.</p>';
  $('#dzrProtocolos').innerHTML = D.protocolos.length ? `<h3>Por protocolo</h3>${G.table([['Protocolo', (p) => esc(p.nome)], ['Tratamentos', (p) => p.tratamentos], ['Mediana', (p) => pct(p.mediana)], [`Abaixo de ${D.regras.ALVO}%`, (p) => p.abaixo]], D.protocolos)}` : '';
  $('#dzrMotivos').innerHTML = D.motivos.length ? `<h3>Motivos dos desvios</h3>${G.table([['Motivo', (m) => esc(m.nome)], ['Vezes', (m) => m.n]], D.motivos)}` : '';
  document.querySelectorAll('[data-dzr]').forEach((b) => { b.onclick = G.run(() => ver(b.dataset.dzr)); });
}
async function ver(pront) { if (!pront) return G.toast('Escolha o paciente', true); mostrar(await G.api('GET', `/dose-intensity/patient?prontuario=${encodeURIComponent(pront)}`), true); }
function mostrar(d, rolar) {
  P = d; const motivo = (c) => ['atraso', 'reducao', 'omissao'].map((k) => { const m = c.motivos[k], ha = k === 'atraso' ? c.atrasou : k === 'reducao' ? c.reduziu : c.omitidas.length; if (!ha) return '';
    return `<div>${TIPO[k]}: ${m ? `${esc(m.texto)}${m.nota ? ` <span class="sub">${esc(m.nota)}</span>` : ''}` : '<span class="sub">sem motivo</span>'}${pode() ? ` <button type="button" class="sm" data-dzr-mt="${c.infusao_id}" data-tipo="${k}" aria-label="${m ? 'Trocar' : 'Registrar motivo'}: ${TIPO[k].toLowerCase()} no ciclo ${c.ciclo}">${m ? 'Trocar' : 'Registrar motivo'}</button>` : ''}</div>`; }).join('') || '—';
  $('#dzrPaciente').innerHTML = `<div class="card"><div class="rng-topo"><h3 tabindex="-1">${esc(d.paciente.nome)}</h3><span class="sub">${esc(d.paciente.prontuario)}</span><button type="button" class="sm" id="dzrFechar">Fechar</button></div>${d.tratamentos.map((t) => `<section class="dzr-trat"><h4>${esc(t.protocolo.nome)}</h4><p class="sub">${br(t.primeira)} a ${br(t.ultima)}${t.intervalo_dias ? `, a cada ${t.intervalo_dias} dias` : ''}</p>${barra(t)}
      <p class="small">Dose: ${pct(t.dose_pct)} do planejado.${t.ciclos.length > 1 && t.tempo_pct != null ? ` Tempo: ${t.dias_planejados} dias planejados, ${t.dias_passados} passados.` : ''}${t.ciclos.some((c) => c.so_prescrita) ? ' Há infusão sem o registro da enfermagem: vale a dose prescrita.' : ''}</p>
      ${G.table([['Ciclo', (c) => `<b>${c.ciclo}</b><div class="sub">${br(c.inicio)}</div>`], ['Dose', (c) => (c.sem_prescricao ? '<span class="sub">sem prescrição no sistema</span>' : `<b>${c.dose_pct}%</b>${c.drogas.map((x) => `<div class="sub">${esc(x.droga)}: ${num(x.dada)} de ${num(x.planejada)} ${x.unidade}${x.interrompida ? ' (interrompida)' : ''}</div>`).join('')}`)],
        ['Tempo', (c) => (c.atraso_dias == null ? '—' : c.atraso_dias > 0 ? `${c.atraso_dias} dia(s) depois` : c.atraso_dias < 0 ? `${-c.atraso_dias} dia(s) antes` : 'no dia')], ['Desvio e motivo', (c) => `${motivo(c)}${c.omitidas.length ? `<div class="sub">não feito: ${esc([...new Set(c.omitidas.map((o) => `D${o.dia}`))].join(', '))}</div>` : ''}`]], t.ciclos)}</section>`).join('') || '<p class="muted estado-vazio">Nenhuma infusão realizada com protocolo.</p>'}</div>`;
  $('#dzrFechar').onclick = () => { $('#dzrPaciente').innerHTML = ''; };
  document.querySelectorAll('[data-dzr-mt]').forEach((b) => { b.onclick = G.run(async () => { const k = b.dataset.tipo;
    const f = await G.ask(`Motivo: ${TIPO[k].toLowerCase()}`, '', [{ name: 'motivo', label: 'Motivo', options: Object.entries(P.opcoes.motivos) }, { name: 'nota', label: 'Observação (obrigatória em "Outro")' }]); if (!f) return;
    mostrar(await G.api('POST', '/dose-intensity/reasons', { infusao_id: b.dataset.dzrMt, tipo: k, motivo: f.motivo, nota: f.nota || undefined }), false); G.toast('Motivo registrado'); await carregarDoseQuimio(); }); });
  if (rolar) { $('#dzrPaciente h3').focus({ preventScroll: true }); $('#dzrPaciente').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
export function iniciarDoseQuimio(g) { G = g; for (const s of ['#dzrDias', '#dzrProtocolo', '#dzrAbaixo']) $(s).onchange = G.run(carregarDoseQuimio); $('#dzrVer').onclick = G.run(() => ver($('#dzrBusca').value.trim())); }
