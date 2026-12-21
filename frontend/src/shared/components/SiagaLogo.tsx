import { cn } from '@/shared/lib/utils'

export interface BrandMarkProps {
  /** Width and height in CSS pixels. */
  size?: number
  /** "mono" is the bare mark in currentColor, for places with one colour only. */
  variant?: 'color' | 'mono'
  className?: string
}

/**
 * The Siaga mark: an S cut by the τ line, its upper right end red for the urgent posts above it.
 * Decorative, so the link or heading around it carries the name. public/favicon.svg and
 * landing/og/og.html draw the same paths.
 */
export function BrandMark({ size = 26, variant = 'color', className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0', className)}
    >
      {variant === 'mono' ? (
        <>
          <path d="M25.5 5.5H10.5C8.015 5.5 6 7.515 6 10V13.25H10.75V10.25H25.5V5.5Z" fill="currentColor" />
          <rect x="3.5" y="14.625" width="25" height="2.75" fill="currentColor" />
          <path
            d="M6.5 26.5H21.5C23.985 26.5 26 24.485 26 22V18.75H21.25V21.75H6.5V26.5Z"
            fill="currentColor"
            fillOpacity="0.58"
          />
        </>
      ) : (
        <>
          <rect width="32" height="32" rx="7" fill="var(--surface, #12151A)" />
          <rect x="0.5" y="0.5" width="31" height="31" rx="6.5" stroke="var(--border, #2A3039)" />
          <path d="M24 7H11C9.067 7 7.5 8.567 7.5 10.5V13.25H11.75V10.75H24V7Z" fill="var(--ink, #ECEEF1)" />
          <rect x="20.5" y="7" width="3.5" height="3.75" fill="var(--emergency, #FF5B3A)" />
          <rect x="5" y="14.75" width="22" height="2.5" fill="var(--signal, #FFD23F)" />
          <path d="M8 25H21C22.933 25 24.5 23.433 24.5 21.5V18.75H20.25V21.25H8V25Z" fill="var(--ink-dim, #9AA3AF)" />
        </>
      )}
    </svg>
  )
}

const SIZE = {
  sm: { mark: 22, word: 'text-xl' },
  md: { mark: 26, word: 'text-2xl' },
  lg: { mark: 32, word: 'text-3xl' },
} as const

export interface SiagaLogoProps {
  size?: keyof typeof SIZE
  showWordmark?: boolean
  className?: string
}

/** The mark with the lowercase wordmark, the same on the landing page, the console and the footer. */
export function SiagaLogo({ size = 'md', showWordmark = true, className }: SiagaLogoProps) {
  const { mark, word } = SIZE[size]
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <BrandMark size={mark} />
      {showWordmark && (
        <span
          translate="no"
          // Barlow sits low in its line box: the lift puts the letters level with the mark.
          className={cn('-translate-y-[0.12em] font-display leading-none font-semibold tracking-[-0.01em] text-ink', word)}
        >
          siaga
        </span>
      )}
    </span>
  )
}
