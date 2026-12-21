import { Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { Button } from '@/shared/ui/button'

const SECTIONS = [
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

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      toggleRef.current?.focus()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  return (
    // Fixed, not sticky: Chrome scrolls the page up by the scroll padding each time a control inside
    // a sticky header gets the focus. The page leaves 57px free for it.
    <header
      ref={headerRef}
      className="fixed inset-x-0 top-0 z-40 border-b border-border/60 bg-canvas"
      onBlur={(event) => {
        // Safari reports no next element when a link is pressed; closing then would swallow the press.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <a
        href="#main"
        className="sr-only rounded-md bg-signal px-3 py-2 font-semibold text-canvas focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <nav
        aria-label="Main"
        className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8"
        onPointerOver={onIntent}
        onFocus={onIntent}
        onClick={onIntent}
      >
        <Link to="/" aria-label="Siaga home" className="inline-flex min-h-9 items-center pointer-coarse:min-h-11">
          <SiagaLogo size="md" />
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
