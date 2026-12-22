import { fireEvent, render, screen, within } from '@testing-library/react'
import { domMax, LazyMotion } from 'motion/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import baselines from '@eval/results/baselines_status.json'
import loeo from '@eval/results/loeo.json'
import { percent } from '../data/format'
import { Evidence } from './Evidence'
import { FailSafe } from './FailSafe'
import { Protocol } from './Protocol'

// The sections that show committed results, read from the same files. Outside the motion provider
// they render still, as with reduced motion.

const reasons = [baselines.baselines.llm_only.reason, baselines.baselines.siaga_llm.reason]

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

  it('leads to the switch in the console, and folds why the LLM has no number', async () => {
    renderSection(<FailSafe />)
    const link = await screen.findByRole('link', { name: /Simulate LLM down/ })
    expect(link.getAttribute('href')).toBe('/console')
    const note = (await screen.findByText(reasons[1], { exact: false })).closest('details')
    expect(note?.open).toBe(false)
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

  it('names its dial as the console does, and folds the methods that were not run into one note', async () => {
    renderSection(<Evidence />)
    expect(await screen.findByRole('radiogroup', { name: 'Missed-urgent limit α' })).toBeDefined()
    const notes = await Promise.all(reasons.map((reason) => screen.findByText(reason, { exact: false })))
    const [first, second] = notes.map((note) => note.closest('details'))
    expect(first?.open).toBe(false)
    expect(second).toBe(first)
  })
})

describe('Protocol', () => {
  it('links the commit that fixed the protocol, and the ones behind the results', async () => {
    renderSection(<Protocol />)
    const entry = async (title: string) => (await screen.findByRole('heading', { name: title })).closest('li') as HTMLElement
    const commit = loeo.preregistration_commit
    const link = within(await entry('Pre-registration')).getByRole('link', { name: `commit ${commit.slice(0, 7)}` })
    expect(link.getAttribute('href')).toBe(`https://github.com/lidxgoesgiri/siaga/commit/${commit}`)
    expect((await entry('Leave one event out')).textContent).toContain(`eval/results/loeo.json, commit ${loeo.commit.slice(0, 7)}`)
    expect((await entry('Calibration')).textContent).toMatch(/data\/calibration\/.+\.json, commit [0-9a-f]{7}/)
  })
})
