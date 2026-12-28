import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sealed from '@fixtures/api/run-audit.txt?raw'
import type { ActionApplied, Card } from '@/contract'
import { initialConsoleState, type ConsoleState } from '../data/store'
import { ActivityLog } from './ActivityLog'

const seen = (n: number, at: string) =>
  ({
    id: `m${n}`,
    text: `Report ${n}`,
    action: { id: `a${n}`, message_id: `m${n}`, action: 'acknowledge', role: null, class: null, at } satisfies ActionApplied,
  }) as Card

const withCards = (cards: Card[]): ConsoleState => ({ ...initialConsoleState(), cards })

/** jsdom opens a <details> only through its attribute, and tells nobody. */
const open = (summary: HTMLElement) => {
  const details = summary.closest('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ActivityLog', () => {
  it('says how much it holds, and lists it newest first once it is open, with the date where it changes', () => {
    const cards = [seen(1, '2026-12-26T23:59:59Z'), seen(2, '2026-12-27T00:00:01Z'), seen(3, '2026-12-27T00:00:02Z')]
    render(<ActivityLog state={withCards(cards)} runId="r1" />)
    expect(screen.getByText('3 entries')).toBeTruthy()
    expect(screen.queryByRole('list', { hidden: true })).toBeNull()

    open(screen.getByRole('heading', { name: 'Activity log' }))
    const rows = within(screen.getByRole('list', { name: 'Activity, newest first' })).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Dec 2700:00:02PersonReport 3Acknowledged',
      '00:00:01PersonReport 2Acknowledged',
      'Dec 2623:59:59PersonReport 1Acknowledged',
    ])
  })

  it('gives all of it as a file, also what the list leaves out', async () => {
    const saved: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (saved.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const cards = Array.from({ length: 120 }, (_, i) => seen(i, `2026-12-27T01:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`))
    render(<ActivityLog state={withCards(cards)} runId="r1" />)
    open(screen.getByRole('heading', { name: 'Activity log' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(100)
    expect(screen.getByText(/The file holds all 120\./)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Download the log (CSV)' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect((await saved[0]!.text()).trim().split('\r\n')).toHaveLength(121)
  })

  it('checks the log that the server sealed, and gives it as it is', async () => {
    const saved: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (saved.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const sealedLog = vi.fn(async () => sealed)
    render(<ActivityLog state={withCards([])} runId="r1" sealedLog={sealedLog} />)
    open(screen.getByRole('heading', { name: 'Activity log' }))

    const check = screen.getByRole('button', { name: 'Check the sealed log' })
    fireEvent.click(check)
    expect(await screen.findByText(/^7 sealed entries, unbroken\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Download the sealed log' }))
    expect(await saved[0]!.text()).toBe(sealed)

    sealedLog.mockResolvedValue(sealed.replace('"approve"', '"dismiss"'))
    fireEvent.click(check)
    expect(await screen.findByText(/^Entry 3 does not fit\./)).toBeTruthy()

    sealedLog.mockRejectedValue(new Error('The demo server did not answer.'))
    fireEvent.click(check)
    expect(await screen.findByText('The demo server did not answer.')).toBeTruthy()
    expect(screen.queryByText(/does not fit|unbroken/)).toBeNull()
  })

  it('says that the log of a recorded run holds nothing of what is decided here', () => {
    const view = (recorded: boolean) => <ActivityLog state={withCards([])} runId="r1" recorded={recorded} sealedLog={async () => sealed} />
    const { rerender } = render(view(true))
    open(screen.getByRole('heading', { name: 'Activity log' }))
    expect(screen.getByText(/what you decide here is not in it/)).toBeTruthy()
    rerender(view(false))
    expect(screen.queryByText(/what you decide here is not in it/)).toBeNull()
  })

  it('has nothing to check where no server keeps a log', () => {
    render(<ActivityLog state={withCards([])} runId="r1" />)
    open(screen.getByRole('heading', { name: 'Activity log' }))
    expect(screen.queryByRole('button', { name: 'Check the sealed log' })).toBeNull()
  })

  it('says that nothing has happened yet', () => {
    render(<ActivityLog state={withCards([])} runId="r1" />)
    open(screen.getByRole('heading', { name: 'Activity log' }))
    expect(screen.getByText(/^Nothing yet\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download the log (CSV)' })).toBeNull()
  })
})
