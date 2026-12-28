import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { per_event as readOrders } from '@eval/results/queue_order.json'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import { createRecordingSource } from '../data/recording-source'
import type { RunInfo, RunSource, TourStops } from '../data/source'
import { RunView } from '../layout/RunView'
import { tourSteps } from './steps'

// The map needs WebGL, which jsdom does not have.
vi.mock('../map/MapPanel', () => ({ MapPanel: () => null }))

const recording = parseRecording(mockRunText)
const length = recording.events.at(-1)!.at_ms!
const info: RunInfo = {
  runId: 'r',
  eventId: 'e',
  eventName: 'Synthetic Hurricane 2017',
  alphaOptions: [{ alpha: 0.05, selectable: true, reason: null, entries: [] }],
  speed: recording.header.speed,
}
const recorded = (events = recording.events) =>
  createRecordingSource({ kind: 'recorded', recording: { ...recording, events }, info })

const wait = (ms = 200) => act(() => vi.advanceTimersByTime(ms))

function view(source: RunSource, onNewRun = () => {}) {
  const rendered = render(
    <MotionPreferenceProvider>
      <RunView source={source} onNewRun={onNewRun} />
    </MotionPreferenceProvider>,
  )
  wait()
  return rendered
}

const strip = () => screen.queryByRole('region', { name: 'Guided tour' })
const press = (name: string) => {
  fireEvent.click(within(strip()!).getByRole('button', { name }))
  wait()
}
/** What the step is about, as the view marks it. */
const marked = () => {
  const place = document.querySelector<HTMLElement>('[data-tour]')?.dataset.tour
  return document.querySelector<HTMLElement>(`[data-tour-place="${place}"]`)!
}

beforeEach(() => {
  vi.useFakeTimers()
  // A phone with reduced motion: one tab at a time.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the tour of a recorded run', () => {
  it('leads through five steps, each at its place, and keeps the focus on its button', () => {
    const source = recorded()
    const { first, returned } = source.tour!
    const onNewRun = vi.fn()
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    view(source, onNewRun)
    const tab = () => screen.getByRole('tab', { selected: true }).textContent
    const next = within(strip()!).getByRole('button', { name: 'Next' })
    next.focus()

    expect(strip()!.textContent).toContain('1 of 5')
    expect(strip()!.textContent).toContain('Synthetic Hurricane 2017')
    expect(tab()).toMatch(/^Queue/)
    expect(within(marked()).getByRole('list', { name: 'Dispatcher queue' })).toBeDefined()

    press('Next')
    expect(strip()!.textContent).toContain('2 of 5')
    expect(tab()).toBe('Controls')
    expect(within(marked()).getByRole('radiogroup')).toBeDefined()

    // The run has not come that far by itself: the step brings its draft.
    press('Next')
    expect(tab()).toMatch(/^Queue/)
    expect(marked().dataset.draftId).toBe(first.id)
    expect(within(marked()).getByRole('list', { name: 'Steps' })).toBeDefined()
    wait()
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'start' })

    // What the check sent back stands at the end of the draft.
    press('Next')
    expect(marked().dataset.draftId).toBe(returned!.id)
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'end' })
    expect(strip()!.textContent).toContain('“Sent back: The number 2 is in no cited report.”')

    press('Next')
    expect(strip()!.textContent).toContain('5 of 5')
    expect(strip()!.textContent).toContain('take the agents off duty')
    // Where to read on after the tour: the control stands in the panel under the same name.
    expect(strip()!.textContent).toContain('The activity log keeps who wrote, checked and decided what.')
    expect(within(marked()).queryByRole('list', { name: 'Steps' })).toBeNull()
    expect(document.activeElement).toBe(next)
    press('Back')
    expect(strip()!.textContent).toContain('4 of 5')
    press('Next')
    fireEvent.click(within(marked()).getByRole('button', { name: 'Approve' }))
    expect(within(marked()).getByText(/^Approved .+, 2 reports assigned$/)).toBeDefined()

    expect(onNewRun).not.toHaveBeenCalled()
    press('Try the live server')
    expect(onNewRun).toHaveBeenCalledOnce()
  })

  it('does not leave the run on the second click of a double click', () => {
    const onNewRun = vi.fn()
    view(recorded(), onNewRun)
    for (let i = 0; i < 4; i++) press('Next')
    fireEvent.click(within(strip()!).getByRole('button', { name: 'Try the live server' }), { detail: 2 })
    expect(onNewRun).not.toHaveBeenCalled()
  })

  it('ends on request, and with a run that the viewer stops, but not with the recording', () => {
    const { unmount } = view(recorded())
    wait(length + 1000)
    expect(strip()).not.toBeNull()
    press('End tour')
    expect(strip()).toBeNull()
    expect(document.querySelector('[data-tour]')).toBeNull()
    unmount()

    view(recorded())
    fireEvent.click(screen.getByRole('tab', { name: 'Controls' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    wait()
    expect(strip()).toBeNull()
  })

  it('has the one primary button of the view while it shows', () => {
    view(recorded())
    const primary = () => [...document.querySelectorAll('.bg-primary')].map((button) => button.textContent)
    fireEvent.click(screen.getByRole('tab', { name: 'Controls' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    wait()
    expect(primary()).toEqual(['Next'])
    press('End tour')
    expect(primary()).toEqual(['Resume'])
  })

  it('is there only for a recording with a draft of the model', () => {
    const { unmount } = view(createMockSource())
    expect(strip()).toBeNull()
    unmount()
    view(recorded(recording.events.filter((e) => e.event !== 'draft.updated')))
    expect(strip()).toBeNull()
  })

  it('says of the check and of the second agent what the recording shows', () => {
    const tour: TourStops = {
      first: { id: 'a', at: 1 },
      returned: { id: 'b', at: 2, reason: 'Sent back: The number 4042 is in no cited report.' },
      reviewed: false,
      objected: 0,
    }
    const check = (stops: TourStops) => tourSteps(info, stops)[3]!
    expect(check(tour)).toMatchObject({ draft: tour.returned })
    expect(check(tour).text).toContain('“Sent back: The number 4042 is in no cited report.”')
    expect(check(tour).text).toContain('On the live server a second agent')
    expect(check(tour).text).toContain('two jobs for one team')
    expect(check(tour).text).not.toContain('In this run it sent')
    const read = check({ ...tour, reviewed: true, objected: 3 }).text
    expect(read).not.toContain('On the live server')
    expect(read).toContain('In this run it sent 3 drafts back.')
    const smooth = check({ ...tour, returned: null })
    expect(smooth).toMatchObject({ draft: tour.first })
    expect(smooth.text).not.toContain('“')
  })

  it('says what the order of the queue saves, where that was measured', () => {
    const stops: TourStops = { first: { id: 'a', at: 1 }, returned: null, reviewed: false, objected: 0 }
    const dial = (eventId: string) => tourSteps({ ...info, eventId }, stops)[1]!.text
    const kerala = readOrders.find((e) => e.event === 'kerala_floods_2018')!
    const percent = (share: number) => `${Math.round(share * 100)}%`
    expect(dial('kerala_floods_2018')).toContain(
      `from the top, ${percent(kerala.read_for_90!)} of all posts hold 90% of the urgent ones. As they came, it takes ${percent(kerala.arrival_for_90)}.`,
    )
    expect(dial('e')).not.toContain('90% of the urgent')
    // "Most posts stay above" is true of every event for which the tour says it.
    for (const e of readOrders) if (e.read_for_90 !== null) expect(e.n_queue / e.n_messages).toBeGreaterThan(0.5)
  })
})
