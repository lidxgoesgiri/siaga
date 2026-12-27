import { describe, expect, it } from 'vitest'
import log from '@fixtures/api/run-audit.txt?raw'
import { checkSealed } from './sealed-log'

const lines = log.trim().split('\n')
const copy = (...kept: (string | undefined)[]) => `${kept.join('\n')}\n`

describe('checkSealed', () => {
  it('finds the log of a server unbroken', async () => {
    expect(await checkSealed(log)).toEqual({ entries: 7, last: lines[6]!.slice(0, 64), broken: null })
  })

  it.each([
    ['a changed entry', copy(...lines.slice(0, 2), lines[2]!.replace('"approve"', '"dismiss"'), ...lines.slice(3)), 3],
    ['a dropped entry', copy(...lines.slice(0, 3), ...lines.slice(4)), 4],
    ['two swapped entries', copy(lines[0], lines[2], lines[1], ...lines.slice(3)), 2],
    ['a log without its beginning', copy(...lines.slice(1)), 1],
    ['what is no log', '<!doctype html>\n', 1],
  ])('names the first entry that does not fit in %s', async (_, changed, broken) => {
    expect(await checkSealed(changed)).toMatchObject({ broken })
  })
})
