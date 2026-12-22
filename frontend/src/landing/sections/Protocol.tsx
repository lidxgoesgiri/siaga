import type { Calibration, LoeoResults } from '@/contract'
import { Section, Pending } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { eventName, shortDate } from '../data/format'
import { shortCommit, sourceTitle, type Sourced } from '../data/provenance'
import { loadCalibrations, loadLoeo } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { LINKS } from '../links'
import { Timeline, type TimelineEntry } from '../vendor/aceternity/timeline/timeline'

interface ProtocolData {
  loeo: Sourced<LoeoResults> | null
  calibration: Sourced<Calibration> | null
}

async function loadProtocol(): Promise<ProtocolData> {
  const [loeo, [calibration = null]] = await Promise.all([loadLoeo(), loadCalibrations()])
  return { loeo, calibration }
}

function entries({ loeo, calibration }: ProtocolData): TimelineEntry[] {
  if (!loeo) return []
  const l = loeo.data
  const list: TimelineEntry[] = [
    {
      title: 'Pre-registration',
      content: (
        <p>
          The metrics, baselines and pass rule were written down and committed before any result existed.{' '}
          <a
            href={LINKS.preregistration}
            title={`Fixed in commit ${shortCommit(l.preregistration_commit)}`}
            className="text-ink underline underline-offset-2"
          >
            Read the pre-registration protocol
          </a>
          .
        </p>
      ),
    },
    {
      title: 'Lockbox',
      content: (
        <p>
          One event, <span className="text-ink">{eventName(l.lockbox_event)}</span>, was held out of every training and
          tuning step and opened only at the end.
        </p>
      ),
    },
    {
      title: 'Leave one event out',
      content: (
        <p title={sourceTitle(loeo)}>
          Each of the {l.events.length} events was scored by a model trained and calibrated without it. Results written{' '}
          {shortDate(l.generated_at)}.
        </p>
      ),
    },
  ]
  if (calibration) {
    const c = calibration.data
    list.push({
      title: 'Calibration',
      content: (
        <p title={sourceTitle(calibration)}>
          Thresholds for each α were fitted on the calibration split of {c.calibrated_on.length} events (
          {c.n_calibration.toLocaleString('en-US')} posts). Written {shortDate(c.generated_at)}.
        </p>
      ),
    })
  }
  return list
}

export function Protocol() {
  const state = useAsyncData(loadProtocol)
  const data = state.status === 'ready' ? state.value : null

  return (
    <Section id="protocol" labelledBy="protocol-title">
      <SectionHeading
        id="protocol-title"
        title="The test was fixed before the results."
        lead="Every threshold and metric was locked before the held-out events were scored."
      />
      <div className="mt-14">
        {state.status === 'loading' ? null : data?.loeo ? (
          <Timeline data={entries(data)} />
        ) : (
          <Pending file="eval/results/loeo.json" what="The evaluation timeline" />
        )}
      </div>
    </Section>
  )
}
