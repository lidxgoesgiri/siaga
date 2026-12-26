import { m } from 'motion/react'
import { useMemo } from 'react'
import type { HeroMessage } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { EASE } from '@/shared/motion/tokens'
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
        missed urgent posts is at most the share you picked. That fixes where the line sits before a single live post
        arrives.
      </p>
    ),
  },
  {
    title: 'Gate, summarize, audit',
    body: (
      <p>
        Posts above the line go to the dispatcher queue, requests for help on top. So does any post with a word such as
        “trapped”. The rest go to a low-priority summary, and a random 3% of them are pulled out for a person to label.
      </p>
    ),
  },
  {
    title: 'Extract, but only upward',
    body: (
      <p>
        An LLM reads the requests for help and the borderline posts for needs, places and head counts. It may lift a
        post into the queue, marked LLM, but never push one down. If it is slow, wrong or offline, the gate&apos;s bound still holds.
      </p>
    ),
  },
]

export function HowItWorks({ hero }: { hero: HeroState }) {
  const { reducedMotion } = useMotion()
  const messages = hero.status === 'ready' ? hero.source.data.messages : null
  return (
    <Section id="how-it-works" labelledBy="how-title">
      <div className="flex flex-col gap-14">
        <SectionHeading
          id="how-title"
          title="One small model, then arithmetic you can check."
          lead={
            <p>
              Four steps decide what a person reads. The language model works after them: it can lift a post, never push
              one down.
            </p>
          }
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
const H = 320
const TOP = 10
const BOTTOM = H - 10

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
  // Plain groups: on a phone there are four figures of 60 dots, too many for a motion element each.
  const transition = still ? undefined : 'transform calc(2 * var(--dur-emph)) var(--ease-in-out)'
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

  // The labels are HTML around the drawing, so they keep their size where the drawing shrinks.
  return (
    <div role="img" aria-label={STEPS[step].title} className="flex flex-col gap-2 text-xs">
      <p className="flex justify-between gap-4">
        <span className="text-ink-dim">score, log scale</span>
        {gated ? <span className="text-ink">Dispatcher queue</span> : null}
      </p>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full">
          {dots.map((d, i) => {
            const { x: tx, y: ty, lifted } = targets[i]
            const fill = d.m.is_p0 ? 'var(--emergency)' : 'var(--ink-dim)'
            return (
              <g key={d.m.id} style={{ transform: `translate(${tx}px, ${ty}px)`, transition }}>
                <circle r={d.m.is_p0 ? 4 : 3.4} fill={fill} opacity={gated && !d.m.passed && !lifted ? 0.45 : 1} />
                {gated && d.audit ? <circle r={7.5} fill="none" stroke="var(--verify)" strokeWidth={1.5} /> : null}
                {lifted ? <circle r={7.5} fill="none" stroke="var(--ink)" strokeWidth={1} /> : null}
              </g>
            )
          })}
        </svg>
        {/* As tall as the drawing, so moving it by a percentage puts its top edge at g = 1. */}
        {showLine ? (
          <m.div
            className="pointer-events-none absolute inset-0"
            initial={still ? false : { y: '0%' }}
            animate={{ y: `${(lineY / H) * 100}%` }}
            transition={still ? { duration: 0 } : { duration: 1.1, ease: EASE.out, delay: step === 1 ? 0.15 : 0 }}
          >
            <div className="absolute inset-x-0 -top-px h-0.5 bg-signal" />
            <span className="absolute -top-5 left-2 text-ink">the line</span>
          </m.div>
        ) : null}
      </div>
      {/* Keeps its line while empty: the pinned frame must not change height between steps. */}
      <p className="flex min-h-4 flex-wrap items-center gap-x-4 gap-y-1">
        {gated ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-verify">
              <span className="size-2.5 rounded-full border-[1.5px] border-verify" /> audit sample
            </span>
            {step >= 3 ? (
              <span className="inline-flex items-center gap-1.5 text-ink">
                <span className="size-2.5 rounded-full border border-ink" /> lifted by LLM, never lowered
              </span>
            ) : null}
            <span className="ml-auto text-ink-dim">Summary</span>
          </>
        ) : null}
      </p>
    </div>
  )
}
