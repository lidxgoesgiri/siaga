import { fireEvent, render, screen, within } from '@testing-library/react'
import { domMax, LazyMotion } from 'motion/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deskLabels from '@eval/results/desk_labels.json'
import llmOnly from '@eval/results/llm_only.json'
import loeo from '@eval/results/loeo.json'
import queueOrder from '@eval/results/queue_order.json'
import promotion from '@eval/results/siaga_llm.json'
import { count, percent } from '../data/format'
import { LINKS } from '../links'
import { Architecture } from './Architecture'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
import { Problem } from './Problem'
import { Protocol } from './Protocol'

// The sections that show committed results, read from the same files. Outside the motion provider
// they render still, as with reduced motion.

beforeEach(() => {
  // Charts draw once they know their width.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe() {
        this.callback([{ contentRect: { width: 800, height: 300 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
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

function renderSection(section: ReactElement) {
  render(
    <MemoryRouter>
      <LazyMotion features={domMax} strict>
        {section}
      </LazyMotion>
    </MemoryRouter>,
  )
}

describe('Problem', () => {
  it('says how few people a desk has to read them all, with the survey that counted', () => {
    renderSection(<Problem hero={{ status: 'missing' }} />)
    const section = screen.getByRole('region')
    expect(section.textContent).toContain('1.14 full-time employees on average')
    expect(within(section).getByRole('link', { name: 'survey of 397 US counties' }).getAttribute('href')).toBe(LINKS.countySurvey)
  })
})

describe('FailSafe', () => {
  it('fades a value in when the switch turns, not when the section is first drawn', async () => {
    renderSection(<FailSafe />)
    const llm = await screen.findByRole('switch', { name: 'LLM extraction' })
    const fades = (text: string) => screen.getByText(text).className.includes('starting:opacity-0')
    expect(fades('the place the post names')).toBe(false)
    fireEvent.click(llm)
    expect(fades('moves nothing')).toBe(true)
    fireEvent.click(llm)
    expect(fades('the place the post names')).toBe(true)
  })

  it('empties the LLM fields when the breaker opens, and changes nothing in the gate', async () => {
    const measured = loeo.results.find((r) => r.method === 'siaga' && r.target === 'p0' && r.alpha === 0.05)
    renderSection(<FailSafe />)
    const llm = await screen.findByRole('switch', { name: 'LLM extraction' })
    const fields = screen.getByRole('group', { name: 'What the LLM adds' })
    const gate = screen.getByRole('group', { name: 'What the gate decides' })
    const before = gate.textContent
    expect(llm.getAttribute('aria-checked')).toBe('true')
    expect(within(fields).queryByText('not extracted')).toBeNull()
    expect(before).toContain(percent(measured?.fnr as number))
    expect(before).toContain(percent(measured?.read_share as number))
    expect(before).toContain('τ')
    expect(before).toContain('5%')

    fireEvent.click(llm)
    expect(llm.getAttribute('aria-checked')).toBe('false')
    // Needs, location and people.
    expect(within(fields).getAllByText('not extracted')).toHaveLength(3)
    expect(within(fields).getByText('rules write them')).toBeDefined()
    expect(gate.textContent).toBe(before)
  })

  it('leads to the switch in the console, and counts the posts the LLM moved up', async () => {
    renderSection(<FailSafe />)
    const link = await screen.findByRole('link', { name: /Simulate LLM down/ })
    expect(link.getAttribute('href')).toBe('/console')
    const note = await screen.findByText(/moved up/)
    expect(promotion.results).toHaveLength(3)
    for (const r of promotion.results) {
      expect(note.textContent).toContain(`${r.promoted} of ${r.doubt_band} at α = ${r.alpha * 100}%`)
      if (r.promoted > 0) expect(note.textContent).toContain(`(${r.p0.promoted_positive} urgent)`)
    }
  })
})

describe('Evidence', () => {
  it('prints each miss rate beside its dot, and says who reads the posts', async () => {
    renderSection(<Evidence />)
    const chart = await screen.findByRole('img', { name: /^Miss rate/ })
    const shown = loeo.results.filter((r) => r.target === 'p0' && (r.alpha === null || r.alpha === 0.05))
    expect(shown.length).toBeGreaterThan(2)
    for (const row of shown) expect(within(chart).getByText(percent(row.fnr))).toBeDefined()
    expect(within(chart).getByText('Read by people')).toBeDefined()
  })

  it('sets the LLM beside the gate on one sample, for the limit and the misses chosen on the dial', async () => {
    renderSection(<Evidence />)
    expect(await screen.findByRole('radiogroup', { name: 'Missed-urgent limit α' })).toBeDefined()
    const chart = await screen.findByRole('img', { name: /^The LLM's sample/ })
    const shows = (target: 'p0' | 'requests', alpha: number) => {
      const at = promotion.results.find((r) => r.alpha === alpha)!
      const rows = [
        [llmOnly.summary[target].fnr, llmOnly.summary[target].read_share],
        [at[target].gate.fnr, at.read_share.gate],
        [at[target].gate_and_llm.fnr, at.read_share.gate_and_llm],
      ]
      for (const [fnr, read] of rows) {
        expect(within(chart).getAllByText(percent(fnr)).length).toBeGreaterThan(0)
        expect(within(chart).getAllByText(percent(read, 0)).length).toBeGreaterThan(0)
      }
    }
    shows('p0', 0.05)
    fireEvent.click(screen.getByRole('radio', { name: '10%' }))
    shows('p0', 0.1)
    fireEvent.click(screen.getByRole('radio', { name: 'Requests for help' }))
    shows('requests', 0.1)
  })

  it('sets the order of the queue beside oldest first, says what it costs and where it helps least', async () => {
    renderSection(<Evidence />)
    const { first: urgent, first_requests: requests } = queueOrder.summary
    for (const [name, shares] of [['Requests for help', requests], ['Urgent', urgent]] as const) {
      const cards = await screen.findByRole('group', { name: `${name} among the first 20 cards` })
      expect(within(cards).getAllByRole('term').map((term) => term.textContent)).toEqual(['Requests for help first', 'Oldest first'])
      expect(within(cards).getAllByRole('definition').map((share) => share.textContent)).toEqual([
        percent(shares.requests_first['20'].mean),
        percent(shares.oldest_first['20'].mean),
      ])
    }
    const cost = screen.getByText(/^By the urgency score alone/).textContent
    expect(cost).toContain(`${percent(urgent.most_likely_urgent_first['20'].mean)} of the first 20 cards would be urgent`)
    expect(cost).toContain(`${percent(requests.most_likely_urgent_first['20'].mean)} requests for help`)
    const { read_for_90, arrival_for_90 } = queueOrder.summary
    const read = (label: string) => screen.getByText(label).parentElement?.textContent
    expect(read('Read to meet 90% of the urgent posts')).toContain(percent(read_for_90.median))
    expect(read('The same in order of arrival')).toContain(percent(arrival_for_90.median))
    const note = screen.getByText(/^Averages over/).textContent
    const lowest = queueOrder.per_event.find((e) => e.event === urgent.requests_first['20'].lowest_event)!
    expect(note).toContain('Hurricane Florence 2018')
    expect(note).toContain(`${percent(lowest.first.requests_first['20'])} of its first 20 cards`)
    expect(note).toContain(`${count(lowest.n_urgent)} of its ${count(lowest.n_messages)} posts in all`)
  })

  it('says in hours what the order of the queue saves in one disaster, and what that assumes', async () => {
    renderSection(<Evidence />)
    const maria = queueOrder.per_event.find((e) => e.event === 'hurricane_maria_2017')!
    const hours = (share: number | null) => ((share! * maria.n_messages * 10) / 3600).toFixed(1)
    const saved = (await screen.findByText(/if a post takes ten seconds/)).textContent
    expect(saved).toContain(`${hours(maria.read_for_90)} hours of reading instead of ${hours(maria.arrival_for_90)}`)
    expect(saved).toContain(`Hurricane Maria, with ${count(maria.n_messages)} posts`)
  })

  it('tells what was measured, not with which tools', async () => {
    renderSection(<Evidence />)
    expect(await screen.findAllByText('Test server: 4 vCPU, 16 GB RAM')).toHaveLength(3)
    expect(await screen.findByRole('img', { name: /^The LLM's sample/ })).toBeDefined()
    expect(screen.getByRole('region').textContent).not.toMatch(/POST \/|\boha\b|Linux|Intel|siaga-eval|requests a day|\.json/)
  })
})

describe('Architecture', () => {
  it('describes every box of the diagram in the list, the agents and the teams among them', () => {
    renderSection(<Architecture />)
    const boxes = [...document.querySelectorAll('svg text:nth-of-type(1)')].map((title) => title.textContent)
    const described = screen.getAllByRole('listitem').map((item) => item.querySelector('.font-semibold')?.textContent)
    expect(boxes).toEqual(expect.arrayContaining(['Two agents', 'Team pages']))
    expect([...described].sort()).toEqual([...boxes].sort())
  })

  it('says which desks it is for, what they bring to run it, and that none does yet', () => {
    renderSection(<Architecture />)
    const needs = screen.getByRole('group', { name: 'What a desk needs to run it' })
    expect(needs.textContent).toContain("an emergency operations centre, an aid organisation's hotline, the outage desk of a utility")
    // Half the labels set the line, and with no miss at all 36 of them prove 10% and 72 prove 5%: 0.9^36 and
    // 0.95^72 are under δ / 2.
    expect(needs.textContent).toContain('72 urgent messages prove a limit of 10%, 144 one of 5%')
    expect(needs.textContent).toContain('No agency uses Siaga')
    expect(within(needs).getByRole('link', { name: 'Set up a server for a desk' }).getAttribute('href')).toBe(LINKS.desk)
  })

  it('says of a model with few labels what was measured', () => {
    renderSection(<Architecture />)
    const row = deskLabels.rows.find((r) => r.labelled === 'other_disasters' && r.labels === 1000)!
    const needs = screen.getByRole('group', { name: 'What a desk needs to run it' }).textContent
    expect(needs).toContain('With 1,000 labelled messages of other disasters')
    expect(needs).toContain(`the first ${(row.read_for_90.own * 100).toFixed(0)}% of a new one`)
    expect(needs).toContain(`in order of arrival it takes ${(row.read_for_90.arrival * 100).toFixed(0)}%`)
  })
})

describe('Protocol', () => {
  it('links the protocol, and keeps files and commits to the hover text', async () => {
    renderSection(<Protocol />)
    const link = await screen.findByRole('link', { name: 'Read the pre-registration protocol' })
    expect(link.getAttribute('href')).toBe(LINKS.preregistration)
    expect(screen.getByRole('region').textContent).not.toMatch(/\.json|\.md|commit [0-9a-f]{7}/)
    expect(screen.getByTitle(`From eval/results/loeo.json, commit ${loeo.commit.slice(0, 7)}`)).toBeDefined()
    expect(screen.getByTitle(/^From data\/calibration\/.+\.json, commit [0-9a-f]{7}$/)).toBeDefined()
  })
})
