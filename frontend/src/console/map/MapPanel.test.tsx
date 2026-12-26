import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type Incident } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { applyEnvelopes, initialConsoleState } from '../data/store'
import { incidentLabel } from './incident-label'
import type { IncidentMapProps } from './IncidentMap'
import { MapPanel } from './MapPanel'

// Stands in for MapLibre, which needs WebGL: the buttons report what the basemap did.
vi.mock('./IncidentMap', () => ({
  default: ({ attempt, onTilesLoading, onTileError, onTilesReady }: IncidentMapProps) => (
    <div>
      <p>attempt {attempt}</p>
      <button onClick={onTileError}>tiles fail</button>
      <button onClick={onTilesReady}>tiles arrive</button>
      <button onClick={onTilesLoading}>tiles load again</button>
    </div>
  ),
}))

const state = applyEnvelopes(initialConsoleState(), parseRecording(mockRunText).events)
const FAILED = 'Basemap tiles unavailable. Incident coordinates and list shown below.'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

describe('MapPanel', () => {
  it('names an incident without calling its reports urgent when none is', () => {
    const incident = { ...(state.incidents[0] as Incident), place: 'Aluva', count: 3 }
    expect(incidentLabel({ ...incident, open_urgent: 2 })).toBe('Aluva: 3 reports, 2 urgent to act on')
    expect(incidentLabel({ ...incident, open_urgent: 0 })).toBe('Aluva: 3 reports, no urgent card open')
  })

  it('says one time for reports that came together, and why an own list without a country has no incident', () => {
    const incident = { ...(state.incidents[0] as Incident), first_at: '2026-12-26T12:00:00Z', last_at: '2026-12-26T12:00:00Z' }
    const { rerender } = render(
      <MotionPreferenceProvider>
        <MapPanel state={{ ...state, incidents: [incident] }} onShowCard={() => {}} />
      </MotionPreferenceProvider>,
    )
    fireEvent.click(within(screen.getByRole('list', { name: 'Incident list' })).getByRole('button'))
    expect(screen.getByRole('region', { name: 'Selected incident' }).textContent).toMatch(/· 12:00:00 UTC(?! to)/)
    rerender(
      <MotionPreferenceProvider>
        <MapPanel state={initialConsoleState()} noCountry onShowCard={() => {}} />
      </MotionPreferenceProvider>,
    )
    expect(screen.getByText(/No country was chosen/)).toBeDefined()
  })

  it('says that the basemap is missing, lists the coordinates and loads it again on request', async () => {
    render(
      <MotionPreferenceProvider>
        <MapPanel state={state} onShowCard={() => {}} />
      </MotionPreferenceProvider>,
    )
    const { lat, lon } = state.incidents[0] as (typeof state.incidents)[number]
    const coordinates = `${lat.toFixed(2)}, ${lon.toFixed(2)}`
    const list = screen.getByRole('list', { name: 'Incident list' })
    expect(await screen.findByText('attempt 0')).toBeDefined()
    expect(screen.getByText('Loading map tiles…')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Retry tiles' })).toBeNull()
    expect(within(list).queryByText(coordinates)).toBeNull()

    fireEvent.click(screen.getByText('tiles fail'))
    expect(screen.getByText(FAILED).getAttribute('role')).toBe('status')
    expect(screen.queryByText('Loading map tiles…')).toBeNull()
    expect(within(list).getAllByText(coordinates).length).toBeGreaterThan(0)
    // The rest of the map settling does not take the missing tiles off the list.
    fireEvent.click(screen.getByText('tiles arrive'))
    expect(screen.getByText(FAILED)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Retry tiles' }))
    expect(screen.getByText('attempt 1')).toBeDefined()
    expect(screen.getByText('Loading map tiles…')).toBeDefined()
    expect(screen.queryByText(FAILED)).toBeNull()
    fireEvent.click(screen.getByText('tiles arrive'))
    expect(screen.queryByText('Loading map tiles…')).toBeNull()
    expect(within(list).queryByText(coordinates)).toBeNull()

    // The basemap of another theme is loaded whole: what was missing before says nothing about it.
    fireEvent.click(screen.getByText('tiles fail'))
    fireEvent.click(screen.getByText('tiles load again'))
    expect(screen.getByText('Loading map tiles…')).toBeDefined()
    expect(screen.queryByText(FAILED)).toBeNull()
  })
})
