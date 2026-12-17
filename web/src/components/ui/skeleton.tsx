import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/** Esqueleto de carregamento (brilho suave; parado com "reduzir movimento"). */
export function Skeleton({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn('skeleton rounded-md', className)} {...p} />;
}
