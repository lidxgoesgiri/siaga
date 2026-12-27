/*
  The server's own log of a run: a line is the SHA-256 of an entry, two spaces and the entry, which holds
  the hash of the one before it. This checks a copy in the browser as scripts/verify_audit.py does
  without one.
*/

export interface CheckedLog {
  entries: number
  /** The hash of the last entry. Whoever has the same one has the same log. */
  last: string
  /** The first entry that does not fit, counted from 1; null in an unbroken log. */
  broken: number | null
}

const hashOf = (line: string) => line.slice(0, 64)

async function fits(line: string, seq: number, before: string | null): Promise<boolean> {
  const entry = line.slice(66)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(entry))
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hash !== hashOf(line)) return false
  const sealed = JSON.parse(entry) as { seq: number; prev: string | null }
  return sealed.seq === seq && sealed.prev === before
}

export async function checkSealed(log: string): Promise<CheckedLog> {
  const lines = log.split('\n').filter(Boolean)
  const good = await Promise.all(
    lines.map((line, index) => fits(line, index + 1, index > 0 ? hashOf(lines[index - 1]!) : null)),
  )
  const broken = good.indexOf(false)
  return { entries: lines.length, last: hashOf(lines.at(-1) ?? ''), broken: broken < 0 ? null : broken + 1 }
}
