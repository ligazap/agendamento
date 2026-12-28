// Croft — cessação do tabagismo (ADR-509 a ADR-512).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const $ = (s, r = document) => r.querySelector(s);
const FASE = { pre_contemplacao: 'pré-contemplação', contemplacao: 'contemplação', preparacao: 'preparação', acao: 'ação', manutencao: 'manutenção' };
const TRAT = { aconselhamento: 'aconselhamento', grupo: 'grupo', adesivo: 'adesivo', goma: 'goma', pastilha: 'pastilha', bupropiona: 'bupropiona', vareniclina: 'vareniclina' };
const GRAU = { muito_baixa: 'muito baixa', baixa: 'baixa', media: 'média', elevada: 'elevada', muito_elevada: 'muito elevada' };
const MEDICAMENTOS = ['adesivo', 'goma', 'pastilha', 'bupropiona', 'vareniclina'];

let G = null;
let paciente = null;
const erro = (e) => G.toast(e.message, true);

// ------------------------------------------------------------------ resumo e contador (ADR-512)
async function resumo() {
  const r = await G.api('GET', '/smoking-cessation/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#tqResumo').innerHTML = chip(r.em_tratamento, 'em tratamento') + chip(r.abstinentes, 'sem fumar há 4 semanas ou mais') + chip(r.sem_retorno, 'sem acompanhamento há 14 dias', 'aviso');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="tabagismo"]'); if (!nav) return;
  nav.querySelector('.tq-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont tq-cont tom-aviso" data-n="${n > 99 ? '99+' : n}" title="Pacientes sem acompanhamento há 14 dias"></span>`);
}

async function buscarPaciente(termo) {
  const box = $('#tqLista');
  if (termo.trim().length < 2) { box.innerHTML = ''; return; }
  const { pacientes } = await G.api('GET', `/patients?busca=${encodeURIComponent(termo.trim())}`);
  box.innerHTML = pacientes.slice(0, 6).map((p) => `<button type="button" class="sm" data-pac="${p.id}" data-nome="${esc(p.nome)}" data-pront="${esc(p.prontuario)}">${esc(p.nome)} · ${esc(p.prontuario)}</button>`).join('')
    || '<small class="muted">Nenhum paciente.</small>';
}
function escolher(p) {
  paciente = p;
  $('#tqEscolhido').innerHTML = p ? `Paciente: <b>${esc(p.nome)}</b> · prontuário ${esc(p.prontuario)} <button type="button" class="link small" data-pac-limpar>trocar</button>` : '';
  $('#tqBusca').hidden = !!p; $('#tqLista').innerHTML = '';
  if (!p) $('#tqBusca').value = '';
}
function prescritor() {
  const f = $('#tqForm');
  const med = [...f.querySelectorAll('[name=trat]:checked')].some((x) => MEDICAMENTOS.includes(x.value));
  f.prescritor.hidden = !med; f.prescritor.required = med;
}

// ------------------------------------------------------------------ acompanhamentos (ADR-509 a ADR-511)
async function desenhar() {
  const { ativos, indicadores: i } = await G.api('GET', '/smoking-cessation');
  $('#tqInd').textContent = `12 meses: ${i.iniciados_12m} iniciado(s)${i.taxa_abstinencia != null ? ` · ${i.taxa_abstinencia}% sem fumar após 4 semanas (${i.sem_fumar} de ${i.elegiveis})` : ''}${i.abandonos ? ` · ${i.abandonos} abandono(s)` : ''}`;
  $('#tqAtivos').innerHTML = ativos.length ? `<table><thead><tr><th>Paciente</th><th>Avaliação</th><th>Tratamento</th><th>Último retorno</th><th></th></tr></thead><tbody>
    ${ativos.map((a) => `<tr class="${a.sem_retorno ? 'ag-demorado' : ''}"><td><b>${esc(a.paciente)}</b><br><small class="muted">${esc(a.prontuario)} · ${esc(a.codigo)}</small>
        <br>${a.situacao === 'abstinente' ? `<span class="sp-ok">sem fumar desde ${dataBR(a.abstinente_desde)}</span>` : '<span class="badge">em tratamento</span>'}${a.recaidas ? ` <small class="rt-falha">${a.recaidas} recaída(s)</small>` : ''}</td>
      <td><small>${a.cigarros_dia} cigarro(s)/dia · Fagerström ${a.fagerstrom}<br>fase: ${FASE[a.fase]}${a.data_parada ? `<br>parada: ${dataBR(a.data_parada)}` : ''}</small></td>
      <td><small>${a.tratamento.map((t) => TRAT[t]).join(', ')}${a.prescritor ? `<br>prescrito por ${esc(a.prescritor)}` : ''}</small></td>
      <td><small>${a.ultimo ? `${dataBR(a.ultimo)} · ${a.ultimo_fumou ? 'fumou' : 'não fumou'}${a.ultimo_co != null ? ` · CO ${a.ultimo_co} ppm` : ''}${a.ultimo_discordante ? ' <span class="rt-falha">CO discordante</span>' : ''}` : 'nenhum'}
        ${a.sem_retorno ? '<br><span class="rt-falha">sem retorno há 14 dias</span>' : ''}</small></td>
      <td class="eq-acoes"><button type="button" class="sm primary" data-retorno="${a.id}" data-nome="${esc(a.paciente)}">Retorno</button>
        <button type="button" class="sm" data-hist="${a.id}">Histórico</button><button type="button" class="sm" data-encerrar="${a.id}" data-sit="${a.situacao}">Encerrar</button></td></tr>
      <tr class="tq-hist-linha" hidden data-hist-de="${a.id}"><td colspan="5"></td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum paciente em acompanhamento.</p>';
}

const atualizar = () => Promise.all([resumo(), desenhar()]).catch(erro);

/** Carrega a aba "Cessação do tabagismo" (data-tab="tabagismo"). */
export async function carregarTabagismo() {
  if (!G) return;
  const sec = $('#tab-tabagismo');
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    let t;
    $('#tqBusca').addEventListener('input', (ev) => { clearTimeout(t); t = setTimeout(() => buscarPaciente(ev.target.value).catch(erro), 300); });
    $('#tqForm').addEventListener('change', (ev) => { if (ev.target.name === 'trat') prescritor(); });
    $('#tqForm').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try {
        if (!paciente) throw new Error('Escolha o paciente');
        const tratamento = [...f.querySelectorAll('[name=trat]:checked')].map((x) => x.value);
        if (!tratamento.length) throw new Error('Marque ao menos um tratamento');
        const r = await G.api('POST', '/smoking-cessation', { paciente_id: paciente.id, cigarros_dia: Number(f.cigarros.value), anos_fumando: Number(f.anos.value),
          fagerstrom: { primeiro_cigarro: f.primeiro.value, dificil_proibido: f.proibido.checked, odeia_largar_primeiro: f.largar.checked, mais_pela_manha: f.manha.checked, fuma_doente: f.doente.checked },
          fase: f.fase.value, data_parada: f.parada.value || undefined, tratamento, prescritor: f.prescritor.required ? f.prescritor.value : undefined });
        G.toast(`${r.codigo}: Fagerström ${r.fagerstrom} (dependência ${GRAU[r.dependencia]}), ${r.macos_ano} maços-ano.`);
        f.reset(); prescritor(); escolher(null); await atualizar();
      } catch (e) { erro(e); }
    });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit') return;
      const d = b.dataset;
      try {
        if (d.pac) { escolher({ id: d.pac, nome: d.nome, prontuario: d.pront }); return; }
        if (d.pacLimpar !== undefined) { escolher(null); $('#tqBusca').focus(); return; }
        if (d.hist) {
          const linha = sec.querySelector(`[data-hist-de="${d.hist}"]`);
          if (!linha.hidden) { linha.hidden = true; return; }
          const { acompanhamentos } = await G.api('GET', `/smoking-cessation/${d.hist}/followups`);
          linha.firstElementChild.innerHTML = `<ul class="sp-lista">${acompanhamentos.map((a) => `<li><span class="sp-quando">${dataBR(a.data)}</span> ${a.fumou ? `fumou · ${a.cigarros_dia}/dia` : 'não fumou'}
            ${a.co_ppm != null ? ` · CO ${a.co_ppm} ppm` : ''}${a.discordante ? ' <span class="rt-falha">discordante</span>' : ''}${a.obs ? ` · ${esc(a.obs)}` : ''} <small class="muted">${esc(a.por)}</small></li>`).join('') || '<li class="muted">Sem retornos.</li>'}</ul>`;
          linha.hidden = false; return;
        }
        if (d.retorno) {
          const fumou = confirm(`${d.nome}: fumou nos últimos 7 dias? (OK = sim, Cancelar = não)`);
          let cig;
          if (fumou) { const c = prompt('Quantos cigarros por dia?', '5'); if (!c) return; cig = Number(c); }
          const co = prompt('Monóxido de carbono expirado em ppm (vazio se não mediu):', ''); if (co === null) return;
          const obs = prompt('Observação (opcional):', '') ?? '';
          const r = await G.api('POST', `/smoking-cessation/${d.retorno}/followups`, { data: new Date().toLocaleDateString('en-CA'), fumou_7d: fumou, cigarros_dia: cig,
            co_ppm: co.trim() ? Number(co) : undefined, obs: obs.trim() || undefined });
          G.toast(r.recaida ? 'Recaída registrada: o acompanhamento volta ao tratamento.' : r.co_discordante ? 'CO acima de 6 ppm com "não fumou": não conta como abstinência.'
            : r.situacao === 'abstinente' ? `Sem fumar há ${r.dias_sem_fumar} dias: abstinência confirmada.` : 'Retorno registrado.', r.recaida || r.co_discordante);
        } else if (d.encerrar) {
          const op = d.sit === 'abstinente' ? ['sem_fumar', 'abandono', 'transferido', 'obito'] : ['abandono', 'transferido', 'obito'];
          const rot = { sem_fumar: 'Sem fumar', abandono: 'Abandono', transferido: 'Transferido', obito: 'Óbito' };
          const e = prompt(`Desfecho:\n${op.map((k, i) => `${i + 1} ${rot[k]}`).join('\n')}`, '1'); if (!e) return;
          const desfecho = op[Number(e.trim()) - 1]; if (!desfecho) return;
          const obs = desfecho === 'sem_fumar' ? undefined : prompt('Motivo:'); if (desfecho !== 'sem_fumar' && !obs) return;
          await G.api('POST', `/smoking-cessation/${d.encerrar}/close`, { desfecho, obs });
        } else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarTabagismo({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('tabagismo') && api('GET', '/smoking-cessation/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  return [{ id: 'tabagismo', titulo: 'Cessação do tabagismo: avaliar ou registrar retorno', icone: 'pulso',
    rodar: () => { document.querySelector('#tabs button[data-tab="tabagismo"]')?.click(); setTimeout(() => $('#tqBusca')?.focus(), 400); } }];
}
