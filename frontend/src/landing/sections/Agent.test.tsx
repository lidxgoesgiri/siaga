import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { domMax, LazyMotion } from 'motion/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import agentCheck from '@eval/results/agent_check.json'
import type { Draft } from '@/contract'
import { loadAgentCheck, loadDraftSample, type DraftSample } from '../data/sources'
import type { Sourced } from '../data/provenance'
import { FEWEST_CORRECTIONS } from '@/shared/lib/agents-record'
import { Agent } from './Agent'

vi.mock('../data/sources', () => ({ loadAgentCheck: vi.fn(), loadDraftSample: vi.fn() }))

const at = '2026-12-26T02:00:00Z'
const draft: Draft = {
  id: 'd1',
  incident_id: 'i1',
  place: 'Aluva',
  status: 'ready',
  author: 'agent',
  model: 'some-model',
  origin: 'live',
  team: 'sar',
  summary: 'Evacuate a family of 5 &amp; their neighbour at Aluva.',
  needs: ['rescue', 'missing_person'],
  people: 5,
  reports: [
    { message_id: 'm1', found: 'incident', quote: null },
    { message_id: 'm2', found: 'incident', quote: 'family of 5 stuck on a roof' },
    { message_id: 'm3', found: 'search', quote: 'neighbour is missing too' },
  ],
  steps: [
    { at, kind: 'read', text: 'Read 2 reports from Aluva.' },
    { at, kind: 'search', text: 'Searched for “Alwaye”: 1 more report.' },
    { at, kind: 'draft', text: 'Drafted an assignment.' },
    { at, kind: 'sent_back', text: 'Sent back: The number 50 is in no cited report.' },
    { at, kind: 'draft', text: 'Drafted an assignment again.' },
    { at, kind: 'checked', text: 'Checked: every quote is in the cited reports.' },
  ],
  created_at: at,
  decided_at: null,
}
const sample: Sourced<DraftSample> = {
  file: 'data/agent/draft-sample.json',
  data: {
    commit: 'a'.repeat(40),
    generated_at: at,
    fixture: false,
    event: 'kerala_floods_2018',
    event_name: 'Kerala Floods',
    alpha: 0.05,
    run: {
      messages: 1018,
      finished: 9,
      by_model: 6,
      by_rules: 2,
      nothing: 1,
      sent_back: 3,
      cited: 14,
      cited_urgent: 12,
      cited_low: 5,
      cited_low_urgent: 4,
    },
    draft,
    returned: [
      { at, kind: 'draft', text: 'Drafted an assignment for the SAR team from report 4.' },
      { at, kind: 'sent_back', text: 'Sent back: The number 4042 is in no cited report.' },
      { at, kind: 'draft', text: 'Drafted an assignment for the SAR team from reports 3 and 4.' },
      { at, kind: 'checked', text: 'Checked: every number is in the cited reports.' },
    ],
    reports: [
      { id: 'm1', text: 'Thoughts with Aluva', t: 60, s0: 0.1 },
      { id: 'm2', text: 'URGENT: Family of 5, stuck on a roof. Aluva &amp; nobody comes', t: 120, s0: 0.98 },
      { id: 'm3', text: 'Alwaye: the neighbour is missing too', t: 180, s0: 0.034 },
    ],
  },
}

beforeEach(() => {
  // The chart draws once it knows its width.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe() {
        this.callback([{ contentRect: { width: 600, height: 220 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      disconnect() {}
    },
  )
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

async function renderAgent(loaded: Sourced<DraftSample> | null) {
  vi.mocked(loadDraftSample).mockResolvedValue(loaded)
  vi.mocked(loadAgentCheck).mockResolvedValue({ data: agentCheck, file: 'eval/results/agent_check.json' })
  render(
    <MemoryRouter>
      <LazyMotion features={domMax} strict>
        <Agent />
      </LazyMotion>
    </MemoryRouter>,
  )
}

describe('Agent', () => {
  it('shows each cited post up to the quoted words, which are marked, and leaves out the ones not cited', async () => {
    await renderAgent(sample)
    const cited = within(await screen.findByRole('list', { name: 'Posts the draft cites' })).getAllByRole('listitem')
    expect(cited).toHaveLength(2)
    expect(cited[0].textContent).toContain('URGENT: Family of 5, stuck on a roof\u00a0…')
    // Handles and private names stand in what follows a quote.
    expect(cited[0].textContent).not.toContain('nobody comes')
    expect(cited[1].textContent).not.toContain('…')
    expect(cited.map((item) => item.querySelector('mark')?.textContent)).toEqual([
      'Family of 5, stuck on a roof',
      'neighbour is missing too',
    ])
    // Numbered as the steps number them.
    expect(cited[0].textContent).toContain('Report 2')
    expect(cited[1].textContent).toContain('Report 3')
    expect(cited[1].textContent).toContain('found by its search')
    // The model put it forward although the classifier had not called it urgent.
    expect(cited[1].textContent).toContain('scored 0.03 by the classifier')
    expect(cited[0].textContent).not.toContain('by the classifier')
    expect(screen.queryByText(/Thoughts with Aluva/)).toBeNull()
  })

  it('shows the draft and says who took each step', async () => {
    await renderAgent(sample)
    expect(await screen.findByRole('heading', { name: 'SAR team to Aluva' })).toBeDefined()
    expect(screen.getByText('Evacuate a family of 5 & their neighbour at Aluva.')).toBeDefined()
    expect(screen.getByText('rescue, missing person')).toBeDefined()
    const steps = within(screen.getByRole('list', { name: 'What happened' })).getAllByRole('listitem')
    expect(steps.map((step) => step.firstElementChild?.textContent)).toEqual([
      'Writer',
      'Writer',
      'Writer',
      'Check',
      'Writer',
      'Check',
    ])
    expect(steps[3].textContent).toContain('The number 50 is in no cited report.')
  })

  it('shows what happened to another draft, which the check sent back', async () => {
    await renderAgent(sample)
    const steps = within(await screen.findByRole('list', { name: 'Sent back, then corrected' })).getAllByRole('listitem')
    expect(steps.map((step) => step.firstElementChild?.textContent)).toEqual(['Writer', 'Check', 'Writer', 'Check'])
    expect(steps[1].textContent).toContain('The number 4042 is in no cited report.')
  })

  it('gives the shield to a check that passed, not to the note that nobody reviewed the draft', async () => {
    const note = { at, kind: 'checked' as const, text: 'The calls are used up, so no second agent has reviewed it.' }
    await renderAgent({ ...sample, data: { ...sample.data, returned: [...sample.data.returned!, note] } })
    const steps = within(await screen.findByRole('list', { name: 'Sent back, then corrected' })).getAllByRole('listitem')
    expect(steps.map((step) => step.querySelector('svg') !== null)).toEqual([false, false, false, true, false])
  })

  it('leaves that case out of a run in which every draft passed at once', async () => {
    await renderAgent({ ...sample, data: { ...sample.data, returned: null } })
    expect(await screen.findByRole('list', { name: 'What happened' })).toBeDefined()
    expect(screen.queryByText('Sent back, then corrected')).toBeNull()
  })

  it('leaves the decision to a person, in the live console', async () => {
    await renderAgent(sample)
    expect(await screen.findByText(/waits for a person/)).toBeDefined()
    expect(screen.getByRole('link', { name: 'Decide on one in the live console' }).getAttribute('href')).toBe('/console')
  })

  it('says that a run had no second agent, until one has read the draft on show', async () => {
    await renderAgent(sample)
    expect(await screen.findByText(/recorded before there was a second agent/)).toBeDefined()
    cleanup()
    const reviewed: Draft = { ...draft, steps: [...draft.steps, { at, kind: 'agreed', text: 'Agreed.' }] }
    await renderAgent({ ...sample, data: { ...sample.data, draft: reviewed } })
    expect(await screen.findByText(/waits for a person/)).toBeDefined()
    expect(screen.queryByText(/recorded before/)).toBeNull()
  })

  it('counts the whole run, not only the draft on show, and leads to it', async () => {
    await renderAgent(sample)
    const run = (await screen.findByText('Cases in this run')).closest('dl')!
    expect(run.textContent).toContain('6 drafted by the model, 2 by rules (its calls were used up or its answer was unusable), 1 with nothing to assign')
    expect(run.textContent).toContain('1,018')
    expect(run.textContent).toContain('12 of 14')
    // What the model adds: urgent posts that the classifier had scored low.
    expect(run.textContent).toContain('4 of 5')
    expect(run.getAttribute('title')).toBe('From data/agent/draft-sample.json, commit aaaaaaa')
    expect(screen.getByRole('link', { name: 'Watch this run in the console' }).getAttribute('href')).toBe(
      '/console?source=recorded',
    )
    // The same run as text, for a reader who does not want to open the console.
    expect(screen.getByRole('link', { name: 'Read the agents\u2019 log' }).getAttribute('href')).toBe(
      'https://github.com/lidxgoesgiri/siaga/blob/main/eval/results/AGENT_LOG.md',
    )
  })

  it('says how many planted errors the check sent back, and what gets past it', async () => {
    await renderAgent(sample)
    const stat = (await screen.findByText('Planted errors the check sent back')).parentElement!
    const sum = (key: 'planted' | 'sent_back') => agentCheck.errors.reduce((total, error) => total + error[key], 0)
    expect(stat.textContent).toContain(`${sum('sent_back')} of ${sum('planted')}`)
    expect(stat.textContent).toContain(`the model’s ${agentCheck.drafts} drafts`)
    expect(stat.getAttribute('title')).toBe(
      `From eval/results/agent_check.json, commit ${agentCheck.commit.slice(0, 7)}`,
    )
    // The sentence under the number holds for the committed file.
    expect(stat.textContent).toContain('An item nobody asked for gets past it')
    expect(agentCheck.errors.find(({ error }) => error === 'item')?.sent_back).toBe(0)
    expect(stat.textContent).toContain('the second agent, not measured yet, looks for those')
    expect(agentCheck.untouched_sent_back).toBe(0)
  })

  it('reads well when the model drafted everything and no cited post was scored low', async () => {
    const run = { ...sample.data.run, by_rules: 0, cited_low: 0, cited_low_urgent: 0 }
    await renderAgent({ ...sample, data: { ...sample.data, run } })
    expect(await screen.findByText('Cases in this run')).toBeDefined()
    expect(screen.queryByText('0 of 0')).toBeNull()
    expect(screen.queryByText(/by rules/)).toBeNull()
  })

  it('lets a reader take the agents off duty, by the rule of a run', async () => {
    await renderAgent(sample)
    await screen.findByRole('heading', { name: 'The agents have a limit as well' })
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    const duty = () => screen.getByRole('status').textContent
    expect(duty()).toBe('On duty. No draft decided yet.')
    press('Correct it')
    press('Correct it')
    expect(duty()).toBe('On duty. 2 of 2 drafts corrected.')
    press('Correct it')
    expect(duty()).toBe('Off duty. 3 of 3 drafts corrected: rules write the next ones.')
    // Rules write from here, so there is no draft of the agents left to answer.
    press('Correct it')
    press('Keep it as written')
    expect(duty()).toContain('3 of 3 drafts corrected')
    press('Call the agents back')
    expect(duty()).toBe('On duty. No draft decided yet.')
    // A mistake now and then costs them nothing.
    for (let draft = 1; draft <= 20; draft++) press(draft % 4 === 0 ? 'Correct it' : 'Keep it as written')
    expect(duty()).toBe('On duty. 5 of 20 drafts corrected.')
    press('Start again')
    expect(duty()).toBe('On duty. No draft decided yet.')
  })

  it('draws how many corrections are proof, and says it in words', async () => {
    await renderAgent(sample)
    const chart = await screen.findByRole('img', { name: /^How many corrections take the agents off duty/ })
    expect(chart.textContent).toContain('3 of the first 3 drafts, 5 of 6, 8 of 13 or 11 of 20')
    // The numbers of the rule itself.
    for (const [corrected, decided] of [[3, 3], [5, 6], [8, 13], [11, 20]]) {
      expect(FEWEST_CORRECTIONS[decided]).toBe(corrected)
    }
  })

  it('says that the draft is missing instead of inventing one', async () => {
    await renderAgent(null)
    expect(await screen.findByText(/could not be loaded/)).toBeDefined()
    expect(screen.queryByRole('list', { name: 'What happened' })).toBeNull()
  })
})
