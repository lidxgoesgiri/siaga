import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import type { RunSourceListener } from '../data/source'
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
})
