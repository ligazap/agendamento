import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

export const buttonVariants = cva(
  'relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium ' +
    'transition-[background-color,box-shadow,transform,color] duration-150 active:scale-[0.98] ' +
    'disabled:pointer-events-none disabled:opacity-55 [&_svg]:size-[1.1em] [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-brand text-brand-ink shadow-[0_1px_0_inset_oklch(1_0_0/0.18),var(--shadow-sm)] hover:bg-brand-strong',
        secondary: 'bg-surface text-ink border border-line shadow-sm hover:bg-surface-2 hover:border-line-strong',
        ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
        soft: 'bg-brand-soft text-brand-strong hover:bg-[color-mix(in_oklch,var(--brand-soft)_70%,var(--brand)_12%)]',
        danger: 'bg-danger text-white hover:brightness-95',
        link: 'h-auto px-0 text-brand-strong underline-offset-4 hover:underline active:scale-100',
      },
      size: {
        sm: 'h-[calc(var(--control-h)-8px)] px-3 text-[0.8125rem]',
        md: 'h-control px-4 text-sm',
        lg: 'h-[calc(var(--control-h)+8px)] px-5 text-base',
        icon: 'size-control',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Mostra o giro e desabilita enquanto salva. */
  carregando?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, carregando, disabled, children, type, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={asChild ? undefined : disabled || carregando}
        aria-busy={carregando || undefined}
        {...props}
      >
        {asChild ? children : <>{carregando ? <LoaderCircle className="animate-spin" aria-hidden /> : null}{children}</>}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
