import { lazy, Suspense } from 'react'
import './landing.css'
import { Backdrop } from './backdrop/Backdrop'
import { Nav } from './components/Nav'
import { useHeroSample } from './data/useHeroSample'
import { Hero } from './hero/Hero'
import { useIntent } from './hooks/useIntent'
import { useLenis } from './hooks/useLenis'
import { consoleHref } from './links'

// Everything below the hero is one chunk, fetched when the visitor nears it. GSAP and the charts
// live there, so the first load carries only the hero.
const Sections = lazy(() => import('./sections/Sections'))

export function LandingPage() {
  const hero = useHeroSample()
  useLenis()
  const event = hero.status === 'ready' ? hero.source.data.event : null
  return (
    <div className="landing relative isolate min-h-dvh">
      <Backdrop />
      <Nav consoleHref={consoleHref(event)} />
      <main id="main">
        <Hero state={hero} />
        <BelowTheFold>
          <Sections hero={hero} />
        </BelowTheFold>
      </main>
    </div>
  )
}

/**
 * Loads the sections once the visitor shows intent to go past the hero: the first scroll, key
 * press or touch, or a link to an anchor further down. A page that is only opened (a link
 * preview, a lab test) runs the hero alone.
 */
function BelowTheFold({ children }: { children: React.ReactNode }) {
  const near = useIntent()
  return near ? (
    <Suspense fallback={<div className="min-h-[100dvh]" />}>{children}</Suspense>
  ) : (
    <div className="min-h-[100dvh]" />
  )
}
