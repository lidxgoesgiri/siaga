/*
  The mock run, built from contracts/fixtures. Only development builds and the e2e build
  (vite build --mode e2e) include it: every import of this module sits behind MOCK_AVAILABLE,
  which is false in a production build, so the fixtures never ship (build/fixture-guard.ts).
*/
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import eventsFixture from '@fixtures/api/events.json'
import { parseRecording, type EventList, type EventSummary } from '@/contract'
import { createRecordingSource } from './recording-source'
import type { RunSource } from './source'

const recording = parseRecording(mockRunText)
const catalog = (eventsFixture.examples[0] as EventList).events

/** The events the mock can play: the one the fixture recording was made from. */
export const mockEvents: EventSummary[] = catalog.filter((e) => e.id === recording.header.event)

export function createMockSource(options: { speed?: number; rate?: number } = {}): RunSource {
  const event = mockEvents[0]
  if (!event) throw new Error('The mock recording has no matching event in the fixtures.')
  return createRecordingSource({
    kind: 'mock',
    recording,
    rate: options.rate,
    info: {
      runId: recording.header.run_id,
      eventId: event.id,
      eventName: `${event.name} (mock data)`,
      alphaOptions: event.alpha_options,
      speed: options.speed ?? recording.header.speed,
    },
  })
}
