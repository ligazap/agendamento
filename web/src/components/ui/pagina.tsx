import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Título da tela, com a trilha e as ações à direita. */
export function CabecalhoPagina({ titulo, descricao, trilha, acoes, className }: {
  titulo: ReactNode; descricao?: ReactNode; trilha?: ReactNode; acoes?: ReactNode; className?: string;
}) {
  return (
    <header className={cn('mb-6 flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {trilha ? <p className="mb-1.5 text-xs font-medium text-ink-3">{trilha}</p> : null}
        <h1 className="text-[1.65rem] font-[720] tracking-[-0.025em] text-ink sm:text-[1.9rem]">{titulo}</h1>
        {descricao ? <p className="mt-1.5 max-w-2xl text-sm text-ink-2">{descricao}</p> : null}
      </div>
      {acoes ? <div className="flex flex-wrap gap-2">{acoes}</div> : null}
    </header>
  );
}

/** Estado vazio com ícone e uma frase do que fazer. */
export function Vazio({ icone, titulo, texto, acao, className }: { icone?: ReactNode; titulo: ReactNode; texto?: ReactNode; acao?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface/60 px-6 py-12 text-center', className)}>
      {icone ? <span className="mb-3 grid size-12 place-items-center rounded-full bg-brand-soft text-brand-strong [&_svg]:size-6">{icone}</span> : null}
      <p className="font-semibold text-ink">{titulo}</p>
      {texto ? <p className="mt-1 max-w-md text-sm text-ink-3">{texto}</p> : null}
      {acao ? <div className="mt-4">{acao}</div> : null}
    </div>
  );
}
