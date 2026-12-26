import { Send, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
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
  const [problem, setProblem] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const off = sending || closed || text.trim() === ''

  useEffect(() => {
    document.title = 'Send a report · Siaga'
    return () => {
      document.title = 'Siaga'
    }
  }, [])

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (off) return
    setSending(true)
    setProblem(null)
    try {
      await api.sendReport(key, text.trim())
      setSent(sent + 1)
      setText('')
    } catch (error) {
      setProblem(reason(error))
      setClosed(error instanceof ApiRequestError && CLOSED.includes(error.status))
    }
    setSending(false)
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-4 py-6">
      <SiagaLogo size="sm" />
      <h1 className="font-display text-4xl leading-tight font-semibold">Send a report</h1>
      <p className="flex gap-2 rounded-md border border-input bg-surface p-3 text-sm">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <strong className="font-semibold">
            {OWN_SERVER ? 'The desk reads your report, but nobody answers here.' : 'This is a demonstration: nobody will be sent.'}
          </strong>{' '}
          In an emergency, call your local emergency number.
        </span>
      </p>
      <form className="flex flex-col gap-3" onSubmit={(event) => void send(event)}>
        <label htmlFor={`${id}-text`} className="text-sm font-semibold">
          Your report
        </label>
        <p id={`${id}-hint`} className="-mt-2 text-sm text-ink-dim">
          What happened, in which place, and how many people need help. In English, one place a report.
        </p>
        <textarea
          id={`${id}-text`}
          name="report"
          autoComplete="off"
          value={text}
          maxLength={4096}
          rows={6}
          aria-describedby={`${id}-hint ${id}-privacy`}
          onChange={(event) => setText(event.target.value)}
          className="rounded-md border border-input bg-surface px-3 py-2 text-base text-ink"
        />
        <Button type="submit" variant="primary" softDisabled={off} className="h-11 text-base">
          <Send aria-hidden="true" />
          {sending ? 'Sending…' : 'Send report'}
        </Button>
        <p role="status" className="min-h-5 text-sm">
          {problem ?? (sent === 0 ? null : sent === 1 ? 'Report sent. The desk has it.' : `${sent} reports sent. The desk has them.`)}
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
