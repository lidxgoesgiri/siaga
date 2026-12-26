import { describe, expect, it } from 'vitest'
import type { Card, Incident } from '@/contract'
import { COUNTRIES, MAX_MESSAGES, messagesOfFile, resultsCsv, splitMessages } from './messages'
import { SAMPLE } from './sample'

describe('messages of a pasted text', () => {
  it('takes one message a line and leaves out the empty ones', () => {
    expect(splitMessages('  Trapped on the roof \r\n\n The  road\tis open\n')).toEqual(['Trapped on the roof', 'The road is open'])
    expect(splitMessages(' \n ')).toEqual([])
  })
})

describe('messages of a file', () => {
  it('reads the message column of a table by its header', () => {
    const csv = 'id,Text,phone\r\n1,"Water at the ""old"" bridge,\nsend a boat",0917\r\n2,Road open,0918\r\n'
    expect(messagesOfFile('reports.csv', csv)).toEqual(['Water at the "old" bridge, send a boat', 'Road open'])
  })

  it('takes the column with the most text when no header names one, whatever the separator', () => {
    expect(messagesOfFile('a.csv', '7;Trapped on the roof;Naga\n8;The road is open;Iriga\n')).toEqual([
      'Trapped on the roof',
      'The road is open',
    ])
    expect(messagesOfFile('b.tsv', '7\tTrapped on the roof\n8\tThe road is open')).toEqual([
      'Trapped on the roof',
      'The road is open',
    ])
  })

  it('takes a list with commas of its own line by line', () => {
    const lines = 'Help, we are trapped, the water rises\nThe road is open'
    expect(messagesOfFile('list.csv', lines)).toEqual(lines.split('\n'))
    // A quotation mark in a text file is a character like any other.
    expect(messagesOfFile('list.txt', '"Help" she wrote\n"We are fine')).toEqual(['"Help" she wrote', '"We are fine'])
  })

  it('ignores the mark some spreadsheets put at the start of a file', () => {
    expect(messagesOfFile('a.csv', '\uFEFFmessage,id\nTrapped on the roof,1')).toEqual(['Trapped on the roof'])
  })
})

describe('the sample list', () => {
  it('fits in one run and repeats nothing', () => {
    const messages = splitMessages(SAMPLE)
    expect(messages.length).toBeGreaterThan(30)
    expect(messages.length).toBeLessThanOrEqual(MAX_MESSAGES)
    expect(new Set(messages).size).toBe(messages.length)
  })
})

describe('the countries to choose from', () => {
  it('are named and sorted by name', () => {
    expect(COUNTRIES.length).toBeGreaterThan(200)
    expect(COUNTRIES).toContainEqual({ code: 'PH', name: 'Philippines' })
    const names = COUNTRIES.map((c) => c.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')))
    // A code the browser has no name for comes back as itself.
    expect(COUNTRIES.filter((c) => c.name === c.code)).toEqual([])
  })
})

describe('the results as a table', () => {
  const card = (id: string, over: Partial<Card>): Card => ({
    id,
    text: id,
    t: 0,
    received_at: '2026-12-26T12:00:00Z',
    s0: 0.1234,
    s1: 0.1,
    g: 1,
    passed: true,
    promoted: false,
    class: 'requests_or_urgent_needs',
    origin: 'live',
    audit: false,
    extraction: null,
    incident_id: null,
    action: null,
    ...over,
  })

  it('lists the queue in its order and then what stayed below the line', () => {
    const incident = { id: 'i1', place: 'Naga' } as Incident
    const queue = [
      card('a', { s0: 0.97, text: 'Trapped, "help"', incident_id: 'i1' }),
      card('b', {
        text: '=HYPERLINK("x")',
        distress_word: 'trapped',
        action: { id: 'x', message_id: 'b', action: 'assign', role: 'medical', class: null, at: '2026-12-26T12:00:00Z' },
      }),
    ]
    const below = [card('c', { class: 'sympathy_and_support', text: 'Praying &amp; hoping', passed: false })]
    expect(resultsCsv(queue, below, [incident])).toBe(
      '\uFEFF' +
        [
          'order,status,score,type,word of distress,place,message',
          '1,Urgent,0.970,Request for help,,Naga,"Trapped, ""help"""',
          // Else a spreadsheet would run it as a formula.
          `2,Assigned: Medical 12:00:00 UTC,0.123,Request for help,trapped,,"'=HYPERLINK(""x"")"`,
          ',Below the line,0.123,Sympathy and support,,,Praying & hoping',
          '',
        ].join('\r\n'),
    )
  })
})
