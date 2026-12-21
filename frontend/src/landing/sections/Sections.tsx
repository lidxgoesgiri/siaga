import { domMax, LazyMotion } from 'motion/react'
import { useEffect } from 'react'
import type { HeroState } from '../data/useHeroSample'
import { useHashTarget } from '../hooks/useHashTarget'
import { CONSOLE_HREF } from '../links'
import { Architecture } from './Architecture'
import { ConsolePreview } from './ConsolePreview'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
import { Guarantee } from './Guarantee'
import { HowItWorks } from './HowItWorks'
import { Problem } from './Problem'
import { Protocol } from './Protocol'
import { useRefreshOnGrowth } from './gsap'

/** Sections 2 to 9: the lazy chunk behind the hero. */
export default function Sections({ hero, onMount }: { hero: HeroState; onMount: () => void }) {
  const sample = hero.status === 'ready' ? hero.source.data : null
  useEffect(onMount, [onMount])
  useHashTarget()
  useRefreshOnGrowth()
  return (
    <LazyMotion features={domMax} strict>
      <Problem hero={hero} />
      <HowItWorks hero={hero} />
      <Guarantee modelId={sample?.model_id} />
      <Evidence />
      <Protocol />
      <FailSafe />
      <ConsolePreview consoleHref={CONSOLE_HREF} />
      <Architecture />
    </LazyMotion>
  )
}
