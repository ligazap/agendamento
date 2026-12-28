// Croft — leva 5 de melhorias (ADR-380 a ADR-389): mapa de calor da agenda, status do sistema, acessibilidade
// (pular para o conteúdo e avisos lidos pelo leitor de tela), relógio do plantão, copiar com um clique,
// aviso de alterações não salvas, voltar ao topo, tela cheia e tela inicial preferida.
// O destaque do próximo atendimento fica em app.js (agenda).
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* */ } } };
const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

function janela(id, titulo, ico) {
  let d = document.getElementById(id);
  if (!d) { d = document.createElement('dialog'); d.id = id; d.className = 'sp-janela ex-janela'; document.body.append(d); }
  d.innerHTML = `<h3>${icone(ico)}${esc(titulo)}</h3><div class="sp-corpo"><p class="muted estado-carregando" role="status">Carregando…</p></div>
    <div class="actions"><button type="button" class="primary" data-fechar>Fechar</button></div>`;
  d.querySelector('[data-fechar]').addEventListener('click', () => d.close());
  if (!d.open) d.showModal();
  return d.querySelector('.sp-corpo');
}

// ------------------------------------------------------------------ ADR-380: mapa de calor (dia da semana × hora)
export async function mapaCalor(api, dias = 90) {
  const corpo = janela('exCalor', 'Horários de pico da agenda', 'grafico');
  const desenhar = async (n) => {
    try {
      const r = await api('GET', `/agenda/mapa-calor?dias=${n}`);
      const horas = [Math.min(7, ...r.celulas.map((c) => c.hora)), Math.max(19, ...r.celulas.map((c) => c.hora))];   // ao menos o horário comercial
      const max = Math.max(1, ...r.celulas.map((c) => c.total));
      const cel = (d, h) => r.celulas.find((c) => c.dia === d && c.hora === h);
      let html = `<p class="muted small">Atendimentos (sem os cancelados) por dia da semana e hora, nos últimos
        <select id="exCalorDias">${[30, 90, 180, 365].map((v) => `<option value="${v}"${v === n ? ' selected' : ''}>${v}</option>`).join('')}</select> dias:
        ${r.total} no total${r.pico ? `; pico ${DIAS[r.pico.dia - 1]} às ${r.pico.hora}h (${r.pico.total})` : ''}.</p>`;
      html += `<div class="ex-calor" style="grid-template-columns: 46px repeat(${horas[1] - horas[0] + 1}, minmax(26px, 1fr))"><span></span>`;
      for (let h = horas[0]; h <= horas[1]; h++) html += `<span class="ex-calor-h">${h}h</span>`;
      for (let d = 1; d <= 7; d++) {
        html += `<span class="ex-calor-d">${DIAS[d - 1]}</span>`;
        for (let h = horas[0]; h <= horas[1]; h++) {
          const c = cel(d, h); const n2 = c ? Math.min(4, Math.ceil((c.total / max) * 4)) : 0;
          html += `<span class="ex-calor-c nivel-${n2}" title="${esc(`${DIAS[d - 1]} ${h}h: ${c?.total ?? 0} atendimento(s), ${c?.faltas ?? 0} falta(s)`)}">${c?.total ?? ''}</span>`;
        }
      }
      corpo.innerHTML = html + '</div><p class="muted small">Passe o mouse sobre a célula para ver as faltas. Use para planejar escalas e encaixes.</p>';
      corpo.querySelector('#exCalorDias').onchange = (e) => desenhar(Number(e.target.value));
    } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
  };
  await desenhar(dias);
}

// ------------------------------------------------------------------ ADR-381: status do sistema (admin)
export async function statusSistema(api) {
  const corpo = janela('exStatus', 'Status do sistema', 'pulso');
  try {
    const s = await api('GET', '/system/status');
    const i = s.integracoes;
    const linha = (rotulo, valor) => `<li><span class="sp-quando">${esc(rotulo)}</span><b>${esc(valor)}</b></li>`;
    corpo.innerHTML = `<p class="ex-situacao ${s.situacao}">${s.situacao === 'ok' ? 'Tudo funcionando normalmente.' : 'Requer atenção:'}</p>
      ${s.alertas.length ? `<ul>${s.alertas.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      <ul class="sp-lista sp-linha">
        ${linha('Versão', s.versao)}${linha('No ar desde', new Date(s.no_ar_desde).toLocaleString('pt-BR'))}${linha('Banco', `${s.banco_ms} ms`)}
        ${linha('Integrações', `${i.enviados_24h} enviado(s) e ${i.falhas_24h} falha(s) em 24 h; ${i.pendentes} pendente(s)`)}
        ${linha('Último envio', i.ultimo_envio ? new Date(i.ultimo_envio).toLocaleString('pt-BR') : '—')}
        ${linha('Relatos abertos', String(s.relatos_abertos))}${linha('Usuários ativos', `${s.usuarios_ativos_30min} nos últimos 30 min`)}
      </ul>`;
  } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ ADR-382: acessibilidade
function acessibilidade() {
  if (!document.getElementById('pularConteudo')) {
    const a = document.createElement('a'); a.id = 'pularConteudo'; a.className = 'ex-pular'; a.href = '#'; a.textContent = 'Pular para o conteúdo';
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      const alvo = document.querySelector('main > .tab:not([hidden])') ?? document.querySelector('main');
      if (alvo) { alvo.setAttribute('tabindex', '-1'); alvo.focus(); }
    });
    document.body.prepend(a);
  }
  const t = document.getElementById('toast');
  if (t) { t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); }
}

// ------------------------------------------------------------------ ADR-383: relógio do plantão
export function turnoDe(h) { return h >= 7 && h < 13 ? 'manhã' : h >= 13 && h < 19 ? 'tarde' : 'noite'; }
function relogio(getTz) {
  const alvo = document.querySelector('.topbar .user-acoes');
  if (!alvo || document.getElementById('relogioPlantao')) return;
  const el = document.createElement('div'); el.id = 'relogioPlantao'; el.className = 'ex-relogio';
  alvo.before(el);
  const tick = () => {
    const tz = getTz() || undefined;
    const agora = new Date();
    const hh = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz });
    el.innerHTML = `${icone('relogio')}<b>${hh}</b><span>plantão da ${turnoDe(Number(hh.slice(0, 2)))}</span>`;
  };
  tick(); setInterval(tick, 20_000);
}

// ------------------------------------------------------------------ ADR-384: copiar com um clique
function copiar(toast) {
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-copiar]');
    if (!b) return;
    ev.stopPropagation();
    try { await navigator.clipboard.writeText(b.dataset.copiar); toast(`Copiado: ${b.dataset.copiar}`); b.classList.add('copiado'); setTimeout(() => b.classList.remove('copiado'), 1200); }
    catch { toast('Não foi possível copiar neste navegador.', true); }
  }, true);
}

// ------------------------------------------------------------------ ADR-386: alterações não salvas
function naoSalvas() {
  const sujos = new Set();
  document.addEventListener('input', (ev) => {
    const f = ev.target.closest('form');
    if (f && !f.closest('dialog.sp-janela') && !f.matches('[data-sem-aviso]') && ev.target.type !== 'search') sujos.add(f);
  }, true);
  const limpar = (ev) => sujos.delete(ev.target.closest('form'));
  document.addEventListener('submit', limpar, true);
  document.addEventListener('reset', limpar, true);
  window.addEventListener('beforeunload', (ev) => {
    if ([...sujos].some((f) => f.isConnected && [...f.elements].some((e) => (e.type === 'checkbox' || e.type === 'radio' ? e.checked !== e.defaultChecked : 'defaultValue' in e && e.value !== e.defaultValue)))) {
      ev.preventDefault(); ev.returnValue = '';
    }
  });
  return { pendentes: () => [...sujos].filter((f) => f.isConnected).length };
}

// ------------------------------------------------------------------ ADR-387: voltar ao topo
function voltarTopo() {
  const b = document.createElement('button'); b.type = 'button'; b.id = 'voltarTopo'; b.className = 'ex-topo'; b.hidden = true;
  b.setAttribute('aria-label', 'Voltar ao topo'); b.title = 'Voltar ao topo'; b.innerHTML = '↑';
  b.onclick = () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  document.body.append(b);
  addEventListener('scroll', () => { b.hidden = scrollY < 600; }, { passive: true });
}

// ------------------------------------------------------------------ ADR-388: tela cheia
export function telaCheia(toast) {
  if (!document.fullscreenEnabled) return toast('Este navegador não permite tela cheia.', true);
  return document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => toast('Tela cheia recusada pelo navegador.', true));
}

// ------------------------------------------------------------------ ADR-389: tela inicial preferida
export const telaInicial = () => ls.get('lsInicio');
function escolherInicio(toast) {
  const atual = document.querySelector('main > .tab:not([hidden])')?.id?.replace(/^tab-/, '');
  const botao = atual && document.querySelector(`#tabs button[data-tab="${atual}"]`);
  if (!atual || !botao || atual === 'inicio') { ls.set('lsInicio', null); return toast('Tela inicial: o Início (padrão).'); }
  if (ls.get('lsInicio') === atual) { ls.set('lsInicio', null); return toast('Tela inicial voltou a ser o Início.'); }
  ls.set('lsInicio', atual); toast(`Ao entrar, o sistema abre em "${botao.textContent.trim()}".`);
}

export function iniciarExtras({ api, toast, getMe, getTz }) {
  acessibilidade(); relogio(getTz); copiar(toast); voltarTopo();
  const ns = naoSalvas();
  const admin = getMe()?.papel === 'admin';
  const menu = document.querySelector('#contaBtn .sp-conta-menu');
  if (menu && !menu.querySelector('[data-ex]')) {
    menu.insertAdjacentHTML('beforeend', `<button type="button" data-ex="inicio">${icone('casa')}Abrir sempre nesta tela</button>
      <button type="button" data-ex="cheia">${icone('tv')}Tela cheia</button>
      ${admin ? `<button type="button" data-ex="status">${icone('pulso')}Status do sistema</button>` : ''}`);
    const fazer = { inicio: () => escolherInicio(toast), cheia: () => telaCheia(toast), status: () => statusSistema(api) };
    menu.addEventListener('click', (ev) => { const b = ev.target.closest('[data-ex]'); if (b) { menu.closest('details').open = false; fazer[b.dataset.ex]?.(); } });
  }
  return {
    naoSalvas: ns,
    acoes: [
      { id: 'calor', titulo: 'Horários de pico da agenda', sub: 'Mapa de calor por dia da semana e hora', icone: 'grafico', rodar: () => mapaCalor(api) },
      { id: 'cheia', titulo: 'Tela cheia', sub: 'Entrar ou sair', icone: 'tv', rodar: () => telaCheia(toast) },
      { id: 'inicio', titulo: 'Abrir sempre nesta tela', sub: 'Tela inicial ao entrar (de novo para desfazer)', icone: 'casa', rodar: () => escolherInicio(toast) },
      ...(admin ? [{ id: 'status', titulo: 'Status do sistema', sub: 'Banco, integrações e versão', icone: 'pulso', rodar: () => statusSistema(api) }] : []),
    ],
  };
}
