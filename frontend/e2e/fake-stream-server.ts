/*
  A tiny stand-in for GET /v1/runs/{id}/stream, reached through the preview server's /v1 proxy.
  Browsers only send Last-Event-ID to a real connection (a fulfilled Playwright route never gets
  it), so the reconnect test needs a real server. For each run id: the first connection gets the
  first 40 events of the mock recording and is then dropped; a later connection records its
  Last-Event-ID, waits 1.5 s before answering and streams the rest, staying open. A run whose id
  starts with "endless-" never gets the event that stops it. One that starts with "over-" is a run
  that stopped a while ago: its stream ends after the last event, and a client that has them all is
  turned away with 204.
*/
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

export const FAKE_STREAM_PORT = 4190
export const FIRST_PART = 40

const recording = readFileSync(fileURLToPath(new URL('../../contracts/fixtures/sse/mock-run.ndjson', import.meta.url)), 'utf8')
const envelopes = recording
  .split('\n')
  .filter((line) => line.trim() !== '')
  .slice(1)
  .map((line) => JSON.parse(line) as { id: number; event: string; data: unknown })

const stops = (e: (typeof envelopes)[number]) => (e.data as { status?: string }).status === 'stopped'

const frame = (e: (typeof envelopes)[number]) => `id: ${e.id}\nevent: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`

export default async function globalSetup() {
  const connections = new Map<string, number>()
  const resumedWith = new Map<string, string | null>()

  const server = http.createServer((req, res) => {
    const resume = req.url?.match(/^\/__resumed\/([^/]+)$/)
    if (resume) {
      res.setHeader('content-type', 'application/json')
      const id = resume[1] as string
      res.end(JSON.stringify({ last_event_id: resumedWith.get(id) ?? null, connections: connections.get(id) ?? 0 }))
      return
    }
    const stream = req.url?.match(/^\/v1\/runs\/([^/]+)\/stream$/)
    if (!stream) {
      res.writeHead(404).end()
      return
    }
    const runId = stream[1] as string
    const count = (connections.get(runId) ?? 0) + 1
    connections.set(runId, count)
    const open = () => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.write('retry: 500\n\n')
    }
    if (count === 1) {
      open()
      res.write(envelopes.slice(0, FIRST_PART).map(frame).join(''))
      setTimeout(() => res.end(), 400)
      return
    }
    const header = req.headers['last-event-id']
    if (!resumedWith.has(runId) && typeof header === 'string') resumedWith.set(runId, header)
    const start = Number(header ?? 0)
    const over = runId.startsWith('over-')
    if (over && start === envelopes.at(-1)?.id) {
      res.writeHead(204).end()
      return
    }
    // The reconnect answers after 1.5 s, headers included: the browser counts the stream as open
    // once headers arrive, so this keeps "Reconnecting" up long enough to assert on a busy machine.
    setTimeout(() => {
      open()
      const rest = envelopes.filter((e) => e.id > start && !(runId.startsWith('endless-') && stops(e)))
      res.write(rest.map(frame).join(''))
      if (over) res.end()
      // Else it stays open, as a live stream does, until the browser goes away.
    }, 1500)
  })
  await new Promise<void>((resolve) => server.listen(FAKE_STREAM_PORT, '127.0.0.1', resolve))
  return () => new Promise<void>((resolve) => server.close(() => resolve()))
}
