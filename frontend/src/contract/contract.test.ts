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
    expect(new Set(events.map((e) => e.event))).toEqual(new Set(SSE_EVENT_NAMES))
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
      parseRecording(`${header}\n{"id":2,"event":"run.state","data":{}}\n{"id":2,"event":"run.state","data":{}}`),
    ).toThrow('does not increase')
  })
})
