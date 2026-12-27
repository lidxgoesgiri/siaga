import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadRecordedSource } from './recorded'

/** A recording with its header only: enough to name the event. */
function serve(event: string) {
  const header = {
    kind: 'recording',
    commit: '0123456789abcdef0123456789abcdef01234567',
    generated_at: '2026-12-04T05:21:04.964Z',
    fixture: false,
    event,
    run_id: '01a23f7f-b9bb-715c-a5d2-5e5e5007b623',
    speed: 600,
    alpha: 0.05,
    recorded_at: '2026-12-04T05:21:04.964Z',
    note: null,
  }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(`${JSON.stringify(header)}\n`)))
}

describe('recorded run', () => {
  it("names the event as the catalog does, or tidies its id when the catalog lacks it", async () => {
    serve('ecuador_earthquake_2016')
    expect((await loadRecordedSource()).info.eventName).toBe('Ecuador Earthquake 2016')
    serve('synthetic_hurricane_2017')
    expect((await loadRecordedSource()).info.eventName).toBe('Synthetic Hurricane 2017')
  })

  it('shows every stop of the dial, with the recorded one the only one to choose', async () => {
    serve('ecuador_earthquake_2016')
    const { alphaOptions } = (await loadRecordedSource()).info
    expect(alphaOptions.map((o) => [o.alpha, o.selectable])).toEqual([
      [0.02, false],
      [0.05, true],
      [0.1, false],
    ])
  })

  it('has a draft for every stop of its tour', async () => {
    const published = readFileSync('public/data/recorded-run.ndjson', 'utf8')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(published)))
    const { tour } = await loadRecordedSource()
    expect(tour?.first).toBeDefined()
    expect(tour?.returned?.reason).toMatch(/^(Sent back|Objects): /)
  })
})
