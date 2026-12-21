import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import type { LoeoResult, LoeoResults } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { DURATION_MS, EASE, exitDuration } from '@/shared/motion/tokens'
import { cn } from '@/shared/lib/utils'
import { NotRun, Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { alphaLabel, percent } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { loadBaselines, loadLoeo } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'

interface Pair {
  alpha: number
  on: LoeoResult
  off: LoeoResult
}

function pickPair(loeo: LoeoResults): Pair | null {
  const p0 = loeo.results.filter((r) => r.target === 'p0')
  const alphas = loeo.alphas.includes(0.05) ? [0.05, ...loeo.alphas] : loeo.alphas
  for (const alpha of alphas) {
    const on = p0.find((r) => r.method === 'siaga_llm' && r.alpha === alpha)
    const off = p0.find((r) => r.method === 'siaga' && r.alpha === alpha)
    if (on && off) return { alpha, on, off }
  }
  return null
}

function StateCard({
  llmOn,
  result,
  alpha,
  source,
}: {
  llmOn: boolean
  result: LoeoResult
  alpha: number
  source: Sourced<LoeoResults>
}) {
  const title = sourceTitle(source)
  return (
    <div className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5">
      <p
        className={cn(
          'inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold',
          llmOn ? 'border-input text-ink' : 'border-ink-dim text-ink-dim',
        )}
      >
        <span aria-hidden="true" className={cn('size-2 rounded-full', llmOn ? 'bg-ink' : 'border border-ink-dim')} />
        {llmOn ? 'Extracting needs, places, people' : 'Breaker open: posts queue without extraction'}
      </p>
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-xs text-ink-dim">P0 posts missed, all events</dt>
          <dd className="font-mono text-3xl font-medium text-ink tabular-nums" title={title}>
            {result.fnr === null ? 'n/a' : percent(result.fnr)}
          </dd>
          {result.fnr_ci_low !== null && result.fnr_ci_high !== null ? (
            <dd className="font-mono text-xs text-ink-dim tabular-nums" title={title}>
              95% CI {percent(result.fnr_ci_low)} to {percent(result.fnr_ci_high)}
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="text-xs text-ink-dim">Read by people</dt>
          <dd className="font-mono text-3xl font-medium text-ink tabular-nums" title={title}>
            {percent(result.read_share)}
          </dd>
          <dd className="text-xs text-ink-dim">bound α = {alphaLabel(alpha)}</dd>
        </div>
      </dl>
    </div>
  )
}

export function FailSafe() {
  const state = useAsyncData(loadLoeo)
  const baselines = useAsyncData(loadBaselines)
  const llmStatus = baselines.status === 'ready' ? baselines.value?.data.baselines.siaga_llm : undefined
  const { reducedMotion } = useMotion()
  const [llmOn, setLlmOn] = useState(true)
  const source = state.status === 'ready' ? state.value : null
  const pair = source ? pickPair(source.data) : null

  return (
    <Section id="fail-safe" labelledBy="fail-safe-title">
      <SectionHeading
        id="fail-safe-title"
        title="LLM down? The guarantee still holds."
        lead="The LLM reads queued posts for needs, places and head counts. It can move a post up into the queue, never down, so the classifier gate keeps its bound when the LLM is slow, wrong or off. Only the reading load changes."
      />
      <div className="mt-12">
        {state.status === 'loading' ? null : source && !pair && llmStatus?.status === 'not_run' && baselines.status === 'ready' && baselines.value ? (
          <NotRun
            name={`The LLM on and off comparison (${llmStatus.id})`}
            reason={llmStatus.reason}
            file={baselines.value.file}
          />
        ) : !source || !pair ? (
          <Pending file="eval/results/loeo.json" what="The LLM on and off comparison" />
        ) : reducedMotion ? (
          <div className="grid gap-4 md:grid-cols-2">
            <StateCard llmOn result={pair.on} alpha={pair.alpha} source={source} />
            <StateCard llmOn={false} result={pair.off} alpha={pair.alpha} source={source} />
          </div>
        ) : (
          <div className="flex max-w-2xl flex-col gap-4">
            <label className="inline-flex w-fit cursor-pointer items-center gap-3 text-sm font-semibold text-ink pointer-coarse:min-h-11">
              <button
                type="button"
                role="switch"
                aria-checked={llmOn}
                onClick={() => setLlmOn((v) => !v)}
                className={cn(
                  'relative h-6 w-11 rounded-full border border-input transition-colors duration-(--dur-micro)',
                  llmOn ? 'bg-surface-raised' : 'bg-canvas',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-0.5 left-0.5 size-4 rounded-full bg-ink transition-transform duration-(--dur-ui) ease-out',
                    llmOn ? 'translate-x-5' : 'translate-x-0',
                  )}
                />
              </button>
              LLM extraction
              <span className="font-normal text-ink-dim">{llmOn ? 'on' : 'off, breaker open'}</span>
            </label>
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={llmOn ? 'on' : 'off'}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { duration: DURATION_MS.ui / 1000, ease: EASE.out } }}
                exit={{ opacity: 0, y: -6, transition: { duration: exitDuration(DURATION_MS.ui) / 1000 } }}
                aria-live="polite"
              >
                <StateCard llmOn={llmOn} result={llmOn ? pair.on : pair.off} alpha={pair.alpha} source={source} />
              </m.div>
            </AnimatePresence>
          </div>
        )}
        {source ? <SourceNote source={source} className="mt-4" /> : null}
      </div>
    </Section>
  )
}
