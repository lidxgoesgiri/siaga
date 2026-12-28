/* The recorded run: a real run's SSE log, played when the API cannot start a replay. */
import { parseRecording, type Alpha } from '@/contract'
import { eventName } from '@/landing/data/format'
import { loadCatalog } from '@/landing/data/sources'
import { createRecordingSource } from './recording-source'
import type { RunSource } from './source'

/** Where the build serves the recorded run (frontend/public/data/recorded-run.ndjson). */
export const RECORDED_RUN_URL = `${import.meta.env.BASE_URL}data/recorded-run.ndjson`

/** The log that the server sealed during that run (GET /v1/runs/{id}/audit), as it gave it. */
const RECORDED_LOG_URL = `${import.meta.env.BASE_URL}data/recorded-run-log.txt`

const DIAL: Alpha[] = [0.02, 0.05, 0.1]

export class NoRecordingError extends Error {
  constructor(message = 'No recorded run is published with this build yet.') {
    super(message)
    this.name = 'NoRecordingError'
  }
}

export async function loadRecordedSource(url = RECORDED_RUN_URL): Promise<RunSource> {
  let text: string
  try {
    const response = await fetch(url)
    if (!response.ok) throw new NoRecordingError()
    text = await response.text()
  } catch (error) {
    throw error instanceof NoRecordingError ? error : new NoRecordingError()
  }
  const recording = parseRecording(text)
  if (recording.header.fixture && import.meta.env.PROD && import.meta.env.MODE !== 'e2e') {
    throw new NoRecordingError('The published recording is fixture data and is not shown.')
  }
  const { header } = recording
  // The catalog's name ("Ecuador Earthquake 2016"); the id, tidied, when the catalog lacks the event.
  const event = (await loadCatalog().catch(() => null))?.data.events.find((e) => e.id === header.event)
  const source = createRecordingSource({
    kind: 'recorded',
    recording,
    info: {
      runId: header.run_id,
      eventId: header.event,
      eventName: event ? `${event.name} ${event.year}` : eventName(header.event),
      // A recorded run plays at its recorded alpha; the dial shows its stops but is off.
      alphaOptions: DIAL.map((alpha) => ({ alpha, selectable: alpha === header.alpha, reason: null, entries: [] })),
      speed: header.speed,
    },
  })
  return {
    ...source,
    sealedLog: async () => {
      const response = await fetch(RECORDED_LOG_URL)
      if (!response.ok) throw new Error('The sealed log of this run could not be loaded.')
      return response.text()
    },
  }
}
