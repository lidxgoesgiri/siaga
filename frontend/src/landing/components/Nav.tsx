import { Link } from 'react-router'
import { SiagaLogo } from '@/shared/components/SiagaLogo'

const SECTIONS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'guarantee', label: 'Guarantee' },
  { id: 'evidence', label: 'Evidence' },
]

export function Nav({ consoleHref }: { consoleHref: string }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-canvas">
      <a
        href="#main"
        className="sr-only rounded-md bg-signal px-3 py-2 font-semibold text-canvas focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <nav aria-label="Main" className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Link to="/" aria-label="Siaga home" className="inline-flex min-h-9 items-center pointer-coarse:min-h-11">
          <SiagaLogo size="md" />
        </Link>
        <ul className="ml-4 hidden items-center gap-5 text-sm text-ink-dim md:flex">
          {SECTIONS.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`} className="transition-colors duration-(--dur-micro) hover:text-ink">
                {section.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-2">
          <Link
            to={consoleHref}
            viewTransition
            className="hidden h-9 items-center rounded-md bg-signal px-3 text-sm font-semibold text-canvas transition-opacity duration-(--dur-micro) hover:opacity-90 sm:inline-flex"
          >
            Open console
          </Link>
        </div>
      </nav>
      <div aria-hidden="true" className="landing-progress absolute inset-x-0 -bottom-px h-0.5 bg-signal" />
    </header>
  )
}
