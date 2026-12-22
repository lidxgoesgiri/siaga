/** Formatting for numbers read from result files. Nothing here computes a result. */

/** 0.0239 → "2.4%". Rates below 1% keep two decimals so small FNRs do not read as 0%. */
export function percent(value: number, digits?: number): string {
  const pct = value * 100
  const places = digits ?? (Math.abs(pct) < 1 && pct !== 0 ? 2 : 1)
  return `${pct.toFixed(places)}%`
}

/** An alpha as the dial labels it: 0.05 → "5%". */
export function alphaLabel(alpha: number): string {
  return `${Math.round(alpha * 1000) / 10}%`
}

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/** 11904 → "11,904". */
export function count(value: number): string {
  return integer.format(value)
}

/** Fixed decimals with tabular output: 9.8 → "9.8". */
export function fixed(value: number, digits: number): string {
  return value.toFixed(digits)
}

/** A score or threshold with enough significant digits to be checked against the file. */
export function score(value: number): string {
  if (value === 0) return '0'
  if (Math.abs(value) >= 1) return value.toFixed(2)
  return value.toPrecision(3)
}

/** Readable event name from an id such as "hurricane_harvey_2017" when no name is given. */
export function eventName(id: string): string {
  return id
    .split('_')
    .map((word) => (word === 'us' ? 'US' : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}

const hour = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
})

/** "2017-08-26T04:00:00Z" → "Aug 26, 04:00", in UTC. */
export function hourLabel(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : hour.format(date)
}

/** "2026-12-05T10:00:00Z" → "Dec 5, 2026" in UTC, so the date matches the commit. */
export function shortDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
