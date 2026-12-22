import { lazy, Suspense, useCallback, useState } from 'react'
import './landing.css'
import { Nav } from './components/Nav'
import { useHeroSample } from './data/useHeroSample'
import { Hero } from './hero/Hero'
import { useIdle } from './hooks/useIdle'
import { InUseContext, useIntent } from './hooks/useIntent'
import { useLenis } from './hooks/useLenis'
import { CONSOLE_HREF } from './links'
import { Footer } from './sections/Footer'

// Everything below the hero is one chunk, so the first load carries only the hero.
const Sections = lazy(() => import('./sections/Sections'))

const PLACEHOLDER = <div className="min-h-[100dvh]" />

export function LandingPage() {
  const hero = useHeroSample()
  // The sections load on the first sign of use or of interest in a link to one of them. On a page
  // that is only open they come in one by one, so find-in-page and screen readers reach them too.
  const { ready, trigger } = useIntent()
  const idle = useIdle(1500)
  const [sectionsMounted, setSectionsMounted] = useState(false)
  const onSectionsMount = useCallback(() => {
    setSectionsMounted(true)
    // Nothing is left to load, so the first scroll has nothing to do.
    trigger()
  }, [trigger])
  useLenis()
  return (
    <div className="landing relative isolate min-h-dvh pt-[57px]">
      <Nav consoleHref={CONSOLE_HREF} onIntent={trigger} sectionsMounted={sectionsMounted} />
      <main id="main">
        <Hero state={hero} />
        {ready || idle ? (
          <InUseContext value={ready}>
            <Suspense fallback={PLACEHOLDER}>
              <Sections hero={hero} onMount={onSectionsMount} />
            </Suspense>
          </InUseContext>
        ) : (
          PLACEHOLDER
        )}
      </main>
      <Footer onIntent={trigger} />
    </div>
  )
}
