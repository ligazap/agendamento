// Croft — rodapé do menu lateral (ADR-501): uma linha compacta com avatar, nome, perfil, conexão, hora e plantão;
// o clique abre, para cima, o menu do usuário com os botões que os outros módulos já põem em `.user-acoes`
// (Minha conta, Novidades, Instalar aplicativo, Preferências, Tema, Trocar senha e Sair). Esc, clique fora ou a escolha
// fecham o menu; setas, Home, End e Enter funcionam pelo teclado. Nada de banco nem de API.
import { icone } from './icones.js';

/** Ordem das opções no menu do usuário; Sair vem depois de uma linha. */
const ORDEM = ['contaBtn', 'ajudaBtn', 'novBtn', 'instalarBtn', 'prefsBtn', 'temaBtn', 'changePw'];

export const iniciais = (nome) => {
  const partes = String(nome ?? '').replace(/^chave:\s*/i, '').replace(/\(.*?\)/g, '').trim().split(/\s+/)
    .filter((p) => p && !/^(da|de|do|das|dos|e)$/i.test(p));
  return ((partes[0]?.[0] ?? '?') + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase();
};

export function montarRodape({ getMe }) {
  const user = document.querySelector('.topbar .user');
  const menu = user?.querySelector('.user-acoes');
  if (!user || !menu || user.querySelector('.user-linha')) return;

  // linha compacta: o nome, o selo, a conexão e o relógio do plantão são os elementos que já existem, só mudam de lugar
  const linha = document.createElement('button');
  linha.type = 'button'; linha.className = 'user-linha';
  linha.setAttribute('aria-haspopup', 'menu'); linha.setAttribute('aria-expanded', 'false'); linha.setAttribute('aria-controls', 'userMenu');
  linha.innerHTML = `<span class="user-av" aria-hidden="true"><span class="user-ini"></span><i class="user-av-ponto" hidden></i></span>
    <span class="user-txt"><span class="user-l1"></span><span class="user-l2"></span></span>${icone('seta_cima', 'ico user-seta')}`;
  user.prepend(linha);
  const l1 = linha.querySelector('.user-l1'); const l2 = linha.querySelector('.user-l2');
  const nome = document.getElementById('userName'); const papel = document.getElementById('roleBadge');
  if (nome) l1.append(nome);
  if (papel) l1.append(papel);
  const conexao = () => { const c = document.getElementById('conexao'); if (c && c.parentElement !== l1) l1.append(c); };
  const relogio = () => { const r = document.getElementById('relogioPlantao'); if (r && r.parentElement !== l2) l2.append(r); };
  conexao(); relogio();

  menu.id = 'userMenu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Menu do usuário'); menu.hidden = true;
  const sep = document.createElement('hr'); sep.className = 'user-sep'; sep.setAttribute('role', 'separator');

  const rotular = () => {
    const me = getMe() ?? {};
    linha.querySelector('.user-ini').textContent = iniciais(me.nome ?? nome?.textContent);
    linha.setAttribute('aria-label', `${nome?.textContent ?? 'Usuário'}${papel?.textContent ? `, perfil ${papel.textContent}` : ''}: abrir o menu do usuário`);
    linha.title = 'Minha conta, novidades, preferências, tema e sair';
  };
  // reordena as opções que os módulos foram pondo (prepend) e marca cada uma como item de menu
  const ordenar = () => {
    conexao(); relogio();
    const sair = document.getElementById('logout');
    const filhos = [...menu.children].filter((el) => el !== sep && el !== sair);
    const pos = (el) => { const k = ORDEM.indexOf(el.id); return k < 0 ? ORDEM.length : k; };
    const desejada = [...filhos.sort((x, y) => pos(x) - pos(y)), sep, ...(sair ? [sair] : [])];
    // só mexe quando a ordem muda (mexer gera outra mutação e o observador voltaria aqui)
    if (desejada.some((el, i) => menu.children[i] !== el) || menu.children.length !== desejada.length) menu.append(...desejada);
    for (const el of menu.children) {
      if (el === sep) continue;
      const alvo = el.matches('details') ? el.querySelector('summary') : el;
      alvo?.setAttribute('role', 'menuitem'); alvo?.setAttribute('tabindex', '-1');
    }
    rotular(); novidade();
  };
  const novidade = () => { linha.querySelector('.user-av-ponto').hidden = !document.getElementById('novBtn')?.classList.contains('tem-novidade'); };

  const itens = () => [...menu.querySelectorAll(':scope > button:not([hidden]), :scope > details > summary, :scope > details[open] .sp-conta-menu button')]
    .filter((x) => x.offsetParent !== null);
  const abrir = (focoPrimeiro = false) => {
    menu.hidden = false; linha.setAttribute('aria-expanded', 'true'); user.classList.add('menu-aberto');
    if (focoPrimeiro) itens()[0]?.focus();
  };
  const fechar = (devolverFoco = false) => {
    if (menu.hidden) return;
    menu.hidden = true; linha.setAttribute('aria-expanded', 'false'); user.classList.remove('menu-aberto');
    menu.querySelectorAll('details[open]').forEach((d) => { d.open = false; });
    if (devolverFoco) linha.focus();
  };
  linha.addEventListener('click', () => (menu.hidden ? abrir() : fechar()));
  linha.addEventListener('keydown', (ev) => {
    if (['ArrowUp', 'ArrowDown', 'Enter', ' '].includes(ev.key) && menu.hidden) { ev.preventDefault(); abrir(true); }
    else if (ev.key === 'Escape') fechar(true);
  });
  menu.addEventListener('keydown', (ev) => {
    const l = itens(); const i = l.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); l[(i + 1) % l.length]?.focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); l[(i - 1 + l.length) % l.length]?.focus(); }
    else if (ev.key === 'Home') { ev.preventDefault(); l[0]?.focus(); }
    else if (ev.key === 'End') { ev.preventDefault(); l[l.length - 1]?.focus(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); fechar(true); }
    else if (ev.key === 'Tab') fechar();
  });
  // escolher uma opção fecha o menu ("Minha conta" só abre o submenu dela)
  menu.addEventListener('click', (ev) => {
    const b = ev.target.closest('button, summary');
    if (!b || b.matches('#contaBtn > summary')) return;
    setTimeout(() => fechar(), 0);
  });
  document.addEventListener('pointerdown', (ev) => { if (!menu.hidden && !user.contains(ev.target)) fechar(); });

  new MutationObserver(() => ordenar()).observe(menu, { childList: true });
  new MutationObserver(() => { conexao(); relogio(); }).observe(user, { childList: true });
  const nov = document.getElementById('novBtn');
  if (nov) new MutationObserver(novidade).observe(nov, { attributes: true, attributeFilter: ['class'] });
  if (nome) new MutationObserver(rotular).observe(nome, { childList: true, characterData: true, subtree: true });
  ordenar();
}
