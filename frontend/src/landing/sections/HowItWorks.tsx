import { m } from 'motion/react'
import { useMemo } from 'react'
import type { HeroMessage } from '@/contract'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { DURATION_MS, EASE } from '@/shared/motion/tokens'
import { Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import type { HeroState } from '../data/useHeroSample'
import { gDomain } from '../hero/flow'
import { StickyScroll, type StickyStep } from '../vendor/aceternity/sticky-scroll-reveal/sticky-scroll-reveal'

const STEPS: StickyStep[] = [
  {
    title: 'Score every post',
    body: (
      <p>
        A sentence embedding and one logistic regression give each post two scores: s₀, how likely it is urgent (hurt,
        missing, or asking for help), and s₁, how likely it is a request for help. Both scales run up the chart.
      </p>
    ),
  },
  {
    title: 'Calibrate the threshold',
    body: (
      <p>
        On calibration posts the model never trained on, the threshold moves down until the upper confidence bound on
        missed urgent posts is at most α. That fixes where the line sits before a single live post arrives.
      </p>
    ),
  },
  {
    title: 'Gate, summarize, audit',
    body: (
      <p>
        Posts above the line go to the dispatcher queue. The rest go to a low-priority summary, and a random 3% of them
        are pulled out for a person to label, so missed posts show up in the live numbers.
      </p>
    ),
  },
  {
    title: 'Extract, but only upward',
    body: (
      <p>
        An LLM reads queued and summary posts for needs, places and head counts. It may lift a post into the queue,
        marked LLM, but never push one down. If it is slow, wrong or offline, the gate&apos;s bound still holds.
      </p>
    ),
  },
]

export function HowItWorks({ hero }: { hero: HeroState }) {
  const { reducedMotion } = useMotionPreference()
  const messages = hero.status === 'ready' ? hero.source.data.messages : null
  return (
    <Section id="how-it-works" labelledBy="how-title">
      <div className="flex flex-col gap-14">
        <SectionHeading
          id="how-title"
          title="Four steps, and only the first one is a model."
          lead={<p>The rest is arithmetic you can check, and a rule the LLM cannot break.</p>}
        />
        <StickyScroll
          steps={STEPS}
          pinned={!reducedMotion}
          visual={(index, still) => (messages ? <StepVisual step={index} messages={messages} still={still} /> : null)}
        />
      </div>
    </Section>
  )
}

const W = 520
const H = 360
const TOP = 30
const BOTTOM = H - 30

interface VisualDot {
  m: HeroMessage
  x: number
  y: number
  audit: boolean
  promote: boolean
}

/** About 60 posts from the hero sample, spread over the score range, with stable positions. */
function useVisualDots(messages: readonly HeroMessage[]) {
  return useMemo(() => {
    const domain = gDomain(messages)
    const yOf = (g: number) => {
      const v = Math.min(Math.max(Math.log10(Math.max(g, 1e-6)), domain[0]), domain[1])
      return BOTTOM - ((v - domain[0]) / (domain[1] - domain[0])) * (BOTTOM - TOP)
    }
    const sorted = [...messages].sort((a, b) => a.t - b.t)
    const stride = Math.max(1, Math.floor(sorted.length / 60))
    const picked = sorted.filter((_, i) => i % stride === 0).slice(0, 60)
    const below = picked.filter((p) => !p.passed)
    // Illustration of the mechanism: every 33rd post below the line is the audit sample (3%), and the
    // two below-line posts closest to the line are the ones the LLM lifts.
    const auditIds = new Set(below.filter((_, i) => i % 33 === 5).map((p) => p.id))
    const promoteIds = new Set([...below].sort((a, b) => b.g - a.g).slice(0, 2).map((p) => p.id))
    const dots: VisualDot[] = picked.map((p, i) => ({
      m: p,
      x: 24 + (i / Math.max(picked.length - 1, 1)) * (W * 0.58 - 24),
      y: yOf(p.g),
      audit: auditIds.has(p.id),
      promote: promoteIds.has(p.id),
    }))
    return { dots, lineY: yOf(1) }
  }, [messages])
}

function StepVisual({ step, messages, still }: { step: number; messages: readonly HeroMessage[]; still: boolean }) {
  const { dots, lineY } = useVisualDots(messages)
  const transition = still
    ? { duration: 0 }
    : { duration: (DURATION_MS.emph * 2) / 1000, ease: EASE.inOut }
  const gated = step >= 2
  const showLine = step >= 1
  const targets = useMemo(() => {
    const isLifted = (d: VisualDot) => step >= 3 && d.promote
    const queue = dots.filter((d) => d.m.passed || isLifted(d))
    const summary = dots.filter((d) => !(d.m.passed || isLifted(d)))
    return dots.map((d) => {
      const lifted = isLifted(d)
      if (!gated) return { x: d.x, y: d.y, lifted }
      const inQueue = d.m.passed || lifted
      const slot = inQueue ? queue.indexOf(d) : summary.indexOf(d)
      const col = W * 0.66 + (slot % 12) * 13
      const row = Math.floor(slot / 12) * 13
      return { x: col, y: inQueue ? lineY - 16 - row : lineY + 22 + row, lifted }
    })
  }, [dots, gated, lineY, step])

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={STEPS[step].title}>
      {gated ? (
        <g className="text-[11px]">
          <text x={W - 12} y={18} textAnchor="end" className="fill-ink">
            Dispatcher queue
          </text>
          <text x={W - 12} y={H - 8} textAnchor="end" className="fill-ink-dim">
            Summary
          </text>
        </g>
      ) : null}
      <text x={12} y={18} className="fill-ink-dim text-[11px]">
        gate score, log scale
      </text>
      {dots.map((d, i) => {
        const { x: tx, y: ty, lifted } = targets[i]
        const fill = d.m.is_p0 ? '#FF5B3A' : '#9AA3AF'
        return (
          <m.g key={d.m.id} initial={false} animate={{ x: tx, y: ty }} transition={transition}>
            <circle r={d.m.is_p0 ? 4 : 3.4} fill={fill} opacity={gated && !d.m.passed && !lifted ? 0.45 : 1} />
            {gated && d.audit ? <circle r={7.5} fill="none" stroke="#5CC8E0" strokeWidth={1.5} /> : null}
            {lifted ? (
              <g>
                <circle r={7.5} fill="none" stroke="#ECEEF1" strokeWidth={1} />
              </g>
            ) : null}
          </m.g>
        )
      })}
      {showLine ? (
        <m.g
          initial={still ? false : { y: TOP - 10 }}
          animate={{ y: lineY }}
          transition={still ? { duration: 0 } : { duration: 1.1, ease: EASE.out, delay: step === 1 ? 0.15 : 0 }}
        >
          <line x1={0} x2={W} y1={0} y2={0} stroke="#FFD23F" strokeWidth={2} />
          <text x={8} y={-7} className="fill-signal font-mono text-[12px]">
            τ
          </text>
        </m.g>
      ) : null}
      {gated ? (
        <g className="text-[11px]">
          <circle cx={16} cy={H - 12} r={5} fill="none" stroke="#5CC8E0" strokeWidth={1.5} />
          <text x={26} y={H - 8} className="fill-verify">
            audit sample
          </text>
          {step >= 3 ? (
            <>
              <circle cx={130} cy={H - 12} r={5} fill="none" stroke="#ECEEF1" />
              <text x={140} y={H - 8} className="fill-ink">
                lifted by LLM, never lowered
              </text>
            </>
          ) : null}
        </g>
      ) : null}
    </svg>
  )
}
