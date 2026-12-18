import { useState, type ReactElement, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Dialog } from 'radix-ui';
import { ArrowUpRight, KeyRound, Laptop, LogOut, Menu as MenuIcon, Moon, PanelLeftClose, PanelLeftOpen, Rows3, Rows4, Search, Sun, X } from 'lucide-react';
import { MENU } from '@/app/navegacao';
import { pode, ROTULO_PAPEL, type Papel } from '@/app/papeis';
import { usePreferencias, type Tema } from '@/app/preferencias';
import { abrirNoSistemaAtual } from '@/app/legado';
import { cn } from '@/lib/cn';
import { Dica } from '@/components/ui/dica';
import { Marca } from './marca';
import { Paleta, type ComandoExtra } from './paleta';

export interface UsuarioShell { nome: string; papel: Papel; tenant: string }

/** Estrutura das telas: menu lateral azul-marinho por perfil (recolhível no computador), busca Ctrl+K, tema, densidade e a transição suave entre telas. */
export function Shell({ usuario, aoSair, aoTrocarSenha, extras = [], rodapeMenu }: {
  usuario: UsuarioShell; aoSair?: () => void; aoTrocarSenha?: () => void; extras?: ComandoExtra[]; rodapeMenu?: ReactNode;
}) {
  const [paleta, setPaleta] = useState(false);
  const [gaveta, setGaveta] = useState(false);
  const local = useLocation();
  const reduzir = useReducedMotion();
  const { menuRecolhido, setMenuRecolhido } = usePreferencias();

  const menu = (recolhido?: boolean) => (
    <MenuLateral usuario={usuario} aoBuscar={() => { setGaveta(false); setPaleta(true); }} aoNavegar={() => setGaveta(false)}
      aoSair={aoSair} aoTrocarSenha={aoTrocarSenha} rodape={rodapeMenu}
      recolhido={recolhido} aoAlternar={recolhido === undefined ? undefined : () => setMenuRecolhido(!menuRecolhido)} />
  );

  return (
    <div className={cn('app-aurora min-h-dvh lg:grid lg:transition-[grid-template-columns] lg:duration-200',
      menuRecolhido ? 'lg:grid-cols-[var(--sidebar-w-recolhido)_1fr]' : 'lg:grid-cols-[var(--sidebar-w)_1fr]')}>
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg">
        Pular para o conteúdo
      </a>
      <aside id="menu-lateral" className="menu-marinho sticky top-0 hidden h-dvh overflow-hidden lg:block">{menu(menuRecolhido)}</aside>

      {/* Celular e tablet: barra no topo e o menu numa gaveta */}
      <header className="glass sticky top-0 z-30 flex items-center gap-2 border-b border-line px-3 py-2 lg:hidden">
        <Dialog.Root open={gaveta} onOpenChange={setGaveta}>
          <Dialog.Trigger className="grid size-11 place-items-center rounded-md text-ink-2 hover:bg-surface-2" aria-label="Abrir o menu">
            <MenuIcon className="size-6" />
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-[oklch(0.2_0.03_235/0.42)] data-[state=open]:animate-[fade-in_150ms]" />
            <Dialog.Content aria-describedby={undefined} className="menu-marinho fixed inset-y-0 left-0 z-50 w-[min(86vw,320px)] shadow-lg data-[state=open]:animate-[gaveta-in_220ms_ease-out]">
              <Dialog.Title className="sr-only">Menu</Dialog.Title>
              <Dialog.Close className="absolute right-3 top-4 grid size-10 place-items-center rounded-md text-ink-3 hover:bg-surface-2" aria-label="Fechar o menu">
                <X className="size-5" />
              </Dialog.Close>
              {menu()}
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

function MenuLateral({ usuario, aoBuscar, aoNavegar, aoSair, aoTrocarSenha, rodape, recolhido = false, aoAlternar }: {
  usuario: UsuarioShell; aoBuscar: () => void; aoNavegar: () => void; aoSair?: () => void; aoTrocarSenha?: () => void; rodape?: ReactNode;
  /** Só no computador: o menu mostra apenas os ícones, com o nome na dica. */
  recolhido?: boolean; aoAlternar?: () => void;
}) {
  const { tema, setTema, densidade, setDensidade } = usePreferencias();
  const proximo: Record<Tema, Tema> = { claro: 'escuro', escuro: 'sistema', sistema: 'claro' };
  const IconeTema = { claro: Sun, escuro: Moon, sistema: Laptop }[tema];
  const nomeTema = { claro: 'Tema claro', escuro: 'Tema escuro', sistema: 'Tema do sistema' }[tema];
  const iniciais = usuario.nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  const dica = (texto: string, el: ReactElement) => (recolhido ? <Dica texto={texto} lado="right">{el}</Dica> : el);
  const botaoIcone = 'grid size-control shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink';

  return (
    <nav aria-label="Menu do sistema" className="flex h-full flex-col">
      <div className={cn('flex items-center gap-2 pb-4 pt-5', recolhido ? 'flex-col px-2' : 'px-5')}>
        <Marca compacta={recolhido} />
        {aoAlternar ? dica(recolhido ? 'Expandir o menu' : 'Recolher o menu', (
          <button type="button" onClick={aoAlternar} aria-expanded={!recolhido} aria-controls="menu-lateral"
            aria-label={recolhido ? 'Expandir o menu' : 'Recolher o menu'} className={cn(botaoIcone, !recolhido && 'ml-auto')}>
            {recolhido ? <PanelLeftOpen className="size-[18px]" aria-hidden /> : <PanelLeftClose className="size-[18px]" aria-hidden />}
          </button>
        )) : null}
      </div>
      <div className={recolhido ? 'flex justify-center px-2' : 'px-3'}>
        {recolhido ? dica('Buscar (Ctrl K)', (
          <button type="button" onClick={aoBuscar} aria-label="Buscar" className={cn(botaoIcone, 'border border-line bg-surface')}>
            <Search className="size-4" aria-hidden />
          </button>
        )) : (
          <button type="button" onClick={aoBuscar}
            className="flex h-control w-full items-center gap-2.5 rounded-md border border-line bg-surface px-3 text-sm text-ink-3 shadow-sm hover:border-line-strong hover:text-ink-2">
            <Search className="size-4" aria-hidden />
            <span className="flex-1 text-left">Buscar…</span>
            <kbd className="rounded border border-line bg-surface-2 px-1.5 text-[0.6875rem] font-medium">Ctrl K</kbd>
          </button>
        )}
      </div>

      <div className={cn('mt-4 flex-1 overflow-y-auto pb-4', recolhido ? 'px-2' : 'px-3')}>
        {MENU.map((g) => {
          const itens = g.itens.filter((i) => pode(usuario.papel, i.papeis));
          if (!itens.length) return null;
          return (
            <div key={g.id} className="mb-3">
              {g.rotulo ? (recolhido
                ? <div aria-hidden className="mx-3 mb-2 mt-1 h-px bg-line" />
                : <p className="px-3 pb-1.5 pt-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink-3">{g.rotulo}</p>) : null}
              <ul className="space-y-0.5">
                {itens.map((i) => {
                  const I = i.icone;
                  return (
                    <li key={i.id}>
                      {dica(i.rotulo, (
                        <NavLink to={i.caminho} end={i.caminho === '/'} onClick={aoNavegar}
                          className={({ isActive }) => cn(
                            'group relative flex h-[calc(var(--control-h)+2px)] items-center gap-3 rounded-md text-sm font-medium transition-colors',
                            recolhido ? 'justify-center px-0' : 'px-3',
                            isActive ? 'bg-brand-soft text-brand-strong' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                          )}>
                          {({ isActive }) => (
                            <>
                              {isActive ? <motion.span layoutId="menu-ativo" className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand" /> : null}
                              <I className="size-[18px] shrink-0" aria-hidden />
                              <span className={recolhido ? 'sr-only' : undefined}>{i.rotulo}</span>
                            </>
                          )}
                        </NavLink>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {dica('Sistema atual (demais telas)', (
          <button type="button" onClick={() => abrirNoSistemaAtual()} aria-label={recolhido ? 'Sistema atual (demais telas)' : undefined}
            className={cn('mt-1 flex h-control w-full items-center gap-3 rounded-md text-sm text-ink-3 hover:bg-surface-2 hover:text-ink', recolhido ? 'justify-center' : 'px-3')}>
            <ArrowUpRight className="size-[18px]" aria-hidden />{recolhido ? null : 'Sistema atual (demais telas)'}
          </button>
        ))}
        {recolhido ? null : rodape}
      </div>

      <div className={cn('border-t border-line', recolhido ? 'px-2 py-3' : 'p-3')}>
        {dica(`${usuario.nome} · ${ROTULO_PAPEL[usuario.papel]} · ${usuario.tenant}`, (
          <div className={cn('flex items-center gap-3 rounded-md py-2', recolhido ? 'justify-center' : 'px-2')} tabIndex={recolhido ? 0 : undefined}>
            <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--accent-soft),var(--brand-soft))] text-[0.8125rem] font-semibold text-brand-strong">
              {iniciais || '?'}
            </span>
            <div className={recolhido ? 'sr-only' : 'min-w-0 flex-1'}>
              <p className="truncate text-sm font-semibold text-ink">{usuario.nome}</p>
              <p className="truncate text-xs text-ink-3">{ROTULO_PAPEL[usuario.papel]} · {usuario.tenant}</p>
            </div>
          </div>
        ))}
        <div className={cn('mt-1 flex gap-1', recolhido && 'flex-col items-center')}>
          {dica(nomeTema, (
            <button type="button" onClick={() => setTema(proximo[tema])} title={recolhido ? undefined : `${nomeTema} (clique para trocar)`} aria-label={`${nomeTema}. Trocar tema`}
              className={botaoIcone}><IconeTema className="size-[18px]" /></button>
          ))}
          {dica('Modo compacto', (
            <button type="button" onClick={() => setDensidade(densidade === 'compacta' ? 'confortavel' : 'compacta')}
              aria-pressed={densidade === 'compacta'} title={recolhido ? undefined : 'Modo compacto'} aria-label="Modo compacto"
              className={cn(botaoIcone, 'aria-pressed:bg-surface-2 aria-pressed:text-ink')}>
              {densidade === 'compacta' ? <Rows4 className="size-[18px]" /> : <Rows3 className="size-[18px]" />}
            </button>
          ))}
          {aoTrocarSenha ? dica('Trocar a senha', (
            <button type="button" onClick={() => { aoNavegar(); aoTrocarSenha(); }} title={recolhido ? undefined : 'Trocar a senha'} aria-label="Trocar a senha"
              className={botaoIcone}><KeyRound className="size-[18px]" /></button>
          )) : null}
          {aoSair ? dica('Sair', (
            <button type="button" onClick={aoSair} aria-label={recolhido ? 'Sair' : undefined}
              className={cn('flex h-control items-center gap-2 rounded-md text-sm text-ink-3 hover:bg-surface-2 hover:text-ink', recolhido ? 'w-control justify-center' : 'ml-auto px-3')}>
              <LogOut className="size-[18px]" aria-hidden />{recolhido ? null : 'Sair'}
            </button>
          )) : null}
        </div>
      </div>
    </nav>
  );
}
