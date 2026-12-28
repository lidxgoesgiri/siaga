import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type ActionApplied, type AgentsRecord, type Card, type Draft, type Receipt } from '@/contract'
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
    decideDraft: vi.fn(async () => {}),
    recallAgents: vi.fn(async () => {}),
    tryMessage: vi.fn(),
    searchSummary: null,
    fetchReceipt: null,
    ...overrides,
  }
}

/** The list starts with 40 cards; "Show more" adds to them. */
const FIRST_PAGE = Math.min(state.cards.length, 40)

type FocusRequest = QueuePanelProps['focusRequest']

type Tour = QueuePanelProps['tour']

/** The panel as RunView feeds it. */
function Queue({ source, focusRequest, run, tour }: { source: RunSource; focusRequest: FocusRequest; run: ConsoleState; tour?: Tour }) {
  const { state: shown, actions } = useActions(run, source)
  return (
    <QueuePanel
      state={shown}
      source={source}
      actions={actions}
      counts={{ urgent: 0, queued: shown.cards.length }}
      focusRequest={focusRequest}
      tour={tour}
    />
  )
}

const queue = (source: RunSource, focusRequest: FocusRequest = null, run = state, tour?: Tour) => (
  <MotionPreferenceProvider>
    <Queue source={source} focusRequest={focusRequest} run={run} tour={tour} />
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
    expect(screen.getByRole('separator', { name: /Threshold line/ }).textContent).toContain('limit 5%')
    expect(screen.getByRole('button', { name: /Summary below the line/ })).toBeDefined()
  })

  it("shows no event time for the visitor's own messages, which have none", () => {
    const own = { imported: 1, list: [], country: null, add: vi.fn(), below: vi.fn() }
    render(queue(fakeSource({ own })))
    const list = screen.getByRole('list', { name: 'Dispatcher queue' })
    expect(firstCard(list).textContent).toMatch(/score \d\.\d\d/)
    expect(within(list).queryAllByText(/T\+/)).toEqual([])
  })

  it('says how far down the queue to read for nine in ten of the posts labelled urgent', () => {
    const guarantee = state.guarantee
    if (!guarantee) throw new Error('the run has no guarantee yet')
    const { rerender } = render(queue(fakeSource()))
    expect(screen.getByText(/labelled urgent/).textContent).toBe(
      'To meet 90% of the posts labelled urgent so far, read 17 from the top; in the order they came, 89.',
    )

    // The queue holds fewer than nine in ten of them: then no number of cards is enough.
    const short = { ...state, guarantee: { ...guarantee, reading: { from_top: null, in_order: 89 } } }
    rerender(queue(fakeSource(), null, short))
    expect(screen.queryByText(/labelled urgent/)).toBeNull()

    // An older recording does not say.
    rerender(queue(fakeSource(), null, { ...state, guarantee: { ...guarantee, reading: undefined } }))
    expect(screen.queryByText(/labelled urgent/)).toBeNull()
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

  it('takes actions in a recorded run too, and says once that they stay on this screen', () => {
    vi.useFakeTimers()
    const source = fakeSource({ kind: 'recorded' })
    const list = renderQueue(source)
    const note = 'A recorded run: what you decide stays on this screen.'
    expect(screen.getAllByText(note)).toHaveLength(1)
    expect(within(list).queryByText(note)).toBeNull()

    const first = firstCard(list)
    expect(within(first).getByText('recorded run')).toBeDefined()
    fireEvent.keyDown(first, { key: 'a' })
    expect(within(first).getByText(/^Acknowledged/)).toBeDefined()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(source.applyAction).toHaveBeenCalledExactlyOnceWith(state.cards[0]?.id, { action: 'acknowledge' })
    vi.useRealTimers()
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

  /** The run once the stream has brought an action on the first card. */
  const after = (action: Partial<ActionApplied>): ConsoleState => {
    const [first, ...others] = state.cards as [Card, ...Card[]]
    const applied = { id: `${action.action}`, message_id: first.id, role: null, class: null, at: '2026-12-05T09:00:20.000Z', ...action }
    return { ...state, cards: [{ ...first, action: applied as ActionApplied }, ...others] }
  }

  it('shows what follows an action of this dispatcher, from the team or from somebody else at the desk', () => {
    const source = fakeSource()
    const { rerender } = render(queue(source))
    const first = firstCard(screen.getByRole('list', { name: 'Dispatcher queue' }))
    const show = (action: Partial<ActionApplied>) => rerender(queue(source, null, after(action)))
    fireEvent.click(within(first).getByRole('button', { name: 'Assign' }))
    fireEvent.click(within(first).getByRole('button', { name: 'SAR' }))
    // It will be sent after this one, so it stands.
    show({ action: 'acknowledge' })
    expect(within(first).getByText(/^Assigned: SAR/)).toBeDefined()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(within(first).getByText(/^Assigned: SAR/)).toBeDefined()

    show({ action: 'assign', role: 'sar' })
    expect(within(first).getByText(/^Assigned: SAR/)).toBeDefined()
    show({ action: 'take', role: 'sar' })
    expect(within(first).getByText(/^Taken: SAR/)).toBeDefined()
    show({ action: 'wrong_class', class: 'not_humanitarian' })
    expect(within(first).getByText(/^Wrong class: Not humanitarian/)).toBeDefined()
  })

  it('gives a card that somebody has answered to a team, and one that a team has to another', () => {
    const applyAction = vi.fn(async () => {})
    const source = fakeSource({ applyAction })
    const { rerender } = render(queue(source, null, after({ action: 'acknowledge' })))
    const first = firstCard(screen.getByRole('list', { name: 'Dispatcher queue' }))
    expect(within(first).getByRole('button', { name: 'Assign' })).toBeDefined()
    expect(within(first).queryByRole('button', { name: 'Acknowledge' })).toBeNull()

    rerender(queue(source, null, after({ action: 'assign', role: 'sar' })))
    fireEvent.keyDown(first, { key: 't' })
    const teams = within(within(first).getByRole('group', { name: /Assign to/ })).getAllByRole('button')
    expect(teams.map((button) => button.textContent)).toEqual(['Medical', 'Logistics'])
    fireEvent.click(teams[0] as HTMLElement)
    expect(within(first).getByText(/^Assigned: Medical/)).toBeDefined()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(applyAction).toHaveBeenCalledExactlyOnceWith(state.cards[0]?.id, { action: 'assign', role: 'medical' })
    expect(within(first).getByText(/^Assigned: Medical/)).toBeDefined()

    rerender(queue(source, null, after({ action: 'finish', role: 'medical' })))
    expect(within(first).getByRole('button', { name: 'Another team' })).toBeDefined()
    rerender(queue(source, null, after({ action: 'wrong_class', class: 'not_humanitarian' })))
    expect(within(first).queryByRole('button', { name: /team|Assign/ })).toBeNull()
  })
})

describe('drafts of the incident agent', () => {
  const asked = (place: string) => state.drafts.find((d) => d.place === place) as Draft
  const beaumont = asked('Pine Rd, Beaumont')
  const galveston = asked('Main St, Galveston')
  const working: Draft = {
    ...beaumont,
    status: 'working',
    author: null,
    team: null,
    summary: null,
    needs: [],
    reports: beaumont.reports.map((report) => ({ ...report, quote: null })),
    steps: beaumont.steps.slice(0, 4),
  }
  const nothing: Draft = {
    ...working,
    id: '01a2456e-0000-7000-8000-000000001111',
    status: 'nothing',
    place: 'Alvin, Texas',
    steps: [
      { at: working.created_at, kind: 'read', text: 'Read 2 reports from Alvin, Texas.' },
      { at: working.created_at, kind: 'nothing', text: 'Nothing to assign: Both reports are news of a death toll.' },
    ],
  }
  const approved = (draft: Draft, decided_at: string): Draft => ({ ...draft, status: 'approved', decided_at })
  /** Newest first, as the state keeps them. */
  const withDrafts = (...drafts: Draft[]): ConsoleState => ({ ...state, drafts })
  const section = () => screen.getByRole('region', { name: /^Drafts to decide/ })
  const draftOf = (place: string) =>
    within(section())
      .getAllByRole('article')
      .find((node) => node.textContent?.includes(place)) as HTMLElement
  const press = (place: string, name: string | RegExp, options?: MouseEventInit) =>
    fireEvent.click(within(draftOf(place)).getByRole('button', { name }), options)
  const cardOf = (id: string) => document.querySelector(`article[data-card-id="${id}"]`) as HTMLElement
  const cited = (draft: Draft) => draft.reports.filter((r) => r.quote !== null).map((r) => r.message_id)

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stand above the queue, the oldest in full and the others as one line', () => {
    render(queue(fakeSource(), null, withDrafts(galveston, beaumont)))
    expect(section().compareDocumentPosition(screen.getByRole('list', { name: 'Dispatcher queue' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(within(section()).getByRole('heading', { name: 'Drafts to decide (2)' })).toBeDefined()
    const [first, second] = within(section()).getAllByRole('article') as [HTMLElement, HTMLElement]
    expect(within(first).getByRole('button', { name: /SAR team to Pine Rd, Beaumont/ }).getAttribute('aria-expanded')).toBe('true')
    expect(within(first).getByText(beaumont.summary as string)).toBeDefined()
    expect(within(first).getByText(/Please send a boat to Pine Rd, Beaumont/)).toBeDefined()
    expect(within(first).getByRole('button', { name: 'Approve' })).toBeDefined()

    const other = within(second).getByRole('button', { name: /SAR team to Main St, Galveston/ })
    expect(other.getAttribute('aria-expanded')).toBe('false')
    expect(within(second).queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(other)
    expect(within(second).getByText(galveston.summary as string)).toBeDefined()
    expect(within(second).getByRole('button', { name: 'Approve' })).toBeDefined()
  })

  it('leave room for the queue: three of them show at first', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...beaumont, id: `${beaumont.id}-${i}`, place: `Street ${i}` }))
    render(queue(fakeSource(), null, withDrafts(...many)))
    expect(within(section()).getAllByRole('article')).toHaveLength(3)
    const more = within(section()).getByRole('button', { name: 'Show 2 more drafts' })
    more.focus()
    fireEvent.click(more)
    expect(within(section()).getAllByRole('article')).toHaveLength(5)
    // The button is gone, so the focus goes to the first draft that it brought.
    expect(document.activeElement).toBe(draftOf('Street 1'))
  })

  it('say who took each step: the writer, the check in code, the reviewer or a person', () => {
    render(queue(fakeSource(), null, withDrafts(beaumont)))
    expect(within(draftOf('Beaumont')).queryByRole('list', { name: 'Steps' })).toBeNull()
    press('Beaumont', /^Checked in code, reviewed ?7 steps, sent back once$/)
    const trace = within(draftOf('Beaumont')).getByRole('list', { name: 'Steps' })
    expect(within(trace).getAllByRole('listitem').map((step) => step.textContent)).toEqual([
      'WriterRead 2 reports from Beaumont, Texas.',
      'WriterSearched for “Pine Rd”: 1 more report. Others may have reported from the same street.',
      'WriterDrafted an assignment for the SAR team from reports 1 and 2.',
      'CheckSent back: The number 2 is in no cited report.',
      'WriterDrafted an assignment for the SAR team from reports 1 and 2.',
      'CheckChecked: every quote, number, name and place is in the cited reports.',
      'ReviewerAgrees: One team can do this on one trip.',
    ])
  })

  it('name what the reviewer still has against them, for the person to decide', () => {
    const objection = 'Report 2 asks for food at a camp: leave it to another team.'
    const steps = (['read', 'draft', 'checked', 'objected', 'draft', 'checked', 'objected'] as const).map((kind) => ({
      at: beaumont.created_at,
      kind,
      text: kind,
    }))
    const { rerender } = render(queue(fakeSource(), null, withDrafts({ ...beaumont, objection, steps })))
    const article = draftOf('Beaumont')
    expect(within(article).getByText(objection).textContent).toBe(`The reviewer objects: ${objection}`)
    // The second objection sent nothing back: writer and reviewer did not agree.
    expect(within(article).getByRole('button', { name: /^Checked in code ?7 steps, sent back once$/ })).toBeDefined()
    expect(within(article).getByRole('button', { name: 'Approve' })).toBeDefined()
    rerender(queue(fakeSource(), null, withDrafts(beaumont)))
    expect(within(draftOf('Beaumont')).queryByText(/The reviewer objects/)).toBeNull()
  })

  it('stand under the way they come about, without a second agent for a recorded run that had none', () => {
    const unread: Draft = { ...beaumont, steps: beaumont.steps.filter((step) => step.kind !== 'agreed') }
    const stop = { id: beaumont.id, at: 0 }
    const recorded = (reviewed: boolean) =>
      fakeSource({ kind: 'recorded', tour: { first: stop, returned: null, reviewed, objected: 0 } })
    const way = () => {
      const list = within(section()).getByRole('list', { name: 'How a draft comes about' })
      return within(list).getAllByRole('listitem').map((step) => step.textContent)
    }
    const elsewhere = 'On the live server a second agent reviews them too.'
    const { rerender } = render(queue(recorded(false), null, withDrafts(unread)))
    expect(way()).toEqual(['Writer agent', 'Code check', 'A person decides'])
    expect(section().textContent).toContain(elsewhere)
    // Also before that agent has read the first draft.
    rerender(queue(recorded(true), null, withDrafts(unread)))
    expect(way()).toEqual(['Writer agent', 'Code check', 'Reviewer agent', 'A person decides'])
    rerender(queue(fakeSource(), null, withDrafts(unread)))
    expect(way()).toEqual(['Writer agent', 'Code check', 'Reviewer agent', 'A person decides'])
    expect(section().textContent).not.toContain(elsewhere)
  })

  it('say which cited report the queue had not marked as urgent', () => {
    const [id] = cited(beaumont)
    const scored = (s0: number): ConsoleState => ({
      ...withDrafts(beaumont),
      cards: state.cards.map((c) => (c.id === id ? { ...c, s0, promoted: false, extraction: null } : c)),
    })
    const { rerender } = render(queue(fakeSource(), null, scored(0.03)))
    const note = 'Only “To check” in the queue, score 0.03. The agent put it forward.'
    expect(within(draftOf('Beaumont')).getByText(note)).toBeDefined()
    rerender(queue(fakeSource(), null, scored(0.5)))
    expect(within(draftOf('Beaumont')).queryByText(/To check/)).toBeNull()
  })

  it('ask whether one team can serve reports that name no place in common', () => {
    const hint = 'These reports name no place in common: Pine Rd, Cochin University. Check that one team can serve them.'
    const two = (quote: string): Draft => ({
      ...beaumont,
      summary: 'Send a boat to Pine Rd and food to Cochin University.',
      reports: beaumont.reports.slice(0, 2).map((r, i) => ({ ...r, quote: ['A boat to Pine Rd, please', quote][i]! })),
    })
    const { rerender } = render(queue(fakeSource(), null, withDrafts(two('Cochin University is now a shelter'))))
    expect(within(draftOf('Beaumont')).getByText(hint)).toBeDefined()
    rerender(queue(fakeSource(), null, withDrafts(two('Pine Rd is close to Cochin University'))))
    expect(within(draftOf('Beaumont')).queryByText(/no place in common/)).toBeNull()
  })

  it('show the steps of a draft in the works, and nothing to decide yet', () => {
    render(queue(fakeSource(), null, withDrafts(working)))
    const article = draftOf('Beaumont')
    expect(within(article).getByText('Drafting')).toBeDefined()
    expect(within(article).getAllByRole('listitem')).toHaveLength(4)
    expect(within(article).queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(within(article).queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  it('assign their reports at once, and send the approval when the time to undo is over', () => {
    const decideDraft = vi.fn(async () => {})
    render(queue(fakeSource({ decideDraft }), null, withDrafts(galveston, beaumont)))
    press('Beaumont', 'Approve')
    // Their cards can be far down the queue, so the draft itself says what the approval did.
    expect(within(draftOf('Beaumont')).getByText(/^Approved .+, 2 reports assigned$/)).toBeDefined()
    expect(document.activeElement).toBe(draftOf('Beaumont'))
    for (const id of cited(beaumont)) expect(within(cardOf(id)).getByText(/^Assigned: SAR/)).toBeDefined()
    // It folds up, and the next one opens.
    expect(within(draftOf('Beaumont')).queryByText(beaumont.summary as string)).toBeNull()
    expect(within(draftOf('Galveston')).getByRole('button', { name: 'Approve' })).toBeDefined()

    act(() => vi.advanceTimersByTime(UNDO_MS - 1))
    expect(decideDraft).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(decideDraft).toHaveBeenCalledExactlyOnceWith(beaumont.id, { decision: 'approve', role: 'sar' })
    // The last decision stays in sight, so nothing moves now.
    expect(within(draftOf('Beaumont')).getByText(/^Approved/)).toBeDefined()
    expect(document.activeElement).toBe(draftOf('Beaumont'))
  })

  it('take one decision from a double click, not the next draft too', () => {
    render(queue(fakeSource(), null, withDrafts(galveston, beaumont)))
    press('Beaumont', 'Approve', { detail: 1 })
    press('Galveston', 'Approve', { detail: 2 })
    expect(within(draftOf('Galveston')).queryByText(/^Approved/)).toBeNull()
  })

  it('can be taken back while they wait', () => {
    const decideDraft = vi.fn(async () => {})
    render(queue(fakeSource({ decideDraft }), null, withDrafts(beaumont)))
    press('Beaumont', 'Approve')
    press('Beaumont', 'Undo')
    expect(within(draftOf('Beaumont')).getByRole('button', { name: 'Approve' })).toBeDefined()
    for (const id of cited(beaumont)) expect(within(cardOf(id)).queryByText(/^Assigned/)).toBeNull()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(decideDraft).not.toHaveBeenCalled()
  })

  it('can send another team, or be dismissed', () => {
    const decideDraft = vi.fn(async () => {})
    render(queue(fakeSource({ decideDraft }), null, withDrafts(galveston, beaumont)))
    press('Beaumont', 'Another team')
    press('Beaumont', 'Medical')
    expect(within(draftOf('Beaumont')).getByRole('button', { name: /Medical team to Pine Rd, Beaumont/ })).toBeDefined()
    press('Galveston', 'Dismiss')
    expect(within(draftOf('Galveston')).getByText(/^Dismissed/)).toBeDefined()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(decideDraft.mock.calls).toEqual([
      [beaumont.id, { decision: 'approve', role: 'medical' }],
      [galveston.id, { decision: 'dismiss' }],
    ])
  })

  it('come back with the reason when the decision was not saved', async () => {
    const decideDraft = vi.fn(async () => {
      throw new Error('the draft has been decided already')
    })
    render(queue(fakeSource({ decideDraft }), null, withDrafts(beaumont)))
    press('Beaumont', 'Approve')
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS))
    expect(within(draftOf('Beaumont')).getByText('Not saved: the draft has been decided already')).toBeDefined()
    expect(within(draftOf('Beaumont')).getByRole('button', { name: 'Approve' })).toBeDefined()
    for (const id of cited(beaumont)) expect(within(cardOf(id)).queryByText(/^Assigned/)).toBeNull()
  })

  it('have nothing left to choose, and no reason to show, once somebody else has decided them', async () => {
    const decideDraft = vi.fn(async () => {
      throw new Error('the draft has been decided already')
    })
    const source = fakeSource({ decideDraft })
    const { rerender } = render(queue(source, null, withDrafts(beaumont)))
    press('Beaumont', 'Dismiss')
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS))
    expect(screen.getByText(/1 action was not saved/)).toBeDefined()
    press('Beaumont', 'Another team')
    rerender(queue(source, null, withDrafts(approved(beaumont, '2026-12-05T09:01:00.000Z'))))
    expect(within(draftOf('Beaumont')).queryByRole('button', { name: 'Medical' })).toBeNull()
    expect(within(draftOf('Beaumont')).queryByText(/^Not saved/)).toBeNull()
    expect(screen.queryByText(/not saved/)).toBeNull()
  })

  it('lead from a report they cite to its card, and say when somebody has answered it', () => {
    const [first] = cited(beaumont) as [string]
    render(queue(fakeSource(), null, withDrafts(beaumont)))
    const row = () => within(draftOf('Beaumont')).getByText(/Please send a boat/).closest('li') as HTMLElement
    expect(within(row()).queryByText(/Assigned/)).toBeNull()
    fireEvent.click(within(row()).getByRole('button', { name: /^Report 1/ }))
    act(() => vi.advanceTimersByTime(20))
    expect(document.activeElement).toBe(cardOf(first))

    fireEvent.keyDown(cardOf(first), { key: 't' })
    fireEvent.click(within(cardOf(first)).getByRole('button', { name: 'Logistics' }))
    expect(within(row()).getByText(/^Assigned: Logistics/)).toBeDefined()
    // The approval leaves that report with its team, and does not count it.
    press('Beaumont', 'Approve')
    expect(within(cardOf(first)).getByText(/^Assigned: Logistics/)).toBeDefined()
    expect(within(cardOf(cited(beaumont)[1] as string)).getByText(/^Assigned: SAR/)).toBeDefined()
    expect(within(draftOf('Beaumont')).getByText(/^Approved .+, 1 report assigned$/)).toBeDefined()
  })

  it.each(['take', 'finish'] as const)('leave a report with the team that has it (%s)', (action) => {
    const [first, second] = cited(beaumont) as [string, string]
    const answer: ActionApplied = { id: 'team', message_id: first, action, role: 'logistics', class: null, at: beaumont.created_at }
    const run = withDrafts(beaumont)
    render(queue(fakeSource(), null, { ...run, cards: run.cards.map((c) => (c.id === first ? { ...c, action: answer } : c)) }))
    press('Beaumont', 'Approve')
    expect(within(cardOf(first)).getByText(/: Logistics/)).toBeDefined()
    expect(within(cardOf(second)).getByText(/^Assigned: SAR/)).toBeDefined()
    expect(within(draftOf('Beaumont')).getByText(/^Approved .+, 1 report assigned$/)).toBeDefined()
  })

  it('hold still while the menu of a card is open', () => {
    const source = fakeSource()
    const { rerender } = render(queue(source, null, withDrafts(beaumont)))
    fireEvent.keyDown(screen.getByRole('group', { name: 'Queue cards' }), { key: 't' })
    rerender(queue(source, null, withDrafts(galveston, beaumont)))
    expect(within(section()).getAllByRole('article')).toHaveLength(1)
    // A decision closes the menu: it must show at once.
    press('Beaumont', 'Approve')
    expect(within(draftOf('Beaumont')).getByText(/^Approved/)).toBeDefined()
    expect(within(section()).getAllByRole('article')).toHaveLength(2)
  })

  it('say what the team made of them, and lead to its page', () => {
    const teamKeys = { sar: 'sar-key', medical: 'medical-key', logistics: 'logistics-key' }
    const source = fakeSource({ info: { ...fakeSource().info, teamKeys } })
    const { rerender } = render(queue(source, null, withDrafts(beaumont)))
    const page = () => within(draftOf('Beaumont')).queryByRole('link', { name: 'Open the SAR page' })
    expect(page()).toBeNull()
    press('Beaumont', 'Approve')
    // The team has nothing yet: the approval can still be taken back.
    expect(page()).toBeNull()
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(page()?.getAttribute('href')).toBe('/team/sar-key')

    const at = (time: string) => `2026-12-05T${time}.000Z`
    const steps: Draft['steps'] = [
      ...beaumont.steps,
      { at: at('09:01:00'), kind: 'approved', text: 'Approved: 2 reports assigned to the SAR team.' },
      { at: at('09:02:00'), kind: 'taken', text: 'The SAR team took it.' },
    ]
    const taken = { ...approved(beaumont, at('09:01:00')), steps }
    rerender(queue(source, null, withDrafts(taken)))
    const said = (words: string) => within(draftOf('Beaumont')).queryByText(words)
    expect(said('Approved 09:01:00 UTC, 2 reports assigned, taken 09:02:00 UTC')).not.toBeNull()
    const done = { ...taken, steps: [...steps, { at: at('09:31:00'), kind: 'finished' as const, text: 'The SAR team is done.' }] }
    rerender(queue(source, null, withDrafts(done)))
    expect(said('Approved 09:01:00 UTC, 2 reports assigned, done 09:31:00 UTC')).not.toBeNull()

    // A recorded run has no teams that could answer.
    rerender(queue(fakeSource({ kind: 'recorded' }), null, withDrafts(done)))
    expect(page()).toBeNull()
  })

  it('with nothing to assign take one line, with the reason inside', () => {
    render(queue(fakeSource(), null, withDrafts(nothing)))
    expect(within(draftOf('Alvin')).getByText('Nothing to assign')).toBeDefined()
    press('Alvin', /Alvin, Texas/)
    expect(within(draftOf('Alvin')).getByText('Nothing to assign: Both reports are news of a death toll.')).toBeDefined()
    expect(within(section()).queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('that ended before the last one fold away, and the focus stays in the section', () => {
    const source = fakeSource()
    const earlier = approved(beaumont, '2026-12-05T09:01:00.000Z')
    const { rerender } = render(queue(source, null, withDrafts(galveston, earlier, nothing)))
    expect(within(section()).getByText('1 with nothing to assign')).toBeDefined()
    draftOf('Beaumont').focus()
    rerender(queue(source, null, withDrafts(approved(galveston, '2026-12-05T09:02:00.000Z'), earlier, nothing)))
    expect(document.activeElement).toBe(within(section()).getByRole('heading', { name: 'Drafts to decide (0)' }))
    expect(within(section()).getAllByRole('article')).toHaveLength(1)
    fireEvent.click(within(section()).getByRole('button', { name: '1 decided, 1 with nothing to assign' }))
    expect(within(section()).getAllByRole('article')).toHaveLength(3)
  })

  it('can be decided in a recorded run too', () => {
    const source = fakeSource({ kind: 'recorded' })
    render(queue(source, null, withDrafts(beaumont)))
    press('Beaumont', 'Approve')
    act(() => vi.advanceTimersByTime(UNDO_MS))
    expect(source.decideDraft).toHaveBeenCalledExactlyOnceWith(beaumont.id, { decision: 'approve', role: 'sar' })
  })

  it('stay in sight while the tour is about them: in the list, open, with their steps when it asks for these', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...beaumont, id: `${beaumont.id}-${i}`, place: `Street ${i}` }))
    // Newest first: the oldest is Street 4, so Street 0 is the last of five.
    const run = withDrafts(...many)
    const source = fakeSource()
    const at = (steps: boolean) => queue(source, null, run, { draft: many[0]!.id, steps })
    const { rerender } = render(at(true))
    const expanded = (place: string) =>
      within(draftOf(place)).getByRole('button', { name: /team to Street/ }).getAttribute('aria-expanded')
    expect(expanded('Street 0')).toBe('true')
    expect(within(draftOf('Street 0')).getByRole('list', { name: 'Steps' })).toBeDefined()
    // The next one to decide waits as one line, so that one draft stands open.
    expect(expanded('Street 4')).toBe('false')
    expect(within(section()).getByRole('button', { name: 'Show 1 more draft' })).toBeDefined()

    rerender(at(false))
    expect(within(draftOf('Street 0')).queryByRole('list', { name: 'Steps' })).toBeNull()
    press('Street 0', 'Approve')
    // It stays open: what the approval did can be read there.
    expect(expanded('Street 0')).toBe('true')
    expect(within(draftOf('Street 0')).getByText(/^Approved .+, 2 reports assigned$/)).toBeDefined()

    rerender(queue(source, null, run))
    expect(within(section()).getByRole('button', { name: /^Show \d more drafts?$/ })).toBeDefined()
    expect(expanded('Street 4')).toBe('true')
  })

  it('stand under the record of the agents, which can cost them their duty', async () => {
    const run = (agents?: AgentsRecord): ConsoleState => ({
      ...withDrafts(beaumont),
      run: { status: 'playing', speed: 300, progress: 0.5, agents },
    })
    const recallAgents = vi.fn(async () => {
      throw new Error('too many requests')
    })
    const source = fakeSource({ recallAgents })
    const { rerender } = render(queue(source, null, run({ on_duty: true, decided: 0, corrected: 0 })))
    expect(section().textContent).toContain('The agents’ record: none of their drafts decided yet.')
    rerender(queue(source, null, run({ on_duty: true, decided: 3, corrected: 1 })))
    expect(section().textContent).toContain('The agents’ record: 2 of 3 drafts kept as written.')
    expect(within(section()).queryByRole('status')).toBeNull()

    rerender(queue(source, null, run({ on_duty: false, decided: 4, corrected: 4 })))
    const notice = within(section()).getByRole('status')
    expect(notice.textContent).toContain('The agents are off duty.')
    expect(notice.textContent).toContain('People corrected 4 of their 4 drafts')
    expect(notice.textContent).toContain('Rules write the next drafts.')
    await act(async () => void fireEvent.click(within(section()).getByRole('button', { name: 'Call the agents back' })))
    expect(recallAgents).toHaveBeenCalledOnce()
    expect(within(section()).getByText('too many requests')).toBeDefined()

    // A recording goes on with the drafts it holds.
    const recorded = fakeSource({ kind: 'recorded' })
    rerender(queue(recorded, null, run({ on_duty: false, decided: 4, corrected: 4 })))
    expect(within(section()).getByRole('status').textContent).toContain('In a live run, rules would write the next drafts')
    // A server from before the record says nothing about it.
    rerender(queue(source, null, run()))
    expect(section().textContent).not.toContain('record')
  })

  it('are not there without a draft', () => {
    render(queue(fakeSource(), null, withDrafts()))
    expect(screen.queryByRole('region', { name: /Drafts/ })).toBeNull()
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
        showTime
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

  it('says which word of distress made a message that a person sent urgent', () => {
    const sent = { origin: 'live', passed: true, distress_word: 'trapped' } as const
    const { unmount } = renderCard(bare({ ...sent, s0: 0.2 }), null)
    expect(screen.getByText('Urgent')).toBeDefined()
    expect(screen.getByText('Word of distress: trapped')).toBeDefined()
    unmount()
    // Its score says so already.
    renderCard(bare({ ...sent, s0: 0.6 }), null)
    expect(screen.getByText('Urgent')).toBeDefined()
    expect(screen.queryByText(/Word of distress/)).toBeNull()
  })

  // A used-up quota and an offline AI leave nearly every card without details: one line on each would drown the posts.
  it.each([
    ['failed', 'no usable answer', 'on its face'],
    ['quota', 'quota reached', 'in its receipt'],
    ['breaker', 'AI offline', 'in its receipt'],
  ] as const)('says why the AI details of a card are missing (%s: %s, %s)', (status, why, where) => {
    const extraction = { status, needs: [], location: null, people: null, urgency: null, contact: null, summary: null, origin: 'live', model: null }
    renderCard({ ...(state.cards[0] as Card), extraction: extraction as Card['extraction'] }, null)
    const reason = `AI details unavailable (${why})`
    expect(screen.queryAllByText(reason)).toHaveLength(where === 'on its face' ? 1 : 0)
    fireEvent.click(screen.getByRole('button', { name: 'Receipt' }))
    expect(screen.getAllByText(reason)).toHaveLength(1)
  })
})
