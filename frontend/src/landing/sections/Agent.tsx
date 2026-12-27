import { ShieldCheck } from 'lucide-react'
import { Link } from 'react-router'
import type { Draft, DraftReport } from '@/contract'
import { decodeEntities } from '@/shared/lib/entities'
import { ROLE_LABEL, STEP_ACTOR } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Reveal } from '../components/Reveal'
import { Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { count, fixed } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { splitAtQuote } from '../data/quote'
import { loadAgentCheck, loadDraftSample, type DraftSample } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { CONSOLE_HREF, LINKS, TOUR_HREF } from '../links'

const LINK =
  'inline-flex min-h-9 w-fit items-center text-sm text-ink underline underline-offset-2 pointer-coarse:min-h-11'

type AgentCheck = Awaited<ReturnType<typeof loadAgentCheck>>

/** From this score the console calls a post urgent (LIKELY_URGENT on the server). */
const LIKELY_URGENT = 0.5

const SENT_BACK = 'Sent back, then corrected'

/** One draft of the incident agent out of the recorded run, with the posts it cites and every step. */
export function Agent() {
  const sample = useAsyncData(loadDraftSample)
  const check = useAsyncData(loadAgentCheck)
  const source = sample.status === 'ready' ? sample.value : null
  return (
    <Section id="agent" labelledBy="agent-title">
      <SectionHeading
        id="agent-title"
        title={'An agent drafts. Code\u00a0checks. A person decides.'}
        lead={
          <p>
            When two likely urgent posts name the same place, a language model reads what came in from there and drafts
            one assignment for one team. Plain code then looks up every quote, number, name and place in the posts it
            cites, and a second agent reads the draft for what code cannot see: two jobs in one, the wrong team,
            something nobody asked for. Nothing is assigned until a person approves.
          </p>
        }
      />
      <div className="mt-12 flex flex-col gap-8">
        {sample.status === 'loading' || check.status === 'loading' ? null : source ? (
          <Example source={source} check={check.status === 'ready' ? check.value : null} />
        ) : (
          <Pending file="data/agent/draft-sample.json" what="A draft of the agent" />
        )}
      </div>
    </Section>
  )
}

function Example({ source, check }: { source: Sourced<DraftSample>; check: AgentCheck | null }) {
  const { draft, event_name, reports, returned, run } = source.data
  const posts = new Map(reports.map((report) => [report.id, report]))
  const reviewed = draft.steps.some((step) => STEP_ACTOR[step.kind] === 'Reviewer')
  const cases = [
    `${count(run.by_model)} drafted by the model`,
    // A test holds these reasons against the recording.
    ...(run.by_rules > 0
      ? [`${count(run.by_rules)} by rules (its calls were used up or its answer was unusable)`]
      : []),
    ...(run.nothing > 0 ? [`${count(run.nothing)} with nothing to assign`] : []),
  ]
  return (
    <>
      <Reveal className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface p-5 sm:p-6">
          <h3 className="font-display text-2xl leading-tight font-semibold">What people posted</h3>
          <p className="mt-1 text-sm text-ink-dim">
            Real posts from the {event_name}. Underlined are the words the draft relies on; what follows them is cut.
          </p>
          <ul aria-label="Posts the draft cites" className="mt-5 flex flex-col gap-5">
            {draft.reports.map((report, index) =>
              report.quote === null ? null : (
                <Cited
                  key={report.message_id}
                  number={index + 1}
                  found={report.found}
                  text={decodeEntities(posts.get(report.message_id)?.text ?? '')}
                  s0={posts.get(report.message_id)?.s0 ?? 1}
                  quote={decodeEntities(report.quote)}
                />
              ),
            )}
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-surface p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <h3 className="font-display text-2xl leading-tight font-semibold">
              {draft.team ? `${ROLE_LABEL[draft.team]} team to ${draft.place}` : draft.place}
            </h3>
            <span className="mt-1.5 rounded-[2px] bg-ink px-1.5 text-xs font-semibold text-canvas" title={draft.model ?? undefined}>
              LLM
            </span>
          </div>
          <p className="mt-3 text-lg leading-relaxed break-words">{decodeEntities(draft.summary ?? '')}</p>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-ink-dim">
            <div className="flex gap-2">
              <dt>Needs</dt>
              <dd className="text-ink">{draft.needs.join(', ').replaceAll('_', ' ')}</dd>
            </div>
            {draft.people === null ? null : (
              <div className="flex gap-2">
                <dt>People</dt>
                <dd className="font-mono text-ink tabular-nums">{count(draft.people)}</dd>
              </div>
            )}
          </dl>
          <Steps label="What happened" steps={draft.steps} className="mt-5 border-t border-border pt-5" />
          <p className="mt-5 border-t border-border pt-4 text-sm text-ink-dim">
            {reviewed ? null : 'This run was recorded before there was a second agent. '}
            Now the draft waits for a person, who approves it, sends another team or dismisses it. The team gets the job on
            its phone, takes it there and says when it is done. Each answer also rates the agents: once it is proven that
            more than one in four of their drafts needs a correction, rules take over.
          </p>
          <Link to={CONSOLE_HREF} viewTransition className={LINK}>
            Decide on one in the live console
          </Link>
        </div>
      </Reveal>

      {returned ? (
        <Reveal className="grid gap-x-10 gap-y-5 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:grid-cols-[2fr_3fr]">
          <div>
            <h3 className="font-display text-2xl leading-tight font-semibold">{SENT_BACK}</h3>
            <p className="mt-1 text-sm text-ink-dim">
              Another draft of this run made a claim that is in none of its posts. The check returned it with the reason,
              and the model wrote it again.
            </p>
          </div>
          <Steps label={SENT_BACK} steps={returned} />
        </Reveal>
      ) : null}

      <Reveal>
        <dl title={sourceTitle(source)} className="grid gap-x-6 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Cases in this run"
            value={count(run.finished)}
            note={`from ${count(run.messages)} posts: ${cases.join(', ')}`}
          />
          {check ? <Planted source={check} /> : null}
          <Stat
            label="Posts the model cited that are urgent"
            value={`${count(run.cited_urgent)} of ${count(run.cited)}`}
            note="by the labels people gave them in the dataset"
          />
          {run.cited_low > 0 ? (
            <Stat
              label="Of those the classifier scored under 0.5"
              value={`${count(run.cited_low_urgent)} of ${count(run.cited_low)}`}
              note="it had not called them urgent, the model read them all the same"
            />
          ) : null}
        </dl>
        <div className="mt-5 flex flex-wrap gap-x-6">
          <Link to={TOUR_HREF} viewTransition className={LINK}>
            Watch this run in the console
          </Link>
          <a href={LINKS.agentLog} className={LINK}>
            Read the agents’ log
          </a>
        </div>
      </Reveal>
    </>
  )
}

/** Who did what on the way to a draft: the writer, the check, the reviewer, a person. */
function Steps({ label, steps, className }: { label: string; steps: Draft['steps']; className?: string }) {
  return (
    <ol aria-label={label} className={cn('flex flex-col gap-2 text-sm', className)}>
      {steps.map((step, index) => (
        <li key={index} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-3">
          <span className={cn('font-semibold', step.kind === 'checked' ? 'text-verify' : 'text-ink-dim')}>
            {STEP_ACTOR[step.kind]}
          </span>
          <span className={cn('break-words', step.kind === 'sent_back' && 'font-semibold')}>
            {step.kind === 'checked' ? (
              <ShieldCheck aria-hidden="true" className="mr-1 inline size-4 align-[-0.2em] text-verify" />
            ) : null}
            {decodeEntities(step.text)}
          </span>
        </li>
      ))}
    </ol>
  )
}

/**
 * A cited post up to the end of its quoted words: hashtags, handles and private names stand after them.
 * The number is the one the steps use.
 */
function Cited({
  number,
  found,
  text,
  s0,
  quote,
}: {
  number: number
  found: DraftReport['found']
  text: string
  /** The classifier's score, named when it was too low for it to call the post urgent. */
  s0: number
  quote: string
}) {
  const [before, quoted, after] = splitAtQuote(text, quote) ?? [text, '', '']
  return (
    <li className="border-l-2 border-input pl-4">
      <p className="text-xs text-ink-dim">
        <span className="font-semibold">Report {number}</span>
        {found === 'search' ? ', found by its search' : null}
        {s0 < LIKELY_URGENT ? `, scored ${fixed(s0, 2)} by the classifier` : null}
      </p>
      <blockquote className="mt-1 leading-relaxed break-words text-ink-dim">
        {before}
        {quoted ? (
          <mark className="bg-transparent text-ink underline decoration-verify decoration-2 underline-offset-4">{quoted}</mark>
        ) : null}
        {after ? '\u00a0…' : null}
      </blockquote>
    </li>
  )
}

function Planted({ source }: { source: AgentCheck }) {
  const { drafts, errors } = source.data
  const total = (key: 'planted' | 'sent_back') => count(errors.reduce((sum, error) => sum + error[key], 0))
  return (
    <Stat
      label="Planted errors the check sent back"
      value={`${total('sent_back')} of ${total('planted')}`}
      note={`one at a time in the model’s ${count(drafts)} drafts. An item nobody asked for gets past it; the second agent, not measured yet, looks for those`}
      title={sourceTitle(source)}
    />
  )
}

function Stat({ label, value, note, title }: { label: string; value: string; note: string; title?: string }) {
  return (
    <div title={title} className="flex flex-col gap-1 border-l-2 border-input pl-4">
      <dt className="text-xs text-ink-dim">{label}</dt>
      <dd className="font-mono text-3xl font-medium text-ink tabular-nums">{value}</dd>
      <dd className="text-xs text-ink-dim">{note}</dd>
    </div>
  )
}
