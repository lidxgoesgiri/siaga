import type { Calibration, LoeoResults } from '@/contract'
import { Section, Pending } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { CommitLink, SourceNote } from '../components/SourceNote'
import { eventName, shortDate } from '../data/format'
import type { Sourced } from '../data/provenance'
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
        <>
          <p>
            The metrics, baselines and pass rule were written down and committed before any result existed.{' '}
            <a href={LINKS.preregistration} className="text-ink underline underline-offset-2">
              Read PREREGISTRATION.md
            </a>
            .
          </p>
          <p className="mt-2 text-xs">
            Fixed in <CommitLink commit={l.preregistration_commit} />
          </p>
        </>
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
        <>
          <p>
            Each of the {l.events.length} events was scored by a model trained and calibrated without it. Results
            written {shortDate(l.generated_at)}.
          </p>
          <SourceNote source={loeo} className="mt-2" />
        </>
      ),
    },
  ]
  if (calibration) {
    const c = calibration.data
    list.push({
      title: 'Calibration',
      content: (
        <>
          <p>
            Thresholds for each α were fitted on the calibration split of {c.calibrated_on.length} events (
            {c.n_calibration.toLocaleString('en-US')} posts). Written {shortDate(c.generated_at)}.
          </p>
          <SourceNote source={calibration} className="mt-2" />
        </>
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
        lead="The protocol was committed before the first result. Dates come from the result files."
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
