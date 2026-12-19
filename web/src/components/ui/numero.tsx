import type { ReactNode } from 'react';
import { animate, useMotionValue, useTransform, motion, useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { cn } from '@/lib/cn';
import { TOM_COR, type Tom } from '@/lib/status';

/** Número que conta até o valor ao aparecer (parado com "reduzir movimento"). */
export function NumeroAnimado({ valor, className }: { valor: number; className?: string }) {
  const reduzir = useReducedMotion();
  const mv = useMotionValue(reduzir ? valor : 0);
  const txt = useTransform(mv, (v) => Math.round(v).toLocaleString('pt-BR'));
  useEffect(() => {
    if (reduzir) { mv.set(valor); return; }
    const c = animate(mv, valor, { duration: 0.8, ease: [0.2, 0.8, 0.2, 1] });
    return () => c.stop();
  }, [valor, mv, reduzir]);
  return <motion.span className={cn('tabular', className)}>{txt}</motion.span>;
}

/** Card de número do dia: rótulo, valor grande, detalhe e um traço de cor do tom. */
export function CardNumero({ rotulo, valor, detalhe, tom = 'livre', icone, children }: {
  rotulo: string; valor: number; detalhe?: ReactNode; tom?: Tom; icone?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-surface p-pad shadow-sm">
      <span aria-hidden className="absolute inset-x-0 top-0 h-[3px]" style={{ background: `linear-gradient(90deg, ${TOM_COR[tom]}, transparent)` }} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[0.8125rem] font-medium text-ink-3">{rotulo}</p>
        {icone ? <span className="text-ink-3 [&_svg]:size-4" style={{ color: TOM_COR[tom] }}>{icone}</span> : null}
      </div>
      <p className="mt-2 text-[2rem] font-[680] leading-none tracking-[-0.03em] text-ink"><NumeroAnimado valor={valor} /></p>
      {detalhe ? <p className="mt-2 text-xs text-ink-3">{detalhe}</p> : null}
      {children}
    </div>
  );
}
