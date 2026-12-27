import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import type { RunSource, RunSourceListener } from '../data/source'
import { RunView } from './RunView'

// The map needs WebGL, which jsdom does not have.
vi.mock('../map/MapPanel', () => ({ MapPanel: () => null }))

const { events } = parseRecording(mockRunText)

beforeEach(() => {
  // A phone with motion allowed: tabs, and numbers that may animate.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RunView', () => {
  it('shows the same unactioned count on the Queue tab and in the queue, while it changes', async () => {
    let listener: RunSourceListener | undefined
    const source = {
      ...createMockSource(),
      connect: (next: RunSourceListener) => {
        listener = next
        return () => {}
      },
    }
    render(
      <MotionPreferenceProvider>
        <RunView source={source} onNewRun={() => {}} />
      </MotionPreferenceProvider>,
    )
    const tab = screen.getByRole('tab', { name: /^Queue/ })
    const header = screen.getByText(/to act on/)
    const counts = () => [tab, header].map((node) => Number(node.textContent?.match(/\d+/)?.[0] ?? 0))

    for (const until of [40, 90, events.length]) {
      act(() => listener?.onEvents(events.slice(0, until)))
      for (let step = 0; step < 12; step++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
        const [badge, shown] = counts()
        expect(shown).toBe(badge)
      }
    }
    expect(counts()[0]).toBeGreaterThan(0)
  })

  it('keeps a card in the queue when α changes while its action can still be undone', async () => {
    vi.useFakeTimers()
    const mock = createMockSource()
    // Storing an action takes the server a moment.
    const applyAction: RunSource['applyAction'] = async (id, request) => {
      await new Promise((resolve) => setTimeout(resolve, 200))
      await mock.applyAction(id, request)
    }
    render(
      <MotionPreferenceProvider>
        <RunView source={{ ...mock, applyAction }} onNewRun={() => {}} />
      </MotionPreferenceProvider>,
    )
    // The run's first queue card: above the line at 5%, below it at 10%.
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Controls' }))
    fireEvent.click(screen.getByRole('radio', { name: '10%' }))
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(screen.getByRole('separator', { hidden: true }).textContent).toContain('limit 10%')
    expect(screen.getByText(/to act on/).textContent).toBe('0 urgent to act on · 1 in the queue, requests for help first')
  })

  it('checks a sealed log that holds an action which could still be undone', async () => {
    vi.useFakeTimers()
    const asked: string[] = []
    const source: RunSource = {
      ...createMockSource(),
      applyAction: async () => {
        await new Promise((resolve) => setTimeout(resolve, 200))
        asked.push('action stored')
      },
      sealedLog: async () => {
        asked.push('log read')
        return ''
      },
    }
    render(
      <MotionPreferenceProvider>
        <RunView source={source} onNewRun={() => {}} />
      </MotionPreferenceProvider>,
    )
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Controls' }))
    // jsdom opens a <details> only through its attribute, and tells nobody.
    const log = screen.getByRole('heading', { name: 'Activity log' }).closest('details')!
    log.open = true
    fireEvent(log, new Event('toggle'))
    fireEvent.click(screen.getByRole('button', { name: 'Check the sealed log' }))
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(asked).toEqual(['action stored', 'log read'])
  })
})
