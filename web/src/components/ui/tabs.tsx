import type { ComponentProps } from 'react';
import { Tabs as R } from 'radix-ui';
import { cn } from '@/lib/cn';

export const Tabs = R.Root;
export function TabsList({ className, ...p }: ComponentProps<typeof R.List>) {
  return <R.List className={cn('inline-flex items-center gap-1 rounded-md bg-surface-2 p-1', className)} {...p} />;
}
export function TabsTrigger({ className, ...p }: ComponentProps<typeof R.Trigger>) {
  return (
    <R.Trigger
      className={cn(
        'inline-flex h-[calc(var(--control-h)-10px)] items-center gap-1.5 rounded-[7px] px-3 text-[0.8125rem] font-medium text-ink-3',
        'transition-colors hover:text-ink data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-sm',
        className,
      )}
      {...p}
    />
  );
}
export function TabsContent({ className, ...p }: ComponentProps<typeof R.Content>) {
  return <R.Content className={cn('mt-3 outline-none', className)} {...p} />;
}
