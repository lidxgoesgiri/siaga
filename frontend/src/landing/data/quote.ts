/** A word as the server's check sees it: letters, their marks and digits of any script. */
const WORD = /[\p{Alphabetic}\p{N}]+/gu

/**
 * Splits `text` at the words of `quote`, found the way the server checks a quote: whole words in
 * the same order, in any case and with any punctuation between them. Null when they are not there.
 */
export function splitAtQuote(text: string, quote: string): [before: string, quoted: string, after: string] | null {
  const words = [...text.matchAll(WORD)]
  const wanted = quote.toLowerCase().match(WORD) ?? []
  const first = words.findIndex((_, i) => wanted.every((word, k) => words[i + k]?.[0].toLowerCase() === word))
  if (wanted.length === 0 || first === -1) return null
  const last = words[first + wanted.length - 1]
  const [start, end] = [words[first].index, last.index + last[0].length]
  return [text.slice(0, start), text.slice(start, end), text.slice(end)]
}
