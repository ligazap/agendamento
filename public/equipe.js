// Croft — comunicação interna da equipe (ADR-390 a ADR-399): mural de comunicados com ciência, passagem de
// plantão com pendências, ramais internos, busca de ramais na busca geral, atalhos Alt+1…9 para as favoritas,
// ajuda da tela (F1), aviso de comunicados não lidos e faixa de comunicado urgente.
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const $ = (s, r = document) => r.querySelector(s);
const PRIO = { urgente: 'Urgente', importante: 'Importante', info: 'Informativo' };
const SETOR = { recepcao: 'Recepção', farmacia: 'Farmácia', faturamento: 'Faturamento' };
const TURNO = { manha: 'manhã', tarde: 'tarde', noite: 'noite' };
export const turnoAtual = (h = new Date().getHours()) => (h >= 7 && h < 13 ? 'manha' : h >= 13 && h < 19 ? 'tarde' : 'noite');

let ctxG = null;   // { api, toast, getMe }
const erro = (e) => ctxG.toast(e.message, true);

// ------------------------------------------------------------------ mural (ADR-390, ADR-391)
async function desenharMural() {
  const { api, getMe } = ctxG; const admin = getMe()?.papel === 'admin';
  const { comunicados, nao_lidos } = await api('GET', '/mural');
  atualizarAvisos(comunicados, nao_lidos);
  $('#eqMural').innerHTML = comunicados.length ? comunicados.map((c) => `<article class="eq-com prio-${c.prioridade}${c.lido ? ' lido' : ''}">
      <header><span class="eq-prio">${PRIO[c.prioridade]}</span><b>${esc(c.titulo)}</b>
        <small class="muted">${esc(c.por)} · até ${quando(c.ate)}${c.papeis.length ? ` · para ${c.papeis.map(esc).join(', ')}` : ''}</small></header>
      <p>${esc(c.texto).replace(/\n/g, '<br>')}</p>
      <div class="eq-acoes">${c.lido ? `<span class="sp-ok">✓ ciente</span>` : `<button type="button" class="sm primary" data-ciente="${c.id}">Estou ciente</button>`}
        ${admin ? `<button type="button" class="sm" data-leram="${c.id}">Quem leu (${c.leituras})</button><button type="button" class="sm" data-retirar="${c.id}">Retirar</button>` : ''}</div>
    </article>`).join('') : '<p class="muted estado-vazio">Nenhum comunicado vigente.</p>';
}

async function quemLeu(id) {
  const r = await ctxG.api('GET', `/mural/${id}/reads`);
  const d = $('#eqLeram') ?? Object.assign(document.createElement('dialog'), { id: 'eqLeram', className: 'sp-janela' });
  if (!d.isConnected) document.body.append(d);
  d.innerHTML = `<h3>${icone('pessoa')}Quem leu: ${esc(r.titulo)}</h3><div class="sp-corpo">${r.leituras.length
    ? `<ul class="sp-lista sp-linha">${r.leituras.map((l) => `<li><span class="sp-quando">${quando(l.em)}</span>${esc(l.nome)} <small class="muted">(${esc(l.papel)})</small></li>`).join('')}</ul>`
    : '<p class="muted">Ninguém deu ciência ainda.</p>'}</div><div class="actions"><button type="button" class="primary" data-fechar>Fechar</button></div>`;
  d.querySelector('[data-fechar]').onclick = () => d.close(); d.showModal();
}

// ------------------------------------------------------------------ passagem de plantão (ADR-392, ADR-393)
async function desenharPlantao() {
  const { api } = ctxG;
  const setor = $('#eqSetorVer').value;
  const { passagens } = await api('GET', `/handoffs${setor ? `?setor=${setor}` : ''}`);
  $('#eqPassagens').innerHTML = passagens.length ? passagens.map((p) => `<article class="eq-pass${p.ciencia ? ' assumida' : ''}">
      <header><b>${SETOR[p.setor]} · plantão da ${TURNO[p.turno]}</b><small class="muted">${esc(p.por)} · ${quando(p.em)}</small></header>
      <p>${esc(p.resumo).replace(/\n/g, '<br>')}</p>
      ${p.pendencias.length ? `<ul class="eq-pend">${p.pendencias.map((x, i) => `<li><label><input type="checkbox" data-pend="${p.id}" data-i="${i}"${x.feito ? ' checked' : ''}>
        <span${x.feito ? ' class="feito"' : ''}>${esc(x.texto)}</span>${x.feito && x.por ? ` <small class="muted">(${esc(x.por)})</small>` : ''}</label></li>`).join('')}</ul>` : ''}
      <div class="eq-acoes">${p.ciencia ? `<span class="sp-ok">✓ assumido por ${esc(p.ciencia.por)} às ${quando(p.ciencia.em)}${p.ciencia.nota ? ` — ${esc(p.ciencia.nota)}` : ''}</span>`
        : p.minha ? '<span class="muted small">Aguardando quem assume</span>' : `<button type="button" class="sm primary" data-assumir="${p.id}">Assumir o plantão</button>`}</div>
    </article>`).join('') : '<p class="muted estado-vazio">Nenhuma passagem de plantão nos últimos 7 dias.</p>';
}

// ------------------------------------------------------------------ ramais (ADR-394)
async function desenharRamais() {
  const { api, getMe } = ctxG; const admin = getMe()?.papel === 'admin';
  const busca = $('#eqRamBusca').value.trim();
  const { ramais } = await api('GET', `/phone-directory?${new URLSearchParams({ ...(busca ? { busca } : {}), ...(admin ? { inativos: 'sim' } : {}) })}`);
  $('#eqRamais').innerHTML = ramais.length ? `<table><thead><tr><th>Setor</th><th>Nome</th><th>Ramal</th><th>Observação</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>
    ${ramais.map((r) => `<tr${r.ativo ? '' : ' class="muted"'}><td>${esc(r.setor)}</td><td>${esc(r.nome)}</td>
      <td><button type="button" class="ex-copiar" data-copiar="${esc(r.ramal)}" title="Copiar o ramal"><b>${esc(r.ramal)}</b></button></td><td>${esc(r.obs ?? '')}</td>
      ${admin ? `<td><button type="button" class="sm" data-ram-ativo="${r.id}" data-v="${r.ativo ? 'nao' : 'sim'}">${r.ativo ? 'Desativar' : 'Reativar'}</button></td>` : ''}</tr>`).join('')}</tbody></table>`
    : '<p class="muted estado-vazio">Nenhum ramal encontrado.</p>';
}

/** Carrega a aba "Mural e plantão" (data-tab="equipe"). */
export async function carregarEquipe() {
  if (!ctxG) return;
  const sec = $('#tab-equipe');
  const papel = ctxG.getMe()?.papel; const admin = papel === 'admin';
  sec.querySelectorAll('[data-so-admin]').forEach((x) => { x.hidden = !admin; });
  if (!sec.dataset.pronto) {
    sec.dataset.pronto = '1';
    const setorPadrao = SETOR[papel] ? papel : 'recepcao';
    $('#eqSetor').value = setorPadrao; $('#eqSetorVer').value = admin ? '' : setorPadrao;
    $('#eqSetor').disabled = !admin; $('#eqSetorVer').disabled = !admin;
    $('#eqTurno').value = turnoAtual();
    $('#eqComForm').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try {
        await ctxG.api('POST', '/mural', { titulo: f.titulo.value, texto: f.texto.value, prioridade: f.prioridade.value, dias: Number(f.dias.value),
          papeis: [...f.querySelectorAll('[name=papel]:checked')].map((x) => x.value) });
        f.reset(); ctxG.toast('Comunicado publicado no mural.'); desenharMural();
      } catch (e) { erro(e); }
    });
    $('#eqPassForm').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try {
        await ctxG.api('POST', '/handoffs', { setor: $('#eqSetor').value, turno: f.turno.value, resumo: f.resumo.value,
          pendencias: f.pendencias.value.split('\n').map((x) => x.trim()).filter(Boolean) });
        f.resumo.value = ''; f.pendencias.value = ''; ctxG.toast('Passagem de plantão registrada.'); desenharPlantao();
      } catch (e) { erro(e); }
    });
    $('#eqRamForm').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try {
        await ctxG.api('POST', '/phone-directory', { setor: f.setor.value, nome: f.nome.value, ramal: f.ramal.value, ...(f.obs.value.trim() ? { obs: f.obs.value } : {}) });
        f.reset(); ctxG.toast('Ramal cadastrado.'); desenharRamais();
      } catch (e) { erro(e); }
    });
    let t = null;
    $('#eqRamBusca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => desenharRamais().catch(erro), 250); });
    $('#eqSetorVer').addEventListener('change', () => desenharPlantao().catch(erro));
    sec.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.ciente) { await ctxG.api('POST', `/mural/${b.dataset.ciente}/read`, {}); await desenharMural(); }
        else if (b.dataset.leram) await quemLeu(b.dataset.leram);
        else if (b.dataset.retirar) { if (!confirm('Retirar este comunicado do mural?')) return; await ctxG.api('POST', `/mural/${b.dataset.retirar}/deactivate`, {}); await desenharMural(); }
        else if (b.dataset.assumir) {
          const nota = prompt('Assumir o plantão. Observação (opcional):'); if (nota === null) return;
          await ctxG.api('POST', `/handoffs/${b.dataset.assumir}/ack`, nota.trim() ? { nota } : {}); ctxG.toast('Plantão assumido.'); await desenharPlantao();
        } else if (b.dataset.ramAtivo) { await ctxG.api('PATCH', `/phone-directory/${b.dataset.ramAtivo}`, { ativo: b.dataset.v === 'sim' }); await desenharRamais(); }
      } catch (e) { erro(e); }
    });
    sec.addEventListener('change', async (ev) => {
      const c = ev.target.closest('[data-pend]'); if (!c) return;
      try { await ctxG.api('POST', `/handoffs/${c.dataset.pend}/pending/${c.dataset.i}`, { feito: c.checked }); await desenharPlantao(); }
      catch (e) { c.checked = !c.checked; erro(e); }
    });
  }
  await Promise.all([desenharMural(), desenharPlantao(), desenharRamais()]).catch(erro);
}

// ------------------------------------------------------------------ ADR-398 e ADR-399: não lidos e faixa urgente
function atualizarAvisos(comunicados, naoLidos) {
  const nav = document.querySelector('#tabs button[data-tab="equipe"]');
  if (nav) { nav.querySelector('.eq-cont')?.remove(); if (naoLidos) nav.insertAdjacentHTML('beforeend', `<span class="nav-cont eq-cont tom-alerta" data-n="${naoLidos > 99 ? '99+' : naoLidos}" title="Comunicados não lidos"></span>`); }
  const urg = comunicados.find((c) => c.prioridade === 'urgente' && !c.lido);
  let faixa = document.getElementById('eqUrgente');
  if (!urg) { faixa?.remove(); return; }
  if (!faixa) { faixa = document.createElement('div'); faixa.id = 'eqUrgente'; faixa.className = 'eq-urgente'; faixa.setAttribute('role', 'alert'); document.querySelector('main')?.prepend(faixa); }
  faixa.innerHTML = `${icone('alerta')}<span><b>Comunicado urgente:</b> ${esc(urg.titulo)}</span><button type="button" class="sm" data-ver>Ver no mural</button>`;
  faixa.querySelector('[data-ver]').onclick = () => document.querySelector('#tabs button[data-tab="equipe"]')?.click();
}
async function verificarMural() {
  try { const { comunicados, nao_lidos } = await ctxG.api('GET', '/mural'); atualizarAvisos(comunicados, nao_lidos); } catch { /* sem rede ou sem permissão */ }
}

// ------------------------------------------------------------------ ADR-395: ramais na busca geral
export async function buscarRamais(termo) {
  if (!ctxG || termo.length < 2) return [];
  const { ramais } = await ctxG.api('GET', `/phone-directory?busca=${encodeURIComponent(termo)}`);
  return ramais.slice(0, 4).map((r) => ({ tipo: 'Ramal', titulo: `${r.ramal} · ${r.nome}`, sub: `${r.setor}${r.obs ? ' · ' + r.obs : ''} (Enter copia)`, ico: 'conversa',
    rodar: () => navigator.clipboard?.writeText(r.ramal).then(() => ctxG.toast(`Ramal ${r.ramal} copiado.`), () => ctxG.toast(`Ramal: ${r.ramal}`)) }));
}

// ------------------------------------------------------------------ ADR-396: Alt+1…9 abre as favoritas
function atalhosFavoritas() {
  document.addEventListener('keydown', (ev) => {
    if (!ev.altKey || ev.ctrlKey || ev.metaKey || !/^Digit[1-9]$/.test(ev.code)) return;
    // a caixa de favoritas saiu do menu (ADR-501): lê a lista gravada e abre pelo menu, que respeita perfil e licença
    let favs = []; try { favs = JSON.parse(localStorage.getItem('lsFavoritas') ?? '[]'); } catch { /* lista corrompida */ }
    const tab = (Array.isArray(favs) ? favs : []).filter((t) => { const b = document.querySelector(`#tabs .nav-reais button[data-tab="${CSS.escape(String(t))}"]`); return b && !b.hidden; })[Number(ev.code.slice(5)) - 1];
    if (tab) { ev.preventDefault(); document.querySelector(`#tabs .nav-reais button[data-tab="${CSS.escape(tab)}"]`).click(); }
  });
}

// ------------------------------------------------------------------ ADR-397: ajuda da tela (F1)
export function ajudaDaTela() {
  const sec = document.querySelector('main > .tab:not([hidden])');
  const nome = document.querySelector(`#tabs button[data-tab="${sec?.id?.replace(/^tab-/, '')}"]`)?.textContent.trim() ?? 'Tela';
  const explicacao = sec?.querySelector(':scope > p.muted.small, :scope > .tela-cab p, p.muted.small')?.textContent.trim();
  const d = $('#eqAjuda') ?? Object.assign(document.createElement('dialog'), { id: 'eqAjuda', className: 'sp-janela' });
  if (!d.isConnected) document.body.append(d);
  const campos = sec ? [...sec.querySelectorAll('label')].map((l) => l.textContent.trim().split('\n')[0].trim()).filter((t) => t && t.length < 60).slice(0, 12) : [];
  d.innerHTML = `<h3>${icone('documento')}Ajuda: ${esc(nome)}</h3><div class="sp-corpo">
      <p>${esc(explicacao || 'Esta tela não tem uma explicação cadastrada.')}</p>
      ${campos.length ? `<p class="muted small">Campos desta tela: ${campos.map(esc).join(' · ')}.</p>` : ''}
      <p class="muted small">Atalhos: Ctrl+K busca geral · Alt+1…9 abre as telas favoritas · Alt+M modo foco · ? lista de atalhos.
        Problema? Use "Relatar um problema" em Ajuda e suporte, no menu do usuário.</p></div>
    <div class="actions"><button type="button" class="primary" data-fechar>Fechar</button></div>`;
  d.querySelector('[data-fechar]').onclick = () => d.close(); d.showModal();
}

export function iniciarEquipe({ api, toast, getMe }) {
  ctxG = { api, toast, getMe };
  atalhosFavoritas();
  document.addEventListener('keydown', (ev) => { if (ev.key === 'F1') { ev.preventDefault(); ajudaDaTela(); } });
  verificarMural(); setInterval(verificarMural, 120_000);
  return [
    { id: 'mural', titulo: 'Mural da equipe', sub: 'Comunicados e ciência', icone: 'conversa', rodar: () => document.querySelector('#tabs button[data-tab="equipe"]')?.click() },
    { id: 'ajuda', titulo: 'Ajuda desta tela', sub: 'F1', icone: 'documento', rodar: ajudaDaTela },
  ];
}
