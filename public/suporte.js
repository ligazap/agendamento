// Croft — leva 4 de melhorias (ADR-370 a ADR-378): relato de problema, minha atividade, meus acessos,
// aviso de sessão expirando, barra de carregamento, modo foco, aviso de versão nova e lembretes do plantão.
// O calendário do mês fica em app.js (agenda) e a busca por protocolo em paleta.js.
import { telaDuasEtapas } from './duasetapas.js';
import { icone } from './icones.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } } };
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const telaAtiva = () => document.querySelector('main > .tab:not([hidden])')?.id?.replace(/^tab-/, '') ?? 'inicio';

function janela(id, titulo, ico) {
  let d = document.getElementById(id);
  if (!d) {
    d = document.createElement('dialog'); d.id = id; d.className = 'sp-janela';
    document.body.append(d);
  }
  d.innerHTML = `<h3>${icone(ico)}${esc(titulo)}</h3><div class="sp-corpo"><p class="muted estado-carregando" role="status">Carregando…</p></div>
    <div class="actions"><button type="button" class="primary" data-fechar>Fechar</button></div>`;
  d.querySelector('[data-fechar]').addEventListener('click', () => d.close());
  if (!d.open) d.showModal();
  return d.querySelector('.sp-corpo');
}

// ------------------------------------------------------------------ ADR-370: relato de problema
const errosRecentes = [];
const guardarErro = (m) => { errosRecentes.push(String(m).slice(0, 300)); if (errosRecentes.length > 10) errosRecentes.shift(); };
addEventListener('error', (e) => guardarErro(`${e.message} @ ${String(e.filename ?? '').split('/').pop()}:${e.lineno ?? ''}`));
addEventListener('unhandledrejection', (e) => guardarErro(`promessa: ${e.reason?.message ?? e.reason}`));
let versaoAtual = null;

function relatar(api, toast) {
  const tela = telaAtiva();
  const d = document.createElement('dialog'); d.className = 'sp-janela';
  d.innerHTML = `<h3>${icone('alerta')}Relatar um problema</h3>
    <p class="muted small">Vai para o administrador do sistema com a tela (<b>${esc(tela)}</b>), o navegador, a versão e os últimos erros técnicos desta página.
      <b>Não escreva nome, CPF ou dado clínico de paciente</b>; descreva o que fez e o que esperava.</p>
    <label>O que aconteceu?<textarea id="spDesc" rows="5" maxlength="2000" placeholder="Ex.: ao clicar em Atualizar na agenda, a lista ficou vazia e apareceu um erro."></textarea></label>
    <p class="muted small">${errosRecentes.length ? `${errosRecentes.length} erro(s) técnico(s) desta página serão anexados.` : 'Nenhum erro técnico registrado nesta página.'}</p>
    <div class="actions"><button type="button" data-fechar>Cancelar</button><button type="button" class="primary" data-enviar>Enviar relato</button></div>`;
  document.body.append(d); d.showModal();
  const fechar = () => { d.close(); d.remove(); };
  d.querySelector('[data-fechar]').addEventListener('click', fechar);
  d.addEventListener('close', () => d.remove());
  d.querySelector('[data-enviar]').addEventListener('click', async () => {
    const descricao = d.querySelector('#spDesc').value.trim();
    if (descricao.length < 10) { toast('Descreva o problema em ao menos 10 caracteres', true); return; }
    try {
      await api('POST', '/interface-reports', { tela, descricao, navegador: navigator.userAgent.slice(0, 300), versao: versaoAtual ?? undefined, erros: [...errosRecentes] });
      toast('Relato enviado ao administrador. Obrigado!'); fechar();
    } catch (e) { toast(e.message, true); }
  });
}

async function relatosAdmin(api, toast) {
  const corpo = janela('spRelatos', 'Relatos de problema da equipe', 'alerta');
  const desenhar = async () => {
    const r = await api('GET', '/interface-reports?situacao=todos');
    corpo.innerHTML = `<p class="muted small">${r.contagem.abertos} aberto(s) · ${r.contagem.resolvidos_30} resolvido(s) em 30 dias</p>
      ${r.relatos.length ? `<ul class="sp-lista">${r.relatos.map((x) => `<li class="${x.situacao}"><div><b>${esc(x.tela)}</b> · ${esc(quando(x.em))} · ${esc(x.por)}
        <p>${esc(x.descricao)}</p>${x.erros.length ? `<details><summary>${x.erros.length} erro(s) técnico(s)</summary><pre>${esc(x.erros.join('\n'))}</pre></details>` : ''}
        <small class="muted">${esc(x.versao ?? '')} ${esc(x.navegador ?? '')}</small>
        ${x.resolucao ? `<p class="sp-ok">Resolvido por ${esc(x.resolucao.por)}: ${esc(x.resolucao.nota)}</p>` : ''}</div>
        ${x.situacao === 'aberto' ? `<button type="button" class="sm" data-resolver="${x.id}">Resolver</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum relato.</p>'}`;
    corpo.querySelectorAll('[data-resolver]').forEach((b) => b.addEventListener('click', async () => {
      const nota = prompt('Nota da resolução (o que foi feito):');
      if (!nota) return;
      try { await api('POST', `/interface-reports/${b.dataset.resolver}/resolve`, { nota }); toast('Relato resolvido'); desenhar(); } catch (e) { toast(e.message, true); }
    }));
  };
  try { await desenhar(); } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ ADR-371: minha atividade
const ACAO = (a) => a.replaceAll('_', ' ');
async function minhaAtividade(api) {
  const corpo = janela('spAtividade', 'Minha atividade (30 dias)', 'historico');
  try {
    const { atividades } = await api('GET', '/me/activity');
    corpo.innerHTML = `<p class="muted small">O que você registrou no sistema, pela auditoria. Só o tipo de ação e o registro, sem o conteúdo.</p>
      ${atividades.length ? `<ul class="sp-lista sp-linha">${atividades.map((x) => `<li><span class="sp-quando">${esc(quando(x.em))}</span>
        <span><b>${esc(ACAO(x.acao))}</b> · ${esc(x.registro.replaceAll('_', ' '))}${x.para ? ` → ${esc(x.para)}` : ''}</span></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhuma ação registrada nos últimos 30 dias.</p>'}`;
  } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ ADR-372: meus acessos
async function meusAcessos(api, toast) {
  const corpo = janela('spAcessos', 'Meus acessos', 'cadeado');
  const desenhar = async () => {
    const { acessos, aviso } = await api('GET', '/me/sessions');
    corpo.innerHTML = aviso ? `<p class="muted">${esc(aviso)}</p>` : `<p class="muted small">Onde sua conta está aberta agora. Não reconhece um acesso? Encerre e troque a senha.</p>
      <ul class="sp-lista">${acessos.map((x) => `<li><div><b>${esc(x.navegador)}</b>${x.atual ? ' <span class="badge b-ok">este computador</span>' : ''}
        <small class="muted">rede ${esc(x.ip ?? '—')} · desde ${esc(quando(x.desde))} · último uso ${esc(quando(x.ultimo_uso))}</small></div>
        ${x.atual ? '' : `<button type="button" class="sm" data-encerrar="${x.id}">Encerrar</button>`}</li>`).join('')}</ul>`;
    corpo.querySelectorAll('[data-encerrar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api('POST', `/me/sessions/${b.dataset.encerrar}/revoke`, {}); toast('Acesso encerrado'); desenhar(); } catch (e) { toast(e.message, true); }
    }));
  };
  try { await desenhar(); } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ ADR-373: aviso de sessão expirando (sessão de usuário: 120 min parada)
const OCIOSO_MIN = 120, AVISO_MIN = 5;
function sessaoExpirando(api, ehUsuario) {
  let ultimaApi = Date.now(), aviso = null;
  document.addEventListener('ls:api-fim', () => { ultimaApi = Date.now(); if (aviso) { aviso.remove(); aviso = null; } });
  setInterval(() => {
    if (!ehUsuario() || document.getElementById('app')?.hidden) return;
    const resta = OCIOSO_MIN * 60000 - (Date.now() - ultimaApi);
    if (resta > AVISO_MIN * 60000 || resta <= 0) { if (resta <= 0 && aviso) { aviso.remove(); aviso = null; } return; }
    if (!aviso) {
      aviso = document.createElement('div'); aviso.className = 'sp-sessao'; aviso.setAttribute('role', 'alert');
      document.body.append(aviso);
    }
    aviso.innerHTML = `${icone('relogio')}<span>Sua sessão vai expirar em <b>${Math.ceil(resta / 60000)} min</b> por falta de uso.</span>
      <button type="button" class="primary sm">Continuar conectado</button>`;
    aviso.querySelector('button').onclick = () => api('GET', '/me').catch(() => {});
  }, 15000);
}

// ------------------------------------------------------------------ ADR-375: barra de carregamento e aviso de lentidão
function barraCarregamento() {
  const barra = document.createElement('div'); barra.className = 'sp-barra'; barra.setAttribute('aria-hidden', 'true');
  const lento = document.createElement('div'); lento.className = 'sp-lento'; lento.hidden = true; lento.setAttribute('role', 'status');
  lento.textContent = 'O servidor está demorando a responder…';
  document.body.append(barra, lento);
  let ativos = 0, timer;
  document.addEventListener('ls:api-ini', () => {
    ativos += 1; barra.classList.add('ativa');
    clearTimeout(timer); timer = setTimeout(() => { if (ativos) lento.hidden = false; }, 4000);
  });
  document.addEventListener('ls:api-fim', () => {
    ativos = Math.max(0, ativos - 1);
    if (!ativos) { barra.classList.remove('ativa'); lento.hidden = true; clearTimeout(timer); }
  });
}

// ------------------------------------------------------------------ ADR-376: modo foco (esconde o menu)
function modoFoco() {
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'focoSair'; b.className = 'sp-foco-sair'; b.hidden = true; b.innerHTML = `${icone('grade')}Mostrar menu`;
  document.body.append(b);
  const aplicar = (sim) => { document.documentElement.dataset.foco = sim ? 'sim' : ''; b.hidden = !sim; ls.set('lsFoco', sim ? '1' : ''); };
  b.addEventListener('click', () => aplicar(false));
  document.addEventListener('keydown', (ev) => {
    if (ev.altKey && !ev.ctrlKey && ev.key.toLowerCase() === 'm') { ev.preventDefault(); aplicar(document.documentElement.dataset.foco !== 'sim'); }
  });
  aplicar(ls.get('lsFoco') === '1');
  return () => aplicar(document.documentElement.dataset.foco !== 'sim');
}

// ------------------------------------------------------------------ ADR-377: aviso de versão nova
function versaoNova() {
  const faixa = document.createElement('div'); faixa.className = 'sp-versao'; faixa.hidden = true; faixa.setAttribute('role', 'status');
  faixa.innerHTML = `${icone('estrela')}<span>Uma nova versão do Croft foi publicada.</span><button type="button" class="primary sm">Atualizar agora</button>`;
  faixa.querySelector('button').addEventListener('click', () => location.reload());
  document.body.append(faixa);
  const checar = async () => {
    try {
      const { versao } = await (await fetch('/health', { cache: 'no-store' })).json();
      if (!versao) return;
      if (versaoAtual && versao !== versaoAtual) faixa.hidden = false; else versaoAtual = versao;
    } catch { /* sem rede: o indicador de conexão já avisa */ }
  };
  checar(); setInterval(checar, 5 * 60000);
}

// ------------------------------------------------------------------ ADR-378: lembretes do plantão (no navegador, sem servidor)
const LS_LEMB = 'lsLembretes';
const lerLemb = () => { try { const v = JSON.parse(ls.get(LS_LEMB, '[]')); return Array.isArray(v) ? v : []; } catch { return []; } };
const gravarLemb = (v) => ls.set(LS_LEMB, JSON.stringify(v.slice(-30)));
function lembretes(toast) {
  const disparar = () => {
    const agora = Date.now(); const todos = lerLemb(); let mudou = false;
    for (const l of todos) {
      if (!l.avisado && l.em <= agora) {
        l.avisado = true; mudou = true;
        toast(`⏰ Lembrete: ${l.texto}`);
        if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') new Notification('Lembrete do plantão', { body: l.texto, tag: `lemb-${l.id}` });
      }
    }
    const vivos = todos.filter((l) => !l.avisado || agora - l.em < 12 * 3600e3);
    if (mudou || vivos.length !== todos.length) gravarLemb(vivos);
    const n = vivos.filter((l) => !l.avisado).length;
    const b = document.getElementById('lembBtn'); if (b) b.dataset.n = n ? String(n) : '';
  };
  setInterval(disparar, 20000); disparar();
  return () => {
    const corpo = janela('spLembretes', 'Lembretes do plantão', 'relogio');
    const desenhar = () => {
      const todos = lerLemb().sort((a, b) => a.em - b.em);
      corpo.innerHTML = `<p class="muted small">Ficam só neste navegador e avisam na hora marcada. <b>Sem nome ou dado de paciente</b>: use, por exemplo, "conferir a geladeira de vacinas" ou "ligar para o laboratório".</p>
        <div class="sp-novo"><input id="spLembTxt" maxlength="120" placeholder="O que lembrar"><input id="spLembHora" type="time"><button type="button" class="primary sm" data-add>Adicionar</button></div>
        ${todos.length ? `<ul class="sp-lista sp-linha">${todos.map((l) => `<li class="${l.avisado ? 'resolvido' : ''}"><span class="sp-quando">${new Date(l.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
          <span>${esc(l.texto)}${l.avisado ? ' <small class="muted">(avisado)</small>' : ''}</span><button type="button" class="sm" data-del="${l.id}">Remover</button></li>`).join('')}</ul>` : '<p class="muted estado-vazio">Nenhum lembrete.</p>'}`;
      corpo.querySelector('[data-add]').addEventListener('click', () => {
        const texto = corpo.querySelector('#spLembTxt').value.trim(); const h = corpo.querySelector('#spLembHora').value;
        if (!texto || !h) { toast('Escreva o lembrete e a hora', true); return; }
        const [hh, mm] = h.split(':').map(Number); const em = new Date(); em.setHours(hh, mm, 0, 0);
        if (em.getTime() < Date.now() - 60000) em.setDate(em.getDate() + 1);   // hora que já passou = amanhã
        gravarLemb([...lerLemb(), { id: crypto.randomUUID(), texto, em: em.getTime(), avisado: false }]); desenhar(); disparar();
      });
      corpo.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { gravarLemb(lerLemb().filter((l) => l.id !== b.dataset.del)); desenhar(); disparar(); }));
    };
    desenhar();
  };
}

async function meusRelatos(api) {
  const corpo = janela('spMeusRelatos', 'Meus relatos', 'conversa');
  try {
    const { relatos } = await api('GET', '/me/interface-reports');
    corpo.innerHTML = relatos.length ? `<ul class="sp-lista">${relatos.map((x) => `<li><div><b>${esc(x.tela)}</b> · ${esc(quando(x.em))} · ${x.situacao === 'aberto' ? 'aguardando' : 'resolvido'}
      <p>${esc(x.descricao)}</p>${x.resposta ? `<p class="sp-ok">Resposta em ${esc(quando(x.resposta.em))}: ${esc(x.resposta.nota)}</p>` : ''}</div></li>`).join('')}</ul>`
      : '<p class="muted estado-vazio">Você ainda não relatou nenhum problema.</p>';
  } catch (e) { corpo.innerHTML = `<p class="estado-erro" role="alert">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ ADR-689: central de ajuda (um lugar só para o que já existia espalhado)
const CENTRAL = [
  ['Aprender a usar', ['ajuda', 'novidades', 'tour', 'atalhos', 'pops']],
  ['Pedir ajuda', ['relatar', 'meusrelatos', 'chamado', 'ideia']],
  ['Administração do sistema', ['relatos', 'status']],
];
export function centralDeAjuda(acoes) {
  const menu = document.querySelector('.topbar .user-acoes');
  if (!menu || document.getElementById('ajudaBtn')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'ajudaBtn'; b.className = 'link'; b.innerHTML = `${icone('documento')}Ajuda e suporte`;
  b.addEventListener('click', () => {
    const corpo = janela('spCentral', 'Ajuda e suporte', 'documento'), d = corpo.closest('dialog');
    const grupos = CENTRAL.map(([nome, ids]) => [nome, ids.map((id) => acoes.find((a) => a.id === id)).filter(Boolean)]).filter(([, l]) => l.length);
    corpo.innerHTML = grupos.map(([nome, l]) => `<h4>${esc(nome)}</h4><div class="sp-central">${l.map((a) => `<button type="button" data-central="${esc(a.id)}">${icone(a.icone ?? 'pulso')}<span><b>${esc(a.titulo)}</b>${a.sub ? `<small>${esc(a.sub)}</small>` : ''}</span></button>`).join('')}</div>`).join('')
      + `<p class="muted small">Versão ${esc(String(versaoAtual ?? '—').slice(0, 12))}. Não escreva nome, CPF ou dado clínico de paciente nos relatos.</p>`;
    corpo.querySelectorAll('[data-central]').forEach((x) => x.addEventListener('click', () => { d.close(); acoes.find((a) => a.id === x.dataset.central)?.rodar(); }));
    corpo.querySelector('button')?.focus();
  });
  menu.prepend(b);
}

/** Liga a leva 4. Devolve as ações para a busca geral. */
export function iniciarSuporte({ api, toast, getMe }) {
  barraCarregamento();
  versaoNova();
  sessaoExpirando(api, () => getMe()?.tipo_acesso === 'usuario');
  const alternarFoco = modoFoco();
  const abrirLembretes = lembretes(toast);
  const acoesTopo = document.querySelector('.topbar .user-acoes');
  if (acoesTopo && !document.getElementById('contaBtn')) {
    const menu = document.createElement('details'); menu.className = 'sp-conta'; menu.id = 'contaBtn';
    menu.innerHTML = `<summary>${icone('pessoa')}Minha conta</summary><div class="sp-conta-menu">
      <button type="button" data-a="atividade">${icone('historico')}Minha atividade</button>
      <button type="button" data-a="acessos">${icone('cadeado')}Meus acessos</button>
      ${getMe()?.tipo_acesso === 'usuario' ? `<button type="button" data-a="duasetapas">${icone('chave')}Login em duas etapas</button>` : ''}
      <button type="button" data-a="lembretes" id="lembBtn">${icone('relogio')}Lembretes do plantão</button>
      <button type="button" data-a="foco">${icone('grade')}Modo foco (Alt+M)</button></div>`;
    acoesTopo.prepend(menu);
    const fazer = { atividade: () => minhaAtividade(api), acessos: () => meusAcessos(api, toast), duasetapas: () => telaDuasEtapas(false).catch((e) => toast(e.message, true)), lembretes: abrirLembretes, foco: alternarFoco };
    menu.addEventListener('click', (ev) => { const b = ev.target.closest('[data-a]'); if (b) { menu.open = false; fazer[b.dataset.a]?.(); } });
    document.addEventListener('click', (ev) => { if (menu.open && !menu.contains(ev.target)) menu.open = false; });
  }
  return [
    { id: 'relatar', titulo: 'Relatar um problema', sub: 'Envia ao administrador com a tela e os erros técnicos', icone: 'alerta', rodar: () => relatar(api, toast) },
    { id: 'meusrelatos', titulo: 'Meus relatos', sub: 'O que você relatou e a resposta do administrador', icone: 'conversa', rodar: () => meusRelatos(api) },
    { id: 'atividade', titulo: 'Minha atividade', sub: 'O que você registrou nos últimos 30 dias', icone: 'historico', rodar: () => minhaAtividade(api) },
    { id: 'acessos', titulo: 'Meus acessos', sub: 'Onde sua conta está aberta; encerrar outros', icone: 'cadeado', rodar: () => meusAcessos(api, toast) },
    { id: 'lembretes', titulo: 'Lembretes do plantão', icone: 'relogio', rodar: abrirLembretes },
    { id: 'foco', titulo: 'Modo foco (esconder o menu)', sub: 'Alt+M', icone: 'grade', rodar: alternarFoco },
    ...(getMe()?.papel === 'admin' ? [{ id: 'relatos', titulo: 'Relatos de problema recebidos', icone: 'documento', rodar: () => relatosAdmin(api, toast) }] : []),
  ];
}
