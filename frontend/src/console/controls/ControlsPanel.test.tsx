import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { per_event as readOrders } from '@eval/results/queue_order.json'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type Card, type GuaranteeState, type GuaranteeUpdated } from '@/contract'
import { formatPercent } from '@/shared/lib/labels'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import type { RunSource } from '../data/source'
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
    const bars = screen.getByRole('group', { name: 'Read to meet 90% of the urgent messages' })
    expect(within(bars).getAllByRole('term').map((order) => order.textContent)).toEqual(['In queue order', 'As they came'])
    expect(within(bars).getAllByRole('definition').map((share) => share.textContent)).toEqual([
      formatPercent(measured!.read_for_90, 0),
      formatPercent(measured!.arrival_for_90, 0),
    ])
    expect(bars.textContent).toContain('at α 5%')
    unmount()

    // Its queue holds fewer than 90% of the urgent messages, so there is no such number.
    expect(readOrders.find((e) => e.event === 'hurricane_dorian_2019')?.read_for_90).toBeNull()
    show('hurricane_dorian_2019')
    expect(screen.queryByRole('group', { name: 'Read to meet 90% of the urgent messages' })).toBeNull()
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

  it.each(['a replay', 'own messages'])('gives each team the link and the code of its page, also after the run has stopped (%s)', (kind) => {
    const teamKeys = { sar: 'sar-key', medical: 'medical-key', logistics: 'logistics-key' }
    const base = createMockSource()
    const own = kind === 'own messages' ? { imported: 0, list: [], country: null, add: vi.fn(), below: vi.fn() } : undefined
    const panel = (keys?: typeof teamKeys) =>
      wrap(
        <ControlsPanel
          state={ended}
          source={{ ...base, own, info: { ...base.info, teamKeys: keys } }}
          onNewRun={() => {}}
          onShowCard={() => {}}
        />,
      )
    const { rerender } = render(panel(teamKeys))
    const title = () => screen.queryByRole('heading', { name: 'Teams in the field' })
    const fold = within(title()?.closest('details') as HTMLElement)
    expect(fold.getByRole('link', { name: 'Open the SAR page' }).getAttribute('href')).toBe(`${window.location.origin}/team/sar-key`)
    expect(fold.getByRole('img', { name: 'QR code of the SAR link' })).toBeDefined()

    const medical = fold.getByRole('button', { name: 'Medical' })
    expect(medical.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(medical)
    expect(medical.getAttribute('aria-pressed')).toBe('true')
    expect(fold.getByRole('link', { name: 'Open the Medical page' }).getAttribute('href')).toContain('/team/medical-key')
    expect(fold.getByRole('button', { name: 'Copy the Medical link' })).toBeDefined()

    rerender(panel())
    expect(title()).toBeNull()
  })

  describe('the report link', () => {
    const reportKey = '01a2456e-0000-7000-8000-000000000002'
    const base = createMockSource()
    const live = { ...base, tryMessageDisabledReason: null, tryMessage: async () => 'typed', info: { ...base.info, reportKey } }
    const panel = (state: ConsoleState, source: RunSource = live, onShowCard = vi.fn()) =>
      wrap(<ControlsPanel state={state} source={source} onNewRun={() => {}} onShowCard={onShowCard} />)
    const link = () => screen.queryByRole('link', { name: 'Open the report page' })

    it('stands with its QR code by the message box, while the run takes messages', () => {
      const { rerender } = render(panel(playing))
      expect(link()?.getAttribute('href')).toBe(`${window.location.origin}/report/${reportKey}`)
      expect(link()?.closest('details')).toBe(screen.getByLabelText('Message').closest('details'))
      expect(screen.getByRole('img', { name: 'QR code of the report link' }).getAttribute('src')).toMatch(/^data:image\/svg/)
      expect(screen.getByRole('button', { name: 'Copy the report link' })).toBeDefined()
      rerender(panel(ended))
      expect(link()).toBeNull()
      rerender(panel(playing, { ...live, tryMessageDisabledReason: 'A recorded run.' }))
      expect(link()).toBeNull()
      rerender(panel(playing, { ...live, info: { ...base.info, reportKey: undefined } }))
      expect(link()).toBeNull()
    })

    it('shows the newest report that came in through it, and leads to its card', async () => {
      const onShowCard = vi.fn()
      const older = { ...card('older', 'The road is open', false), received_at: '2026-12-05T09:01:00Z' }
      const newer = { ...card('newer', 'Six people on a roof in Naga', true), received_at: '2026-12-05T09:02:00Z' }
      const typed = { ...card('typed', 'We are trapped', true), received_at: '2026-12-05T09:03:00Z' }
      const replayed = { ...typed, id: 'replayed', origin: 'replay' as const }
      const state = { ...playing, cards: [newer], audit: [], below: [older] }
      const { rerender } = render(panel({ ...state, cards: [replayed], below: [] }, live, onShowCard))
      expect(screen.getByText('No report has come in through it yet.')).toBeDefined()

      // What was typed here has a line of its own.
      fireEvent.change(screen.getByLabelText('Message'), { target: { value: typed.text } })
      fireEvent.submit(screen.getByLabelText('Message').closest('form') as HTMLFormElement)
      await screen.findByText('Sent. Waiting for the decision on the stream.')
      rerender(panel({ ...state, cards: [replayed, typed, newer] }, live, onShowCard))
      const latest = screen.getByText(/Six people on a roof in Naga/).closest('[aria-live]') as HTMLElement
      expect(latest.textContent).toContain('Passed the gate')
      expect(screen.queryByText(/The road is open/)).toBeNull()
      fireEvent.click(within(latest).getByRole('button', { name: 'Show in queue' }))
      expect(onShowCard).toHaveBeenCalledWith('newer')
    })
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

  it('leaves a recorded run for the live server, and a live run to whoever else watches it', async () => {
    const recorded = { ...createMockSource(), kind: 'recorded' as const, stop: vi.fn(async () => {}) }
    const onNewRun = vi.fn()
    const { rerender } = render(wrap(<ControlsPanel state={playing} source={recorded} onNewRun={onNewRun} onShowCard={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: 'Try the live server' }))
    expect(onNewRun).toHaveBeenCalledTimes(1)

    // The server stops a run that nobody watches any more; the link to it may be open on another screen.
    const live = { ...recorded, kind: 'live' as const, stop: vi.fn(async () => {}) }
    rerender(wrap(<ControlsPanel state={playing} source={live} onNewRun={onNewRun} onShowCard={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: 'Switch event' }))
    expect(live.stop).not.toHaveBeenCalled()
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

  describe("in a run of the visitor's own messages", () => {
    const guarantee: GuaranteeUpdated = {
      ...(ended.guarantee as GuaranteeUpdated),
      guarantees: (ended.guarantee as GuaranteeUpdated).guarantees.map((g) => ({
        ...g,
        active: true,
        alarm: false,
        fnr_running: null,
        fnr_lcb: null,
        fnr_ucb: null,
        running_n: 0,
        running_missed: 0,
        label_source: 'audit' as const,
      })) as GuaranteeUpdated['guarantees'],
    }
    const llm = { mode: 'simulated_down', breaker: 'open', reason: 'simulated', quota_left: 20, resets_at: null } as const
    const state: ConsoleState = { ...initialConsoleState(), run: { status: 'playing', speed: 60, progress: 0 }, decided: 1, llm, guarantee }
    const own = { imported: 2, list: [], country: 'PH', add: vi.fn(async () => 1), below: vi.fn(async () => [card('b', 'The road is open', false)]) }
    const source = { ...createMockSource(), kind: 'live' as const, own }
    const panel = (over: Partial<ConsoleState> = {}, onNewRun = () => {}) =>
      wrap(<ControlsPanel state={{ ...state, ...over }} source={source} onNewRun={onNewRun} onShowCard={() => {}} />)

    it('shows how much of the list is sorted, and has nothing to replay, alarm or try', () => {
      const { rerender } = render(panel())
      expect(screen.getByRole('heading', { name: 'Your messages' })).toBeDefined()
      expect(screen.getByText('1 of 2 sorted')).toBeDefined()
      expect(screen.getByRole('progressbar', { name: 'Messages sorted' }).getAttribute('aria-valuenow')).toBe('50')
      for (const name of ['Pause', 'Stop', 'Lower α on alarm']) expect(screen.queryByRole('button', { name })).toBeNull()
      for (const name of ['Replay', 'Shift guardrail', 'Try a message']) expect(screen.queryByRole('heading', { name })).toBeNull()
      rerender(panel({ decided: 2 }))
      expect(screen.getByText('2 of 2 sorted')).toBeDefined()
    })

    it('takes reports from phones, and tells where an SMS number sends its messages', () => {
      const reportKey = '01a2456e-0000-7000-8000-000000000002'
      const live = { ...source, info: { ...source.info, reportKey } }
      const show = (over: Partial<ConsoleState> = {}) =>
        wrap(<ControlsPanel state={{ ...state, ...over }} source={live} onNewRun={() => {}} onShowCard={() => {}} />)
      const { rerender } = render(show())
      const fold = screen.getByRole('heading', { name: 'Take reports from phones' }).closest('details') as HTMLElement
      expect(within(fold).getByRole('link', { name: 'Open the report page' }).getAttribute('href')).toContain(reportKey)
      expect(within(fold).getByRole('img', { name: 'QR code of the report link' })).toBeDefined()
      expect(within(fold).getByLabelText('Address for an SMS number').textContent).toBe(`${window.location.origin}/v1/reports/${reportKey}`)
      rerender(show({ run: { status: 'stopped', speed: 60, progress: 0 } }))
      expect(screen.queryByRole('heading', { name: 'Take reports from phones' })).toBeNull()
    })

    it('adds messages to the list', async () => {
      render(panel())
      fireEvent.change(screen.getByLabelText('More messages, one a line'), { target: { value: 'Water is rising\nThe road is open' } })
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add 2 messages' })))
      expect(own.add).toHaveBeenCalledWith(['Water is rising', 'The road is open'])
      // One of the two was in the list already.
      expect(screen.getByText('1 of 3 sorted')).toBeDefined()
      expect(screen.getByLabelText<HTMLTextAreaElement>('More messages, one a line').value).toBe('')
    })

    it('saves the result as a file, with what stayed below the line from the server', async () => {
      const saved: Blob[] = []
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (saved.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      render(panel({ cards: [card('a', 'Trapped on the roof', true)] }))
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download the result (CSV)' })))
      expect(click).toHaveBeenCalledTimes(1)
      const lines = (await saved[0]!.text()).trim().split('\r\n')
      expect(lines.slice(1)).toEqual([
        '1,Urgent,0.900,Request for help,,,Trapped on the roof',
        ',Below the line,0.010,Request for help,,,The road is open',
      ])
    })

    it('claims no guarantee for messages that nobody has labelled', () => {
      render(panel())
      expect(screen.queryByText('Guarantee holds')).toBeNull()
      expect(screen.getAllByText('Not measured on these messages')).toHaveLength(2)
      expect(screen.getByText(/posts from 18 past disasters, unless this desk trained a model of its own/)).toBeDefined()
      expect(screen.queryByText('Running miss rate vs α')).toBeNull()
    })

    it('says that no text goes to an AI provider until the model is switched on', async () => {
      const setLlm = vi.fn(async () => {})
      const live = { ...source, setLlm }
      const { rerender } = render(wrap(<ControlsPanel state={state} source={live} onNewRun={() => {}} onShowCard={() => {}} />))
      const button = screen.getByRole('button', { name: 'Use the language model' })
      expect(button.getAttribute('aria-pressed')).toBe('false')
      expect(description(button)).toMatch(/no text of yours goes to an AI provider/)
      expect(screen.getByText('LLM off')).toBeDefined()
      await act(async () => fireEvent.click(button))
      expect(setLlm).toHaveBeenCalledWith('on')
      const on = { ...llm, mode: 'on', breaker: 'closed', reason: null } as const
      rerender(wrap(<ControlsPanel state={{ ...state, llm: on }} source={live} onNewRun={() => {}} onShowCard={() => {}} />))
      expect(button.getAttribute('aria-pressed')).toBe('true')
      expect(description(button)).toMatch(/messages you add while it is on/)
    })

    it('shows how to send messages from a program, and leaves the run to the others when starting over', async () => {
      const stop = vi.fn(async () => {})
      const onNewRun = vi.fn()
      render(wrap(<ControlsPanel state={state} source={{ ...source, stop }} onNewRun={onNewRun} onShowCard={() => {}} />))
      expect(screen.getByText(/^curl/).textContent).toContain(`/v1/runs/${source.info.runId}/import`)
      fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
      expect(stop).not.toHaveBeenCalled()
      expect(onNewRun).toHaveBeenCalledTimes(1)
    })

    it('gives out the link that opens the run on another screen, and says what it opens', async () => {
      const writeText = vi.fn(async () => {})
      vi.stubGlobal('navigator', { clipboard: { writeText } })
      const { rerender } = render(panel())
      const fold = screen.getByRole('heading', { name: 'Work on this with others' }).closest('details') as HTMLDetailsElement
      expect(fold.open).toBe(false)
      expect(fold.textContent).toMatch(/reads every message and can act on it/)
      await act(async () => fireEvent.click(within(fold).getByRole('button', { name: 'Copy link to this run' })))
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/console?run=${source.info.runId}`)
      // Its queue stays open to the others until the run is deleted.
      rerender(panel({ run: { status: 'stopped', speed: 1, progress: 0 } }))
      expect(screen.getByRole('heading', { name: 'Work on this with others' })).toBeDefined()
      expect(screen.queryByRole('button', { name: 'End this run' })).toBeNull()
    })

    it('ends the run for everyone, once asked twice', async () => {
      const stop = vi.fn(async () => {})
      render(wrap(<ControlsPanel state={state} source={{ ...source, stop }} onNewRun={() => {}} onShowCard={() => {}} />))
      const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
      await press('End this run')
      // The one that changes nothing is at hand.
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep it open' }))
      await press('Keep it open')
      await press('End this run')
      expect(stop).not.toHaveBeenCalled()
      await press('End it for everyone')
      expect(stop).toHaveBeenCalledTimes(1)
    })
  })
})
