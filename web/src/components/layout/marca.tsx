import { cn } from '@/lib/cn';

/** Marca do LigaSystem: um traço de pulso (ECG) que se desenha uma vez ao abrir. */
export function Marca({ className, compacta }: { className?: string; compacta?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span className="relative grid size-9 place-items-center overflow-hidden rounded-[11px] bg-[linear-gradient(140deg,oklch(0.44_0.095_249)_0%,oklch(0.29_0.078_252)_100%)] shadow-[0_6px_16px_-6px_oklch(0.29_0.078_252)] ring-1 ring-[oklch(1_0_0/0.14)]">
        <svg viewBox="0 0 36 36" className="size-9" aria-hidden>
          <path d="M4 20h7l3-8 4.5 14 3.5-10 2 4h8" fill="none" stroke="var(--pulse)" strokeWidth="2.6" strokeLinecap="round"
            strokeLinejoin="round" pathLength={1} className="marca-pulso" />
        </svg>
      </span>
      {compacta ? null : (
        <span className="leading-none">
          <span className="block text-[1.05rem] font-[750] tracking-[-0.02em] text-ink">Liga<span className="text-brand">System</span></span>
          <span className="mt-1 block text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-ink-3">Gestão hospitalar</span>
        </span>
      )}
    </span>
  );
}
