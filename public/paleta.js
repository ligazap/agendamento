// Croft — paleta de comandos (Ctrl+K) e atalhos de teclado (ADR-351, ADR-355).
// Uma busca só para ir a qualquer tela, achar paciente (nome, prontuário, CPF ou telefone) e ações rápidas.
import { icone } from './icones.js';
import { todas, liberada, focarBusca } from './menu.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const ATALHOS = [
  ['Ctrl + K', 'Buscar tela ou paciente no menu (sem texto: as últimas telas e os favoritos)'],
  ['/', 'Filtrar a tabela da tela (ou buscar tela no menu)'],
  ['Alt + I', 'Ir para o início (Meu dia)'],
  ['Alt + A', 'Ir para a agenda'],
  ['Alt + P', 'Ir para pacientes'],
  ['Alt + B', 'Bloquear a tela agora'],
  ['Alt + 1…9', 'Abrir a 1ª a 9ª tela favorita'],
  ['Alt + M', 'Modo foco (esconder o menu)'],
  ['F1', 'Ajuda desta tela'],
  ['?', 'Ver estes atalhos'],
  ['Esc', 'Fechar janela ou busca'],
];

const digitando = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** acoes: [{ id, titulo, icone, rodar }] — vêm do app (tema, preferências, bloquear, imprimir…). */
export function iniciarPaleta({ api, irPara, acoes = [], abrirPaciente = null, lerCodigo = null, abrirAgendamento = null, buscasExtras = [] }) {
  if (document.getElementById('paleta')) return;
  const dlg = document.createElement('dialog');
  dlg.id = 'paleta'; dlg.className = 'paleta';
  dlg.innerHTML = `<div class="pl-busca">${icone('lupa')}<input id="plCampo" type="search" placeholder="Buscar tela, paciente ou ação…" autocomplete="off"
      role="combobox" aria-expanded="true" aria-controls="plLista" aria-label="Busca geral">${lerCodigo ? `<button type="button" class="pl-codigo" title="Ler o código da pulseira ou etiqueta pela câmera">${icone('codigo')}<span class="sr-only">Ler código</span></button>` : ''}<kbd>Esc</kbd></div>
    <ul id="plLista" class="pl-lista" role="listbox"></ul>
    <p class="pl-rodape"><span><kbd>↑</kbd><kbd>↓</kbd> navegar</span><span><kbd>Enter</kbd> abrir</span><span><kbd>?</kbd> atalhos</span></p>`;
  document.body.append(dlg);
  const campo = dlg.querySelector('#plCampo');
  const lista = dlg.querySelector('#plLista');
  let itens = [], sel = 0, seq = 0, timer;

  // telas da navegação (navegacao.js, ADR-480): mesmos nomes do menu, da roda e do caminho; fora do plano não aparecem
  const telas = () => {
    const vistos = new Set();
    return todas().filter((e) => liberada(e) && !vistos.has(`${e.nome}|${e.tab}`) && vistos.add(`${e.nome}|${e.tab}`))
      .map((e) => ({ tipo: 'Tela', titulo: e.nome, sub: [e.modulo.nome, e.mae?.nome].filter(Boolean).join(' › '), ico: e.modulo.icone ?? 'grade', rodar: () => irPara(e.ir) }));
  };

  const desenhar = () => {
    lista.innerHTML = itens.length ? itens.map((it, i) => `<li role="option" id="pl-${i}" aria-selected="${i === sel}" data-i="${i}" class="pl-item${i === sel ? ' sel' : ''}">
        <span class="pl-ico">${icone(it.ico)}</span><span class="pl-txt"><b>${esc(it.titulo)}</b><small>${esc(it.sub ?? '')}</small></span>
        <span class="pl-tipo">${esc(it.tipo)}</span></li>`).join('')
      : '<li class="pl-vazio">Nada encontrado. Para paciente, digite ao menos 3 letras do nome, o prontuário ou o CPF.</li>';
    campo.setAttribute('aria-activedescendant', itens.length ? `pl-${sel}` : '');
    lista.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };

  const buscar = () => {
    const q = norm(campo.value.trim());
    const base = [...acoes.map((a) => ({ tipo: 'Ação', titulo: a.titulo, sub: a.sub ?? '', ico: a.icone ?? 'pulso', rodar: a.rodar })), ...telas()];
    itens = (q ? base.filter((it) => norm(`${it.titulo} ${it.sub}`).includes(q)) : base.filter((it) => it.tipo === 'Ação').concat(telas().slice(0, 8))).slice(0, 14);
    sel = 0; desenhar();
    clearTimeout(timer);
    const termo = campo.value.trim();
    if (termo.length < 3) return;
    const meu = ++seq;
    // protocolo do atendimento (ex.: ONC-2026-000123), digitado ou lido da etiqueta (ADR-379)
    if (abrirAgendamento && /^[A-Za-z]{2,}(-[A-Za-z0-9]+){1,4}$/.test(termo)) {
      setTimeout(async () => {
        try {
          const a = await api('GET', `/appointments/by-protocol/${encodeURIComponent(termo)}`);
          if (meu !== seq) return;
          itens = [{ tipo: 'Atendimento', titulo: `${a.protocolo} · ${a.paciente}`, ico: 'agenda',
            sub: `${new Date(a.inicio).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${a.servico ?? a.tipo} · ${a.status.replace('_', ' ')}`,
            rodar: () => abrirAgendamento(a.id) }, ...itens].slice(0, 16);
          sel = 0; desenhar();
        } catch { /* protocolo não encontrado: segue a busca normal */ }
      }, 120);
    }
    timer = setTimeout(async () => {
      try {
        const { pacientes } = await api('GET', `/patients?busca=${encodeURIComponent(termo)}`);
        if (meu !== seq) return;
        itens = [...pacientes.slice(0, 6).map((p) => ({ tipo: 'Paciente', titulo: p.nome, ico: 'pessoa',
          sub: [p.cpf ? `CPF ***.${p.cpf.slice(3, 6)}.${p.cpf.slice(6, 9)}-**` : '', p.data_nascimento ? `nasc. ${p.data_nascimento.split('-').reverse().join('/')}` : '', p.prontuario, p.convenio].filter(Boolean).join(' · '),
          rodar: () => { if (abrirPaciente) return abrirPaciente(p);   // ficha rápida (ADR-369)
            irPara({ tab: 'pacientes' }); const c = document.getElementById('pacBusca'); if (c) { c.value = p.prontuario; c.form?.requestSubmit(); } } })), ...itens].slice(0, 16);
        desenhar();
      } catch { /* sem permissão ou sem rede: fica só com telas e ações */ }
      for (const f of buscasExtras) {   // ramais e outras fontes (ADR-395)
        try { const r = await f(termo); if (meu !== seq) return; if (r.length) { itens = [...itens, ...r].slice(0, 16); desenhar(); } } catch { /* */ }
      }
    }, 220);
  };

  const executar = (i) => { const it = itens[i]; if (!it) return; dlg.close(); it.rodar(); };
  campo.addEventListener('input', buscar);
  dlg.querySelector('.pl-codigo')?.addEventListener('click', async () => {   // leitor pela câmera (ADR-365)
    dlg.close();
    const v = await lerCodigo();
    abrir(); if (v) { campo.value = v; buscar(); }
  });
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); sel = Math.min(itens.length - 1, sel + 1); desenhar(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); sel = Math.max(0, sel - 1); desenhar(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); executar(sel); }
    else if (ev.key === 'Escape') { ev.preventDefault(); dlg.close(); }
  });
  lista.addEventListener('click', (ev) => { const li = ev.target.closest('[data-i]'); if (li) executar(Number(li.dataset.i)); });
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });

  const abrir = () => { if (dlg.open) return; campo.value = ''; buscar(); dlg.showModal(); campo.focus(); };
  // o botão "Busca geral" do menu virou o campo único "Buscar tela ou paciente" (ADR-501); Ctrl K põe o cursor nele

  // ajuda dos atalhos
  const ajuda = document.createElement('dialog');
  ajuda.id = 'atalhosAjuda'; ajuda.className = 'atalhos-ajuda';
  ajuda.innerHTML = `<h3>${icone('teclado')}Atalhos de teclado</h3><dl>${ATALHOS.map(([k, d]) => `<dt>${k.split(' + ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' + ')}</dt><dd>${esc(d)}</dd>`).join('')}</dl>
    <div class="actions"><button type="button" class="primary" data-fechar>Entendi</button></div>`;
  document.body.append(ajuda);
  ajuda.querySelector('[data-fechar]').addEventListener('click', () => ajuda.close());

  const tabAtiva = () => document.querySelector('main > .tab:not([hidden])');
  document.addEventListener('keydown', (ev) => {
    if (document.getElementById('protecao')?.classList.contains('ativa')) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      if (dlg.open) return;
      if (!document.querySelector('dialog[open]') && focarBusca()) return;   // busca do menu (ADR-501)
      abrir(); return;
    }
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      const ir = { i: 'inicio', a: 'agenda', p: 'pacientes' }[ev.key.toLowerCase()];
      if (ir) { ev.preventDefault(); irPara({ tab: ir }); return; }
      if (ev.key.toLowerCase() === 'b') { ev.preventDefault(); acoes.find((a) => a.id === 'bloquear')?.rodar(); return; }
    }
    if (digitando(document.activeElement) || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('dialog[open]')) return;
    if (ev.key === '?') { ev.preventDefault(); ajuda.showModal(); }
    else if (ev.key === '/') {
      ev.preventDefault();
      (tabAtiva()?.querySelector('.tb-filtro input') ?? document.getElementById('navBusca'))?.focus();
    }
  });
  return { abrir, ajuda: () => ajuda.showModal(), buscar: (t) => { abrir(); campo.value = t; buscar(); } };
}
