import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Card, SummaryPage } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import type { RunSource } from '../data/source'
import { initialConsoleState, type ConsoleState } from '../data/store'
import { SummaryFold } from './SummaryFold'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

/** Below-the-line cards about a flood, numbered from `from`, newest first. */
function floodCards(count: number, from = 0): Card[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `below-${from + i}`,
    text: `Flood report ${from + i}`,
    t: 1000 - from - i,
    received_at: new Date(Date.UTC(2026, 11, 5, 9, 0, 59 - from - i)).toISOString(),
    s0: 0.01,
    s1: 0.01,
    g: 0.1,
    passed: false,
    promoted: false,
    class: 'other_relevant_information',
    origin: 'replay',
    audit: false,
    extraction: null,
    incident_id: null,
    action: null,
  }))
}

function search(source: RunSource, state: ConsoleState = initialConsoleState()) {
  render(
    <MotionPreferenceProvider>
      <SummaryFold state={state} source={source} />
    </MotionPreferenceProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Summary below the line/ }))
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search the summary' }), { target: { value: 'flood' } })
}

describe('SummaryFold', () => {
  it("shows the server's total and loads the next page with its cursor", async () => {
    const pages: Record<string, SummaryPage> = {
      first: { items: floodCards(20), total: 45, next_cursor: 'below-19' },
      'below-19': { items: floodCards(20, 20), total: 45, next_cursor: 'below-39' },
    }
    const searchSummary = vi.fn(async (_query: string, cursor?: string) => pages[cursor ?? 'first'] as SummaryPage)
    search({ ...createMockSource(), searchSummary })

    expect(await screen.findByText('45 matches, newest 20 shown')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('45 matches, newest 40 shown')).toBeDefined()
    expect(searchSummary).toHaveBeenLastCalledWith('flood', 'below-19')
    expect(screen.getAllByRole('listitem')).toHaveLength(40)
  })

  it('counts every local match when there is no server search', () => {
    const state = { ...initialConsoleState(), below: floodCards(25) }
    search({ ...createMockSource(), searchSummary: null }, state)

    expect(screen.getByText('25 matches, newest 20 shown')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(screen.getByText('25 matches')).toBeDefined()
    expect(screen.getAllByRole('listitem')).toHaveLength(25)
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })
})
