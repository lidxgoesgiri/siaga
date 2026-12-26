import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import ReportPage from './ReportPage'

const KEY = '01a2456e-0000-7000-8000-000000000002'

/** The page behind a link, with a server that gives the answers in their order. */
function open(...answers: (() => Response | Promise<Response>)[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve().then(() => answers.shift()!()))
  vi.stubGlobal('fetch', fetch)
  show(<ReportPage />)
  return fetch
}

function show(page: ReactElement) {
  render(
    <MemoryRouter initialEntries={[`/report/${KEY}`]}>
      <Routes>
        <Route path="/report/:key" element={page} />
      </Routes>
    </MemoryRouter>,
  )
}

const accepted = () => new Response(null, { status: 204 })
const refused = (status: number, message: string, more = {}) => () => Response.json({ code: 'any', message, ...more }, { status })
const field = () => screen.getByLabelText<HTMLTextAreaElement>('Your report')
const button = () => screen.getByRole('button', { name: /^Send/ })

function send(text: string) {
  fireEvent.change(field(), { target: { value: text } })
  fireEvent.submit(field().closest('form') as HTMLFormElement)
}

describe('ReportPage', () => {
  it('says before the form that nobody is sent, and what happens to the text', () => {
    open()
    const warning = screen.getByText(/This is a demonstration/).closest('p') as HTMLElement
    expect(warning.textContent).toMatch(/nobody will be sent/)
    expect(warning.textContent).toMatch(/call your local emergency number/)
    expect(warning.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const about = (field().getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent)
    expect(about.join(' ')).toMatch(/In English/)
    expect(about.join(' ')).toMatch(/Leave out names and phone numbers/)
    expect(about.join(' ')).toMatch(/external AI model may read the text and log it/)
    expect(about.join(' ')).toMatch(/deleted after 24 hours/)
  })

  it("does not call a desk's own server a demonstration, nor promise that someone reads or answers", async () => {
    vi.stubEnv('VITE_OWN_SERVER', '1')
    vi.resetModules()
    const { default: Page } = await import('./ReportPage')
    show(<Page />)
    const notice = screen.getByText(/nobody answers here/).closest('p') as HTMLElement
    expect(notice.textContent).toMatch(/call your local emergency number/)
    expect(screen.getByRole('main').textContent).not.toMatch(/demonstration|24 hours|reads your report/)
  })

  it('sends a report to the link it was opened with, and says so each time', async () => {
    const fetch = open(accepted, accepted)
    expect(button().getAttribute('aria-disabled')).toBe('true')
    send('  Six people on a roof in Naga  ')
    expect(await screen.findByText('Report sent. The desk has it.')).toBe(screen.getByRole('status'))
    expect(fetch.mock.calls[0]?.[0]).toBe(`/v1/reports/${KEY}`)
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ text: 'Six people on a roof in Naga' }) })
    expect(field().value).toBe('')
    // The same words twice would not be read out again.
    send('The bridge is gone')
    expect(await screen.findByText('2 reports sent. The desk has them.')).toBeDefined()
  })

  it('keeps the text when the report did not arrive, and says when to try again', async () => {
    const tooMany = refused(429, 'too many requests', { retry_after_s: 6 })
    const fetch = open(() => Promise.reject(new TypeError('Failed to fetch')), tooMany, accepted)
    send('Six people on a roof')
    expect(await screen.findByText(/did not answer/)).toBeDefined()
    expect(field().value).toBe('Six people on a roof')
    fireEvent.submit(field().closest('form') as HTMLFormElement)
    expect(await screen.findByText('Too many reports at once. Send it again in 6 seconds.')).toBeDefined()
    fireEvent.submit(field().closest('form') as HTMLFormElement)
    expect(await screen.findByText('Report sent. The desk has it.')).toBeDefined()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each([
    [409, 'the run has ended'],
    [404, 'report link not found'],
    [400, 'invalid path'],
  ])('says that the link is closed when no run is behind it (%i)', async (status, message) => {
    const fetch = open(refused(status, message))
    send('Six people on a roof')
    expect(await screen.findByText(/This link takes no more reports/)).toBeDefined()
    expect(field().value).toBe('Six people on a roof')
    expect(button().getAttribute('aria-disabled')).toBe('true')
    fireEvent.submit(field().closest('form') as HTMLFormElement)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
