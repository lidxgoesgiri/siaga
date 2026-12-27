import { ChevronDown, ChevronRight, CircleAlert, ExternalLink, MapPin, ShieldCheck } from 'lucide-react'
import { motion } from 'motion/react'
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { AgentsRecord, Card, Draft, DraftDecision, DraftReport, TeamKeys } from '@/contract'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { decodeEntities } from '@/shared/lib/entities'
import { ROLE_LABEL, STEP_ACTOR } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { DURATION_MS, EASE } from '@/shared/motion/tokens'
import { Button } from '@/shared/ui/button'
import { useActionError } from '../controls/use-action-error'
import { formatClock, formatScore, plural } from '../format'
import { placesApart } from './places-apart'
import { UndoButton } from './QueueCard'
import { DEMO_ROLES, statusOf } from './status'

/** Undecided drafts shown at first, so that the queue stays in sight. */
const LISTED = 3

export interface DraftsProps {
  /** Newest first, as the state keeps them. */
  drafts: Draft[]
  /** The cards in the queue, by message id. */
  cards: ReadonlyMap<string, Card>
  recorded: boolean
  /** The keys of the teams' pages; a recorded run has none. */
  teamKeys?: TeamKeys
  /** Ids of the drafts whose decision can still be undone. */
  waiting: ReadonlySet<string>
  /** Why a decision was not saved, by draft id. */
  errors: Readonly<Record<string, string>>
  /** What people made of the agents' drafts; a server or a recording from before has no such record. */
  agents?: AgentsRecord
  /** The draft that the guided tour is about: in sight and open, with or without its steps. */
  tour?: { draft: string; steps: boolean } | null
  onDecide: (draft: Draft, decision: DraftDecision) => void
  onUndo: (id: string) => void
  onShowCard: (id: string) => void
  onRecall: () => Promise<void>
}

const isOpen = (draft: Draft) => draft.status === 'working' || draft.status === 'ready'

const endedAt = (draft: Draft) => draft.decided_at ?? draft.steps.at(-1)?.at ?? draft.created_at

/**
 * What the incident agents drafted, above the queue: one assignment each, for a person to approve or
 * dismiss. The next one to decide is open and the others are a line; the keys of the queue act on
 * its cards only.
 */
export function Drafts({
  drafts,
  cards,
  recorded,
  teamKeys,
  waiting,
  errors,
  agents,
  tour,
  onDecide,
  onUndo,
  onShowCard,
  onRecall,
}: DraftsProps) {
  const { animate } = useMotionPreference()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const focusHeading = useCallback(() => heading.current?.focus({ preventScroll: true }), [])
  /** What the reader opened or closed, by draft id. */
  const [toggled, setToggled] = useState<Record<string, boolean | undefined>>({})
  const [showAll, setShowAll] = useState(false)
  const [showEarlier, setShowEarlier] = useState(false)
  if (drafts.length === 0) return null

  // Oldest first, so a new draft moves none of those above it.
  const oldestFirst = [...drafts].reverse()
  const open = oldestFirst.filter(isOpen)
  const ended = oldestFirst.filter((d) => !isOpen(d))
  // The last one to end stays in its place: its end can be seen, and nothing moves later on.
  const last = ended.reduce<Draft | null>((a, b) => (a && endedAt(a) > endedAt(b) ? a : b), null)
  const earlier = ended.filter((d) => d !== last && !waiting.has(d.id) && d.id !== tour?.draft)
  const more = showAll ? [] : open.slice(LISTED).filter((d) => d.id !== tour?.draft)
  const outOfSight = new Set([...earlier, ...more])
  const showMore = () => {
    const first = more[0]?.id
    flushSync(() => setShowAll(true))
    // The button that was just pressed is gone; the first draft that it brought takes its focus.
    document.querySelector<HTMLElement>(`[data-draft-id="${first}"]`)?.focus({ preventScroll: true })
  }
  const decided = earlier.filter((d) => d.decided_at !== null).length
  const earlierText = [
    decided > 0 && `${decided.toLocaleString('en-US')} decided`,
    earlier.length > decided && `${(earlier.length - decided).toLocaleString('en-US')} with nothing to assign`,
  ]
    .filter(Boolean)
    .join(', ')

  // A recorded run can be older than the second agent.
  const reviewed = !recorded || drafts.some((d) => d.steps.some((step) => STEP_ACTOR[step.kind] === 'Reviewer'))

  const renderDraft = (draft: Draft) => {
    const expanded = toggled[draft.id] ?? draft.id === (tour?.draft ?? open[0]?.id)
    const toggle = (next?: boolean) => setToggled((all) => ({ ...all, [draft.id]: next }))
    return (
      <motion.li
        key={draft.id}
        layout={animate ? 'position' : false}
        initial={animate ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: DURATION_MS.ui / 1000, ease: EASE.out }}
      >
        <DraftCard
          draft={draft}
          cards={cards}
          recorded={recorded}
          teamKey={draft.status === 'approved' && draft.team ? teamKeys?.[draft.team] : undefined}
          expanded={expanded}
          onToggle={() => toggle(!expanded)}
          tour={draft.id === tour?.draft ? tour : null}
          onDecide={(decision) => {
            // It folds up and the next one opens.
            toggle(undefined)
            onDecide(draft, decision)
          }}
          onUndo={
            waiting.has(draft.id)
              ? () => {
                  toggle(true)
                  onUndo(draft.id)
                }
              : null
          }
          error={errors[draft.id] ?? null}
          onShowCard={onShowCard}
          onFocusLost={focusHeading}
        />
      </motion.li>
    )
  }

  return (
    // Above the cards, which pass under it on their way to a new place.
    <section
      aria-labelledby={`${id}-title`}
      className="relative z-10 mb-3 flex flex-col gap-2 border-b border-border bg-canvas pb-3"
    >
      <div className="px-1">
        <h3 ref={heading} id={`${id}-title`} tabIndex={-1} className="font-display text-lg font-semibold">
          Drafts to decide ({drafts.filter((d) => d.status === 'ready').length.toLocaleString('en-US')})
        </h3>
        <ol aria-label="How a draft comes about" className="flex flex-wrap items-center gap-x-1 text-xs text-ink">
          {['Writer agent', 'Code check', ...(reviewed ? ['Reviewer agent'] : []), 'A person decides'].map((step, i) => (
            <li key={step} className="flex items-center gap-x-1">
              {i > 0 && <ChevronRight aria-hidden="true" className="size-3 text-ink-dim" />}
              {step}
            </li>
          ))}
        </ol>
        {!reviewed && <p className="text-xs text-ink-dim">On the live server a second agent reviews them too.</p>}
        {agents && <Duty agents={agents} recorded={recorded} onRecall={onRecall} />}
      </div>
      <ul className="flex flex-col gap-2">{oldestFirst.filter((d) => !outOfSight.has(d)).map(renderDraft)}</ul>
      {more.length > 0 && (
        <Button size="sm" className="self-start" onClick={showMore}>
          Show {plural(more.length, 'more draft')}
        </Button>
      )}
      {earlier.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showEarlier}
            onClick={() => setShowEarlier(!showEarlier)}
            className="flex min-h-9 w-full items-center gap-2 rounded-sm px-1 text-left text-xs text-ink-dim pointer-coarse:min-h-11"
          >
            <span className="min-w-0 flex-1">{earlierText}</span>
            <Chevron up={showEarlier} />
          </button>
          {showEarlier && <ul className="flex flex-col gap-2">{earlier.map(renderDraft)}</ul>}
        </>
      )}
    </section>
  )
}

/** The agents' record. It stands there from the start, so that the first decision moves nothing below it. */
function Duty({ agents, recorded, onRecall }: { agents: AgentsRecord; recorded: boolean; onRecall: () => Promise<void> }) {
  const { error, run } = useActionError()
  const { on_duty, decided, corrected } = agents
  if (on_duty) {
    return (
      <p className="text-xs text-ink-dim">
        The agents’ record:{' '}
        {decided === 0
          ? 'none of their drafts decided yet.'
          : `${decided - corrected} of ${plural(decided, 'draft')} kept as written.`}
      </p>
    )
  }
  return (
    <div className="mt-2 rounded-md border border-border bg-surface px-3 py-2 text-xs text-ink">
      <p role="status">
        <span className="font-semibold">The agents are off duty.</span> People corrected {corrected} of their{' '}
        {plural(decided, 'draft')}, which proves with 95% confidence that more than one in four needs a correction.{' '}
        {recorded
          ? 'In a live run, rules would write the next drafts; this recording goes on as it was.'
          : 'Rules write the next drafts.'}
      </p>
      <Button size="sm" className="mt-2" onClick={() => void run(onRecall)}>
        Call the agents back
      </Button>
      {error && <p className="mt-1">{error}</p>}
    </div>
  )
}

function Chevron({ up }: { up: boolean }) {
  return (
    <ChevronDown
      aria-hidden="true"
      className={cn('size-4 shrink-0 text-ink-dim transition-transform duration-[var(--dur-micro)]', up && 'rotate-180')}
    />
  )
}

/** Said above the title; a draft that waits for a decision needs no word. */
function draftStatus(draft: Draft): string | null {
  switch (draft.status) {
    case 'working':
      return 'Drafting'
    case 'ready':
      return null
    case 'approved':
    case 'dismissed': {
      const word = draft.status === 'approved' ? 'Approved' : 'Dismissed'
      const said = draft.decided_at ? `${word} ${formatClock(draft.decided_at)}` : word
      // The cards of its reports can be far down the queue, so an approval says how many it assigned.
      // shortcut: read from the words of its step, give drafts a field for it when another place needs the number
      const approval = draft.steps.find((step) => step.kind === 'approved')
      const assigned = approval?.text.match(/[\d,]+ reports? assigned/)?.[0]
      const last = draft.steps.at(-1)
      const answer = last && STEP_ACTOR[last.kind] === 'Team' && `${last.kind === 'taken' ? 'taken' : 'done'} ${formatClock(last.at)}`
      return [said, assigned, answer].filter(Boolean).join(', ')
    }
    case 'nothing':
      return 'Nothing to assign'
  }
}

function DraftCard({
  draft,
  cards,
  recorded,
  teamKey,
  expanded,
  tour,
  onToggle,
  onDecide,
  onUndo,
  error,
  onShowCard,
  onFocusLost,
}: {
  draft: Draft
  cards: ReadonlyMap<string, Card>
  recorded: boolean
  /** Opens the page of the team that has the job. */
  teamKey: string | undefined
  expanded: boolean
  /** Set when the guided tour is about this draft. */
  tour: DraftsProps['tour']
  onToggle: () => void
  onDecide: (decision: DraftDecision) => void
  onUndo: (() => void) | null
  error: string | null
  onShowCard: (id: string) => void
  /** The draft that has the focus folds away with the earlier ones. */
  onFocusLost: () => void
}) {
  const id = useId()
  const article = useRef<HTMLElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const status = draftStatus(draft)

  useLayoutEffect(() => {
    const node = article.current
    return () => {
      if (node?.contains(document.activeElement)) onFocusLost()
    }
  }, [onFocusLost])

  return (
    <article
      ref={article}
      tabIndex={-1}
      data-draft-id={draft.id}
      data-tour-place={tour ? 'draft' : undefined}
      aria-labelledby={status ? `${id}-status ${id}-title` : `${id}-title`}
      className="relative scroll-mt-1 overflow-hidden rounded-lg border border-border bg-surface text-sm text-ink"
    >
      <span
        aria-hidden="true"
        className={cn('absolute inset-y-0 left-0 w-[3px]', draft.status === 'ready' ? 'bg-ink' : 'bg-input')}
      />
      <div ref={top} className="flex scroll-mt-1 items-center gap-2 pr-4">
        <h4 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={`${id}-body`}
            onClick={onToggle}
            className="flex min-h-11 w-full items-center gap-2 py-2 pl-5 text-left"
          >
            <span className="min-w-0 flex-1">
              {status && (
                <span id={`${id}-status`} className="block text-xs font-semibold text-ink-dim">
                  {status}
                </span>
              )}
              <span id={`${id}-title`} className={cn('block font-semibold', !expanded && 'truncate')}>
                {draft.team ? `${ROLE_LABEL[draft.team]} team to ${draft.place}` : draft.place}
              </span>
            </span>
            <Chevron up={expanded} />
          </button>
        </h4>
        {onUndo ? (
          <UndoButton onUndo={onUndo} />
        ) : (
          teamKey &&
          draft.team && (
            <a
              href={`/team/${teamKey}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open the ${ROLE_LABEL[draft.team]} page`}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs underline underline-offset-4 hover:text-ink-dim pointer-coarse:min-h-11"
            >
              {ROLE_LABEL[draft.team]} page
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          )
        )}
      </div>
      {error && <p className="px-5 pb-2 text-xs text-ink">{error}</p>}
      {expanded && (
        <DraftBody
          id={`${id}-body`}
          draft={draft}
          cards={cards}
          recorded={recorded}
          stepsOpen={tour?.steps}
          onDecide={(decision) => {
            // The button that was just pressed goes away; the draft takes its focus.
            article.current?.focus({ preventScroll: true })
            // What was decided stands at the top, with its undo; on a phone the button was a screen below.
            top.current?.scrollIntoView({ block: 'nearest' })
            onDecide(decision)
          }}
          onShowCard={onShowCard}
        />
      )}
    </article>
  )
}

/** "7 steps, sent back once". An objection that the writer has not answered sent nothing back. */
function stepsText({ steps }: Draft): string {
  const lastWritten = steps.findLastIndex((step) => STEP_ACTOR[step.kind] === 'Writer')
  const back = steps.filter(
    ({ kind }, index) => kind === 'sent_back' || (kind === 'objected' && index < lastWritten),
  ).length
  const times = back === 1 ? 'once' : back === 2 ? 'twice' : `${back} times`
  return plural(steps.length, 'step') + (back > 0 ? `, sent back ${times}` : '')
}

function DraftBody({
  id,
  draft,
  cards,
  recorded,
  stepsOpen = false,
  onDecide,
  onShowCard,
}: {
  id: string
  draft: Draft
  cards: ReadonlyMap<string, Card>
  recorded: boolean
  stepsOpen?: boolean
  onDecide: (decision: DraftDecision) => void
  onShowCard: (id: string) => void
}) {
  const [choosing, setChoosing] = useState(false)
  const [stepsShown, setStepsShown] = useState<boolean | null>(null)
  const { author, team } = draft
  // Until there is a draft to read, its steps are what there is to see.
  const showSteps = stepsShown ?? (stepsOpen || author === null)
  const checked = draft.steps.some((step) => step.kind === 'checked')
  const reviewed = draft.steps.some((step) => step.kind === 'agreed')
  const apart = placesApart(
    draft.summary ?? '',
    draft.reports.flatMap((report) => report.quote ?? []),
  )
  // Somebody else may decide it while its teams are open to choose from.
  const decide = draft.status === 'ready' ? onDecide : null

  return (
    <div id={id} className="pr-4 pb-3 pl-5">
      {author !== null && (
        <>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            {author === 'agent' ? (
              <span className="rounded-[2px] bg-ink px-1.5 text-canvas" title={draft.model ?? undefined}>
                LLM
              </span>
            ) : (
              <span className="rounded-sm border border-input bg-canvas px-2 py-0.5 text-ink">Written by rules</span>
            )}
            {draft.origin && <OriginLabel origin={draft.origin} recorded={recorded} />}
          </div>
          {draft.summary && <p className="mt-2 leading-[1.45] break-words">{decodeEntities(draft.summary)}</p>}
          <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim">
            {draft.needs.length > 0 && (
              <div className="flex gap-1">
                <dt>Needs</dt>
                <dd className="text-ink">{draft.needs.join(', ').replaceAll('_', ' ')}</dd>
              </div>
            )}
            {draft.people !== null && (
              <div className="flex gap-1">
                <dt>People</dt>
                <dd className="font-mono text-ink tabular-nums">{draft.people}</dd>
              </div>
            )}
          </dl>
          <ul aria-label="Reports it cites" className="mt-1 text-xs">
            {draft.reports.map((report, index) =>
              report.quote === null ? null : (
                <CitedReport
                  key={report.message_id}
                  number={index + 1}
                  report={report}
                  card={cards.get(report.message_id)}
                  onShow={() => onShowCard(report.message_id)}
                />
              ),
            )}
          </ul>
          {draft.objection && (
            <p className="mt-1 flex gap-1.5 text-xs">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">The reviewer objects:</span> {decodeEntities(draft.objection)}
              </span>
            </p>
          )}
          {apart.length > 0 && (
            <p className="mt-1 flex gap-1.5 text-xs">
              <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-dim" />
              <span className="min-w-0 break-words">
                These reports name no place in common: {apart.join(', ')}. Check that one team can serve them.
              </span>
            </p>
          )}
        </>
      )}

      {draft.steps.length === 0 ? (
        <p className="text-xs text-ink-dim">The agent has not read the reports yet.</p>
      ) : (
        <button
          type="button"
          aria-expanded={showSteps}
          onClick={() => setStepsShown(!showSteps)}
          className="flex min-h-9 w-full items-center gap-2 rounded-sm text-left text-xs pointer-coarse:min-h-11"
        >
          {checked && (
            <span className="flex items-center gap-1 font-semibold text-verify">
              <ShieldCheck aria-hidden="true" className="size-3.5" />
              Checked in code{reviewed && ', reviewed'}
            </span>
          )}
          <span className="min-w-0 flex-1 text-ink-dim">{stepsText(draft)}</span>
          <Chevron up={showSteps} />
        </button>
      )}
      {showSteps && draft.steps.length > 0 && (
        <ol aria-label="Steps" className="flex flex-col gap-1 text-xs">
          {draft.steps.map((step, index) => (
            <li key={index} className="flex gap-2">
              <span className="w-14 shrink-0 font-semibold text-ink-dim">{STEP_ACTOR[step.kind]}</span>
              <span className="min-w-0 break-words">{decodeEntities(step.text)}</span>
            </li>
          ))}
        </ol>
      )}

      {decide && team && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3">
          <Button size="sm" onClick={() => decide({ decision: 'approve', role: team })}>
            Approve
          </Button>
          <Button size="sm" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            Another team
            <ChevronDown aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => decide({ decision: 'dismiss' })}>
            Dismiss
          </Button>
        </div>
      )}
      {decide && team && choosing && (
        <fieldset className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3 border-t border-border pt-3">
          <legend className="float-left mr-1 text-xs text-ink-dim">Approve for (demo roles)</legend>
          {DEMO_ROLES.filter((role) => role !== team).map((role, index) => (
            <Button
              key={role}
              size="sm"
              autoFocus={index === 0}
              className="scroll-mb-20"
              onClick={() => decide({ decision: 'approve', role })}
            >
              {ROLE_LABEL[role]}
            </Button>
          ))}
        </fieldset>
      )}
    </div>
  )
}

/** The words a draft cites a report for. They lead to its card, which a report below the line does not have. */
function CitedReport({
  number,
  report,
  card,
  onShow,
}: {
  number: number
  report: DraftReport
  card: Card | undefined
  onShow: () => void
}) {
  const status = card && statusOf(card)
  const words = (
    <>
      <span className="font-semibold text-ink-dim">Report {number}</span>{' '}
      <span className="break-words">“{decodeEntities(report.quote ?? '')}”</span>
    </>
  )
  return (
    <li>
      {card ? (
        <button
          type="button"
          onClick={onShow}
          className="min-h-9 w-full rounded-sm py-1 text-left underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          {words}
        </button>
      ) : (
        <p className="py-1">{words}</p>
      )}
      {status?.tone === 'done' && <p className="pb-1 text-ink-dim">{status.text}</p>}
      {card && status?.tone === 'check' && (
        <p className="pb-1 text-ink-dim">
          Only “{status.text}” in the queue, score {formatScore(card.s0, 2)}. The agent put it forward.
        </p>
      )}
    </li>
  )
}
