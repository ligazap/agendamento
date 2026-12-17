import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { statusDe, TOM_CLASSES, type Tom } from '@/lib/status';

export function Badge({ tom = 'neutro', className, ...p }: HTMLAttributes<HTMLSpanElement> & { tom?: Tom }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium leading-5 whitespace-nowrap [&_svg]:size-3.5',
        TOM_CLASSES[tom], className,
      )}
      {...p}
    />
  );
}

/** Situação com cor fixa + ícone + texto (ver lib/status.ts). */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const s = statusDe(status);
  const Icone = s.icone;
  return (
    <Badge tom={s.tom} className={className}>
      <Icone aria-hidden strokeWidth={2.25} />
      {s.rotulo}
    </Badge>
  );
}
