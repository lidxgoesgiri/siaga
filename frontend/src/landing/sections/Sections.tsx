import { domMax, LazyMotion } from 'motion/react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import type { HeroState } from '../data/useHeroSample'
import { consoleHref } from '../links'
import { Architecture } from './Architecture'
import { ConsolePreview } from './ConsolePreview'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
import { Footer } from './Footer'
import { Guarantee } from './Guarantee'
import { HowItWorks } from './HowItWorks'
import { Problem } from './Problem'
import { Protocol } from './Protocol'

/** Sections 2 to 9 and the footer: the lazy chunk behind the hero. */
export default function Sections({ hero }: { hero: HeroState }) {
  const { animate } = useMotionPreference()
  const sample = hero.status === 'ready' ? hero.source.data : null
  return (
    <LazyMotion features={domMax} strict>
      <div data-paused={animate ? undefined : ''}>
        <Problem hero={hero} />
        <HowItWorks hero={hero} />
        <Guarantee modelId={sample?.model_id} />
        <Evidence />
        <Protocol />
        <FailSafe />
        <ConsolePreview consoleHref={consoleHref(sample?.event)} />
        <Architecture />
        <Footer />
      </div>
    </LazyMotion>
  )
}
