import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import './landing.css'
import { Nav } from './components/Nav'
import { useHeroSample } from './data/useHeroSample'
import { Hero } from './hero/Hero'
import { useLenis } from './hooks/useLenis'
import { consoleHref } from './links'

// Everything below the hero is one chunk, fetched when the visitor nears it. GSAP, the glyph
// background and the charts live there, so the first load carries only the hero.
const Sections = lazy(() => import('./sections/Sections'))

export function LandingPage() {
  const hero = useHeroSample()
  useLenis()
  const event = hero.status === 'ready' ? hero.source.data.event : null
  return (
    <div className="landing min-h-dvh">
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
  const [near, setNear] = useState(() => typeof window !== 'undefined' && window.location.hash.length > 1)
  const startY = useRef(0)

  useEffect(() => {
    if (near) return
    startY.current = window.scrollY
    const load = () => setNear(true)
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY.current) > 4) load()
    }
    const options = { passive: true } as const
    window.addEventListener('scroll', onScroll, options)
    window.addEventListener('wheel', load, options)
    window.addEventListener('touchmove', load, options)
    window.addEventListener('keydown', load)
    window.addEventListener('hashchange', load)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('wheel', load)
      window.removeEventListener('touchmove', load)
      window.removeEventListener('keydown', load)
      window.removeEventListener('hashchange', load)
    }
  }, [near])

  return (
    <>
      {near ? (
        <Suspense fallback={<div className="min-h-[100dvh]" />}>{children}</Suspense>
      ) : (
        <div className="min-h-[100dvh]" />
      )}
    </>
  )
}
