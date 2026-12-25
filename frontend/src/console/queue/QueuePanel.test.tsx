import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type Card, type Receipt } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import type { RunSource } from '../data/source'
import { applyEnvelopes, initialConsoleState, type ConsoleState } from '../data/store'
import { QueueCard } from './QueueCard'
import { QueuePanel, type QueuePanelProps } from './QueuePanel'
import { UNDO_MS, useActions } from './use-actions'

const recording = parseRecording(mockRunText)
const stopAt = recording.events.findIndex((e) => e.event === 'llm.state' && e.data.breaker === 'open')
const state = applyEnvelopes(initialConsoleState(), recording.events.slice(0, stopAt))

function fakeSource(overrides: Partial<RunSource> = {}): RunSource {
  return {
    kind: 'mock',
    info: { runId: 'r', eventId: 'e', eventName: 'E', alphaOptions: [], speed: 300 },
    actionsDisabledReason: null,
    tryMessageDisabledReason: null,
    connect: () => () => {},
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    setSpeed: vi.fn(),
    setAlpha: vi.fn(),
    setLlm: vi.fn(),
    setGuardrail: null,
    applyAction: vi.fn(async () => {}),
    tryMessage: vi.fn(),
    searchSummary: null,
    fetchReceipt: null,
    ...overrides,
  }
}

/** The list starts with 40 cards; "Show more" adds to them. */
const FIRST_PAGE = Math.min(state.cards.length, 40)

const RECORDED_REASON = 'Actions are off while a recorded run plays.'

type FocusRequest = QueuePanelProps['focusRequest']

/** The panel as RunView feeds it. */
function Queue({ source, focusRequest, run }: { source: RunSource; focusRequest: FocusRequest; run: ConsoleState }) {
  const { state: shown, actions } = useActions(run, source)
  return (
    <QueuePanel
      state={shown}
      source={source}
      actions={actions}
      counts={{ urgent: 0, queued: shown.cards.length }}
      focusRequest={focusRequest}
    />
  )
}

const queue = (source: RunSource, focusRequest: FocusRequest = null, run = state) => (
  <MotionPreferenceProvider>
    <Queue source={source} focusRequest={focusRequest} run={run} />
  </MotionPreferenceProvider>
)

function renderQueue(source: RunSource) {
  render(queue(source))
  return screen.getByRole('list', { name: 'Dispatcher queue' })
}

const firstCard = (list: HTMLElement) => within(list).getAllByRole('article')[0] as HTMLElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0))
})

describe('QueuePanel', () => {
  it('lists the queue above the τ line, then the summary', () => {
    const list = renderQueue(fakeSource())
    expect(within(list).getAllByRole('article')).toHaveLength(FIRST_PAGE)
    expect(screen.getByRole('separator', { name: /Threshold line/ }).textContent).toContain('α 5%')
    expect(screen.getByRole('button', { name: /Summary below the line/ })).toBeDefined()
  })

  it('runs shortcuts only while the queue has focus', async () => {
    const list = renderQueue(fakeSource())
    const acknowledged = () => within(list).queryAllByText(/^Acknowledged/).length
    const before = acknowledged()
    const cards = within(list).getAllByRole('article')
    const first = cards[0] as HTMLElement
    act(() => first.focus())
    // j/k move between cards.
    fireEvent.keyDown(first, { key: 'j' })
    await act(() => new Promise((r) => setTimeout(r, 5)))
    expect(document.activeElement).toBe(cards[1])
    fireEvent.keyDown(cards[1] as HTMLElement, { key: 'k' })
    await act(() => new Promise((r) => setTimeout(r, 5)))
    expect(document.activeElement).toBe(first)

    // a acknowledges the focused card.
    fireEvent.keyDown(first, { key: 'a' })
    expect(within(first).getByText(/^Acknowledged/)).toBeDefined()
    expect(acknowledged()).toBe(before + 1)

    // Typing in the summary search does nothing.
    fireEvent.click(screen.getByRole('button', { name: /Summary below the line/ }))
    const search = screen.getByRole('searchbox', { name: 'Search the summary' })
    fireEvent.keyDown(search, { key: 'a' })
    expect(acknowledged()).toBe(before + 1)
  })

  it('opens Assign with t and Wrong class with x', async () => {
    const list = renderQueue(fakeSource())
    const first = within(list).getAllByRole('article')[0] as HTMLElement
    act(() => first.focus())
    fireEvent.keyDown(first, { key: 't' })
    expect(await screen.findByRole('group', { name: /Assign to/ })).toBeDefined()
    fireEvent.keyDown(first, { key: 'Escape' })
    fireEvent.keyDown(first, { key: 'x' })
    expect(await screen.findByRole('combobox', { name: /Correct class/ })).toBeDefined()
  })

  it('says once that actions are off in a recorded run, and keeps the receipts', () => {
    const list = renderQueue(fakeSource({ kind: 'recorded', actionsDisabledReason: RECORDED_REASON }))
    expect(screen.getAllByText(RECORDED_REASON)).toHaveLength(1)
    expect(within(list).queryByText(RECORDED_REASON)).toBeNull()
    const described = screen.getByRole('group', { name: 'Queue cards' }).getAttribute('aria-describedby')
    expect(document.getElementById(described ?? '')?.textContent).toBe(RECORDED_REASON)

    for (const name of ['Acknowledge', 'Assign', 'Wrong class']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(within(list).getAllByRole('button', { name: 'Receipt' })).toHaveLength(FIRST_PAGE)
    // Controls and hints for actions would lead nowhere.
    expect(screen.queryByRole('button', { name: 'Unactioned only' })).toBeNull()
    expect(screen.queryByText(/acknowledge/)).toBeNull()

    const first = firstCard(list)
    act(() => first.focus())
    for (const key of ['a', 't', 'x']) fireEvent.keyDown(first, { key })
    expect(within(first).getByText('Urgent')).toBeDefined()
    expect(screen.queryByRole('group', { name: /Assign to/ })).toBeNull()
    expect(within(first).getByText('recorded run')).toBeDefined()
  })

  it('can show the unactioned cards only', async () => {
    const list = renderQueue(fakeSource())
    const open = state.cards.filter((c) => c.action === null).length
    expect(open).toBeLessThan(state.cards.length)
    const filter = screen.getByRole('button', { name: 'Unactioned only' })
    expect(filter.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(filter)
    expect(filter.getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(within(list).getAllByRole('article')).toHaveLength(open))

    // An action does not hide its card while it can still be undone.
    fireEvent.click(within(firstCard(list)).getByRole('button', { name: 'Acknowledge' }))
    expect(within(firstCard(list)).getByRole('button', { name: 'Undo' })).toBeDefined()
    expect(within(list).getAllByRole('article')).toHaveLength(open)
  })

  it('lists and focuses a card that the map asks for, also one that the filter hides', async () => {
    const source = fakeSource()
    const { rerender } = render(queue(source))
    const actioned = state.cards.find((c) => c.action !== null) as Card
    const card = () => document.querySelector(`article[data-card-id="${actioned.id}"]`)
    fireEvent.click(screen.getByRole('button', { name: 'Unactioned only' }))
    await waitFor(() => expect(card()).toBeNull())

    rerender(queue(source, { id: actioned.id, nonce: 1 }))
    expect(card()).not.toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(card()))
  })

  it('keeps the card that the map asks for on the list when new cards push it down', async () => {
    const source = fakeSource()
    const withCards = (...ids: number[]) => ({
      ...state,
      cards: ids.map((id): Card => ({ ...(state.cards[0] as Card), id: `card-${id}` })),
    })
    // More than the 40 cards that the list starts with.
    const ids = Array.from({ length: 45 }, (_, i) => i)
    const request = { id: 'card-44', nonce: 1 }
    const { rerender } = render(queue(source, null, withCards(...ids)))
    rerender(queue(source, request, withCards(...ids)))
    const asked = document.querySelector('article[data-card-id="card-44"]')
    await waitFor(() => expect(document.activeElement).toBe(asked))

    rerender(queue(source, request, withCards(100, 101, ...ids)))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(document.activeElement).toBe(asked)
  })

  it('focuses a card at the place it will rest while its list still moves', async () => {
    const source = fakeSource()
    const { rerender } = render(queue(source))
    const { id } = state.cards[3] as Card
    const card = document.querySelector(`article[data-card-id="${id}"]`) as HTMLElement
    const item = card.parentElement as HTMLElement
    const transforms: string[] = []
    card.addEventListener('focus', () => {
      transforms.push(item.style.transform)
      queueMicrotask(() => transforms.push(item.style.transform))
    })
    // Motion moves a list item with a transform, and the browser scrolls to where it is in that frame.
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) =>
      setTimeout(() => {
        item.style.transform = 'translateY(-300px)'
        frame(0)
      }, 0),
    )
    rerender(queue(source, { id, nonce: 1 }))
    await waitFor(() => expect(transforms).toEqual(['none', 'translateY(-300px)']))
  })

  it('runs a shortcut on the card whose button has the focus', () => {
    const list = renderQueue(fakeSource())
    const [first, second] = within(list).getAllByRole('article') as [HTMLElement, HTMLElement]
    const receipt = within(second).getByRole('button', { name: 'Receipt' })
    act(() => receipt.focus())
    fireEvent.keyDown(receipt, { key: 'a' })
    expect(within(second).getByText(/^Acknowledged/)).toBeDefined()
    expect(within(first).getByText('Urgent')).toBeDefined()
  })

  it('goes from the τ line to the summary', () => {
    // jsdom has no layout to scroll.
    Element.prototype.scrollIntoView = vi.fn()
    renderQueue(fakeSource())
    const counts = `Summary (${state.summary.total}) · Audit (${state.audit.length})`
    fireEvent.click(screen.getByRole('button', { name: new RegExp(counts.replaceAll(/[()]/g, '\\$&')) }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Summary below the line/ }))
  })
})

describe('dispatcher actions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows an action at once and sends it when the time to undo is over', () => {
    const applyAction = vi.fn(async () => {})
    const first = firstCard(renderQueue(fakeSource({ applyAction })))
    fireEvent.click(within(first).getByRole('button', { name: 'Acknowledge' }))
    expect(within(first).getByText(/^Acknowledged/)).toBeDefined()
    act(() => vi.advanceTimersByTime(UNDO_MS - 1))
    expect(applyAction).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))
    expect(applyAction).toHaveBeenCalledExactlyOnceWith(state.cards[0]?.id, { action: 'acknowledge' })
    expect(within(first).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(within(first).getByText(/^Acknowledged/)).toBeDefined()
  })

  it('takes an action back while it waits, and leaves the focus on the card', () => {
    const applyAction = vi.fn(async () => {})
    const first = firstCard(renderQueue(fakeSource({ applyAction })))
    fireEvent.click(within(first).getByRole('button', { name: 'Acknowledge' }))
    act(() => vi.advanceTimersByTime(20))
    expect(document.activeElement).toBe(first)

    const undo = within(first).getByRole('button', { name: 'Undo' })
    act(() => undo.focus())
    fireEvent.click(undo)
    expect(within(first).getByText('Urgent')).toBeDefined()
    expect(document.activeElement).toBe(first)
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(applyAction).not.toHaveBeenCalled()
  })

  it('keeps an actioned card on the filtered list until another card is active', async () => {
    const list = renderQueue(fakeSource())
    fireEvent.click(screen.getByRole('button', { name: 'Unactioned only' }))
    const [first, second] = within(list).getAllByRole('article') as [HTMLElement, HTMLElement]
    fireEvent.click(within(first).getByRole('button', { name: 'Acknowledge' }))
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(within(first).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(document.activeElement).toBe(first)

    act(() => second.focus())
    vi.useRealTimers()
    await waitFor(() => expect(first.isConnected).toBe(false))
  })

  it('sends a waiting action when the run or the page is left', () => {
    const applyAction = vi.fn(async () => {})
    const { unmount } = render(queue(fakeSource({ applyAction })))
    const [first, second] = screen.getAllByRole('button', { name: 'Acknowledge' })
    fireEvent.click(first as HTMLElement)
    act(() => void window.dispatchEvent(new Event('pagehide')))
    expect(applyAction).toHaveBeenCalledTimes(1)
    fireEvent.click(second as HTMLElement)
    unmount()
    expect(applyAction).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(UNDO_MS)
    expect(applyAction).toHaveBeenCalledTimes(2)
  })

  it('sends a waiting action when the tab goes to the background', () => {
    // From there a phone can close the page without another event.
    const applyAction = vi.fn(async () => {})
    const first = firstCard(renderQueue(fakeSource({ applyAction })))
    fireEvent.click(within(first).getByRole('button', { name: 'Acknowledge' }))
    fireEvent(document, new Event('visibilitychange'))
    expect(applyAction).not.toHaveBeenCalled()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expect(applyAction).toHaveBeenCalledTimes(1)
  })

  it('opens a card again when its action was not saved, and says so above the queue', async () => {
    const applyAction = vi.fn(async () => {
      throw new Error('The run has expired.')
    })
    const first = firstCard(renderQueue(fakeSource({ applyAction })))
    fireEvent.click(within(first).getByRole('button', { name: 'Acknowledge' }))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS))
    expect(within(first).getByText('Urgent')).toBeDefined()
    expect(within(first).getByText('Not saved: The run has expired.')).toBeDefined()
    expect(screen.getByText(/^1 action was not saved/).getAttribute('role')).toBe('status')
  })
})

describe('QueueCard', () => {
  const renderCard = (card: Card, receipt: Receipt | null) =>
    render(
      <QueueCard
        card={card}
        receipt={receipt}
        recorded={false}
        active
        menu={null}
        onMenuChange={() => {}}
        onFocusCard={() => {}}
        onAction={() => {}}
        onUndo={null}
        error={null}
        actionsOff={false}
        onLoadReceipt={null}
      />,
    )

  it("shows the decision's g in its receipt, and the LLM's summary", () => {
    const streamed = state.cards[0] as Card
    // After an alpha change the card's g follows the dial; the receipt keeps the decision's.
    const card: Card = {
      ...streamed,
      g: 0.8,
      extraction: {
        status: 'ok',
        needs: ['rescue'],
        location: 'Baytown, Texas',
        people: 4,
        urgency: 'high',
        contact: false,
        summary: 'A family of four is trapped on a roof.',
        origin: 'live',
        model: 'test-model',
      },
    }
    renderCard(card, { ...state.receipts[streamed.id], g: 1.25 } as Receipt)
    expect(screen.getByText('A family of four is trapped on a roof.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Receipt' }))
    expect(screen.getByText('1.2500')).toBeDefined()
    expect(screen.queryByText('0.8000')).toBeNull()
  })

  const bare = (more: Partial<Card>): Card => ({ ...(state.cards[0] as Card), extraction: null, action: null, promoted: false, ...more })

  it('calls a card urgent from a score of one half, or when the LLM says so', () => {
    const { unmount } = renderCard(bare({ s0: 0.5 }), null)
    expect(screen.getByText('Urgent')).toBeDefined()
    expect(screen.getByText('0.50')).toBeDefined()
    unmount()
    const second = renderCard(bare({ s0: 0.49 }), null)
    expect(screen.queryByText('Urgent')).toBeNull()
    expect(screen.getByText('To check')).toBeDefined()
    second.unmount()
    renderCard(bare({ s0: 0.02, passed: false, promoted: true }), null)
    expect(screen.getByText('Urgent')).toBeDefined()
  })

  it('says which word of distress put a card below the line in the queue', () => {
    const { unmount } = renderCard(bare({ s0: 0.01, passed: false, distress_word: 'trapped' }), null)
    expect(screen.getByText('Word of distress: trapped')).toBeDefined()
    expect(screen.getByText('To check')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDefined()
    unmount()
    // Above the line it would be there without the word.
    renderCard(bare({ s0: 0.6, passed: true, distress_word: 'trapped' }), null)
    expect(screen.queryByText(/Word of distress/)).toBeNull()
  })

  it.each([
    ['failed', 'no usable answer'],
    ['quota', 'quota reached'],
    ['breaker', 'AI offline'],
  ] as const)('says why the AI details of a card are missing (%s)', (status, why) => {
    const extraction = { status, needs: [], location: null, people: null, urgency: null, contact: null, summary: null, origin: 'live', model: null }
    renderCard({ ...(state.cards[0] as Card), extraction: extraction as Card['extraction'] }, null)
    expect(screen.getByText(`AI details unavailable (${why})`)).toBeDefined()
  })
})
