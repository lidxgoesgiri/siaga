import { lazy, Suspense, useCallback, useState } from 'react'
import { cn } from '@/shared/lib/utils'
import './landing.css'
import { Nav } from './components/Nav'
import { allDrawn } from './data/useAsyncData'
import { useHeroSample } from './data/useHeroSample'
import { Hero } from './hero/Hero'
import { useCameBackTo } from './hooks/useCameBackTo'
import { useIdle } from './hooks/useIdle'
import { InUseContext, useIntent } from './hooks/useIntent'
import { useLenis } from './hooks/useLenis'
import { CONSOLE_HREF } from './links'
import { Footer } from './sections/Footer'

// Everything below the hero is one chunk, so the first load carries only the hero.
const Sections = lazy(() => import('./sections/Sections'))

export function LandingPage() {
  const hero = useHeroSample()
  // The sections load on the first sign of use or of interest in a link to one of them. On a page
  // that is only open they come in one by one, so find-in-page and screen readers reach them too.
  const { ready, trigger } = useIntent()
  const idle = useIdle(1500)
  const [sectionsMounted, setSectionsMounted] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const cameBackTo = useCameBackTo()
  const onSectionsMount = useCallback(() => {
    setSectionsMounted(true)
    // Nothing is left to load, so the first scroll has nothing to do.
    trigger()
    void allDrawn().then(() => setDrawn(true))
  }, [trigger])
  const filled = drawn && hero.status !== 'loading'
  useLenis()
  return (
    <div className="landing relative isolate min-h-dvh pt-[57px]">
      <Nav consoleHref={CONSOLE_HREF} onIntent={trigger} sectionsMounted={sectionsMounted} />
      {/* Longer than all sections together (23,100px at 280px wide) until they and their results are
          drawn. On a shorter page a reload, Back or a quick flick stops at the footer, which the
          browser then follows down. The place the router returns to is meant for the whole page, so
          the browser must not move it along with the sections that come in above it. */}
      <main id="main" className={filled ? undefined : cn('min-h-[24500px]', cameBackTo !== null && '[overflow-anchor:none]')}>
        <Hero state={hero} />
        {ready || idle ? (
          <InUseContext value={ready}>
            <Suspense>
              <Sections hero={hero} onMount={onSectionsMount} cameBackTo={cameBackTo} />
            </Suspense>
          </InUseContext>
        ) : null}
      </main>
      <Footer onIntent={trigger} />
    </div>
  )
}
