import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Card } from '@/contract'
import type { OwnMessages, RunSource } from '../data/source'
import { initialConsoleState, type ConsoleState } from '../data/store'
import { SpotCheck } from './SpotCheck'

const card = (id: string): Card => ({
  id,
  text: `message ${id}`,
  t: 0,
  received_at: '2026-12-26T12:00:00Z',
  s0: 0.01,
  s1: 0.01,
  g: 0.5,
  passed: false,
  promoted: false,
  class: 'not_humanitarian',
  origin: 'live',
  audit: false,
  extraction: null,
  incident_id: null,
  action: null,
})

function check(over: Partial<ConsoleState> = {}, below = vi.fn(async () => ['a', 'b', 'c'].map(card))) {
  const own: OwnMessages = { imported: 10, list: [], country: null, add: vi.fn(), below }
  const applyAction = vi.fn(async () => undefined)
  const source = { own, applyAction } as unknown as RunSource
  const state: ConsoleState = {
    ...initialConsoleState(),
    alpha: 0.05,
    decided: 10,
    summary: { ...initialConsoleState().summary, total: 3 },
    ...over,
  }
  const view = render(<SpotCheck state={state} source={source} own={own} />)
  const change = (next: Partial<ConsoleState>) =>
    view.rerender(<SpotCheck state={{ ...state, ...next }} source={source} own={own} />)
  return { applyAction, below, change }
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const shown = () => screen.getByTestId('spot-message').textContent
const result = () => screen.getByTestId('spot-result').textContent

describe('SpotCheck', () => {
  it('waits until every message is sorted, and for something to read', () => {
    const { change, below } = check({ decided: 4 })
    press('Draw a message')
    expect(below).not.toHaveBeenCalled()
    expect(screen.getByText(/once every message is sorted/)).toBeDefined()
    change({ decided: 10, summary: { ...initialConsoleState().summary, total: 0 } })
    expect(screen.queryByRole('button', { name: 'Draw a message' })).toBeNull()
    expect(screen.getByText(/nothing was set aside/i)).toBeDefined()
  })

  it('draws every message once, and narrows the bound with each verdict', async () => {
    check()
    press('Draw a message')
    await screen.findByTestId('spot-message')
    const seen = [shown()]
    press('Not urgent')
    expect(result()).toBe('Read 1 of 3, none urgent. With 95% confidence at most 2 of the 3 are urgent.')
    seen.push(shown())
    press('Urgent')
    expect(result()).toBe('Read 2 of 3, 1 urgent. With 95% confidence at most 2 of the 3 are urgent.')
    seen.push(shown())
    press('Not urgent')
    expect(result()).toBe('You read all 3: 1 is urgent.')
    expect(seen.toSorted()).toEqual(['message a', 'message b', 'message c'])
    expect(screen.queryByTestId('spot-message')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('spot-result'))
  })

  it('takes a verdict back', async () => {
    check()
    press('Draw a message')
    await screen.findByTestId('spot-message')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    const first = shown()
    press('Urgent')
    press('Undo')
    expect(shown()).toBe(first)
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('takes a double click as one verdict', async () => {
    check()
    press('Draw a message')
    await screen.findByTestId('spot-message')
    const button = screen.getByRole('button', { name: 'Not urgent' })
    fireEvent.click(button, { detail: 1 })
    fireEvent.click(button, { detail: 2 })
    expect(result()).toMatch(/^Read 1 of 3,/)
  })

  it('keeps the keyboard focus when the pressed button goes away', async () => {
    check()
    press('Draw a message')
    const message = await screen.findByTestId('spot-message')
    expect(document.activeElement).toBe(message)
    press('Urgent')
    screen.getByRole('button', { name: 'Undo' }).focus()
    press('Undo')
    expect(document.activeElement).toBe(message)
    press('Urgent')
    press('Medical')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('listitem')))
  })

  it('gives an urgent message it finds to a team', async () => {
    const { applyAction } = check()
    press('Draw a message')
    const text = (await screen.findByTestId('spot-message')).textContent as string
    press('Urgent')
    const found = within(screen.getByRole('list', { name: 'Urgent messages found' }))
    expect(found.getByText(text)).toBeDefined()
    fireEvent.click(found.getByRole('button', { name: 'Medical' }))
    expect(applyAction).toHaveBeenCalledWith(text.replace('message ', ''), { action: 'assign', role: 'medical' })
    await waitFor(() => expect(found.getByText(/Assigned: Medical/)).toBeDefined())
    // The server has it: the verdict stays.
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('starts over when the line or the list changes', async () => {
    const { change, below } = check()
    press('Draw a message')
    await screen.findByTestId('spot-message')
    press('Not urgent')
    change({ alpha: 0.1 })
    expect(screen.queryByTestId('spot-message')).toBeNull()
    expect(screen.getByText(/set aside has changed/)).toBeDefined()
    press('Draw again')
    await waitFor(() => expect(below).toHaveBeenCalledTimes(2))
    await screen.findByTestId('spot-message')
    expect(screen.queryByText(/set aside has changed/)).toBeNull()
  })

  it('says why no message came', async () => {
    check({}, vi.fn(async () => Promise.reject(new Error('The demo server did not answer.'))))
    press('Draw a message')
    expect(await screen.findByText('The demo server did not answer.')).toBeDefined()
  })
})
