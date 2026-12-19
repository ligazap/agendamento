import type { ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Janela modal acessível (Radix): foco preso dentro, Esc fecha, o resto da tela fica inerte.
 * No celular vira uma folha que sobe de baixo.
 */
export function Modal({
  aberto, aoMudar, titulo, descricao, children, rodape, largura = 'md',
}: {
  aberto: boolean; aoMudar: (v: boolean) => void; titulo: ReactNode; descricao?: ReactNode; children?: ReactNode; rodape?: ReactNode;
  largura?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const w = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-6xl' }[largura];
  return (
    <D.Root open={aberto} onOpenChange={aoMudar}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[oklch(0.2_0.03_235/0.42)] backdrop-blur-[3px] data-[state=open]:animate-[fade-in_180ms_ease-out]" />
        <D.Content
          className={cn(
            'fixed z-50 flex max-h-[92dvh] w-full flex-col overflow-hidden border border-line bg-surface shadow-lg outline-none',
            'inset-x-0 bottom-0 rounded-t-xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl',
            'data-[state=open]:animate-[modal-in_220ms_cubic-bezier(0.2,0.9,0.3,1.2)]',
            w,
          )}
          {...(descricao ? {} : { 'aria-describedby': undefined })}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-pad py-4">
            <div className="min-w-0">
              <D.Title className="text-lg font-semibold text-ink">{titulo}</D.Title>
              {descricao ? <D.Description className="mt-1 text-sm text-ink-3">{descricao}</D.Description> : null}
            </div>
            <D.Close className="-mr-1 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Fechar">
              <X className="size-5" />
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-pad py-4">{children}</div>
          {rodape ? <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 px-pad py-3">{rodape}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
