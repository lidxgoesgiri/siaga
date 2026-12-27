import { formatAlpha } from '@/shared/lib/labels'
import type { RunInfo, TourStop, TourStops } from '../data/source'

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
export function tourSteps({ eventName, speed, alphaOptions }: RunInfo, { first, returned, reviewed }: TourStops): TourStep[] {
  const alpha = alphaOptions.find((option) => option.selectable)?.alpha ?? 0.05
  return [
    {
      place: 'queue',
      title: 'Posts arrive, the urgent ones rise',
      text: `Real posts from the ${eventName}, in the order they came, ${speed} times as fast. A model that never saw this disaster scores each one. Requests for help lead the queue, the most urgent first.`,
    },
    {
      place: 'dial',
      title: 'You set how many may be missed',
      text: `The limit is ${formatAlpha(alpha)} here: at most that share of the urgent posts may land below the line, with 95% confidence. What is below the line is summed up and can be searched. In a live run you turn this dial.`,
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
        reviewed ? 'A second agent reviews what code cannot see.' : 'On the live server a second agent reviews what code cannot see.',
      ].join(' '),
      draft: returned ?? first,
      steps: true,
      end: 'end',
    },
    {
      place: 'draft',
      title: 'A person decides',
      text: 'Nothing is assigned until somebody approves. Try it: approve, send another team or dismiss. In a live run the team then gets the job on its phone. Each answer also rates the agents: once it is proven that more than one in four of their drafts needs a correction, rules take over.',
      draft: returned ?? first,
      end: 'end',
    },
  ]
}
