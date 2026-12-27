/* Tables as a file for a spreadsheet. */

function cell(value: string): string {
  // A spreadsheet would run a text that starts with one of these as a formula.
  const safe = /^[=+\-@\t]/.test(value) ? `'${value}` : value
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** Rows as a CSV file. The mark at the start tells a spreadsheet that the file is UTF-8. */
export const csvOf = (rows: string[][]): string =>
  `\uFEFF${rows.map((cells) => `${cells.map(cell).join(',')}\r\n`).join('')}`

/** Gives the browser a file to save. */
export function saveCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // The browser still reads it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
