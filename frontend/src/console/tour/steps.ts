import { per_event as readOrders } from '@eval/results/queue_order.json'
import { formatAlpha, formatPercent } from '@/shared/lib/labels'
import type { RunInfo, TourStop, TourStops } from '../data/source'
import { plural } from '../format'

export interface TourStep {
  /** What the step is about; the view marks the element with this data-tour-place. */
  place: 'queue' | 'dial' | 'draft'
  title: string
  text: string
  /** The draft it shows, and the moment of the recording that brings it. */
  draft?: TourStop
  /** The steps of that draft are open. */
  steps?: boolean
  /** Which end of a place taller than the screen has to be seen: a draft ends with its steps and its buttons. */
  end?: 'start' | 'end'
}

/** The five steps from a post to an assignment, in the words that the recording allows. */
export function tourSteps(
  { eventId, eventName, speed, alphaOptions }: RunInfo,
  { first, returned, reviewed, objected }: TourStops,
): TourStep[] {
  const alpha = alphaOptions.find((option) => option.selectable)?.alpha ?? 0.05
  const order = readOrders.find((e) => e.event === eventId)
  return [
    {
      place: 'queue',
      title: 'Posts arrive, the urgent ones rise',
      text: `Real posts from the ${eventName}, in the order they came, ${speed} times as fast. A model that never saw this disaster scores each one. Requests for help lead the queue, the most urgent first.`,
    },
    {
      place: 'dial',
      title: 'You set how many may be missed',
      text: [
        `The limit is ${formatAlpha(alpha)} here: at most that share of the urgent posts may land below the line, with 95% confidence. What lands there is summed up and can be searched.`,
        typeof order?.read_for_90 === 'number'
          ? `Most posts stay above, so the order saves the reading: from the top, ${formatPercent(order.read_for_90, 0)} of all posts hold 90% of the urgent ones. As they came, it takes ${formatPercent(order.arrival_for_90, 0)}.`
          : 'In a live run you turn this dial.',
      ].join(' '),
    },
    {
      place: 'draft',
      title: 'An agent writes the assignment',
      text: 'Two likely urgent posts from one place open a case. The agent reads what came in from there, searches for more and drafts one job for one team, with the words it relies on. Its steps are listed below them.',
      draft: first,
      steps: true,
      end: 'start',
    },
    {
      place: 'draft',
      title: 'Code checks the draft',
      text: [
        'Code looks up each quote, number, name and place in the reports that a draft cites.',
        returned
          ? `This one came back first: “${returned.reason}” The agent wrote it again.`
          : 'One that fails goes back to the agent with the reason.',
        `${reviewed ? 'A' : 'On the live server a'} second agent looks for what code cannot see, such as two jobs for one team.`,
        objected > 0 && `In this run it sent ${plural(objected, 'draft')} back.`,
      ]
        .filter(Boolean)
        .join(' '),
      draft: returned ?? first,
      steps: true,
      end: 'end',
    },
    {
      place: 'draft',
      title: 'A person decides',
      text: 'Nothing is assigned until somebody approves. Try it: approve, send another team or dismiss. In a live run the team then gets the job on its phone, and too many corrections take the agents off duty. The activity log keeps who wrote, checked and decided what.',
      draft: returned ?? first,
      end: 'end',
    },
  ]
}
