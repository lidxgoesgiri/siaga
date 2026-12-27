import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useSearchParams } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import runFixture from '@fixtures/api/run.json'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import type { Run } from '@/contract'
import { BootScreen, type BootScreenProps } from './BootScreen'
import { useConsoleSession, type Phase } from './use-console-session'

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
        onStartOwn={() => {}}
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
        onStartOwn={() => {}}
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

describe('a run in the address', () => {
  const run = runFixture.examples[0]!
  const address = `/console?event=${run.event}&run=${run.id}`
  /** Answers like the server; `found` is its answer to the run's id. */
  function server(found: () => Response) {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        asked.push(`${init.method ?? 'GET'} ${url.replace(/^.*\/v1/, '')}`)
        if (url.endsWith(`/runs/${run.id}`)) return found()
        return Response.json(url.endsWith('/runs') ? run : { status: 'ok', events: [] })
      }),
    )
    return asked
  }
  const running = (phase: Phase) => (phase.kind === 'running' ? phase.source.info.runId : phase.kind)

  it('stands there once the run starts, and opens the same run after a reload', async () => {
    const asked = server(() => Response.json(run))
    const first = renderHook(useSessionAt, { wrapper: at(`/console?event=${run.event}`) })
    await waitFor(() => expect(first.result.current.phase.kind).toBe('setup'))
    await act(() => first.result.current.start(run.event, 300))
    expect(first.result.current.search).toBe(`?event=${run.event}&run=${run.id}`)

    asked.length = 0
    const again = renderHook(useSessionAt, { wrapper: at(`/console${first.result.current.search}`) })
    await waitFor(() => expect(running(again.result.current.phase)).toBe(run.id))
    expect(asked).toEqual(['GET /healthz', `GET /runs/${run.id}`].map((line) => expect.stringContaining(line)))
  })

  it('goes from the address with "New replay", which starts over', async () => {
    server(() => Response.json(run))
    const { result } = renderHook(useSessionAt, { wrapper: at(address) })
    await waitFor(() => expect(running(result.current.phase)).toBe(run.id))
    act(() => result.current.reset())
    await waitFor(() => expect(result.current.phase.kind).toBe('setup'))
    expect(result.current.search).toBe(`?event=${run.event}`)
  })

  it.each([
    ['the server no longer has it', 404],
    ['it is no id at all', 400],
  ])('says that the run is over when %s, and starts a new one from there', async (_why, status) => {
    server(() => new Response('', { status }))
    const { result } = renderHook(useSessionAt, { wrapper: at(address) })
    await waitFor(() => expect(result.current.phase).toEqual({ kind: 'gone' }))
    act(() => result.current.reset())
    await waitFor(() => expect(result.current.phase.kind).toBe('setup'))
    expect(result.current.search).toBe(`?event=${run.event}`)
  })

  it('is asked for again after the server could not be reached', async () => {
    let up = false
    server(() => (up ? Response.json(run) : new Response('', { status: 503 })))
    const { result } = renderHook(useSessionAt, { wrapper: at(address) })
    await waitFor(() => expect(result.current.phase).toEqual({ kind: 'unreachable', status: 503 }))
    up = true
    act(() => result.current.reset())
    await waitFor(() => expect(running(result.current.phase)).toBe(run.id))
  })

  it('has a screen of its own once the run is over', () => {
    const onRetry = vi.fn()
    render(
      <BootScreen
        phase={{ kind: 'gone' }}
        initialEvent={null}
        onStart={() => {}}
        onStartOwn={() => {}}
        onWatchRecorded={() => {}}
        onRetry={onRetry}
      />,
    )
    expect(screen.getByRole('heading', { name: 'This run is over' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Start a new run' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

describe('the runs that colleagues have open', () => {
  const run = { ...runFixture.examples[0]!, event_name: 'Your messages', created_at: '2026-12-27T19:10:42Z' } as unknown as Run
  /** The start screen's phase once the server gave `answer` to GET /v1/runs. */
  const setup = async (answer: () => Response) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url.endsWith('/v1/runs') ? answer() : Response.json({ status: 'ok', events: [] }))),
    )
    const { result } = renderHook(() => useConsoleSession({ requested: 'live' }), { wrapper: at('/console') })
    await waitFor(() => expect(result.current.phase.kind).toBe('setup'))
    return result.current.phase
  }

  it('come with the start screen, and are none on a server that does not list them', async () => {
    expect(await setup(() => Response.json({ runs: [run] }))).toMatchObject({ open: [{ id: run.id }] })
    expect(await setup(() => new Response('', { status: 405 }))).toMatchObject({ open: [] })
  })

  it('are one click away', () => {
    const boot = (open: Run[]) => (
      <MemoryRouter>
        <BootScreen
          phase={{ kind: 'setup', mode: 'live', events: [], open }}
          initialEvent={null}
          onStart={() => {}}
          onStartOwn={() => {}}
          onWatchRecorded={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    )
    const { rerender } = render(boot([run]))
    const link = screen.getByRole('link', { name: 'Your messages, started Dec 27, 19:10 UTC' })
    expect(link.getAttribute('href')).toBe(`/console?run=${run.id}`)
    rerender(boot([]))
    expect(screen.queryByRole('navigation', { name: 'Open runs' })).toBeNull()
  })
})

describe("a run of the visitor's own messages", () => {
  const run = { ...runFixture.examples[0], event: 'own_messages' }
  /** Answers like the server and keeps what was asked; `imported` is the answer to the list. */
  function server(imported: () => Response) {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const path = url.replace(/^.*\/v1/, '')
        if (init.method) asked.push(`${init.method} ${path} ${String(init.body ?? '')}`.trim())
        if (path.endsWith('/import')) return imported()
        return Response.json(path === '/runs' ? { ...run, ...JSON.parse(String(init.body)) } : { status: 'ok', events: [] })
      }),
    )
    return asked
  }
  const ready = async () => {
    const { result } = renderHook(() => useConsoleSession({ requested: 'live' }), { wrapper: at('/console') })
    await waitFor(() => expect(result.current.phase.kind).toBe('setup'))
    return result
  }
  const messages = ['Trapped on the roof', 'The road is open']

  it('creates the run, sends the list and shows how much of it is new', async () => {
    const asked = server(() => Response.json({ accepted: 2, duplicates: 0, ids: ['a', 'b'] }, { status: 202 }))
    const result = await ready()
    await act(() => result.current.startOwn({ messages, urgent: new Set(['Trapped on the roof']), country: 'PH', llm: false }))
    // The model stays off, as the server starts such a run.
    expect(asked).toEqual([
      'POST /runs {"event":"own_messages","country":"PH"}',
      `POST /runs/${run.id}/import {"messages":["Trapped on the roof","The road is open"]}`,
    ])
    const { phase } = result.current
    expect(phase.kind === 'running' && phase.source.own).toMatchObject({
      imported: 2,
      country: 'PH',
      list: [
        { id: 'a', text: 'Trapped on the roof', urgent: true },
        { id: 'b', text: 'The road is open', urgent: false },
      ],
    })
  })

  it('keeps a message that stands twice in the list once', async () => {
    server(() => Response.json({ accepted: 1, duplicates: 1, ids: ['a', 'a'] }, { status: 202 }))
    const result = await ready()
    const twice = ['Send a boat', 'Send a boat']
    await act(() => result.current.startOwn({ messages: twice, urgent: new Set(twice), country: null, llm: false }))
    const { phase } = result.current
    expect(phase.kind === 'running' && phase.source.own?.list).toEqual([{ id: 'a', text: 'Send a boat', urgent: true }])
  })

  it('can start empty', async () => {
    const asked = server(() => new Response('', { status: 400 }))
    const result = await ready()
    await act(() => result.current.startOwn({ messages: [], urgent: new Set(), country: null, llm: false }))
    expect(asked).toEqual(['POST /runs {"event":"own_messages"}'])
    const { phase } = result.current
    expect(phase.kind === 'running' && phase.source.own).toMatchObject({ imported: 0, list: [] })
  })

  it('turns the language model on before the list goes in, when asked to', async () => {
    const asked = server(() => Response.json({ accepted: 2, duplicates: 0, ids: ['a', 'b'] }, { status: 202 }))
    const result = await ready()
    await act(() => result.current.startOwn({ messages, urgent: new Set(), country: null, llm: true }))
    expect(asked.map((line) => line.split(' {')[0])).toEqual(['POST /runs', `PUT /runs/${run.id}/llm`, `POST /runs/${run.id}/import`])
    expect(asked[0]).toBe('POST /runs {"event":"own_messages"}')
  })

  it("stops the run and says why in the server's words when the list is refused", async () => {
    const asked = server(() => Response.json({ code: 'too_large', message: 'a message text is larger than 4 KB' }, { status: 413 }))
    const result = await ready()
    await act(() => result.current.startOwn({ messages, urgent: new Set(), country: null, llm: false }))
    expect(result.current.phase).toMatchObject({ kind: 'failed', message: 'a message text is larger than 4 KB' })
    // Else it would hold one of the shared slots.
    expect(asked.at(-1)).toBe(`POST /runs/${run.id}/stop`)
  })
})

describe('the form for own messages', () => {
  const props: BootScreenProps = {
    phase: { kind: 'setup', mode: 'live', events: [] },
    initialEvent: 'own_messages',
    onStart: () => {},
    onStartOwn: () => {},
    onWatchRecorded: () => {},
    onRetry: () => {},
  }
  const boot = (over: Partial<BootScreenProps> = {}) => (
    <MemoryRouter>
      <BootScreen {...props} {...over} />
    </MemoryRouter>
  )
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Messages, one a line')

  it('counts the messages, and sends them with the country and the model off', () => {
    const onStartOwn = vi.fn()
    render(boot({ onStartOwn }))
    const send = screen.getByRole('button', { name: 'Sort my messages' })
    expect(send.getAttribute('aria-disabled')).toBe('true')

    fireEvent.change(field(), { target: { value: 'Trapped on the roof\n\nThe road is open\n' } })
    expect(screen.getByText('2 of 300 messages')).toBeDefined()
    fireEvent.change(screen.getByLabelText(/^Country/), { target: { value: 'PH' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sort 2 messages' }))
    expect(onStartOwn).toHaveBeenCalledWith({
      messages: ['Trapped on the roof', 'The road is open'],
      urgent: new Set(),
      country: 'PH',
      llm: false,
    })
  })

  it('offers to start empty as long as no message stands in it', () => {
    const onStartOwn = vi.fn()
    render(boot({ onStartOwn }))
    fireEvent.change(screen.getByLabelText(/^Country/), { target: { value: 'PH' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start empty and collect reports' }))
    expect(onStartOwn).toHaveBeenCalledWith({ messages: [], urgent: new Set(), country: 'PH', llm: false })
    fireEvent.change(field(), { target: { value: 'Trapped on the roof' } })
    expect(screen.queryByRole('button', { name: 'Start empty and collect reports' })).toBeNull()
  })

  it('takes the first 300 of a longer list and says so', () => {
    const onStartOwn = vi.fn()
    render(boot({ onStartOwn }))
    fireEvent.change(field(), { target: { value: Array.from({ length: 301 }, (_, i) => `Message ${i}`).join('\n') } })
    expect(screen.getByText('301 messages: only the first 300 are sorted')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Sort 300 messages' }))
    expect(onStartOwn.mock.calls[0]?.[0].messages).toHaveLength(300)
  })

  it('fills in the messages of a file, and says when it holds none', async () => {
    render(boot())
    const open = (name: string, content: string) =>
      fireEvent.change(screen.getByTestId('own-file'), { target: { files: [new File([content], name)] } })
    open('reports.csv', 'id,text\n1,Trapped on the roof\n2,The road is open')
    // A country chosen before the file has been read stays.
    fireEvent.change(screen.getByLabelText(/^Country/), { target: { value: 'IN' } })
    await waitFor(() => expect(field().value).toBe('Trapped on the roof\nThe road is open'))
    expect(screen.getByLabelText<HTMLSelectElement>(/^Country/).value).toBe('IN')
    open('empty.csv', 'id,text\n')
    expect(await screen.findByText('No message found in empty.csv.')).toBeDefined()
    // The list from before is still there.
    expect(field().value).toBe('Trapped on the roof\nThe road is open')
  })

  it('counts the messages a file marks as urgent, and sends the marks along', async () => {
    const onStartOwn = vi.fn()
    render(boot({ onStartOwn }))
    const marked = new File(['text,urgent\nTrapped on the roof,yes\nThe road is open,no\nSend a boat,yes'], 'marked.csv')
    fireEvent.change(screen.getByTestId('own-file'), { target: { files: [marked] } })
    expect(await screen.findByText('3 of 300 messages · 2 marked as urgent')).toBeDefined()
    // A message that is taken out takes its mark with it.
    fireEvent.change(field(), { target: { value: 'Trapped on the roof\nThe road is open' } })
    expect(screen.getByText('2 of 300 messages · 1 marked as urgent')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Sort 2 messages' }))
    expect(onStartOwn.mock.calls[0]?.[0].urgent.has('Trapped on the roof')).toBe(true)
  })

  it('offers a practice list with its country, and says that it is made up', () => {
    render(boot())
    fireEvent.click(screen.getByRole('button', { name: 'Use a practice list' }))
    expect(field().value.split('\n').length).toBeGreaterThan(30)
    expect(screen.getByLabelText<HTMLSelectElement>(/^Country/).value).toBe('PH')
    expect(screen.getByText(/made-up/)).toBeDefined()
    expect(screen.getByText(/21 marked as urgent/)).toBeDefined()
  })

  it('keeps what was typed through a start that failed', () => {
    const { rerender } = render(boot())
    fireEvent.change(field(), { target: { value: 'Trapped on the roof' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /language model/ }))
    rerender(boot({ phase: { kind: 'failed', message: 'a message text is larger than 4 KB', events: [] } }))
    expect(screen.getByRole('heading', { name: 'Your messages could not be sorted' })).toBeDefined()
    rerender(boot())
    expect(field().value).toBe('Trapped on the roof')
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /language model/ }).checked).toBe(true)
  })

  it('comes first on a server that has nothing to replay', () => {
    const { rerender } = render(boot({ initialEvent: null, phase: { kind: 'setup', mode: 'live', events: [] } }))
    expect(screen.getByRole('heading', { name: 'Sort your own messages' })).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Replay a disaster instead' })).toBeNull()
    // It is a desk's own.
    expect(screen.queryByText(/public demo/)).toBeNull()
    expect(screen.getByText(/^Phone numbers are masked/)).toBeDefined()
    rerender(boot({ initialEvent: null, phase: { kind: 'failed', message: 'no answer', events: [] } }))
    expect(screen.getByRole('heading', { name: 'The run could not start' })).toBeDefined()
  })

  it('is one step away from the replays, like the tour, except in a mock run', () => {
    const events = [{ id: 'e1', name: 'E1', year: 2018, kind: 'flood', countries: ['IN'], n_messages: 5, duration_s: 60, bbox: { min_lat: 0, min_lon: 0, max_lat: 1, max_lon: 1 } }] as never
    const { rerender } = render(boot({ initialEvent: null, phase: { kind: 'setup', mode: 'live', events } }))
    expect(screen.getByRole('link', { name: 'Sort your own messages' }).getAttribute('href')).toBe('/?event=own_messages')
    expect(screen.getByRole('link', { name: 'Take the tour' }).getAttribute('href')).toBe('/?source=recorded')
    rerender(boot({ initialEvent: null, phase: { kind: 'setup', mode: 'mock', events } }))
    expect(screen.queryByRole('link', { name: 'Sort your own messages' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Take the tour' })).toBeNull()
  })
})
