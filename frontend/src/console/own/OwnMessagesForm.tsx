import { FileUp, ListChecks, ListOrdered } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { plural } from '../format'
import type { OwnList } from '../session/use-console-session'
import { COUNTRIES, MAX_MESSAGES, countText, messagesOfFile, splitMessages } from './messages'
import { SAMPLE, SAMPLE_URGENT } from './sample'

const MAX_FILE_BYTES = 5_000_000

/** The form as typed; the start screen keeps it, so a start that fails loses nothing. */
export interface OwnDraft {
  text: string
  /** The messages a file marks as urgent; one that is edited loses its mark. */
  urgent: ReadonlySet<string>
  country: string
  llm: boolean
}

/** A list to paste or to open from a file, where its towns are, and what may read it. */
export function OwnMessagesForm({
  draft,
  onChange,
  demo,
  starting,
  onStart,
}: {
  draft: OwnDraft
  onChange: (next: Partial<OwnDraft>) => void
  /** The public demo, not the server of a desk. */
  demo: boolean
  starting: boolean
  onStart: (list: OwnList) => void
}) {
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const found = splitMessages(draft.text)
  const messages = found.slice(0, MAX_MESSAGES)
  const marked = messages.filter((message) => draft.urgent.has(message)).length

  const start = () =>
    onStart({ messages, urgent: draft.urgent, country: draft.country || null, llm: draft.llm })

  const change = (next: Partial<OwnDraft>) => {
    setFileError(null)
    onChange(next)
  }

  const open = async (chosen: File) => {
    if (chosen.size > MAX_FILE_BYTES) return setFileError(`${chosen.name} is larger than 5 MB.`)
    const list = messagesOfFile(chosen.name, await chosen.text())
    if (list.messages.length === 0) return setFileError(`No message found in ${chosen.name}.`)
    change({ text: list.messages.join('\n'), urgent: list.urgent })
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (messages.length > 0 && !starting) start()
      }}
    >
      <label htmlFor={`${id}-text`} className="text-xs font-semibold text-ink-dim">
        Messages, one a line
      </label>
      <textarea
        id={`${id}-text`}
        name="own-messages"
        autoComplete="off"
        value={draft.text}
        rows={8}
        aria-describedby={`${id}-count ${id}-privacy`}
        onChange={(event) => change({ text: event.target.value })}
        className="-mt-2 rounded-md border border-input bg-canvas px-3 py-2 text-base text-ink sm:text-sm pointer-coarse:text-base"
      />
      <p id={`${id}-count`} className="-mt-1 text-xs text-ink-dim">
        {countText(found.length, MAX_MESSAGES)}
        {marked > 0 && ` · ${marked} marked as urgent`}
        {draft.text === SAMPLE && ' · a made-up typhoon drill in Bicol, Philippines'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" aria-describedby={`${id}-marks`} onClick={() => file.current?.click()}>
          <FileUp aria-hidden="true" />
          Open a CSV or text file
        </Button>
        <Button size="sm" onClick={() => change({ text: SAMPLE, urgent: SAMPLE_URGENT, country: 'PH' })}>
          <ListChecks aria-hidden="true" />
          Use a practice list
        </Button>
        <input
          ref={file}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          hidden
          data-testid="own-file"
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            if (chosen) void open(chosen)
            // The same file can be opened again after a change to it.
            event.target.value = ''
          }}
        />
      </div>
      <p id={`${id}-marks`} className="-mt-1 text-xs text-ink-dim">
        With a column named “urgent” (yes or no) in the file, the console also says which of them it would have missed.
      </p>
      <p role="status" className={fileError ? 'text-xs text-ink' : 'sr-only'}>
        {fileError}
      </p>
      <label htmlFor={`${id}-country`} className="text-xs font-semibold text-ink-dim">
        Country, to find the towns they name
      </label>
      <select
        id={`${id}-country`}
        name="country"
        autoComplete="off"
        value={draft.country}
        onChange={(event) => onChange({ country: event.target.value })}
        className="-mt-2 h-9 rounded-md border border-input bg-canvas px-2 text-base text-ink sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
      >
        <option value="">None: no map and no drafts</option>
        {COUNTRIES.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <div>
        <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
          <input
            type="checkbox"
            name="language-model"
            checked={draft.llm}
            aria-describedby={`${id}-llm`}
            onChange={(event) => onChange({ llm: event.target.checked })}
            className="size-4 shrink-0 accent-ink"
          />
          Let a language model read them too
        </label>
        <p id={`${id}-llm`} className="text-xs text-ink-dim">
          {draft.llm
            ? 'An external AI provider gets up to 20 calls with these texts and may log them.'
            : 'Off: no text goes to an AI provider, and fixed rules draft the assignments.'}
        </p>
      </div>
      <p id={`${id}-privacy`} className="text-xs text-ink">
        {demo && 'This is a public demo: leave out personal data. '}
        Phone numbers are masked before anything is stored, and the run is deleted after 24 hours
        {!demo && ', or after the time set on this server'}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          softDisabled={starting || messages.length === 0}
          aria-describedby={messages.length === 0 ? `${id}-count` : undefined}
        >
          <ListOrdered aria-hidden="true" />
          {starting ? 'Starting…' : messages.length === 0 ? 'Sort my messages' : `Sort ${plural(messages.length, 'message')}`}
        </Button>
        {/* Reports from phones or a program fill it. */}
        {messages.length === 0 && !starting && <Button onClick={start}>Start empty and collect reports</Button>}
      </div>
    </form>
  )
}
