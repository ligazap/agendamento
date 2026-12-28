// Croft — facilidades da equipe (ADR-450 a ADR-459): estacionamento (vagas, autorização de veículo e consulta
// da placa), armários dos vestiários (atribuição e devolução com chave) e crachás funcionais (emissão, bloqueio, 2ª via).
import { noPlano } from './menu.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const $ = (s, r = document) => r.querySelector(s);
const TIPO_VAGA = { equipe: 'Equipe', pcd: 'PCD', idoso: 'Idoso', gestante: 'Gestante', ambulancia: 'Ambulância', carga: 'Carga', diretoria: 'Diretoria' };

let G = null;
const erro = (e) => G.toast(e.message, true);
const papel = () => G.getMe()?.papel;
const admin = () => papel() === 'admin';
const opera = () => ['admin', 'recepcao'].includes(papel());

// ------------------------------------------------------------------ resumo e contador (ADR-459)
async function resumo() {
  const r = await G.api('GET', '/facilities/summary');
  const chip = (n, rot, tom = '') => `<span class="rt-chip${n && tom ? ' ' + tom : ''}"><b>${n}</b> ${rot}</span>`;
  $('#fcResumo').innerHTML = chip(r.veiculos_autorizados, 'veículo(s) autorizado(s)') + chip(r.autorizacoes_vencidas, 'autorização(ões) vencida(s)', 'alerta') + chip(r.autorizacoes_a_vencer, 'a vencer', 'aviso')
    + chip(r.armarios_livres, 'armário(s) livre(s)') + chip(r.armarios_bloqueados, 'armário(s) bloqueado(s)', 'alerta')
    + chip(r.crachas_ativos, 'crachá(s) ativo(s)') + chip(r.crachas_vencidos, 'crachá(s) vencido(s)', 'alerta') + chip(r.crachas_a_vencer, 'a vencer', 'aviso');
  contador(r.atencao);
}
function contador(n) {
  const nav = document.querySelector('#tabs button[data-tab="facilidades"]'); if (!nav) return;
  nav.querySelector('.fc-cont')?.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont fc-cont tom-alerta" data-n="${n > 99 ? '99+' : n}" title="Autorizações e crachás vencidos, armários bloqueados"></span>`);
}

// ------------------------------------------------------------------ portaria: consulta rápida (ADR-452, ADR-458)
async function consultar(valor) {
  const v = valor.trim().toUpperCase(); const box = $('#fcPortariaRes');
  if (!v) { box.innerHTML = ''; return; }
  const cracha = /^CRA-?\d{6}$/.test(v);
  const r = cracha ? await G.api('GET', `/facilities/badges/check/${encodeURIComponent(v.replace(/^CRA-?/, 'CRA-'))}`) : await G.api('GET', `/facilities/parking/plate/${encodeURIComponent(v)}`);
  const ok = cracha ? r.valido : r.autorizado;
  box.innerHTML = `<div class="fc-veredito ${ok ? 'ok' : 'nao'}" role="status"><b>${ok ? '✓ LIBERADO' : '✕ NÃO LIBERADO'}</b>
    <span>${cracha ? `Crachá ${esc(r.codigo)}` : `Placa ${esc(r.placa)}`}${r.pessoa ? ` · ${esc(r.pessoa)} (${esc(r.setor)}${r.funcao ? `, ${esc(r.funcao)}` : ''})` : ''}
    ${r.vaga ? ` · vaga fixa <b>${esc(r.vaga)}</b>` : ''}${r.veiculo ? ` · ${esc(r.veiculo)}` : ''}${r.validade ? ` · válido até ${dataBR(r.validade)}` : ''}</span>${r.motivo ? `<small>${esc(r.motivo)}</small>` : ''}</div>`;
}

// ------------------------------------------------------------------ estacionamento (ADR-450 a ADR-452)
async function desenharEstacionamento() {
  const [{ vagas }, { permissoes }] = await Promise.all([G.api('GET', '/facilities/parking/spots'), G.api('GET', '/facilities/parking/permits')]);
  $('#fcPermForm [name=vaga]').innerHTML = '<option value="">Sem vaga fixa</option>' + vagas.filter((v) => v.ativa && !v.titular && ['equipe', 'diretoria'].includes(v.tipo))
    .map((v) => `<option value="${v.id}">${esc(v.codigo)} (${TIPO_VAGA[v.tipo]})</option>`).join('');
  $('#fcVagas').innerHTML = vagas.length ? vagas.map((v) => `<span class="fc-vaga t-${v.tipo}${v.titular ? ' fixa' : ''}" title="${TIPO_VAGA[v.tipo]}${v.titular ? ` · fixa de ${esc(v.titular)} (${esc(v.placa)})` : ''}">${esc(v.codigo)}<small>${TIPO_VAGA[v.tipo]}</small></span>`).join('')
    : '<p class="muted small">Nenhuma vaga cadastrada.</p>';
  const rot = { vencida: 'vencida', a_vencer: 'a vencer', em_dia: 'em dia' };
  $('#fcPerms').innerHTML = permissoes.length ? `<table><thead><tr><th>Placa</th><th>Pessoa</th><th>Vaga</th><th>Validade</th><th></th></tr></thead><tbody>
    ${permissoes.map((p) => `<tr><td><b class="gd-placa">${esc(p.placa)}</b><br><small class="muted">${esc(p.veiculo ?? '')}</small></td><td>${esc(p.pessoa)}<br><small class="muted">${esc(p.setor)}</small></td>
      <td>${esc(p.vaga ?? '—')}</td><td>${dataBR(p.validade)} <span class="gd-sit ${p.situacao === 'vencida' ? 'vencido' : p.situacao}">${rot[p.situacao]}</span></td>
      <td>${opera() ? `<button type="button" class="sm" data-revogar="${p.id}">Revogar</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted estado-vazio">Nenhum veículo autorizado.</p>';
}

// ------------------------------------------------------------------ armários (ADR-453 a ADR-455)
async function desenharArmarios() {
  const busca = $('#fcArmBusca').value.trim();
  const r = await G.api('GET', `/facilities/lockers?situacao=${$('#fcArmSit').value}${busca.length >= 2 ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#fcArmInfo').textContent = `${r.livres} livre(s) de ${r.total}`;
  $('#fcArmarios').innerHTML = r.armarios.length ? `<div class="fc-arm-grade">${r.armarios.map((a) => `<div class="fc-arm ${a.situacao}"><header><b>${esc(a.codigo)}</b> <small class="muted">${esc(a.local)}</small></header>
      ${a.situacao === 'ocupado' ? `<p class="small">${esc(a.titular)}<br><small class="muted">${esc(a.setor)}</small></p>` : a.situacao === 'bloqueado' ? `<p class="small rt-falha">bloqueado: ${esc(a.motivo)}</p>` : '<p class="small sp-ok">livre</p>'}
      <div class="eq-acoes">${opera() && a.situacao === 'livre' ? `<button type="button" class="sm primary" data-atribuir="${a.id}">Atribuir</button>` : ''}
        ${opera() && a.situacao === 'ocupado' ? `<button type="button" class="sm" data-devolver="${a.id}" data-titular="${esc(a.titular)}">Devolução</button>` : ''}
        ${admin() && a.situacao === 'bloqueado' ? `<button type="button" class="sm" data-desbloquear="${a.id}">Segredo trocado</button>` : ''}
        <button type="button" class="sm" data-hist-arm="${a.id}" data-cod="${esc(a.codigo)}">Histórico</button></div></div>`).join('')}</div>` : '<p class="muted estado-vazio">Nenhum armário.</p>';
}

// ------------------------------------------------------------------ crachás (ADR-456 a ADR-458)
async function desenharCrachas() {
  const busca = $('#fcCraBusca').value.trim();
  const { crachas } = await G.api('GET', `/facilities/badges?situacao=${$('#fcCraSit').value}${busca.length >= 2 ? `&busca=${encodeURIComponent(busca)}` : ''}`);
  $('#fcCrachas').innerHTML = crachas.length ? `<table><thead><tr><th>Crachá</th><th>Pessoa</th><th>Validade</th><th>Situação</th><th></th></tr></thead><tbody>
    ${crachas.map((c) => `<tr><td><button type="button" class="ex-copiar" data-copiar="${esc(c.codigo)}">${esc(c.codigo)}</button>${c.substitui ? `<br><small class="muted">2ª via de ${esc(c.substitui)}</small>` : ''}</td>
      <td>${esc(c.pessoa)}<br><small class="muted">${esc(c.funcao)} · ${esc(c.setor)}</small></td>
      <td>${dataBR(c.validade)}${c.vencido ? ' <span class="gd-sit vencido">vencido</span>' : c.a_vencer ? ' <span class="gd-sit a_vencer">a vencer</span>' : ''}</td>
      <td>${c.situacao === 'ativo' ? '<span class="sp-ok">ativo</span>' : `${c.situacao}<br><small class="muted">${esc(c.motivo)}</small>`}</td>
      <td>${opera() && c.situacao === 'ativo' ? `<div class="eq-acoes"><button type="button" class="sm" data-perda="${c.id}">Perda / roubo</button><button type="button" class="sm" data-devolver-cra="${c.id}">Devolução</button></div>` : ''}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted estado-vazio">Nenhum crachá.</p>';
}

const atualizar = () => Promise.all([resumo(), desenharEstacionamento(), desenharArmarios(), desenharCrachas()]).catch(erro);
const enviar = (sel, fn) => $(sel).addEventListener('submit', async (ev) => { ev.preventDefault(); try { await fn(ev.target); ev.target.reset(); ev.target.querySelectorAll('[data-padrao]').forEach((x) => { x.value = x.dataset.padrao; }); await atualizar(); } catch (e) { erro(e); } });
const opc = (v) => (String(v).trim() ? String(v).trim() : undefined);

/** Carrega a aba "Estacionamento, armários e crachás" (data-tab="facilidades"). */
export async function carregarFacilidades() {
  if (!G) return;
  const sec = $('#tab-facilidades');
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin(); });
  sec.querySelectorAll('[data-so-opera]').forEach((x) => { x.hidden = !opera(); });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const umAno = new Date(Date.now() + 365 * 86400000).toLocaleDateString('en-CA');
    $('#fcPermForm [name=validade]').dataset.padrao = $('#fcPermForm [name=validade]').value = umAno;
    $('#fcCraForm [name=validade]').dataset.padrao = $('#fcCraForm [name=validade]').value = new Date(Date.now() + 2 * 365 * 86400000).toLocaleDateString('en-CA');
    $('#fcPortaria').addEventListener('submit', (ev) => { ev.preventDefault(); consultar(ev.target.valor.value).then(() => ev.target.valor.select()).catch(erro); });
    enviar('#fcVagaForm', (f) => G.api('POST', '/facilities/parking/spots', { codigo: f.codigo.value, tipo: f.tipo.value }));
    enviar('#fcPermForm', (f) => G.api('POST', '/facilities/parking/permits', { placa: f.placa.value, pessoa: f.pessoa.value, setor: f.setor.value, veiculo: opc(f.veiculo.value),
      vaga_id: opc(f.vaga.value), validade: f.validade.value }).then((r) => G.toast(`Placa ${r.placa} autorizada.`)));
    enviar('#fcArmForm', (f) => G.api('POST', '/facilities/lockers', { codigo: f.codigo.value, local: f.local.value }));
    enviar('#fcCraForm', (f) => G.api('POST', '/facilities/badges', { pessoa: f.pessoa.value, setor: f.setor.value, funcao: f.funcao.value, validade: f.validade.value })
      .then((r) => G.toast(`Crachá ${r.codigo} emitido.`)));
    $('#fcArmSit').onchange = () => desenharArmarios().catch(erro); $('#fcCraSit').onchange = () => desenharCrachas().catch(erro);
    let t = null; $('#fcArmBusca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => desenharArmarios().catch(erro), 300); });
    let t2 = null; $('#fcCraBusca').addEventListener('input', () => { clearTimeout(t2); t2 = setTimeout(() => desenharCrachas().catch(erro), 300); });
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.type === 'submit' || b.closest('form')) return;
      const d = b.dataset;
      try {
        if (d.revogar) { const m = prompt('Motivo da revogação:'); if (!m) return; await G.api('POST', `/facilities/parking/permits/${d.revogar}/revoke`, { motivo: m }); }
        else if (d.atribuir) { const p = prompt('Nome de quem vai usar o armário:'); if (!p) return; const s = prompt('Setor:'); if (!s) return; await G.api('POST', `/facilities/lockers/${d.atribuir}/assign`, { pessoa: p, setor: s }); }
        else if (d.devolver) {
          const chave = confirm(`Devolução do armário de ${d.titular}.\n\nA chave foi devolvida?\nOK = sim · Cancelar = não (o armário fica bloqueado até trocar o segredo)`);
          const r = await G.api('POST', `/facilities/lockers/${d.devolver}/return`, { chave_devolvida: chave }); G.toast(r.bloqueado ? 'Devolvido sem chave: armário bloqueado.' : 'Armário devolvido.');
        } else if (d.desbloquear) { const o = prompt('O que foi feito (ex.: segredo trocado pela manutenção)?'); if (!o) return; await G.api('POST', `/facilities/lockers/${d.desbloquear}/unblock`, { obs: o }); }
        else if (d.histArm) {
          const { historico } = await G.api('GET', `/facilities/lockers/${d.histArm}/history`);
          alert(`Armário ${d.cod}\n\n` + (historico.length ? historico.map((h) => `${h.pessoa} (${h.setor}): ${dataBR(h.de)} a ${h.ate ? dataBR(h.ate) : 'hoje'}${h.ate ? (h.chave_devolvida ? ' · chave ok' : ' · SEM chave') : ''}`).join('\n') : 'Sem histórico.')); return;
        } else if (d.perda) {
          const m = prompt('Motivo: perda, roubo ou dano?', 'perda'); if (!m || !['perda', 'roubo', 'dano'].includes(m.trim().toLowerCase())) { if (m) G.toast('Use perda, roubo ou dano.', true); return; }
          const r = await G.api('POST', `/facilities/badges/${d.perda}/status`, { situacao: 'bloqueado', motivo: m.trim().toLowerCase(), segunda_via: confirm('Crachá bloqueado. Emitir a 2ª via agora?') });
          G.toast(r.segunda_via ? `Bloqueado. 2ª via: ${r.segunda_via.codigo}.` : 'Crachá bloqueado.');
        } else if (d.devolverCra) { if (!confirm('Registrar a devolução do crachá (desligamento)?')) return; await G.api('POST', `/facilities/badges/${d.devolverCra}/status`, { situacao: 'devolvido', motivo: 'desligamento' }); }
        else return;
        await atualizar();
      } catch (e) { erro(e); }
    });
  }
  await atualizar();
}

export function iniciarFacilidades({ api, toast, getMe }) {
  G = { api, toast, getMe };
  const verificar = () => noPlano('facilidades') && api('GET', '/facilities/summary').then((r) => contador(r.atencao)).catch(() => { /* */ });
  verificar(); setInterval(verificar, 900_000);
  const ir = (foco) => { document.querySelector('#tabs button[data-tab="facilidades"]')?.click(); if (foco) setTimeout(() => $(foco)?.focus(), 400); };
  return [
    { id: 'placa', titulo: 'Consultar placa ou crachá (portaria)', sub: 'Estacionamento e acesso da equipe', icone: 'chave', rodar: () => ir('#fcPortaria [name=valor]') },
    { id: 'armario', titulo: 'Armários dos vestiários', icone: 'chave', rodar: () => ir('#fcArmBusca') },
    { id: 'cracha', titulo: 'Emitir ou bloquear crachá', icone: 'pessoa', rodar: () => ir('#fcCraBusca') },
  ];
}
