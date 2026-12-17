import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

const controle =
  'w-full min-w-0 rounded-md border border-line bg-surface px-3 text-sm text-ink shadow-[inset_0_1px_1px_oklch(0.3_0.03_235/0.04)] ' +
  'transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-line-strong ' +
  'focus-visible:outline-none focus-visible:border-focus focus-visible:ring-4 focus-visible:ring-[color-mix(in_oklch,var(--focus)_22%,transparent)] ' +
  'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3 aria-invalid:border-danger';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(controle, 'h-control', className)} {...p} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(controle, 'min-h-20 py-2', className)} {...p} />
));
Textarea.displayName = 'Textarea';

/** Select nativo com o visual do sistema: no celular abre o seletor do próprio aparelho. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, ref) => (
  <div className="relative">
    <select ref={ref} className={cn(controle, 'h-control appearance-none pr-9', className)} {...p}>
      {children}
    </select>
    <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
  </div>
));
Select.displayName = 'Select';

/** Campo com rótulo, dica e erro ligados por id (leitor de tela lê tudo junto). */
export function Field({
  rotulo, dica, erro, obrigatorio, className, children,
}: {
  rotulo: ReactNode; dica?: ReactNode; erro?: ReactNode; obrigatorio?: boolean; className?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean; required?: boolean }) => ReactNode;
}) {
  const id = useId();
  const desc = [dica ? `${id}-dica` : '', erro ? `${id}-erro` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[0.8125rem] font-medium text-ink-2">
        {rotulo}
        {obrigatorio ? <span className="ml-0.5 text-danger" aria-hidden>*</span> : null}
      </label>
      {children({ id, 'aria-describedby': desc, 'aria-invalid': erro ? true : undefined, required: obrigatorio })}
      {dica && !erro ? <p id={`${id}-dica`} className="text-xs text-ink-3">{dica}</p> : null}
      {erro ? <p id={`${id}-erro`} role="alert" className="text-xs font-medium text-danger">{erro}</p> : null}
    </div>
  );
}
