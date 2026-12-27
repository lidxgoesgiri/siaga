import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import runFixture from '@fixtures/api/run.json'
import draftsFixture from '@fixtures/api/drafts.json'
import incidentsFixture from '@fixtures/api/incidents.json'
import type { Draft, DraftList, Incident, IncidentList, Run } from '@/contract'
import { api } from './api'
import { createLiveSource } from './live-source'
import type { RunSourceListener } from './source'

const run = runFixture.examples[0] as Run
const [first, second] = (incidentsFixture.examples[0] as IncidentList).incidents as [Incident, Incident]
const [newest, older] = (draftsFixture.examples[0] as DraftList).drafts as [Draft, Draft]

/** EventSource as a test drives it: it opens, sends an event, or is closed the way a browser does. */
class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static all: FakeEventSource[] = []
  readyState = FakeEventSource.CONNECTING
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private readonly listeners = new Map<string, (message: MessageEvent<string>) => void>()

  constructor() {
    FakeEventSource.all.push(this)
  }
  addEventListener(name: string, listener: (message: MessageEvent<string>) => void) {
    this.listeners.set(name, listener)
  }
  close() {
    this.readyState = FakeEventSource.CLOSED
  }
  open() {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.()
  }
  send(event: string, id: number, data: unknown) {
    this.listeners.get(event)?.({ lastEventId: String(id), data: JSON.stringify(data) } as MessageEvent<string>)
  }
}

const latest = () => FakeEventSource.all.at(-1) as FakeEventSource
const disconnects: (() => void)[] = []

function connect() {
  const listener = {
    onEvents: vi.fn(),
    onStatus: vi.fn(),
    onResync: vi.fn(),
    onIncidents: vi.fn(),
    onDrafts: vi.fn(),
  } satisfies RunSourceListener
  disconnects.push(createLiveSource(run).connect(listener))
  return listener
}

beforeEach(() => {
  FakeEventSource.all = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.spyOn(api, 'incidents').mockResolvedValue({ incidents: [] })
  vi.spyOn(api, 'drafts').mockResolvedValue({ drafts: [] })
  vi.spyOn(api, 'leave').mockImplementation(() => {})
})
afterEach(() => {
  for (const disconnect of disconnects.splice(0)) disconnect()
  vi.useRealTimers()
})

describe('live source', () => {
  it('loads the incidents each time the stream opens, a resync included', async () => {
    vi.useFakeTimers()
    const incidents = vi.mocked(api.incidents).mockResolvedValue({ incidents: [first] })
    const listener = connect()
    latest().open()
    await vi.waitFor(() => expect(listener.onIncidents).toHaveBeenCalledWith([first]))
    expect(incidents).toHaveBeenCalledWith(run.id)

    // The browser gives up on the stream; 3 s later a new one starts over at a snapshot, which
    // carries no incidents.
    const dropped = latest()
    dropped.close()
    dropped.onerror?.()
    vi.advanceTimersByTime(3_000)
    expect(latest()).not.toBe(dropped)
    expect(listener.onResync).toHaveBeenCalledTimes(1)
    incidents.mockResolvedValue({ incidents: [first, second] })
    latest().open()
    await vi.waitFor(() => expect(listener.onIncidents).toHaveBeenLastCalledWith([first, second]))
    expect(incidents).toHaveBeenCalledTimes(2)
  })

  it("keeps the stream's copy of an incident that changed while the list loaded", async () => {
    let answer: (list: IncidentList) => void = () => {}
    vi.mocked(api.incidents).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const listener = connect()
    latest().open()
    const newer = { ...first, open_urgent: 0 }
    latest().send('incident.upserted', 7, newer)
    answer({ incidents: [first, second] })
    await vi.waitFor(() => expect(listener.onIncidents).toHaveBeenCalledWith([second]))
    expect(listener.onEvents).toHaveBeenCalledWith([{ id: 7, event: 'incident.upserted', data: newer }])
  })

  it("loads the drafts each time the stream opens, and keeps the stream's copy of a newer one", async () => {
    let answer: (list: DraftList) => void = () => {}
    const drafts = vi.mocked(api.drafts).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    // The incidents came first; a draft that changes after that is still the newer copy.
    const listener = connect()
    latest().open()
    await vi.waitFor(() => expect(listener.onIncidents).toHaveBeenCalledTimes(1))
    latest().send('draft.updated', 7, { ...older, status: 'dismissed' })
    answer({ drafts: [newest, older] })
    await vi.waitFor(() => expect(listener.onDrafts).toHaveBeenCalledWith([newest]))
    expect(drafts).toHaveBeenCalledWith(run.id)
  })

  it("knows the key of the run's report link", () => {
    expect(run.report_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(createLiveSource(run).info.reportKey).toBe(run.report_key)
  })

  it("knows the keys of the teams' pages", () => {
    expect(run.team_keys?.sar).toMatch(/^[0-9a-f-]{36}$/)
    expect(createLiveSource(run).info.teamKeys).toEqual(run.team_keys)
  })

  it('calls the agents back to the run', async () => {
    const asked: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
      asked.push([method, url.slice(url.indexOf('/v1/'))])
      return Response.json(run)
    })
    await createLiveSource(run).recallAgents()
    expect(asked).toEqual([['POST', `/v1/runs/${run.id}/agents/recall`]])
  })

  it('fetches the sealed log as the text that was sealed', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url.slice(url.indexOf('/v1/')))
      return new Response('0a1b  {"seq" : 1}\n')
    })
    await expect(createLiveSource(run).sealedLog?.()).resolves.toBe('0a1b  {"seq" : 1}\n')
    expect(asked).toEqual([`/v1/runs/${run.id}/audit`])
  })

  it('returns the id the API gave a tried message, and pages the summary by cursor', async () => {
    vi.spyOn(api, 'tryMessage').mockResolvedValue({ id: 'message-1' })
    const page = { items: [], total: 41, next_cursor: null }
    const search = vi.spyOn(api, 'searchSummary').mockResolvedValue(page)
    const source = createLiveSource(run)
    await expect(source.tryMessage('help, we are on the roof')).resolves.toBe('message-1')
    await expect(source.searchSummary?.('flood', 'cursor-2')).resolves.toBe(page)
    expect(search).toHaveBeenCalledWith(run.id, 'flood', 'cursor-2')
  })

  it('adds to an own list, and fetches everything below the line page by page', async () => {
    expect(createLiveSource(run).own).toBeUndefined()

    const { own } = createLiveSource({ ...run, event: 'own_messages' }, { imported: 2, list: [] })
    vi.spyOn(api, 'importMessages').mockResolvedValue({ accepted: 1, duplicates: 1, ids: ['a', 'b'] })
    await expect(own?.add(['new', 'known'])).resolves.toBe(1)
    expect(api.importMessages).toHaveBeenCalledWith(run.id, ['new', 'known'])

    const pages = [
      { items: [{ id: 'c1' }, { id: 'c2' }], total: 3, next_cursor: 'next' },
      { items: [{ id: 'c3' }], total: 3, next_cursor: null },
    ]
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url.replace(/^.*\?/, ''))
      return Response.json(pages[asked.length - 1])
    })
    await expect(own?.below()).resolves.toEqual([{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }])
    expect(asked).toEqual(['limit=100', 'limit=100&cursor=next'])
  })

  it('opens a run of own messages by its id alone, without the list it began with', () => {
    const own = { ...run, event: 'own_messages', country: 'PH' }
    expect(createLiveSource(own).own).toMatchObject({ imported: 0, country: 'PH', list: [] })
    const { country: _none, ...nowhere } = own
    expect(createLiveSource(nowhere).own?.country).toBeNull()
  })

  it('lets go of a run that has stopped: no reconnecting, no new connection', () => {
    vi.useFakeTimers()
    const listener = connect()
    latest().open()
    latest().send('run.state', 9, { status: 'stopped', speed: 300, progress: 1 })
    listener.onStatus.mockClear()

    // A minute later the server ends the stream. The browser comes back for more...
    const only = latest()
    only.readyState = FakeEventSource.CONNECTING
    only.onerror?.()
    expect(listener.onStatus).not.toHaveBeenCalled()
    // ...and is told that there is none (204), which closes it for good.
    only.close()
    only.onerror?.()
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(1)
    expect(listener.onStatus.mock.calls).toEqual([['closed']])
  })

  it('knows from the start that a run it opens has stopped', () => {
    vi.useFakeTimers()
    const listener = { onEvents: vi.fn(), onStatus: vi.fn() }
    disconnects.push(createLiveSource({ ...run, status: 'stopped' }).connect(listener))
    latest().close()
    latest().onerror?.()
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(1)
    expect(listener.onStatus).toHaveBeenLastCalledWith('closed')
  })

  it('tells the server when it turns to something else, so the run need not go on for nobody', () => {
    connect()
    latest().open()
    expect(api.leave).not.toHaveBeenCalled()
    for (const disconnect of disconnects.splice(0)) disconnect()
    expect(api.leave).toHaveBeenCalledExactlyOnceWith(run.id)
    expect(latest().readyState).toBe(FakeEventSource.CLOSED)
  })

  it('tells the server when the page goes away, not when it goes into the back/forward cache', () => {
    const listener = connect()
    latest().open()
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    expect(api.leave).not.toHaveBeenCalled()

    // Back from the cache with its stream closed by the browser: a new stream starts over.
    const closed = latest()
    closed.close()
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(latest()).not.toBe(closed)
    expect(listener.onResync).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    expect(api.leave).toHaveBeenCalledExactlyOnceWith(run.id)
  })
})
