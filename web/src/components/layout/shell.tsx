import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Dialog } from 'radix-ui';
import { ArrowUpRight, KeyRound, Laptop, LogOut, Menu as MenuIcon, Moon, Rows3, Rows4, Search, Sun, X } from 'lucide-react';
import { MENU } from '@/app/navegacao';
import { pode, ROTULO_PAPEL, type Papel } from '@/app/papeis';
import { usePreferencias, type Tema } from '@/app/preferencias';
import { abrirNoSistemaAtual } from '@/app/legado';
import { cn } from '@/lib/cn';
import { Marca } from './marca';
import { Paleta, type ComandoExtra } from './paleta';

export interface UsuarioShell { nome: string; papel: Papel; tenant: string }

/** Estrutura das telas: menu lateral por perfil, busca Ctrl+K, tema, densidade e a transição suave entre telas. */
export function Shell({ usuario, aoSair, aoTrocarSenha, extras = [], rodapeMenu }: {
  usuario: UsuarioShell; aoSair?: () => void; aoTrocarSenha?: () => void; extras?: ComandoExtra[]; rodapeMenu?: ReactNode;
}) {
  const [paleta, setPaleta] = useState(false);
  const [gaveta, setGaveta] = useState(false);
  const local = useLocation();
  const reduzir = useReducedMotion();

  const menu = (
    <MenuLateral usuario={usuario} aoBuscar={() => { setGaveta(false); setPaleta(true); }} aoNavegar={() => setGaveta(false)}
      aoSair={aoSair} aoTrocarSenha={aoTrocarSenha} rodape={rodapeMenu} />
  );

  return (
    <div className="app-aurora min-h-dvh lg:grid lg:grid-cols-[var(--sidebar-w)_1fr]">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg">
        Pular para o conteúdo
      </a>
      <aside className="glass sticky top-0 hidden h-dvh border-r border-line lg:block">{menu}</aside>

      {/* Celular e tablet: barra no topo e o menu numa gaveta */}
      <header className="glass sticky top-0 z-30 flex items-center gap-2 border-b border-line px-3 py-2 lg:hidden">
        <Dialog.Root open={gaveta} onOpenChange={setGaveta}>
          <Dialog.Trigger className="grid size-11 place-items-center rounded-md text-ink-2 hover:bg-surface-2" aria-label="Abrir o menu">
            <MenuIcon className="size-6" />
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-[oklch(0.2_0.03_235/0.42)] data-[state=open]:animate-[fade-in_150ms]" />
            <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-[min(86vw,320px)] border-r border-line bg-surface shadow-lg data-[state=open]:animate-[gaveta-in_220ms_ease-out]">
              <Dialog.Title className="sr-only">Menu</Dialog.Title>
              <Dialog.Close className="absolute right-3 top-4 grid size-10 place-items-center rounded-md text-ink-3 hover:bg-surface-2" aria-label="Fechar o menu">
                <X className="size-5" />
              </Dialog.Close>
              {menu}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Marca compacta />
        <span className="ml-1 truncate font-semibold text-ink">LigaSystem</span>
        <button type="button" onClick={() => setPaleta(true)} className="ml-auto grid size-11 place-items-center rounded-md text-ink-2 hover:bg-surface-2" aria-label="Buscar">
          <Search className="size-5" />
        </button>
      </header>

      <main id="conteudo" tabIndex={-1} className="min-w-0 outline-none">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={local.pathname}
            initial={reduzir ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduzir ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-5 sm:px-6 lg:px-10 lg:pt-8"
          >
            <Outlet />
          </motion.div>
        </AnimatePresence>
      </main>

      <Paleta aberta={paleta} aoMudar={setPaleta} papel={usuario.papel} aoSair={aoSair}
        extras={aoTrocarSenha ? [...extras, { id: 'senha', grupo: 'Minha conta', rotulo: 'Trocar a senha', palavras: 'senha conta', icone: <KeyRound />, executar: aoTrocarSenha }] : extras} />
    </div>
  );
}

function MenuLateral({ usuario, aoBuscar, aoNavegar, aoSair, aoTrocarSenha, rodape }: {
  usuario: UsuarioShell; aoBuscar: () => void; aoNavegar: () => void; aoSair?: () => void; aoTrocarSenha?: () => void; rodape?: ReactNode;
}) {
  const { tema, setTema, densidade, setDensidade } = usePreferencias();
  const proximo: Record<Tema, Tema> = { claro: 'escuro', escuro: 'sistema', sistema: 'claro' };
  const IconeTema = { claro: Sun, escuro: Moon, sistema: Laptop }[tema];
  const nomeTema = { claro: 'Tema claro', escuro: 'Tema escuro', sistema: 'Tema do sistema' }[tema];
  const iniciais = usuario.nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

  return (
    <nav aria-label="Menu do sistema" className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-5"><Marca /></div>
      <div className="px-3">
        <button type="button" onClick={aoBuscar}
          className="flex h-control w-full items-center gap-2.5 rounded-md border border-line bg-surface px-3 text-sm text-ink-3 shadow-sm hover:border-line-strong hover:text-ink-2">
          <Search className="size-4" aria-hidden />
          <span className="flex-1 text-left">Buscar…</span>
          <kbd className="rounded border border-line bg-surface-2 px-1.5 text-[0.6875rem] font-medium">Ctrl K</kbd>
        </button>
      </div>

      <div className="mt-4 flex-1 overflow-y-auto px-3 pb-4">
        {MENU.map((g) => {
          const itens = g.itens.filter((i) => pode(usuario.papel, i.papeis));
          if (!itens.length) return null;
          return (
            <div key={g.id} className="mb-3">
              {g.rotulo ? <p className="px-3 pb-1.5 pt-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink-3">{g.rotulo}</p> : null}
              <ul className="space-y-0.5">
                {itens.map((i) => {
                  const I = i.icone;
                  return (
                    <li key={i.id}>
                      <NavLink to={i.caminho} end={i.caminho === '/'} onClick={aoNavegar}
                        className={({ isActive }) => cn(
                          'group relative flex h-[calc(var(--control-h)+2px)] items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors',
                          isActive ? 'bg-brand-soft text-brand-strong' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                        )}>
                        {({ isActive }) => (
                          <>
                            {isActive ? <motion.span layoutId="menu-ativo" className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand" /> : null}
                            <I className="size-[18px] shrink-0" aria-hidden />
                            {i.rotulo}
                          </>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        <button type="button" onClick={() => abrirNoSistemaAtual()}
          className="mt-1 flex h-control w-full items-center gap-3 rounded-md px-3 text-sm text-ink-3 hover:bg-surface-2 hover:text-ink">
          <ArrowUpRight className="size-[18px]" aria-hidden />Sistema atual (demais telas)
        </button>
        {rodape}
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-3 rounded-md px-2 py-2">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--accent-soft),var(--brand-soft))] text-[0.8125rem] font-semibold text-brand-strong">
            {iniciais || '?'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{usuario.nome}</p>
            <p className="truncate text-xs text-ink-3">{ROTULO_PAPEL[usuario.papel]} · {usuario.tenant}</p>
          </div>
        </div>
        <div className="mt-1 flex gap-1">
          <button type="button" onClick={() => setTema(proximo[tema])} title={`${nomeTema} (clique para trocar)`} aria-label={`${nomeTema}. Trocar tema`}
            className="grid size-control place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink"><IconeTema className="size-[18px]" /></button>
          <button type="button" onClick={() => setDensidade(densidade === 'compacta' ? 'confortavel' : 'compacta')}
            aria-pressed={densidade === 'compacta'} title="Modo compacto" aria-label="Modo compacto"
            className="grid size-control place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink aria-pressed:bg-surface-2 aria-pressed:text-ink">
            {densidade === 'compacta' ? <Rows4 className="size-[18px]" /> : <Rows3 className="size-[18px]" />}
          </button>
          {aoTrocarSenha ? (
            <button type="button" onClick={() => { aoNavegar(); aoTrocarSenha(); }} title="Trocar a senha" aria-label="Trocar a senha"
              className="grid size-control place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink"><KeyRound className="size-[18px]" /></button>
          ) : null}
          {aoSair ? (
            <button type="button" onClick={aoSair}
              className="ml-auto flex h-control items-center gap-2 rounded-md px-3 text-sm text-ink-3 hover:bg-surface-2 hover:text-ink">
              <LogOut className="size-[18px]" aria-hidden />Sair
            </button>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
