import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Card } from '@/contract'
import type { OwnMessages, RunSource } from '../data/source'
import { initialConsoleState } from '../data/store'
import { LabelCheck } from './LabelCheck'

/** Ten messages, a to j in the order they came, a queue of some of them and the ones marked as urgent. */
function check(queue: string[], urgent: string[], decided = 10) {
  const list = [...'abcdefghij'].map((id) => ({ id, text: `message ${id}`, urgent: urgent.includes(id) }))
  const own = { imported: 10, list } as unknown as OwnMessages
  const source = { info: { alphaOptions: [0.02, 0.05, 0.1] } } as unknown as RunSource
  const state = { ...initialConsoleState(), decided, cards: queue.map((id) => ({ id }) as Card) }
  return render(<LabelCheck state={state} source={source} own={own} />)
}

describe('LabelCheck', () => {
  it('has nothing to say about a list without marks', () => {
    expect(check(['a'], []).container.innerHTML).toBe('')
  })

  it('waits until every message is sorted', () => {
    check(['j'], ['b', 'j'], 4)
    expect(screen.getByText('2 of 10 messages are marked as urgent. The comparison follows once every message is sorted.')).toBeDefined()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('names the marked messages the line set aside', () => {
    check(['j', 'b', 'e'], ['b', 'i', 'j'])
    expect(screen.getByText('3 of 10 messages are marked as urgent. 2 are in the queue, 1 was set aside:')).toBeDefined()
    const missed = screen.getByRole('list', { name: 'Urgent messages set aside' })
    expect(within(missed).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['message i'])
    expect(screen.getByText(/95% confidence at most 93% of urgent messages like these/)).toBeDefined()
    // The queue ends before the third of them.
    expect(screen.queryByText(/from the top/)).toBeNull()
  })

  it('says how far to read when the queue holds them all, against the order they came in', () => {
    // A message that came in after the list has no mark and counts for nothing.
    check(['later', 'j', 'b', 'e', 'i'], ['b', 'i', 'j'], 11)
    expect(screen.getByText('3 of 10 messages are marked as urgent. All of them are in the queue.')).toBeDefined()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByText('To meet them all, read 4 messages from the top; in the order they came, 10.')).toBeDefined()
  })

  it('asks for nine in ten of a longer list', () => {
    check([...'jihgfedcba'], [...'abcdefghij'])
    expect(screen.getByText('To meet 9 of them (90%), read 9 messages from the top; in the order they came, 9.')).toBeDefined()
  })

  it('speaks of a single one', () => {
    check(['c', 'j'], ['j'])
    expect(screen.getByText('1 of 10 messages is marked as urgent. It is in the queue.')).toBeDefined()
    expect(screen.getByText('To meet it, read 2 messages from the top; in the order they came, 10.')).toBeDefined()
  })
})
