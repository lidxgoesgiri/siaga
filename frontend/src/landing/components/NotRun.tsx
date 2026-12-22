import { sourceTitle, type Sourced } from '../data/provenance'
import type { BaselinesStatus } from '../data/sources'

/** Methods that can be missing from the results, in words for a reader. The file has the full reasons. */
const NOT_RUN: Record<string, { name: string; why: string }> = {
  llm_only: {
    name: 'LLM only',
    why: "Planned in the pre-registration but not run yet: the LLM's daily request quota is shared with the live demo.",
  },
  siaga_llm: {
    name: 'Siaga with the LLM',
    why: 'Asks the LLM about borderline posts, so it waits for the same daily request quota as the live demo. The numbers above are measured without the LLM.',
  },
}

/** The listed methods the evaluation did not run, folded, each with the reason. Never a number. */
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
    <details title={sourceTitle(source)} className="rounded-lg border border-border px-4 text-sm text-ink-dim">
      <summary className="w-fit cursor-pointer py-3">{summary}</summary>
      <div className="flex max-w-prose flex-col gap-3 pb-4">
        {missing.map((method) => {
          const { name, why } = NOT_RUN[method] ?? { name: method, why: 'Not run yet.' }
          return (
            <p key={method}>
              <span className="font-semibold text-ink">{name}:</span> {why}
            </p>
          )
        })}
      </div>
    </details>
  )
}
