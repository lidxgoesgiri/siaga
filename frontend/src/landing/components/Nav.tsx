import { Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { SkipLink } from '@/shared/components/SkipLink'
import { ThemeToggle } from '@/shared/components/ThemeToggle'
import { useDismiss } from '@/shared/hooks/use-dismiss'
import { Button } from '@/shared/ui/button'

const SECTIONS = [
  { id: 'agent', label: 'Agent' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'guarantee', label: 'Guarantee' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'architecture', label: 'Architecture' },
]

/** The listed section that crosses the middle of the screen, once the sections are on the page. */
function useActiveSection(mounted: boolean): string | null {
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    if (!mounted) return
    const crossing = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (isIntersecting) crossing.add(target.id)
          else crossing.delete(target.id)
        }
        setActive(SECTIONS.find(({ id }) => crossing.has(id))?.id ?? null)
      },
      { rootMargin: '-45% 0px -54% 0px' },
    )
    for (const { id } of SECTIONS) {
      const section = document.getElementById(id)
      if (section) observer.observe(section)
    }
    return () => observer.disconnect()
  }, [mounted])
  return active
}

export function Nav({
  consoleHref,
  onIntent,
  sectionsMounted = false,
}: {
  consoleHref: string
  /** The visitor points at, focuses or presses something in the nav, so the sections should load. */
  onIntent?: () => void
  sectionsMounted?: boolean
}) {
  const [open, setOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const active = useActiveSection(sectionsMounted)

  useDismiss(headerRef, open, (byEscape) => {
    setOpen(false)
    if (byEscape) toggleRef.current?.focus()
  })

  return (
    // Fixed, not sticky: Chrome scrolls the page up by the scroll padding each time a control inside
    // a sticky header gets the focus. The page leaves 57px free for it.
    <header ref={headerRef} className="fixed inset-x-0 top-0 z-40 border-b border-border/60 bg-canvas">
      <SkipLink href="#main">Skip to content</SkipLink>
      <nav
        aria-label="Main"
        className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8"
        onPointerOver={onIntent}
        onFocus={onIntent}
        onClick={onIntent}
      >
        <Link to="/" aria-label="Siaga home" className="inline-flex min-h-9 items-center pointer-coarse:min-h-11">
          {/* Under 360px the row has no room for the word beside the three controls. */}
          <SiagaLogo size="md" className="max-[360px]:[&>span]:hidden" />
        </Link>
        <ul className="ml-3 hidden items-center gap-3 text-sm text-ink-dim md:flex">
          {SECTIONS.map((section) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={active === section.id ? 'location' : undefined}
                className="inline-flex min-h-9 items-center px-1 decoration-2 underline-offset-8 transition-colors duration-(--dur-micro) hover:text-ink aria-[current=location]:text-ink aria-[current=location]:underline pointer-coarse:min-h-11"
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          {/* Secondary: the yellow console button is the one in the hero. */}
          <Link
            to={consoleHref}
            viewTransition
            className="inline-flex h-9 items-center rounded-md border border-input bg-surface px-3 text-sm font-semibold whitespace-nowrap text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised pointer-coarse:min-h-11"
          >
            Open live console
          </Link>
          <Button
            ref={toggleRef}
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen(!open)}
          >
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </Button>
        </div>
        <ul
          id="mobile-nav"
          hidden={!open}
          className="absolute inset-x-0 top-full border-b border-border bg-canvas px-4 py-2 sm:px-6 md:hidden"
        >
          {SECTIONS.map((section) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={active === section.id ? 'location' : undefined}
                className="flex min-h-11 items-center text-ink decoration-2 underline-offset-8 aria-[current=location]:underline"
                onClick={() => setOpen(false)}
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div aria-hidden="true" className="landing-progress absolute inset-x-0 -bottom-px h-0.5 bg-ink-dim/70" />
    </header>
  )
}
