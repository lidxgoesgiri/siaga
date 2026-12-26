/*
  A visitor's own messages: reading them from a paste or a file, and writing what the run decided
  about them as a table.
*/
import type { Card, Incident } from '@/contract'
import { decodeEntities } from '@/shared/lib/entities'
import { CLASS_LABEL } from '@/shared/lib/labels'
import { compareCards } from '../data/store'
import { formatScore, plural } from '../format'
import { statusOf } from '../queue/status'

/** Most messages of a visitor's own in one run (maxItems of RunImport). */
export const MAX_MESSAGES = 300

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** One message a line. */
export const splitMessages = (text: string): string[] => text.split('\n').map(oneLine).filter((line) => line !== '')

/** "2 of 300 messages", or that the list is longer than what the run still takes. */
export const countText = (found: number, room: number): string =>
  found > room ? `${plural(found, 'message')}: only the first ${room} are sorted` : `${found} of ${plural(room, 'message')}`

/** Header names of a column that holds the messages, and of one that marks the urgent ones. */
const MESSAGE_COLUMN = /^(text|texts|message|messages|tweet|tweet_text|content|body|description|report|pesan|teks)$/i
const URGENT_COLUMN = /^(urgent|is_urgent|mendesak)$/i
const YES = /^(yes|y|true|1|x|urgent|ya)$/i

function parseTable(text: string, separator: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    if (row.some((value) => value.trim() !== '')) rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (c === '"' && cell === '') quoted = true
    else if (c === separator) {
      row.push(cell)
      cell = ''
    } else if (c === '\n') endRow()
    else cell += c
  }
  endRow()
  return rows
}

/** The messages of a list, and the texts of those that were marked as urgent before Siaga saw them. */
export interface MarkedList {
  messages: string[]
  urgent: ReadonlySet<string>
}

/** The messages of a CSV file, from the column its header names or else the one with the most text; of any other text, its lines. */
export function messagesOfFile(name: string, content: string): MarkedList {
  const text = content.replace(/^\uFEFF/, '')
  const unmarked = () => ({ messages: splitMessages(text), urgent: new Set<string>() })
  if (/\.txt$/i.test(name)) return unmarked()
  const uses = (separator: string) => (text.split('\n', 1)[0] ?? '').split(separator).length
  const separator = [',', ';', '\t'].reduce((best, next) => (uses(next) > uses(best) ? next : best))
  const rows = parseTable(text, separator)
  const header = rows[0] ?? []
  // Rows of different lengths are no table but lines with commas of their own.
  if (rows.some((row) => row.length !== header.length)) return unmarked()
  const named = header.findIndex((cell) => MESSAGE_COLUMN.test(cell.trim()))
  const marks = header.findIndex((cell) => URGENT_COLUMN.test(cell.trim()))
  const letters = (column: number) => rows.reduce((sum, row) => sum + (row[column]?.length ?? 0), 0)
  const column = named >= 0 ? named : header.reduce((best, _, i) => (letters(i) > letters(best) ? i : best), 0)
  const list = rows
    .slice(named >= 0 || marks >= 0 ? 1 : 0)
    .map((row) => ({ message: oneLine(row[column] ?? ''), marked: YES.test(row[marks]?.trim() ?? '') }))
    .filter(({ message }) => message !== '')
  return {
    messages: list.map(({ message }) => message),
    urgent: new Set(list.filter(({ marked }) => marked).map(({ message }) => message)),
  }
}

const regionName = new Intl.DisplayNames(['en'], { type: 'region' })

/** The countries whose towns the gazetteer knows, for looking up places. */
export const COUNTRIES = (
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC ' +
  'CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA ' +
  'GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE ' +
  'KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS ' +
  'MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO ' +
  'RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TL TM TN TO TR TT TV ' +
  'TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
)
  .split(' ')
  .map((code) => ({ code, name: regionName.of(code) ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))

function cell(value: string): string {
  // A spreadsheet would run a text that starts with one of these as a formula.
  const safe = /^[=+\-@\t]/.test(value) ? `'${value}` : value
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** What the run decided, as a CSV file a spreadsheet opens: the queue in its order, then what stayed below the line. */
export function resultsCsv(queue: readonly Card[], below: readonly Card[], incidents: readonly Incident[]): string {
  const places = new Map(incidents.map((incident) => [incident.id, incident.place ?? '']))
  const row = (card: Card, order: string, status: string) => [
    order,
    status,
    formatScore(card.s0),
    CLASS_LABEL[card.action?.class ?? card.class],
    card.distress_word ?? '',
    (card.incident_id && places.get(card.incident_id)) ?? '',
    decodeEntities(card.text),
  ]
  const rows = [
    ['order', 'status', 'score', 'type', 'word of distress', 'place', 'message'],
    ...queue.map((card, i) => row(card, String(i + 1), statusOf(card).text)),
    ...[...below].sort(compareCards).map((card) => row(card, '', 'Below the line')),
  ]
  // The mark at the start tells a spreadsheet that the file is UTF-8.
  return `\uFEFF${rows.map((cells) => `${cells.map(cell).join(',')}\r\n`).join('')}`
}
