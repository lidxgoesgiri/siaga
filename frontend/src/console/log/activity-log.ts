/*
  What happened in a run, in the order of its times: what the agents proposed, what the check in code and
  the guardrail did, and what people decided.
  shortcut: of a report it knows the last action, and of the guardrail the steps since the page opened; list
  the entries of the server's own log (SealedLog.tsx) when a desk needs every change here.
*/
import type { ActionApplied } from '@/contract'
import { decodeEntities } from '@/shared/lib/entities'
import { formatAlpha, STEP_ACTOR } from '@/shared/lib/labels'
import { csvOf } from '../csv'
import type { ConsoleState } from '../data/store'
import { actionText } from '../queue/status'

export interface LogEntry {
  at: string
  who: (typeof STEP_ACTOR)[keyof typeof STEP_ACTOR] | 'Guardrail'
  /** The place of a draft or the words of a report; empty for what concerns the whole run. */
  about: string
  what: string
}

const isTeams = ({ action }: ActionApplied) => action === 'take' || action === 'finish'

/** Oldest first. */
export function activityLog({ cards, audit, drafts, guardrail }: ConsoleState): LogEntry[] {
  // The draft tells what became of these reports, once for all of them.
  const told = new Set(
    drafts.flatMap(({ status, team, reports }) =>
      status === 'approved' ? reports.filter((r) => r.quote !== null).map((r) => `${r.message_id} ${team}`) : [],
    ),
  )
  const entries: LogEntry[] = [
    ...drafts.flatMap(({ place, steps }) =>
      steps.map(({ at, kind, text }) => ({ at, who: STEP_ACTOR[kind], about: place, what: decodeEntities(text) })),
    ),
    ...[...cards, ...audit].flatMap(({ id, text, action }) =>
      action && !told.has(`${id} ${action.role}`)
        ? [{ at: action.at, who: isTeams(action) ? ('Team' as const) : ('Person' as const), about: decodeEntities(text), what: actionText(action) }]
        : [],
    ),
    ...guardrail.map(({ at, score, from, to, running_missed, running_n }) => ({
      at,
      who: 'Guardrail' as const,
      about: '',
      what: `Lowered α from ${formatAlpha(from)} to ${formatAlpha(to)}: ${running_missed} of ${running_n} labelled ${score === 's0' ? 'urgent messages' : 'requests for help'} missed`,
    })),
  ]
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/** Date and time, and the activity, as the activity log of an incident asks for them, with who and about what. */
export const logCsv = (entries: readonly LogEntry[]): string =>
  csvOf([
    ['date and time (UTC)', 'who', 'about', 'activity'],
    ...entries.map(({ at, who, about, what }) => [at.slice(0, 19).replace('T', ' '), who, about, what]),
  ])
