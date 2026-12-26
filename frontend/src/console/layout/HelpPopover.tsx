import { CircleQuestionMark } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { TERMS } from '@/landing/data/terms'
import { useDismiss } from '@/shared/hooks/use-dismiss'
import { Button } from '@/shared/ui/button'

const MOVE_KEYS = [
  ['j', 'next card'],
  ['k', 'previous card'],
] as const

const ACTION_KEYS = [
  ['a', 'acknowledge'],
  ['t', 'assign'],
  ['x', 'wrong class'],
  ['u', 'undo, for 5 seconds after an action'],
  ['Esc', 'close the open menu'],
] as const

const SYMBOLS = [
  [
    'score',
    'How likely the post is urgent, from 0 to 1. From 0.5 a card is called urgent. Requests for help lead the queue; within them and after them the highest scores come first.',
  ],
  ['α', TERMS.alpha],
  ['τ', TERMS.tau],
  ['g', 'The post’s score divided by τ, the higher of its two scores. At 1 or more the post goes to a person.'],
] as const

/** "?" in the header: the queue's shortcuts and the symbols on the screen. */
export function HelpPopover({ actionsOff }: { actionsOff: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useDismiss(root, open, (byEscape) => {
    setOpen(false)
    if (byEscape) button.current?.focus()
  })
  return (
    <div ref={root} className="relative">
      <Button
        ref={button}
        variant="ghost"
        size="icon"
        aria-label="Help and shortcuts"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <CircleQuestionMark aria-hidden="true" />
      </Button>
      {open && (
        <div
          role="region"
          aria-label="Help and shortcuts"
          className="absolute top-full right-0 z-40 mt-1 max-h-[calc(100dvh-5rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-lg border border-input bg-surface-raised p-4 transition-opacity duration-(--dur-micro) starting:opacity-0"
        >
          <div className="mb-4 pointer-coarse:hidden">
            <h2 className="text-sm font-semibold">Shortcuts in the queue</h2>
            <Terms rows={actionsOff ? MOVE_KEYS : [...MOVE_KEYS, ...ACTION_KEYS]} term={(key) => <kbd className="font-mono">{key}</kbd>} />
          </div>
          <h2 className="text-sm font-semibold">Symbols</h2>
          <Terms rows={SYMBOLS} term={(symbol) => <span className="font-mono">{symbol}</span>} />
        </div>
      )}
    </div>
  )
}

function Terms({ rows, term }: { rows: readonly (readonly [string, string])[]; term: (name: string) => ReactNode }) {
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
      {rows.map(([name, meaning]) => (
        <div key={name} className="contents">
          <dt className="text-ink">{term(name)}</dt>
          <dd className="leading-normal text-ink-dim">{meaning}</dd>
        </div>
      ))}
    </dl>
  )
}
