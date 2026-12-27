import { Send, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import type { ReportReceipt } from '@/contract'
import { OWN_SERVER } from '@/shared/api/config'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { Button } from '@/shared/ui/button'
import { ApiRequestError, api } from '../data/api'

/** No run is behind the address, or the run has ended: asking again changes nothing. */
const CLOSED = [400, 404, 409]

function reason(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (CLOSED.includes(error.status)) return 'This link takes no more reports: the desk has ended its run. Your text was not sent.'
    if (error.status === 429) return `Too many reports at once. Send it again in ${error.retryAfterS ?? 60} seconds.`
  }
  return error instanceof Error ? error.message : 'The report could not be sent.'
}

/** The page behind a run's report link, for a person with a phone. It sends to the desk and shows nothing of the run. */
export default function ReportPage() {
  const { key = '' } = useParams()
  const id = useId()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(0)
  /** A report that names no town the map knows. The form asks for one until it does, or the person skips it. */
  const [asked, setAsked] = useState<ReportReceipt | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const off = sending || closed || text.trim() === ''

  // The question takes the report's place in the form: what is typed next is the answer, also after one
  // that the map does not know. A layout effect, so that the question never shows without the cursor.
  useLayoutEffect(() => {
    if (asked) field.current?.focus()
  }, [asked])

  useEffect(() => {
    document.title = 'Send a report · Siaga'
    return () => {
      document.title = 'Siaga'
    }
  }, [])

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (off) return
    const words = text.trim()
    setSending(true)
    setSaid(null)
    try {
      const receipt = await (asked ? api.answerReport(key, asked.report, words) : api.sendReport(key, words))
      const place = receipt?.place
      const on = (what: string) => (place ? ` On the map ${what} stands at ${place}.` : '')
      if (asked) {
        const unknown = 'The map does not know that place. Try a larger town nearby.'
        setSaid(place === null ? unknown : `Thank you.${on('your report')}`)
      } else {
        setSent(sent + 1)
        setSaid(
          sent === 0
            ? `Report sent. The desk has it.${on('it')}`
            : `${sent + 1} reports sent. The desk has them.${on('the last one')}`,
        )
      }
      setAsked(receipt?.place === null ? receipt : null)
      setText('')
    } catch (error) {
      setSaid(reason(error))
      setClosed(error instanceof ApiRequestError && CLOSED.includes(error.status))
    }
    setSending(false)
  }

  const skip = () => {
    setAsked(null)
    setSaid('The desk has your report, without a place.')
    field.current?.focus()
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-4 py-6">
      <SiagaLogo size="sm" />
      <h1 className="font-display text-4xl leading-tight font-semibold">Send a report</h1>
      <p className="flex gap-2 rounded-md border border-input bg-surface p-3 text-sm">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <strong className="font-semibold">
            {OWN_SERVER ? 'The desk gets your report, but nobody answers here.' : 'This is a demonstration: nobody will be sent.'}
          </strong>{' '}
          In an emergency, call your local emergency number.
        </span>
      </p>
      <form className="flex flex-col gap-3" onSubmit={(event) => void send(event)}>
        <label htmlFor={`${id}-text`} className="text-sm font-semibold">
          {asked ? 'Where is it?' : 'Your report'}
        </label>
        <p id={`${id}-hint`} className="-mt-2 text-sm text-ink-dim">
          {asked
            ? 'The map finds no town in your report. Name the nearest one, then a street or a landmark.'
            : 'What happened, in which place, and how many people need help. In English, one place a report.'}
        </p>
        <textarea
          ref={field}
          id={`${id}-text`}
          name="report"
          autoComplete="off"
          value={text}
          maxLength={4096}
          rows={asked ? 2 : 6}
          aria-describedby={`${id}-hint ${id}-privacy`}
          onChange={(event) => setText(event.target.value)}
          className="rounded-md border border-input bg-surface px-3 py-2 text-base text-ink"
        />
        <Button type="submit" variant="primary" softDisabled={off} className="h-11 text-base">
          <Send aria-hidden="true" />
          {sending ? 'Sending…' : asked ? 'Send the place' : 'Send report'}
        </Button>
        {asked && (
          <Button variant="ghost" className="h-11 self-start" onClick={skip}>
            Skip this question
          </Button>
        )}
        <p role="status" className="min-h-5 text-sm">
          {said}
        </p>
        <p id={`${id}-privacy`} className="text-sm text-ink-dim">
          Leave out names and phone numbers. An external AI model may read the text and log it.{' '}
          {OWN_SERVER
            ? "Your report is deleted with the desk's run."
            : "The desk's run, and your report with it, is deleted after 24 hours."}
        </p>
      </form>
      <Link to="/" className="mt-auto self-start py-3 text-sm underline underline-offset-4">
        About Siaga
      </Link>
    </main>
  )
}
