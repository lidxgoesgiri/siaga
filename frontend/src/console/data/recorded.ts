/* The recorded run: a real run's SSE log, played when the API cannot start a replay. */
import { parseRecording } from '@/contract'
import { createRecordingSource } from './recording-source'
import type { RunSource } from './source'

/** Where the build serves the recorded run (frontend/public/data/recorded-run.ndjson). */
export const RECORDED_RUN_URL = `${import.meta.env.BASE_URL}data/recorded-run.ndjson`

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
  return createRecordingSource({
    kind: 'recorded',
    recording,
    info: {
      runId: header.run_id,
      eventId: header.event,
      eventName: header.event,
      // A recorded run plays at its recorded alpha; the dial is off.
      alphaOptions: [{ alpha: header.alpha, selectable: true, reason: null, entries: [] }],
      speed: header.speed,
    },
  })
}
