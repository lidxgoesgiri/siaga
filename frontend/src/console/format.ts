/** Seconds since the event's first message as "T+3:05:09" (hours unpadded), for card times. */
export function formatEventTime(t: number): string {
  const total = Math.max(0, Math.floor(t))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `T+${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const clock = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', timeZone: 'UTC' })

/** An RFC 3339 time as "09:00:07 UTC". */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${clock.format(date)} UTC`
}

const day = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
})

/** An RFC 3339 time as "Dec 27, 09:00 UTC". */
export function formatDay(iso: string): string {
  return `${day.format(new Date(iso))} UTC`
}

/** A score or gate value with three decimals. */
export function formatScore(value: number | null | undefined, digits = 3): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–'
  return value.toFixed(digits)
}

const NO_DETAILS: Record<string, string> = {
  failed: 'AI details unavailable (no usable answer)',
  quota: 'AI details unavailable (quota reached)',
  breaker: 'AI details unavailable (AI offline)',
}

/** Why a message has no AI details, from the status of its extraction. */
export function noDetails(status: string): string {
  return NO_DETAILS[status] ?? 'AI details unavailable'
}

/** "1 message", "2 messages". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}
