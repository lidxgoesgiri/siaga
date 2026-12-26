import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import boards from '@fixtures/api/team-board.json'
import type { Assignment, TeamBoard } from '@/contract'
import TeamPage from './TeamPage'
import { ASK_EVERY_MS } from './use-board'

const KEY = '01a2456e-0000-7000-8000-000000000003'
const [two, none] = boards.examples as unknown as [TeamBoard, TeamBoard]
const [byHand, draft] = two.assignments as [Assignment, Assignment]
const board = (...assignments: Assignment[]): TeamBoard => ({ ...two, assignments })

let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>
/** What the server says from now on; an error is a connection that fails. */
let server: { page: TeamBoard | number | Error; answer: number | Error }

const reply = (value: TeamBoard | number | Error) => {
  if (value instanceof Error) throw value
  if (value === 204) return new Response(null, { status: 204 })
  if (typeof value === 'number') return Response.json({ code: 'any', message: 'no', retry_after_s: 6 }, { status: value })
  return Response.json(value)
}
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const asked = () => fetch.mock.calls.filter(([, init]) => init?.method !== 'POST').length
const answers = () =>
  fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(init?.body as string)])
/** What a card says of its state, and since when: the page writes the time where the phone is. */
const since = (card: HTMLElement) => {
  const time = card.querySelector('time') as HTMLTimeElement
  return [time.parentElement?.textContent?.split(' ')[0], time.dateTime]
}
const jobs = () => within(screen.getByRole('list', { name: 'To do' })).getAllByRole('article')
const press = async (name: string) => {
  fireEvent.click(screen.getAllByRole('button', { name })[0] as HTMLElement)
  await pass()
}

async function open(page: TeamBoard | number | Error) {
  server = { page, answer: 204 }
  render(
    <MemoryRouter initialEntries={[`/team/${KEY}`]}>
      <Routes>
        <Route path="/team/:key" element={<TeamPage />} />
      </Routes>
    </MemoryRouter>,
  )
  await pass()
}

beforeEach(() => {
  vi.useFakeTimers()
  fetch = vi.fn(async (_url, init) => reply(init?.method === 'POST' ? server.answer : server.page))
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TeamPage', () => {
  it('shows what the team has to do, and what it has done', async () => {
    const taken = { ...draft, id: 'taken', place: 'Alvin', state: 'taken' as const }
    await open(board(taken, byHand, draft))
    expect(screen.getByRole('heading', { level: 1, name: 'SAR team' })).toBeDefined()
    expect(document.title).toBe('(1) SAR team · Siaga')
    // A replay looks like today's work.
    expect(screen.getByText(/nobody waits for help/).parentElement?.textContent).toContain('Synthetic Hurricane')

    // What the team has not answered comes first.
    const [first, second] = jobs() as [HTMLElement, HTMLElement]
    expect(jobs()).toHaveLength(2)
    expect(within(first).getByRole('heading', { name: 'Place not named' })).toBeDefined()
    expect(within(first).getByText(byHand.reports[0] as string)).toBeDefined()
    expect(within(second).getByRole('heading', { name: 'Alvin' })).toBeDefined()
    expect(within(second).getByText(draft.instruction as string)).toBeDefined()
    expect(within(second).getAllByRole('listitem').map((item) => item.textContent)).toEqual(draft.reports)
    expect(since(second)).toEqual(['Taken', draft.state_at])
    expect(since(first)).toEqual(['Assigned', byHand.assigned_at])

    const done = screen.getByRole('heading', { name: 'Done (1)' }).closest('details') as HTMLDetailsElement
    expect(done.open).toBe(false)
    expect(within(done).getByRole('heading', { name: 'Pine Rd, Beaumont' })).toBeDefined()
  })

  it('tells the desk that the team takes a job, and then that it is done', async () => {
    await open(board(byHand))
    server.page = board({ ...byHand, state: 'taken', state_at: '2026-12-05T09:40:00.000Z' })
    await press('Take it')
    expect(answers()).toEqual([[`/v1/teams/${KEY}/assignments/${byHand.id}`, { state: 'taken' }]])
    expect(since(jobs()[0] as HTMLElement)).toEqual(['Taken', '2026-12-05T09:40:00.000Z'])

    server.page = board({ ...byHand, state: 'finished', state_at: '2026-12-05T10:10:00.000Z' })
    await press('Done')
    expect(screen.queryByRole('list', { name: 'To do' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Done (1)' })).toBeDefined()

    // A wrong tap can be taken back.
    server.page = board({ ...byHand, state: 'taken', state_at: '2026-12-05T10:11:00.000Z' })
    await press('Not done yet')
    expect(answers().map(([, body]) => body.state)).toEqual(['taken', 'finished', 'taken'])
    expect(jobs()).toHaveLength(1)
  })

  it('takes one answer from a double tap', async () => {
    await open(board(byHand))
    server.page = board({ ...byHand, state: 'taken', state_at: '2026-12-05T09:40:00.000Z' })
    await press('Take it')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }), { detail: 2 })
    await pass()
    expect(answers()).toHaveLength(1)
  })

  it('asks again every few seconds, and announces what is new', async () => {
    await open(board())
    expect(screen.getByText(/Nothing is assigned to this team/)).toBeDefined()
    expect(document.title).toBe('SAR team · Siaga')
    server.page = board(byHand)
    await pass(ASK_EVERY_MS)
    expect(jobs()).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toBe('1 new assignment')
    expect(document.title).toBe('(1) SAR team · Siaga')
  })

  it('keeps the list when the connection fails, says so, and keeps an answer that did not arrive open', async () => {
    await open(board(byHand))
    server = { page: new TypeError('Failed to fetch'), answer: new TypeError('Failed to fetch') }
    await pass(ASK_EVERY_MS)
    expect(jobs()).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toMatch(/^No connection/)
    await press('Take it')
    expect(screen.getByText(/Your answer was not sent/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Take it' })).toBeDefined()

    server = { page: board({ ...byHand, state: 'taken', state_at: '2026-12-05T09:40:00.000Z' }), answer: 204 }
    await press('Take it')
    expect(screen.queryByText(/Your answer was not sent/)).toBeNull()
    expect(screen.queryByText(/No connection/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined()
  })

  it('says that the desk has taken an assignment back', async () => {
    await open(board(byHand))
    server = { page: board(), answer: 404 }
    await press('Take it')
    expect(screen.getByText(/The desk has taken this assignment back/)).toBeDefined()
    expect(screen.queryByRole('list', { name: 'To do' })).toBeNull()
  })

  it('stops asking once the desk has ended the run, and still sends an answer', async () => {
    await open({ ...board(byHand), open: false })
    expect(screen.getByText(/The desk has ended this run/)).toBeDefined()
    await pass(ASK_EVERY_MS * 3)
    expect(asked()).toBe(1)
    await press('Take it')
    expect(answers()).toHaveLength(1)
    // The page comes back to the front.
    const before = asked()
    fireEvent(document, new Event('visibilitychange'))
    await pass()
    expect(asked()).toBe(before + 1)
  })

  it.each([404, 400])('says that no page is behind the link (%i), and asks no more', async (status) => {
    await open(status)
    expect(screen.getByText(/This link opens no page/)).toBeDefined()
    await pass(ASK_EVERY_MS * 3)
    expect(asked()).toBe(1)
  })

  it('has nothing to show for a team without assignments after the run', async () => {
    await open(none)
    expect(screen.getByRole('heading', { level: 1, name: 'Medical team' })).toBeDefined()
    expect(screen.queryByRole('list', { name: 'To do' })).toBeNull()
  })
})
