import mockRun from '@fixtures/sse/mock-run.ndjson?raw'
import { describe, expect, it } from 'vitest'
import envelopeSchema from '../../../contracts/schemas/sse/envelope.schema.json'
import { isSseEventName, parseRecording, SSE_EVENT_NAMES, type SseEnvelope } from './index'

describe('SSE event names', () => {
  it('match the envelope schema', () => {
    expect([...SSE_EVENT_NAMES]).toEqual(envelopeSchema.$defs.SseEventName.enum)
  })

  it('reject other names', () => {
    expect(isSseEventName('queue.snapshot')).toBe(true)
    expect(isSseEventName('queue.updated')).toBe(false)
  })
})

describe('parseRecording', () => {
  it('reads the mock run fixture', () => {
    const { header, events } = parseRecording(mockRun)
    expect(header.kind).toBe('recording')
    expect(header.fixture).toBe(true)
    expect(events.length).toBe(mockRun.trim().split('\n').length - 1)
    // Every event but two, which have fixtures of their own in api/: the synthetic run never drifts
    // from its calibration, so no alarm moves its line, and nobody reports to a replay.
    expect(new Set(events.map((e) => e.event))).toEqual(
      new Set(SSE_EVENT_NAMES.filter((name) => name !== 'guardrail.tightened' && name !== 'message.answered')),
    )
  })

  it('narrows the payload by event name', () => {
    const { events } = parseRecording(mockRun)
    const decided = events.find((e): e is Extract<SseEnvelope, { event: 'message.decided' }> =>
      e.event === 'message.decided',
    )
    expect(decided?.data.receipt.model_version).toBeTypeOf('string')
  })

  it('rejects a broken layout', () => {
    const header = mockRun.split('\n')[0]
    expect(() => parseRecording('')).toThrow('empty')
    expect(() => parseRecording('{"id":1,"event":"run.state","data":{}}')).toThrow('header')
    expect(() => parseRecording(`${header}\n{"id":1,"event":"run.started","data":{}}`)).toThrow('unknown event')
    expect(() =>
      parseRecording(`${header}\n{"id":2,"event":"run.state","data":{}}\n{"id":1,"event":"run.state","data":{}}`),
    ).toThrow('does not increase')
    expect(() =>
      parseRecording(`${header}\n{"id":2,"event":"run.state","data":{}}\n{"id":2,"event":"message.decided","data":{}}`),
    ).toThrow('does not increase')
  })

  it('accepts the connect-time state events at one shared id', () => {
    const header = mockRun.split('\n')[0]
    const lines = ['run.state', 'llm.state', 'queue.snapshot', 'guarantee.updated'].map(
      (event) => `{"id":7,"event":"${event}","data":{}}`,
    )
    expect(parseRecording([header, ...lines].join('\n')).events).toHaveLength(4)
  })
})
