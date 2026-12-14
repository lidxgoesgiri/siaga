import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BootScreen } from './BootScreen'
import { useConsoleSession } from './use-console-session'

describe('console session', () => {
  it('says at once that the live server is unavailable when it answers 503, with the recorded run first', async () => {
    // A suspended host answers every request 503, with no JSON body.
    const fetch = vi.fn(async () => new Response('Service Suspended', { status: 503 }))
    vi.stubGlobal('fetch', fetch)
    const { result } = renderHook(() => useConsoleSession({ requested: 'live' }))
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
