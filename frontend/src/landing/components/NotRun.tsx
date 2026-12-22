import type { Sourced } from '../data/provenance'
import type { BaselinesStatus } from '../data/sources'
import { SourceNote } from './SourceNote'

/** Names for methods without rows of their own; rows carry their label. */
const METHOD_NAME: Record<string, string> = { llm_only: 'LLM only', siaga_llm: 'Siaga' }

/** The listed methods the evaluation did not run, folded, with the reasons it recorded. Never a number. */
export function NotRun({
  summary,
  methods,
  source,
}: {
  summary: string
  methods: string[]
  source: Sourced<BaselinesStatus>
}) {
  const missing = methods.filter((method) => source.data.baselines[method]?.status === 'not_run')
  if (missing.length === 0) return null
  return (
    <details className="rounded-lg border border-border px-4 text-sm text-ink-dim">
      <summary className="w-fit cursor-pointer py-3">{summary}</summary>
      <div className="flex max-w-prose flex-col gap-3 pb-4">
        {missing.map((method) => {
          const { id, reason } = source.data.baselines[method]
          return (
            <p key={method}>
              <span className="font-semibold text-ink">
                {METHOD_NAME[method] ?? method} ({id}):
              </span>{' '}
              {reason ?? 'no reason was recorded.'}
            </p>
          )
        })}
        <SourceNote source={source} />
      </div>
    </details>
  )
}
