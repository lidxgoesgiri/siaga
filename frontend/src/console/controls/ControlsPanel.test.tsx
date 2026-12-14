import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Card } from '@/contract'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { createMockSource } from '../data/mock'
import { initialConsoleState, type ConsoleState } from '../data/store'
import { ControlsPanel } from './ControlsPanel'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

const wrap = (children: ReactNode) => <MotionPreferenceProvider>{children}</MotionPreferenceProvider>

function card(id: string, text: string, passed: boolean): Card {
  return {
    id,
    text,
    t: 60,
    received_at: '2026-12-05T09:01:00Z',
    s0: passed ? 0.9 : 0.01,
    s1: 0.01,
    g: passed ? 1.4 : 0.12,
    passed,
    promoted: false,
    class: 'requests_or_urgent_needs',
    origin: 'live',
    audit: false,
    extraction: null,
    incident_id: null,
    action: null,
  }
}

describe('ControlsPanel', () => {
  it('finds a tried message by the id the API gave it, not by its text', async () => {
    const tryMessage = vi.fn(async () => 'sent-1')
    const source = { ...createMockSource(), tryMessageDisabledReason: null, tryMessage }
    const panel = (state: ConsoleState) => wrap(<ControlsPanel state={state} source={source} onNewRun={() => {}} />)
    const { rerender } = render(panel(initialConsoleState()))

    const typed = 'Call 0812 3456 7890, we are trapped'
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: typed } })
    fireEvent.submit(screen.getByLabelText('Message').closest('form') as HTMLFormElement)
    expect(await screen.findByText('Sent. Waiting for the decision on the stream.')).toBeDefined()
    expect(tryMessage).toHaveBeenCalledWith(typed)

    // Another post with the very same words is not it; the card with the id is, its number masked.
    rerender(
      panel({
        ...initialConsoleState(),
        cards: [card('other', typed, true)],
        below: [card('sent-1', 'Call [phone], we are trapped', false)],
      }),
    )
    expect(screen.getByText(/Below the line/).textContent).toContain('0.12')
  })

  it('shows the guardrail step and turns the guardrail off', async () => {
    const setGuardrail = vi.fn(async (auto: boolean) => auto)
    const mock = createMockSource()
    const source = { ...mock, kind: 'live' as const, info: { ...mock.info, autoGuardrail: true }, setGuardrail }
    render(
      wrap(
        <ControlsPanel
          state={{
            ...initialConsoleState(),
            guardrail: [
              {
                score: 's0',
                from: 0.1,
                to: 0.05,
                running_n: 239,
                running_missed: 54,
                fnr_lcb: 0.140812,
                at: '2026-12-05T09:00:45.000Z',
              },
            ],
          }}
          source={source}
          onNewRun={() => {}}
        />,
      ),
    )
    const status = screen.getByText(/Lowered α from 10% to 5%/).closest('p') as HTMLElement
    expect(status.textContent).toContain('54 of 239 missed')
    expect(screen.getByText(source.info.runId)).toBeDefined()

    const toggle = screen.getByRole('button', { name: 'Lower α on alarm' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    expect(setGuardrail).toHaveBeenCalledWith(false)
    await vi.waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('false'))
  })

  it('says the guardrail needs the live server in a recorded or mock run', () => {
    render(wrap(<ControlsPanel state={initialConsoleState()} source={createMockSource()} onNewRun={() => {}} />))
    expect(screen.getByText(/It runs on the live server/)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Lower α on alarm' })).toBeNull()
  })
})
