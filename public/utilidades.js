// Croft — utilidades: energia, água e gás (ADR-506 a ADR-508 e ADR-512).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const num = (n, casas = 1) => (n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas }));
const $ = (s, r = document) => r.querySelector(s);
const TIPO = { energia: 'Energia', agua: 'Água', gas: 'Gás' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());
const opc = (v) => (String(v ?? '').trim() ? String(v).trim() : undefined);

// ------------------------------------------------------------------ resumo e contador (ADR-512)
async function resumo() {
  const r = await G.api('GET', '/utilities/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#cuResumo').innerHTML = chip(r.medidores, 'medidor(es)') + chip(r.desvios_pendentes, 'desvio(s) de consumo sem justificativa', 'alerta')
    + chip(r.medidores_sem_leitura, 'sem leitura há 35 dias', 'aviso');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="utilidades"]'); if (!nav) return;
  nav.querySelector('.cu-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont cu-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Desvio de consumo sem justificativa e medidor sem leitura"></span>`);
}

// ------------------------------------------------------------------ utilidades (ADR-506 a ADR-508)
async function desenharUtilidades() {
  const { medidores } = await G.api('GET', '/utilities/meters');
  const sel = $('#cuMedSel'); const atual = sel.value;
  sel.innerHTML = medidores.map((m) => `<option value="${m.id}">${TIPO[m.tipo]} · ${esc(m.codigo)} · ${esc(m.local)}</option>`).join('') || '<option value="">Cadastre o medidor</option>';
  if (atual) sel.value = atual;
  $('#cuMedidores').innerHTML = medidores.length ? `<div class="ag-elvs">${medidores.map((m) => `<div class="ag-elv ${m.desvios.length || m.meta_estourada ? 'parado' : 'operando'}">
      <header><b>${TIPO[m.tipo]} · ${esc(m.codigo)}</b> <small class="muted">${esc(m.local)}</small></header>
      <p class="small">Última leitura: ${m.ultima_leitura ? `${dataBR(m.ultima_leitura)} · ${num(m.ultimo_valor, 3)} ${m.unidade}` : '—'}${m.dias_sem_leitura > 35 ? ' <span class="rt-falha">atrasada</span>' : ''}</p>
      <p class="small">Por dia: <b>${num(m.por_dia, 2)}</b> ${m.unidade} · média de 90 dias: ${num(m.media_diaria, 2)}</p>
      <p class="small">No mês: <b>${num(m.consumo_mes, 1)}</b> ${m.unidade}${m.meta_mensal ? ` de ${num(m.meta_mensal, 1)} (meta)${m.meta_estourada ? ' <span class="rt-falha">acima da meta</span>' : ''}` : ''}</p>
      ${m.desvios.map((d) => `<p class="small ag-ocorr pessoa_presa"><b>Desvio</b> em ${dataBR(d.data)}: ${num(d.por_dia, 2)} por dia contra ${num(d.media, 2)} (${Math.round((d.por_dia / d.media - 1) * 100)}% acima)
        ${opera() ? ` <button type="button" class="sm" data-justificar="${d.id}">Justificar</button>` : ''}</p>`).join('')}
      <div class="eq-acoes"><button type="button" class="sm" data-hist-med="${m.id}" data-un="${m.unidade}">Leituras</button>
        ${admin() ? `<button type="button" class="sm" data-meta="${m.id}" data-atual="${m.meta_mensal ?? ''}" data-un="${m.unidade}">Meta</button>` : ''}</div><div class="ag-hist" data-hist-de="${m.id}"></div></div>`).join('')}</div>`
    : '<p class="muted estado-vazio">Nenhum medidor cadastrado.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharUtilidades()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await fn(ev.target); ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); await atualizar(); } catch (e) { erro(e); }
});

/** Carrega a aba "Energia, água e gás" (data-tab="utilidades"). */
export async function carregarUtilidades() {
  if (!G) return;
  const sec = $('#tab-utilidades');
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const hoje = new Date().toLocaleDateString('en-CA');
    $('#cuLeituraForm [name=data]').dataset.padrao = $('#cuLeituraForm [name=data]').value = hoje;
    enviar('#cuLeituraForm', async (f) => {
      if (!$('#cuMedSel').value) throw new Error('Cadastre o medidor');
      const r = await G.api('POST', `/utilities/meters/${$('#cuMedSel').value}/readings`, { data: f.data.value, valor: Number(String(f.valor.value).replace(',', '.')), troca_medidor: f.troca.checked });
      G.toast(r.desvio ? `Consumo ${r.acima_pct}% acima da média: justifique o desvio.` : r.consumo == null ? 'Leitura registrada (base para o próximo consumo).' : `Leitura registrada: ${num(r.por_dia, 2)} por dia.`, r.desvio);
    });
    enviar('#cuMedForm', (f) => G.api('POST', '/utilities/meters', { codigo: f.codigo.value, tipo: f.tipo.value, local: f.local.value,
      meta_mensal: opc(f.meta.value) ? Number(String(f.meta.value).replace(',', '.')) : undefined }).then(() => G.toast('Medidor cadastrado.')));
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.histMed) {
          const box = sec.querySelector(`[data-hist-de="${d.histMed}"]`);
          if (box.innerHTML) { box.innerHTML = ''; return; }
          const { leituras } = await G.api('GET', `/utilities/meters/${d.histMed}/readings`);
          box.innerHTML = `<ul class="sp-lista">${leituras.map((l) => `<li><span class="sp-quando">${dataBR(l.data)}</span> ${num(l.valor, 3)} ${d.un}${l.troca ? ' · <i>troca de medidor</i>' : ''}
            ${l.consumo != null ? ` · ${num(l.consumo, 2)} no intervalo (${num(l.por_dia, 2)}/dia)` : ''}${l.desvio ? ` · <span class="rt-falha">desvio</span>${l.justificativa ? `: ${esc(l.justificativa)}` : ''}` : ''}</li>`).join('') || '<li class="muted">Sem leituras.</li>'}</ul>`;
          return;
        }
        if (d.justificar) {
          const j = prompt('Por que o consumo subiu (vazamento consertado, obra, calor, equipamento novo…)?'); if (!j) return;
          await G.api('POST', `/utilities/readings/${d.justificar}/justify`, { justificativa: j });
        } else if (d.meta) {
          const v = prompt(`Meta mensal em ${d.un} (vazio para tirar a meta):`, d.atual); if (v === null) return;
          await G.api('POST', `/utilities/meters/${d.meta}/target`, { meta_mensal: v.trim() ? Number(v.replace(',', '.')) : null });
        } else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarUtilidades({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('utilidades') && api('GET', '/utilities/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="utilidades"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'medidor', titulo: 'Registrar leitura de energia, água ou gás', icone: 'grafico', rodar: () => ir('#cuLeituraForm [name=valor]') },
  ];
}
