import { Shuffle } from 'lucide-react'
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import type { Alpha, Card, DemoRole } from '@/contract'
import { decodeEntities } from '@/shared/lib/entities'
import { ROLE_LABEL } from '@/shared/lib/labels'
import { Button } from '@/shared/ui/button'
import { useActionError } from '../controls/use-action-error'
import type { OwnMessages, RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'
import { plural } from '../format'
import { DEMO_ROLES } from '../queue/status'
import { mostUrgent } from './most-urgent'

/** The messages below the line at one moment, in the random order they are read in. */
interface Draw {
  cards: Card[]
  alpha: Alpha | null
  decided: number
}

function inRandomOrder(cards: Card[]): Card[] {
  return cards
    .map((card) => ({ card, key: Math.random() }))
    .sort((a, b) => a.key - b.key)
    .map(({ card }) => card)
}

/**
 * Nobody has labelled a visitor's own messages, so the console cannot count the urgent ones it
 * missed. Reading some of the messages it set aside, in random order, says how many there can be.
 */
export function SpotCheck({ state, source, own }: { state: ConsoleState; source: RunSource; own: OwnMessages }) {
  const id = useId()
  const { error, run } = useActionError()
  const message = useRef<HTMLParagraphElement>(null)
  const result = useRef<HTMLParagraphElement>(null)
  const [draw, setDraw] = useState<Draw | null>(null)
  /** For each message read so far: is it urgent? */
  const [verdicts, setVerdicts] = useState<boolean[]>([])
  const [teams, setTeams] = useState<Record<string, DemoRole>>({})

  const aside = state.summary.total
  const sorting = state.decided < own.imported
  const changed = draw !== null && (draw.alpha !== state.alpha || draw.decided !== state.decided)
  const cards = draw && !changed ? draw.cards : null
  const size = cards?.length ?? 0
  const read = verdicts.length
  const found = cards?.filter((_, index) => verdicts[index]) ?? []
  const next = cards?.[read]
  const last = cards?.[read - 1]

  const start = () =>
    run(async () => {
      const below = await own.below()
      setDraw({ cards: inRandomOrder(below), alpha: state.alpha, decided: state.decided })
      setVerdicts([])
      setTeams({})
    })

  // A button that goes away takes the keyboard focus with it, so each of these hands it on.
  useEffect(() => message.current?.focus(), [draw])

  const judge = (event: MouseEvent, urgent: boolean) => {
    // The second half of a double click would judge a message nobody has read.
    if (event.detail > 1) return
    setVerdicts([...verdicts, urgent])
    if (read + 1 === size) result.current?.focus()
  }

  const undo = () => {
    setVerdicts(verdicts.slice(0, -1))
    if (read === 1) message.current?.focus()
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
        Check what was set aside
      </h2>
      {aside === 0 && !cards ? (
        <p className="text-xs text-ink-dim">{sorting ? 'Possible once every message is sorted.' : 'Nothing was set aside.'}</p>
      ) : (
        <p id={`${id}-why`} className="text-xs text-ink-dim">
          {changed
            ? 'What is set aside has changed since you drew.'
            : 'Read some of the messages below the line, in random order, and see how many urgent ones can be among them.'}
          {sorting && ' Possible once every message is sorted.'}
        </p>
      )}
      {!cards && aside > 0 && (
        <Button className="self-start" softDisabled={sorting} aria-describedby={`${id}-why`} onClick={() => void start()}>
          <Shuffle aria-hidden="true" />
          {changed ? 'Draw again' : 'Draw a message'}
        </Button>
      )}
      {next && (
        <div className="rounded-lg border border-border bg-surface p-4">
          <p ref={message} tabIndex={-1} data-testid="spot-message" aria-live="polite" className="text-sm leading-[1.45] break-words">
            {decodeEntities(next.text)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={(event) => judge(event, false)}>
              Not urgent
            </Button>
            <Button size="sm" onClick={(event) => judge(event, true)}>
              Urgent
            </Button>
            {last && !teams[last.id] && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={undo}>
                Undo
              </Button>
            )}
          </div>
          <p className="mt-2 text-xs text-ink-dim">Urgent: someone is hurt, missing or asks for help.</p>
        </div>
      )}
      {cards && (
        <p ref={result} tabIndex={-1} data-testid="spot-result" aria-live="polite" className="text-sm text-ink">
          {read === 0
            ? `${plural(size, 'message')} set aside. Stop whenever you like: the answer holds after each one.`
            : next
              ? `Read ${read} of ${size}, ${found.length || 'none'} urgent. With 95% confidence at most ${mostUrgent(size, read, found.length)} of the ${size} are urgent.`
              : `You read all ${size}: ${found.length || 'none'} ${found.length > 1 ? 'are' : 'is'} urgent.`}
        </p>
      )}
      {found.length > 0 && (
        <>
          <ul aria-label="Urgent messages found" className="flex flex-col gap-2">
            {found.map((card) => (
              <li key={card.id} tabIndex={-1} className="rounded-md border border-border bg-canvas px-3 py-2 text-sm">
                <p className="break-words">{decodeEntities(card.text)}</p>
                {teams[card.id] ? (
                  <p className="mt-1 text-xs text-ink-dim">
                    Assigned: {ROLE_LABEL[teams[card.id] as DemoRole]}. It is in the queue now.
                  </p>
                ) : (
                  <fieldset className="mt-2 flex flex-wrap gap-2">
                    <legend className="mb-1 text-xs text-ink-dim">Assign to (demo roles)</legend>
                    {DEMO_ROLES.map((role) => (
                      <Button
                        key={role}
                        size="sm"
                        onClick={({ currentTarget }) => {
                          const item = currentTarget.closest('li')
                          void run(async () => {
                            await source.applyAction(card.id, { action: 'assign', role })
                            setTeams((all) => ({ ...all, [card.id]: role }))
                            item?.focus()
                          })
                        }}
                      >
                        {ROLE_LABEL[role]}
                      </Button>
                    ))}
                  </fieldset>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-dim">A smaller α sets fewer messages aside.</p>
        </>
      )}
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}
