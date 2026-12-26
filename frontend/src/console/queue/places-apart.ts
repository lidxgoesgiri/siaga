/** Words with a capital in a row, such as "Kottamam Bridge". */
const NAMES = /\p{Lu}[\p{L}\p{N}]*(?:\s+\p{Lu}[\p{L}\p{N}]*)*/gu

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * One name for each place of a draft whose cited reports have none in common, or nothing when some
 * name joins them. A report that names none of the draft's places does not count.
 *
 * shortcut: a name counts as soon as one of its words is in the quote, so two reports that both say
 * "Road" seem joined and the hint stays away; compare points on the map once a card carries its own.
 */
export function placesApart(summary: string, quotes: string[]): string[] {
  const texts = quotes.map(plain)
  let groups: { name: string; reports: number[] }[] = []
  // The first word of a summary has a capital anyway.
  for (const name of summary.replace(/^\s*\S+/, '').match(NAMES) ?? []) {
    const words = plain(name).split(/\s+/).filter((word) => word.length > 2)
    const reports = texts.flatMap((text, i) => (words.some((word) => text.includes(word)) ? [i] : []))
    if (reports.length === 0) continue
    const joined = groups.filter((group) => group.reports.some((i) => reports.includes(i)))
    const all = { name: joined[0]?.name ?? name, reports: [...reports, ...joined.flatMap((group) => group.reports)] }
    groups = [...groups.filter((group) => !joined.includes(group)), all]
  }
  return groups.length > 1 ? groups.map((group) => group.name) : []
}
