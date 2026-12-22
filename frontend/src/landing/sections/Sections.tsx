import { domMax, LazyMotion } from 'motion/react'
import { memo, startTransition, useContext, useEffect, useState, type ReactElement } from 'react'
import type { HeroState } from '../data/useHeroSample'
import { useHashTarget } from '../hooks/useHashTarget'
import { whenIdle } from '../hooks/useIdle'
import { InUseContext } from '../hooks/useIntent'
import { CONSOLE_HREF } from '../links'
import { Architecture } from './Architecture'
import { ConsolePreview } from './ConsolePreview'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
import { Guarantee } from './Guarantee'
import { HowItWorks } from './HowItWorks'
import { Problem } from './Problem'
import { Protocol } from './Protocol'

/**
 * Sections 2 to 9: the lazy chunk behind the hero. `memo`, because drawing all of them again for
 * each state change of the page costs a slow phone a pause.
 */
export default memo(function Sections({
  hero,
  onMount,
  cameBackTo,
}: {
  hero: HeroState
  onMount: () => void
  cameBackTo?: string | null
}) {
  const sample = hero.status === 'ready' ? hero.source.data : null
  useHashTarget(cameBackTo)
  return (
    <LazyMotion features={domMax} strict>
      <Parts onMount={onMount}>
        {[
          <Problem key="problem" hero={hero} />,
          <HowItWorks key="how-it-works" hero={hero} />,
          <Guarantee key="guarantee" modelId={sample?.model_id} />,
          <Evidence key="evidence" />,
          <Protocol key="protocol" />,
          <FailSafe key="fail-safe" />,
          <ConsolePreview key="console-preview" consoleHref={CONSOLE_HREF} />,
          <Architecture key="architecture" />,
        ]}
      </Parts>
    </LazyMotion>
  )
})

/**
 * All parts at once on a page in use. On a page that is only open they come in one at a time while
 * the browser is idle, each as a transition, which React draws in slices: eight sections in one go
 * freeze a phone for a moment. The pause lets the results of one section arrive and be drawn before
 * the next. `onMount` runs once the last part is on the page. All of this lives here, below
 * LazyMotion, because LazyMotion draws all its motion elements again each time it renders.
 */
function Parts({ onMount, children }: { onMount: () => void; children: ReactElement[] }) {
  const inUse = useContext(InUseContext)
  const [count, setCount] = useState(1)
  const complete = inUse || count >= children.length
  useEffect(() => {
    if (!complete) return whenIdle(() => startTransition(() => setCount(count + 1)), 150)
    onMount()
  }, [complete, count, onMount])
  return complete ? children : children.slice(0, count)
}
