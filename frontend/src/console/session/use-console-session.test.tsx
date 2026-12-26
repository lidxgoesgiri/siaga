import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useSearchParams } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { BootScreen } from './BootScreen'
import { useConsoleSession } from './use-console-session'

const at = (url: string) =>
  function At({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  }

/** The hook as ConsolePage uses it: the address says which source is asked for. */
function useSessionAt() {
  const [params] = useSearchParams()
  const session = useConsoleSession({ requested: params.get('source') === 'recorded' ? 'recorded' : 'live' })
  return { ...session, search: useLocation().search }
}

describe('console session', () => {
  it.each([
    ['a recorded run', mockRunText, 'running'],
    ['a build without a recorded run', null, 'no-recording'],
  ])('leaves ?source=recorded for the live server after %s', async (_name, recording, kind) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('recorded-run.ndjson') && recording !== null
          ? new Response(recording)
          : new Response('', { status: 503 }),
      ),
    )
    const { result } = renderHook(useSessionAt, { wrapper: at('/console?source=recorded&event=hurricane_maria_2017') })
    await waitFor(() => expect(result.current.phase.kind).toBe(kind))

    act(() => result.current.reset())
    await waitFor(() => expect(result.current.phase).toEqual({ kind: 'unreachable', status: 503 }))
    expect(result.current.search).toBe('?event=hurricane_maria_2017')
  })

  it('says why "Try again" waits while every replay slot is taken', () => {
    render(
      <BootScreen
        phase={{ kind: 'busy', retryAt: Date.now() + 30_000, events: [] }}
        initialEvent={null}
        onStart={() => {}}
        onWatchRecorded={() => {}}
        onRetry={() => {}}
      />,
    )
    const button = screen.getByRole('button', { name: 'Try again' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '')
    expect(reason?.textContent).toMatch(/A slot frees up in about \d+/)
  })

  it('says in plain words that the server did not answer when the connection drops at the start', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        // What Chrome throws for a dead connection.
        if (init.method === 'POST') throw new TypeError('Failed to fetch')
        return new Response(JSON.stringify({ status: 'ok', events: [] }))
      }),
    )
    const { result } = renderHook(() => useConsoleSession({ requested: 'live' }), { wrapper: at('/console') })
    await waitFor(() => expect(result.current.phase.kind).toBe('setup'))

    await act(() => result.current.start('kerala_floods_2018', 300))
    expect(result.current.phase).toMatchObject({
      kind: 'failed',
      message: 'The demo server did not answer. Check your connection and try again.',
    })
  })

  it('says at once that the live server is unavailable when it answers 503, with the recorded run first', async () => {
    // A suspended host answers every request 503, with no JSON body.
    const fetch = vi.fn(async () => new Response('Service Suspended', { status: 503 }))
    vi.stubGlobal('fetch', fetch)
    const { result } = renderHook(() => useConsoleSession({ requested: 'live' }), { wrapper: at('/console') })
    await waitFor(() => expect(result.current.phase).toEqual({ kind: 'unreachable', status: 503 }))
    // No waking loop: one health check was enough.
    expect(fetch).toHaveBeenCalledTimes(1)

    const onWatchRecorded = vi.fn()
    render(
      <BootScreen
        phase={{ kind: 'unreachable', status: 503 }}
        initialEvent={null}
        onStart={() => {}}
        onWatchRecorded={onWatchRecorded}
        onRetry={() => {}}
      />,
    )
    expect(screen.getByRole('heading', { name: 'The live server is unavailable right now' })).toBeDefined()
    expect(screen.getByText(/answers 503/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Watch a recorded run' }))
    expect(onWatchRecorded).toHaveBeenCalledTimes(1)
  })
})
