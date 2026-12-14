import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type ActionRequest, type Card, type Receipt } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import type { RunSource } from '../data/source'
import { applyEnvelopes, initialConsoleState } from '../data/store'
import { QueueCard } from './QueueCard'
import { QueuePanel } from './QueuePanel'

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

function renderQueue(source: RunSource) {
  render(
    <MotionPreferenceProvider>
      <QueuePanel state={state} source={source} focusRequest={null} />
    </MotionPreferenceProvider>,
  )
  return screen.getByRole('list', { name: 'Above the line' })
}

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
  it('lists the cards above the τ line, then the summary', () => {
    const list = renderQueue(fakeSource())
    expect(within(list).getAllByRole('article').length).toBe(state.cards.length)
    expect(screen.getByRole('separator', { name: /Threshold line/ }).textContent).toContain('α 5%')
    expect(screen.getByRole('button', { name: /Summary below the line/ })).toBeDefined()
  })

  it('runs shortcuts only while the queue has focus', async () => {
    const applyAction = vi.fn<(id: string, action: ActionRequest) => Promise<void>>(async () => {})
    const list = renderQueue(fakeSource({ applyAction }))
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
    expect(applyAction).toHaveBeenCalledWith(state.cards[0]?.id, { action: 'acknowledge' })

    // Typing in the summary search does nothing.
    applyAction.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Summary below the line/ }))
    const search = screen.getByRole('searchbox', { name: 'Search the summary' })
    fireEvent.keyDown(search, { key: 'a' })
    expect(applyAction).not.toHaveBeenCalled()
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

  it('keeps actions off in a recorded run, with the reason', () => {
    const applyAction = vi.fn(async () => {})
    const list = renderQueue(fakeSource({ kind: 'recorded', actionsDisabledReason: 'Actions are off.', applyAction }))
    const first = within(list).getAllByRole('article')[0] as HTMLElement
    const button = within(first).queryByRole('button', { name: 'Acknowledge' })
    if (button) {
      expect(button.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button)
    }
    first.focus()
    fireEvent.keyDown(first, { key: 'a' })
    expect(applyAction).not.toHaveBeenCalled()
    expect(within(first).getByText('fallback: recorded run')).toBeDefined()
  })
})

describe('QueueCard', () => {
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
    const receipt = { ...state.receipts[streamed.id], g: 1.25 } as Receipt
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
        pending={false}
        error={null}
        actionsDisabledReason={null}
        onLoadReceipt={null}
      />,
    )
    expect(screen.getByText('A family of four is trapped on a roof.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Receipt' }))
    expect(screen.getByText('1.2500')).toBeDefined()
    expect(screen.queryByText('0.8000')).toBeNull()
  })
})
