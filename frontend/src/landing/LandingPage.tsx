import { lazy, Suspense, useCallback, useState } from 'react'
import './landing.css'
import { Backdrop } from './backdrop/Backdrop'
import { Nav } from './components/Nav'
import { useHeroSample } from './data/useHeroSample'
import { Hero } from './hero/Hero'
import { useIntent } from './hooks/useIntent'
import { useLenis } from './hooks/useLenis'
import { CONSOLE_HREF } from './links'
import { Footer } from './sections/Footer'

// Everything below the hero is one chunk, fetched when the visitor nears it. GSAP and the charts
// live there, so the first load carries only the hero.
const Sections = lazy(() => import('./sections/Sections'))

const PLACEHOLDER = <div className="min-h-[100dvh]" />

export function LandingPage() {
  const hero = useHeroSample()
  // The sections load on the first sign of use, on interest in a link to one of them, or once the
  // hero has been up for a moment, so find-in-page and screen readers reach them too.
  const { ready, trigger } = useIntent({ idleMs: 1500 })
  const [sectionsMounted, setSectionsMounted] = useState(false)
  const onSectionsMount = useCallback(() => setSectionsMounted(true), [])
  useLenis()
  return (
    <div className="landing relative isolate min-h-dvh pt-[57px]">
      <Backdrop />
      <Nav consoleHref={CONSOLE_HREF} onIntent={trigger} sectionsMounted={sectionsMounted} />
      <main id="main">
        <Hero state={hero} />
        {ready ? (
          <Suspense fallback={PLACEHOLDER}>
            <Sections hero={hero} onMount={onSectionsMount} />
          </Suspense>
        ) : (
          PLACEHOLDER
        )}
      </main>
      <Footer onIntent={trigger} />
    </div>
  )
}
