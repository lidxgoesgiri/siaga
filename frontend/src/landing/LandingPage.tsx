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

function BelowTheFold({ children }: { children: React.ReactNode }) {
  const sentinel = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(() => typeof window !== 'undefined' && window.location.hash.length > 1)

  useEffect(() => {
    if (near) return
    const node = sentinel.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNear(true)
      },
      { rootMargin: '0px 0px 600px 0px' },
    )
    io.observe(node)
    return () => io.disconnect()
  }, [near])

  return (
    <>
      <div ref={sentinel} aria-hidden="true" />
      {near ? (
        <Suspense fallback={<div className="min-h-[100dvh]" />}>{children}</Suspense>
      ) : (
        <div className="min-h-[100dvh]" />
      )}
    </>
  )
}
