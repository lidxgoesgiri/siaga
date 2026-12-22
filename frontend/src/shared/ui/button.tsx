import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/shared/lib/utils'

/*
  Buttons from DESIGN.md: one primary (signal yellow) per view, secondary for everything else.
  Disabled buttons use aria-disabled, not disabled, so they stay focusable and can explain why.
  Hover cross-fades an overlay and press scales to 0.98; only opacity and transform animate.
*/
const buttonVariants = cva(
  [
    'relative inline-flex select-none items-center justify-center gap-2 overflow-hidden rounded-md',
    'border text-sm font-semibold leading-tight whitespace-nowrap',
    'transition-transform duration-[var(--dur-micro)] ease-out active:scale-[0.98]',
    'before:pointer-events-none before:absolute before:inset-0 before:bg-ink before:opacity-0',
    'before:transition-opacity before:duration-[var(--dur-micro)] hover:before:opacity-[0.08]',
    'aria-disabled:cursor-not-allowed aria-disabled:active:scale-100 aria-disabled:hover:before:opacity-0',
    '[&_svg]:size-4 [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        primary:
          'border-signal bg-primary text-primary-foreground hover:before:opacity-[0.12] aria-disabled:border-border aria-disabled:bg-canvas aria-disabled:text-ink-dim',
        secondary:
          'border-input bg-surface text-ink aria-disabled:border-border aria-disabled:bg-canvas aria-disabled:text-ink-dim',
        ghost: 'border-transparent bg-transparent text-ink aria-disabled:text-ink-dim',
      },
      size: {
        default: 'h-9 px-4 pointer-coarse:min-h-11',
        sm: 'h-9 px-3 text-xs pointer-coarse:min-h-11',
        icon: 'size-9 pointer-coarse:size-11',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'default' },
  },
)

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Turns the button off but keeps it focusable; say why in nearby text linked with aria-describedby. */
  softDisabled?: boolean
}

export function Button({ className, variant, size, softDisabled = false, onClick, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      aria-disabled={softDisabled || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      onClick={softDisabled ? (event) => event.preventDefault() : onClick}
      {...props}
    />
  )
}
