import type { ReactElement, ReactNode } from 'react';
import { Tooltip } from 'radix-ui';

/** Dica curta ao passar o mouse ou focar com o teclado. O nome acessível continua no próprio botão (aria-label). */
export function Dica({ texto, lado = 'bottom', children }: { texto: ReactNode; lado?: 'top' | 'right' | 'bottom' | 'left'; children: ReactElement }) {
  return (
    <Tooltip.Provider delayDuration={250} skipDelayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side={lado} sideOffset={6}
            className="z-[80] rounded-md bg-[oklch(0.24_0.04_252)] px-2.5 py-1.5 text-xs font-medium text-white shadow-lg data-[state=delayed-open]:animate-[fade-in_120ms]">
            {texto}
            <Tooltip.Arrow className="fill-[oklch(0.24_0.04_252)]" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
