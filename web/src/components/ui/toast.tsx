import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Toast as T } from 'radix-ui';
import { CircleCheck, CircleX, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';

type Tipo = 'ok' | 'erro' | 'info';
interface Aviso { id: number; tipo: Tipo; titulo: string; texto?: string }
interface Ctx { avisar: (titulo: string, opts?: { tipo?: Tipo; texto?: string }) => void }

const ToastCtx = createContext<Ctx | null>(null);
let seq = 0;

/** Avisos discretos no canto (ao salvar, ao falhar). Leitores de tela anunciam o texto. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const avisar = useCallback<Ctx['avisar']>((titulo, opts) => {
    setAvisos((a) => [...a.slice(-3), { id: ++seq, tipo: opts?.tipo ?? 'ok', titulo, texto: opts?.texto }]);
  }, []);
  const valor = useMemo(() => ({ avisar }), [avisar]);
  const Icone = { ok: CircleCheck, erro: CircleX, info: Info };
  return (
    <ToastCtx.Provider value={valor}>
      <T.Provider swipeDirection="right" duration={4500} label="Aviso">
        {children}
        {avisos.map((a) => {
          const I = Icone[a.tipo];
          return (
            <T.Root
              key={a.id}
              type={a.tipo === 'erro' ? 'foreground' : 'background'}
              duration={a.tipo === 'erro' ? 8000 : 4500}
              onOpenChange={(v) => { if (!v) setAvisos((x) => x.filter((y) => y.id !== a.id)); }}
              className={cn(
                'glass pointer-events-auto flex w-[min(92vw,380px)] items-start gap-3 rounded-lg border border-line p-3.5 pr-10 shadow-lg',
                'data-[state=open]:animate-[toast-in_220ms_ease-out] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)]',
              )}
            >
              <I aria-hidden className={cn('mt-0.5 size-5 shrink-0', a.tipo === 'ok' && 'text-[var(--st-confirmado)]',
                a.tipo === 'erro' && 'text-danger', a.tipo === 'info' && 'text-[var(--st-atendimento)]')} />
              <div className="min-w-0">
                <T.Title className="text-sm font-semibold text-ink">{a.titulo}</T.Title>
                {a.texto ? <T.Description className="mt-0.5 text-[0.8125rem] text-ink-2">{a.texto}</T.Description> : null}
              </div>
              <T.Close aria-label="Fechar aviso" className="absolute right-2 top-2 grid size-7 place-items-center rounded-md text-ink-3 hover:bg-surface-2">
                <X className="size-4" />
              </T.Close>
            </T.Root>
          );
        })}
        <T.Viewport className="fixed bottom-0 right-0 z-[60] m-0 flex list-none flex-col gap-2 p-4 outline-none sm:p-6" />
      </T.Provider>
    </ToastCtx.Provider>
  );
}

export function useAviso() {
  const c = useContext(ToastCtx);
  if (!c) throw new Error('useAviso fora do ToastProvider');
  return c.avisar;
}
