import { useEffect, useMemo, type ReactNode } from 'react';
import { Command } from 'cmdk';
import { Dialog } from 'radix-ui';
import { useNavigate } from 'react-router';
import { ArrowUpRight, Laptop, LogOut, Moon, Rows3, Rows4, Search, Sun } from 'lucide-react';
import { MENU } from '@/app/navegacao';
import { TELAS_LEGADAS } from '@/app/telas-legadas';
import { pode, type Papel } from '@/app/papeis';
import { abrirNoSistemaAtual } from '@/app/legado';
import { usePreferencias } from '@/app/preferencias';

export interface ComandoExtra { id: string; grupo: string; rotulo: ReactNode; palavras?: string; icone?: ReactNode; executar: () => void }

/** Agrupa mantendo a ordem (sem Object.groupBy, que navegadores antigos não têm). */
function agrupar(l: ComandoExtra[]): [string, ComandoExtra[]][] {
  const m = new Map<string, ComandoExtra[]>();
  for (const e of l) m.set(e.grupo, [...(m.get(e.grupo) ?? []), e]);
  return [...m];
}

const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Busca rápida (Ctrl+K): telas do app novo, telas do sistema atual, tema, densidade e sair. */
export function Paleta({
  aberta, aoMudar, papel, aoSair, extras = [],
}: { aberta: boolean; aoMudar: (v: boolean) => void; papel?: Papel; aoSair?: () => void; extras?: ComandoExtra[] }) {
  const navegar = useNavigate();
  const { setTema, setDensidade, densidade } = usePreferencias();

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); aoMudar(!aberta); }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [aberta, aoMudar]);

  const telas = useMemo(() => MENU.flatMap((g) => g.itens).filter((i) => pode(papel, i.papeis)), [papel]);
  const legadas = useMemo(() => TELAS_LEGADAS.filter((t) => pode(papel, t.papeis)), [papel]);
  const fazer = (f: () => void) => () => { aoMudar(false); f(); };
  const item = 'flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm text-ink aria-selected:bg-brand-soft aria-selected:text-brand-strong [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3 aria-selected:[&_svg]:text-brand-strong';
  const grupo = 'px-1 pb-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[0.6875rem] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-ink-3';

  return (
    <Dialog.Root open={aberta} onOpenChange={aoMudar}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[oklch(0.2_0.03_235/0.38)] backdrop-blur-[2px] data-[state=open]:animate-[fade-in_150ms]" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed left-1/2 top-[12vh] z-50 w-[min(94vw,640px)] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-lg data-[state=open]:animate-[modal-in_200ms_ease-out]">
          <Dialog.Title className="sr-only">Busca rápida</Dialog.Title>
          <Command label="Busca rápida" filter={(valor, busca, palavras) => {
            const alvo = normal([valor, ...(palavras ?? [])].join(' '));
            return normal(busca).split(/\s+/).every((p) => alvo.includes(p)) ? 1 : 0;
          }}>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search aria-hidden className="size-5 text-ink-3" />
              <Command.Input autoFocus placeholder="Buscar tela, paciente ou ação…" className="h-14 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-3" />
              <kbd className="rounded border border-line px-1.5 py-0.5 text-[0.6875rem] text-ink-3">Esc</kbd>
            </div>
            <Command.List className="max-h-[min(60vh,460px)] overflow-y-auto overscroll-contain p-1.5">
              <Command.Empty className="px-4 py-10 text-center text-sm text-ink-3">Nada encontrado.</Command.Empty>
              {agrupar(extras).map(([g, lista]) => (
                <Command.Group key={g} heading={g} className={grupo}>
                  {lista.map((e) => (
                    <Command.Item key={e.id} value={e.id} keywords={[e.palavras ?? '']} onSelect={fazer(e.executar)} className={item}>
                      {e.icone}{e.rotulo}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
              <Command.Group heading="Telas" className={grupo}>
                {telas.map((t) => {
                  const I = t.icone;
                  return (
                    <Command.Item key={t.id} value={`tela ${t.rotulo}`} keywords={[t.palavras ?? '']} onSelect={fazer(() => navegar(t.caminho))} className={item}>
                      <I />{t.rotulo}
                    </Command.Item>
                  );
                })}
              </Command.Group>
              <Command.Group heading="Preferências" className={grupo}>
                <Command.Item value="tema claro" onSelect={fazer(() => setTema('claro'))} className={item}><Sun />Tema claro</Command.Item>
                <Command.Item value="tema escuro" onSelect={fazer(() => setTema('escuro'))} className={item}><Moon />Tema escuro</Command.Item>
                <Command.Item value="tema do sistema" onSelect={fazer(() => setTema('sistema'))} className={item}><Laptop />Tema do sistema</Command.Item>
                <Command.Item value="densidade compacta confortavel" onSelect={fazer(() => setDensidade(densidade === 'compacta' ? 'confortavel' : 'compacta'))} className={item}>
                  {densidade === 'compacta' ? <Rows3 /> : <Rows4 />}{densidade === 'compacta' ? 'Modo confortável' : 'Modo compacto'}
                </Command.Item>
                {aoSair ? <Command.Item value="sair encerrar sessão" onSelect={fazer(aoSair)} className={item}><LogOut />Sair</Command.Item> : null}
              </Command.Group>
              <Command.Group heading="No sistema atual" className={grupo}>
                {legadas.map((t) => (
                  <Command.Item key={t.tab} value={`legado ${t.tab} ${t.rotulo}`} keywords={[t.grupo]} onSelect={fazer(() => abrirNoSistemaAtual(t.tab))} className={item}>
                    <ArrowUpRight />
                    <span className="flex-1">{t.rotulo}</span>
                    <span className="text-xs text-ink-3">{t.grupo}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
