import { describe, expect, it } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type ActionApplied, type Card, type Draft } from '@/contract'
import { applyEnvelopes, initialConsoleState, type ConsoleState } from '../data/store'
import { activityLog, logCsv, type LogEntry } from './activity-log'

const run = applyEnvelopes(initialConsoleState(), parseRecording(mockRunText).events)
const empty: ConsoleState = { ...run, cards: [], audit: [], drafts: [], guardrail: [] }
const at = (time: string) => `2026-12-27T${time}Z`

const acted = (id: string, text: string, action: Partial<ActionApplied>): Card => ({
  ...(run.cards[0] as Card),
  id,
  text,
  action: { id: `action of ${id}`, message_id: id, action: 'acknowledge', role: null, class: null, at: at('09:00:00'), ...action },
})

const cites = (id: string) => ({ ...(run.drafts[0] as Draft).reports[0]!, message_id: id, quote: 'help' })

const approved: Draft = {
  ...(run.drafts[0] as Draft),
  id: 'd1',
  place: 'Aluva',
  status: 'approved',
  team: 'sar',
  reports: [cites('m1'), cites('m2')],
  steps: [
    { at: at('09:00:05'), kind: 'draft', text: 'Draft for the SAR team &amp; one boat.' },
    { at: at('09:00:06'), kind: 'checked', text: 'Every quote stands in its report.' },
    { at: at('09:00:09'), kind: 'agreed', text: 'Agrees: one team can go.' },
    { at: at('09:01:00'), kind: 'approved', text: 'Approved by Ayu: 2 reports assigned to the SAR team.' },
    { at: at('09:05:00'), kind: 'taken', text: 'The SAR team took it.' },
  ],
}

describe('the activity log', () => {
  it('tells the steps of all drafts in the order of their times, with who took them and for which place', () => {
    const other: Draft = { ...approved, id: 'd2', place: 'Kochi', steps: [{ at: at('09:00:07'), kind: 'rules', text: 'Drafted by rules.' }] }
    expect(activityLog({ ...empty, drafts: [other, approved] })).toEqual([
      { at: at('09:00:05'), who: 'Writer', about: 'Aluva', what: 'Draft for the SAR team & one boat.' },
      { at: at('09:00:06'), who: 'Check', about: 'Aluva', what: 'Every quote stands in its report.' },
      { at: at('09:00:07'), who: 'Rules', about: 'Kochi', what: 'Drafted by rules.' },
      { at: at('09:00:09'), who: 'Reviewer', about: 'Aluva', what: 'Agrees: one team can go.' },
      { at: at('09:01:00'), who: 'Person', about: 'Aluva', what: 'Approved by Ayu: 2 reports assigned to the SAR team.' },
      { at: at('09:05:00'), who: 'Team', about: 'Aluva', what: 'The SAR team took it.' },
    ])
  })

  it('tells what people did to a report by itself, above the line and among the audit samples', () => {
    const cards = [
      acted('m3', 'Trapped &amp; alone in Naga', { action: 'assign', role: 'medical', at: at('09:03:00'), by: 'Ayu' }),
      acted('m4', 'Food needed at the camp', { action: 'finish', role: 'logistics', at: at('09:04:00') }),
      { ...acted('m5', 'nobody has touched this one', {}), action: null },
    ]
    const audit = [acted('m6', 'Praying', { action: 'wrong_class', class: 'sympathy_and_support', at: at('09:02:00') })]
    expect(activityLog({ ...empty, cards, audit })).toEqual([
      { at: at('09:02:00'), who: 'Person', about: 'Praying', what: 'Wrong class: Sympathy and support' },
      { at: at('09:03:00'), who: 'Person', about: 'Trapped & alone in Naga', what: 'Assigned: Medical, by Ayu' },
      { at: at('09:04:00'), who: 'Team', about: 'Food needed at the camp', what: 'Done: Logistics' },
    ])
  })

  it('tells an approval once and not again for each report that it gave to the team', () => {
    const cards = [
      acted('m1', 'Boat needed', { action: 'take', role: 'sar', at: at('09:05:00') }),
      // Somebody gave this one to another team afterwards.
      acted('m2', 'And insulin', { action: 'assign', role: 'medical', at: at('09:06:00') }),
    ]
    const log = activityLog({ ...empty, cards, drafts: [approved] })
    expect(log).toHaveLength(approved.steps.length + 1)
    expect(log.at(-1)).toEqual({ at: at('09:06:00'), who: 'Person', about: 'And insulin', what: 'Assigned: Medical' })
  })

  it('tells why the guardrail lowered the limit', () => {
    const step = { score: 's0' as const, from: 0.05 as const, to: 0.02 as const, running_n: 400, running_missed: 31, fnr_lcb: 0.0512, at: at('09:02:30') }
    expect(activityLog({ ...empty, guardrail: [step] })).toEqual([
      { at: at('09:02:30'), who: 'Guardrail', about: '', what: 'Lowered α from 5% to 2%: 31 of 400 labelled urgent messages missed' },
    ])
  })

  it('becomes a table a spreadsheet opens, with the date and the time in one column', () => {
    const log: LogEntry[] = [
      { at: '2026-12-27T09:00:05.123456Z', who: 'Writer', about: 'Aluva', what: 'Draft for the "SAR" team, one boat.' },
      { at: at('09:02:00'), who: 'Person', about: '=HYPERLINK("x")', what: 'Acknowledged' },
    ]
    expect(logCsv(log)).toBe(
      '\uFEFF' +
        [
          'date and time (UTC),who,about,activity',
          '2026-12-27 09:00:05,Writer,Aluva,"Draft for the ""SAR"" team, one boat."',
          `2026-12-27 09:02:00,Person,"'=HYPERLINK(""x"")",Acknowledged`,
          '',
        ].join('\r\n'),
    )
  })
})
