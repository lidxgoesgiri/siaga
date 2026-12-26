import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { per_event as readOrders } from '@eval/results/queue_order.json'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type Card, type GuaranteeState, type GuaranteeUpdated } from '@/contract'
import { formatPercent } from '@/shared/lib/labels'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import { applyEnvelopes, initialConsoleState, type ConsoleState } from '../data/store'
import { ControlsPanel } from './ControlsPanel'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

const wrap = (children: ReactNode) => <MotionPreferenceProvider>{children}</MotionPreferenceProvider>

function card(id: string, text: string, passed: boolean): Card {
  return {
    id,
    text,
    t: 60,
    received_at: '2026-12-05T09:01:00Z',
    s0: passed ? 0.9 : 0.01,
    s1: 0.01,
    g: passed ? 1.4 : 0.12,
    passed,
    promoted: false,
    class: 'requests_or_urgent_needs',
    origin: 'live',
    audit: false,
    extraction: null,
    incident_id: null,
    action: null,
  }
}

/** The mock run at its end: stopped, with both guarantees measured. */
const ended = applyEnvelopes(initialConsoleState(), parseRecording(mockRunText).events)
const playing: ConsoleState = { ...ended, run: { status: 'playing', speed: 300, progress: 0.4 } }

/** The text of the elements a control points to with aria-describedby. */
const description = (node: HTMLElement) =>
  (node.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')

afterEach(() => {
  vi.useRealTimers()
})

describe('ControlsPanel', () => {
  it('says how far a reader has to go from the top, where that was measured', () => {
    const source = createMockSource()
    const show = (eventId: string) =>
      render(
        wrap(
          <ControlsPanel
            state={playing}
            source={{ ...source, info: { ...source.info, eventId } }}
            onNewRun={() => {}}
            onShowCard={() => {}}
          />,
        ),
      )
    const measured = readOrders.find((e) => e.event === 'kerala_floods_2018')
    const { unmount } = show('kerala_floods_2018')
    const text = screen.getByText(/enough to meet 90%/).textContent
    expect(text).toContain(`the first ${formatPercent(measured!.read_for_90, 0)} of its messages`)
    expect(text).toContain(`In order of arrival it takes ${formatPercent(measured!.arrival_for_90, 0)}`)
    unmount()

    // Its queue holds fewer than 90% of the urgent messages, so there is no such number.
    expect(readOrders.find((e) => e.event === 'hurricane_dorian_2019')?.read_for_90).toBeNull()
    show('hurricane_dorian_2019')
    expect(screen.queryByText(/enough to meet 90%/)).toBeNull()
  })

  it('finds a tried message by the id the API gave it, not by its text', async () => {
    const tryMessage = vi.fn(async () => 'sent-1')
    const source = { ...createMockSource(), tryMessageDisabledReason: null, tryMessage }
    const panel = (state: ConsoleState) => wrap(<ControlsPanel state={state} source={source} onNewRun={() => {}} onShowCard={() => {}} />)
    const { rerender } = render(panel(initialConsoleState()))

    const typed = 'Call 0812 3456 7890, we are trapped'
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: typed } })
    fireEvent.submit(screen.getByLabelText('Message').closest('form') as HTMLFormElement)
    expect(await screen.findByText('Sent. Waiting for the decision on the stream.')).toBeDefined()
    expect(tryMessage).toHaveBeenCalledWith(typed)

    // Another post with the very same words is not it; the card with the id is, its number masked.
    rerender(
      panel({
        ...initialConsoleState(),
        cards: [card('other', typed, true)],
        below: [card('sent-1', 'Call [phone], we are trapped', false)],
      }),
    )
    expect(screen.getByText(/Below the line/).textContent).toContain('0.12')
    expect(screen.queryByRole('button', { name: 'Show in queue' })).toBeNull()
  })

  it('says how a tried message reached the queue, and leads to its card', async () => {
    const source = { ...createMockSource(), tryMessageDisabledReason: null, tryMessage: async () => 'sent-1' }
    const sent: Card = { ...card('sent-1', 'People are screaming under the rubble', false), distress_word: 'under the rubble' }
    const onShowCard = vi.fn()
    render(
      wrap(
        <ControlsPanel
          state={{ ...initialConsoleState(), cards: [sent] }}
          source={source}
          onNewRun={() => {}}
          onShowCard={onShowCard}
        />,
      ),
    )
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: sent.text } })
    fireEvent.submit(screen.getByLabelText('Message').closest('form') as HTMLFormElement)
    expect(await screen.findByText(/In the queue by a word of distress \(“under the rubble”\)/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Show in queue' }))
    expect(onShowCard).toHaveBeenCalledWith('sent-1')
  })

  it('says in the words of the card why a tried message has no AI details', async () => {
    const source = { ...createMockSource(), tryMessageDisabledReason: null, tryMessage: async () => 'sent-1' }
    const extraction = { status: 'quota', needs: [], location: null, people: null, urgency: null, contact: null, summary: null, origin: 'live', model: null }
    const sent = { ...card('sent-1', 'We are trapped', true), extraction } as Card
    render(wrap(<ControlsPanel state={{ ...initialConsoleState(), cards: [sent] }} source={source} onNewRun={() => {}} onShowCard={() => {}} />))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: sent.text } })
    fireEvent.submit(screen.getByLabelText('Message').closest('form') as HTMLFormElement)
    expect(await screen.findByText('AI details unavailable (quota reached)')).toBeDefined()
  })

  it.each(['live', 'recorded'] as const)('says that a run keeps calls for the agent, so not every card has AI details (%s)', (kind) => {
    const source = { ...createMockSource(), kind }
    const llm = { mode: 'on', breaker: 'closed', reason: null, quota_left: 12, resets_at: null } as const
    render(wrap(<ControlsPanel state={{ ...playing, llm }} source={source} onNewRun={() => {}} onShowCard={() => {}} />))
    const button = screen.getByRole('button', { name: 'Simulate LLM down' })
    expect(description(button)).toMatch(/keeps most of its calls for the incident agent and the messages you type/)
    expect(description(button)).toMatch(/its receipt says why/)
  })

  it('shows that a long replay moves in its first minute', () => {
    const state: ConsoleState = { ...playing, run: { status: 'playing', speed: 300, progress: 0.0034 } }
    render(wrap(<ControlsPanel state={state} source={createMockSource()} onNewRun={() => {}} onShowCard={() => {}} />))
    expect(screen.getByRole('progressbar', { name: 'Replay progress' }).nextElementSibling?.textContent).toBe('0.3%')
  })

  it('shows the guardrail step and turns the guardrail off', async () => {
    const setGuardrail = vi.fn(async (auto: boolean) => auto)
    const mock = createMockSource()
    const source = { ...mock, kind: 'live' as const, info: { ...mock.info, autoGuardrail: true }, setGuardrail }
    render(
      wrap(
        <ControlsPanel
          state={{
            ...initialConsoleState(),
            guardrail: [
              {
                score: 's0',
                from: 0.1,
                to: 0.05,
                running_n: 239,
                running_missed: 54,
                fnr_lcb: 0.140812,
                at: '2026-12-05T09:00:45.000Z',
              },
            ],
          }}
          source={source}
          onNewRun={() => {}}
          onShowCard={() => {}}
        />,
      ),
    )
    const status = screen.getByText(/Lowered α from 10% to 5%/).closest('p') as HTMLElement
    expect(status.textContent).toContain('54 of 239 missed')
    expect(screen.getByText(source.info.runId)).toBeDefined()
    expect(screen.queryByText(/mcp/i)).toBeNull()

    const toggle = screen.getByRole('button', { name: 'Lower α on alarm' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    expect(setGuardrail).toHaveBeenCalledWith(false)
    await vi.waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('false'))
  })

  it('folds the guardrail away in a recorded or mock run, where it cannot act', () => {
    render(wrap(<ControlsPanel state={initialConsoleState()} source={createMockSource()} onNewRun={() => {}} onShowCard={() => {}} />))
    const fold = screen.getByRole('heading', { name: 'Shift guardrail' }).closest('details') as HTMLDetailsElement
    expect(fold.open).toBe(false)
    expect(fold.querySelector('summary')?.textContent).toContain('Live server only')
    expect(fold.textContent).toContain('It never raises α')
    expect(screen.queryByRole('button', { name: 'Lower α on alarm' })).toBeNull()
  })

  it('leaves a recorded run for the live server, and stops a live run before switching the event', async () => {
    const recorded = { ...createMockSource(), kind: 'recorded' as const, stop: vi.fn(async () => {}) }
    const onNewRun = vi.fn()
    const { rerender } = render(wrap(<ControlsPanel state={playing} source={recorded} onNewRun={onNewRun} onShowCard={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: 'Try the live server' }))
    expect(onNewRun).toHaveBeenCalledTimes(1)

    // A run left playing would hold one of the five shared slots.
    const live = { ...recorded, kind: 'live' as const, stop: vi.fn(async () => {}) }
    rerender(wrap(<ControlsPanel state={playing} source={live} onNewRun={onNewRun} onShowCard={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: 'Switch event' }))
    expect(live.stop).toHaveBeenCalledTimes(1)
    expect(onNewRun).toHaveBeenCalledTimes(2)

    // Once it stopped, "New replay" does the same.
    rerender(wrap(<ControlsPanel state={ended} source={live} onNewRun={onNewRun} onShowCard={() => {}} />))
    expect(screen.queryByRole('button', { name: 'Switch event' })).toBeNull()
    expect(screen.getByRole('button', { name: 'New replay' })).toBeDefined()
    const stop = screen.getByRole('button', { name: 'Stop' })
    expect(stop.getAttribute('aria-disabled')).toBe('true')
    expect(description(stop)).toBe('Stopped')
  })

  it('leads each guarantee with three numbers and folds its calibration', () => {
    render(wrap(<ControlsPanel state={ended} source={createMockSource()} onNewRun={() => {}} onShowCard={() => {}} />))
    const s0 = ended.guarantee?.guarantees[0] as NonNullable<ConsoleState['guarantee']>['guarantees'][number]
    const card = screen.getByRole('heading', { name: /Urgent messages, combined/ }).parentElement as HTMLElement
    const percent = (value: number | null) => `${((value ?? 0) * 100).toFixed(1)}%`
    const value = (label: string) => within(card).getByText(label).nextElementSibling?.textContent
    expect(within(card).getByText(s0.alarm ? 'Alarm' : 'Guarantee holds')).toBeDefined()
    expect(value('Running miss rate vs α')).toBe(`${percent(s0.fnr_running)} vs ${s0.alpha * 100}%`)
    expect(value('95% CI')).toBe(`${percent(s0.fnr_lcb)}–${percent(s0.fnr_ucb)}`)

    const fold = within(card).getByText('Calibration details').closest('details') as HTMLDetailsElement
    expect(fold.open).toBe(false)
    expect([...fold.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'δ',
      'n calibration',
      'k missed in calibration',
      'τ',
      'Upper bound (calibration)',
    ])
    // Shown beside the dial and in the guarantee already.
    expect(screen.queryByText('Read by people')).toBeNull()
    expect(screen.queryByText('Combined miss rate upper bound')).toBeNull()
  })

  it('does not say a guarantee holds while its running miss rate is above α', () => {
    const [first, ...rest] = (ended.guarantee as GuaranteeUpdated).guarantees
    const above = { ...first, active: true, alarm: false, running_n: 8, running_missed: 1, fnr_running: 0.125, fnr_lcb: 0.004 } as GuaranteeState
    const state = { ...ended, guarantee: { ...(ended.guarantee as GuaranteeUpdated), guarantees: [above, ...rest] } }
    render(wrap(<ControlsPanel state={state} source={createMockSource()} onNewRun={() => {}} onShowCard={() => {}} />))
    const card = screen.getByRole('heading', { name: /Urgent messages, combined/ }).parentElement as HTMLElement
    expect(within(card).queryByText('Guarantee holds')).toBeNull()
    expect(within(card).getByText('No alarm, but above α so far')).toBeDefined()
    expect(within(card).getByText(/1 of 8 labelled urgent messages are too few to tell/)).toBeDefined()
  })

  it('sends a tried message once, however often it is submitted, and says what the button waits for', async () => {
    let accept: (id: string) => void = () => {}
    const tryMessage = vi.fn(() => new Promise<string>((resolve) => (accept = resolve)))
    const source = { ...createMockSource(), tryMessageDisabledReason: null, tryMessage }
    render(wrap(<ControlsPanel state={playing} source={source} onNewRun={() => {}} onShowCard={() => {}} />))
    const field = screen.getByLabelText('Message')
    expect(field.getAttribute('name')).toBe('try-message')
    expect(field.getAttribute('autocomplete')).toBe('off')
    expect(field.className).toContain('text-base sm:text-sm')
    const fold = field.closest('details') as HTMLDetailsElement
    expect(fold.querySelector('summary .lucide-chevron-down')).not.toBeNull()

    const form = field.closest('form') as HTMLFormElement
    const send = form.querySelector('button[type="submit"]') as HTMLButtonElement
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(description(send)).toBe('Write a message first.')

    fireEvent.change(field, { target: { value: 'We are trapped' } })
    expect(send.getAttribute('aria-disabled')).toBeNull()
    fireEvent.submit(form)
    expect(send.getAttribute('aria-disabled')).toBe('true')
    fireEvent.submit(form)
    expect(tryMessage).toHaveBeenCalledTimes(1)
    await act(async () => accept('sent-1'))
    expect(screen.getByText('Sent. Waiting for the decision on the stream.')).toBeDefined()
  })

  it('confirms a copied run id for two seconds', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } })
    const source = { ...createMockSource(), kind: 'live' as const }
    render(wrap(<ControlsPanel state={playing} source={source} onNewRun={() => {}} onShowCard={() => {}} />))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy the run id' })))
    expect(screen.getByText('Copied')).toBeDefined()
    act(() => vi.advanceTimersByTime(2_000))
    expect(screen.queryByText('Copied')).toBeNull()
  })
})
