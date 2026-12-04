/*
  HumAID stores tweet text with HTML entities (&amp;, &lt;, ...) as Twitter's API returned it.
  decodeEntities turns them into characters for display only. Rendered as plain React text, never
  as HTML. The API, the stream, recordings and the LLM keep the raw text.
*/

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g

function fromCodePoint(code: number, original: string): string {
  // Leave anything that is not a valid Unicode scalar value, or is a control character, as written.
  const control = code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d
  if (!Number.isInteger(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0 || control) {
    return original
  }
  return String.fromCodePoint(code)
}

/** One pass of decoding: `&amp;amp;` becomes `&amp;`, as a browser would show it. */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(ENTITY, (match, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (dec !== undefined) return fromCodePoint(Number.parseInt(dec, 10), match)
    if (hex !== undefined) return fromCodePoint(Number.parseInt(hex, 16), match)
    return NAMED[name!.toLowerCase()] ?? match
  })
}
