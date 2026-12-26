import { TriangleAlert } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { Assignment, AssignmentUpdate } from '@/contract'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { decodeEntities } from '@/shared/lib/entities'
import { ROLE_LABEL } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Fold } from '../controls/Fold'
import { ApiRequestError, api } from '../data/api'
import { plural } from '../format'
import { useBoard } from './use-board'

type Answer = AssignmentUpdate['state']

/** What the team can say next about an assignment. */
const NEXT: Record<Assignment['state'], { word: string; button: string; answer: Answer }> = {
  new: { word: 'Assigned', button: 'Take it', answer: 'taken' },
  taken: { word: 'Taken', button: 'Done', answer: 'finished' },
  finished: { word: 'Done', button: 'Not done yet', answer: 'taken' },
}

/** Reports of an assignment shown at first, so that its button stays in sight. */
const LISTED = 3

function reason(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 404) return 'The desk has taken this assignment back.'
    if (error.status === 429) return `Too many answers at once. Try again in ${error.retryAfterS ?? 60} seconds.`
  }
  return 'Your answer was not sent. Check your connection and try again.'
}

/** The page of a team, for a phone in the field: what the desk has assigned to it, and what it answers. */
export default function TeamPage() {
  const { key = '' } = useParams()
  const id = useId()
  const { page, setPage, trouble, askAgain } = useBoard(key)
  const [sending, setSending] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)

  const all = page?.assignments ?? []
  const fresh = all.filter((a) => a.state === 'new')
  const open = [...fresh, ...all.filter((a) => a.state === 'taken')]
  const done = all.filter((a) => a.state === 'finished')
  const name = page ? `${ROLE_LABEL[page.team]} team` : 'Team page'

  useEffect(() => {
    document.title = `${fresh.length > 0 ? `(${fresh.length}) ` : ''}${name} · Siaga`
    return () => {
      document.title = 'Siaga'
    }
  }, [fresh.length, name])

  const send = async (assignment: Assignment, state: Answer) => {
    if (sending) return
    setSending(assignment.id)
    setProblem(null)
    try {
      await api.answerAssignment(key, assignment.id, { state })
      const answered = { ...assignment, state, state_at: new Date().toISOString() }
      setPage((last) => last && { ...last, assignments: last.assignments.map((a) => (a.id === answered.id ? answered : a)) })
    } catch (error) {
      setProblem({ id: assignment.id, text: reason(error) })
    }
    setSending(null)
    askAgain()
  }

  const job = (assignment: Assignment) => (
    <li key={assignment.id}>
      <Job
        assignment={assignment}
        next={assignment === open[0] && assignment.state === 'new'}
        sending={sending === assignment.id}
        problem={problem?.id === assignment.id ? problem.text : null}
        onAnswer={(answer) => void send(assignment, answer)}
      />
    </li>
  )

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-4 py-6">
      <SiagaLogo size="sm" />
      <h1 className="font-display text-4xl leading-tight font-semibold">{name}</h1>
      {page?.replay && (
        <p className="flex gap-2 rounded-md border border-input bg-surface p-3 text-sm">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong className="font-semibold">This is a replay: nobody waits for help.</strong> The posts are those of{' '}
            {page.event_name}.
          </span>
        </p>
      )}
      {trouble === 'closed' ? (
        <p>This link opens no page: the desk&apos;s run has been deleted, or a part of the link is missing.</p>
      ) : (
        <>
          <p role="status" className="min-h-6 font-semibold">
            {trouble === 'offline'
              ? 'No connection. This page may be out of date.'
              : page === null
                ? 'Asking the desk…'
                : fresh.length > 0
                  ? plural(fresh.length, 'new assignment')
                  : ''}
          </p>
          {page?.open === false && (
            <p className="text-sm text-ink-dim">
              The desk has ended this run. It still gets your answers. Open the page again to see what has changed.
            </p>
          )}
          {/* Else it stands at its assignment. */}
          {problem && !all.some((a) => a.id === problem.id) && <p>{problem.text}</p>}
          {page?.open && open.length === 0 && (
            <p>
              {done.length > 0 ? 'Nothing left to do.' : 'Nothing is assigned to this team.'} New assignments show up here by
              themselves.
            </p>
          )}
          {open.length > 0 && (
            <section>
              <h2 id={`${id}-todo`} className="mb-2 text-sm font-semibold text-ink-dim">
                To do
              </h2>
              <ul aria-labelledby={`${id}-todo`} className="flex flex-col gap-3">
                {open.map(job)}
              </ul>
            </section>
          )}
          {done.length > 0 && (
            <Fold summary={<h2 className="text-sm font-semibold text-ink-dim">Done ({done.length})</h2>}>
              <ul className="mt-2 flex flex-col gap-3">{done.map(job)}</ul>
            </Fold>
          )}
        </>
      )}
      <Link to="/" className="mt-auto self-start py-3 text-sm underline underline-offset-4">
        About Siaga
      </Link>
    </main>
  )
}

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })

function Job({
  assignment,
  next,
  sending,
  problem,
  onAnswer,
}: {
  assignment: Assignment
  /** The one to answer first; its button is the page's primary action. */
  next: boolean
  sending: boolean
  problem: string | null
  onAnswer: (answer: Answer) => void
}) {
  const id = useId()
  const { state, reports } = assignment
  const { word, button, answer } = NEXT[state]
  const at = assignment.state_at ?? assignment.assigned_at
  const list = (texts: string[]) => (
    <ul className="mt-2 flex flex-col gap-2 text-sm">
      {texts.map((text, index) => (
        <li key={index} className="border-l-2 border-border pl-3 break-words whitespace-pre-line">
          {decodeEntities(text)}
        </li>
      ))}
    </ul>
  )
  return (
    <article
      aria-labelledby={`${id}-place`}
      className="relative overflow-hidden rounded-lg border border-border bg-surface py-4 pr-4 pl-5"
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-[3px]', state === 'new' ? 'bg-ink' : 'bg-input')} />
      <p className="text-sm text-ink-dim">
        {word} <time dateTime={at}>{clock.format(new Date(at))}</time>
      </p>
      <h3 id={`${id}-place`} className="text-xl leading-snug font-semibold break-words">
        {assignment.place ?? 'Place not named'}
      </h3>
      {assignment.instruction && <p className="mt-2 break-words">{decodeEntities(assignment.instruction)}</p>}
      {list(reports.slice(0, LISTED))}
      {reports.length > LISTED && (
        <Fold summary={<span className="text-sm">{plural(reports.length - LISTED, 'more report')}</span>}>
          {list(reports.slice(LISTED))}
        </Fold>
      )}
      {problem && <p className="mt-3 text-sm font-semibold">{problem}</p>}
      <Button
        variant={next ? 'primary' : 'secondary'}
        softDisabled={sending}
        className="mt-4 h-12 w-full text-base"
        // The second tap of a double tap would answer what the first one brought.
        onClick={(event) => event.detail < 2 && onAnswer(answer)}
      >
        {sending ? 'Sending…' : button}
      </Button>
    </article>
  )
}
