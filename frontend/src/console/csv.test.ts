import { expect, it } from 'vitest'
import { csvOf } from './csv'

it('keeps a text in its cell, so that no spreadsheet runs a part of it', () => {
  // A bare carriage return ends the row in some of them, and a formula after it stands in a cell of its own.
  expect(csvOf([['Help\r=1+1', '\n=1+1', '＝1+1', 'Aluva']])).toBe(`\uFEFF"Help\r=1+1","'\n=1+1",'＝1+1,Aluva\r\n`)
})
