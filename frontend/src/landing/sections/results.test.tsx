import { fireEvent, render, screen, within } from '@testing-library/react'
import { domMax, LazyMotion } from 'motion/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import llmOnly from '@eval/results/llm_only.json'
import loeo from '@eval/results/loeo.json'
import promotion from '@eval/results/siaga_llm.json'
import { percent } from '../data/format'
import { LINKS } from '../links'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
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

  it('tells what was measured, not with which tools', async () => {
    renderSection(<Evidence />)
    expect(await screen.findAllByText('Test server: 4 vCPU, 16 GB RAM')).toHaveLength(3)
    expect(await screen.findByRole('img', { name: /^The LLM's sample/ })).toBeDefined()
    expect(screen.getByRole('region').textContent).not.toMatch(/POST \/|\boha\b|Linux|Intel|siaga-eval|requests a day|\.json/)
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
