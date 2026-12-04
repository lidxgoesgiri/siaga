import type { Calibration, LoeoResults } from '@/contract'
import { Section, Pending } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { eventName, shortDate } from '../data/format'
import { shortCommit, type Sourced } from '../data/provenance'
import { loadCalibration, loadLoeo } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { commitUrl, LINKS } from '../links'
import { Timeline, type TimelineEntry } from '../vendor/aceternity/timeline/timeline'

interface ProtocolData {
  loeo: Sourced<LoeoResults> | null
  calibration: Sourced<Calibration> | null
}

async function loadProtocol(): Promise<ProtocolData> {
  const [loeo, calibration] = await Promise.all([loadLoeo(), loadCalibration()])
  return { loeo, calibration }
}

function CommitLink({ commit }: { commit: string }) {
  return (
    <a
      href={commitUrl(commit)}
      className="font-mono text-verify underline decoration-verify/40 underline-offset-2 hover:decoration-verify"
    >
      {shortCommit(commit)}
    </a>
  )
}

function entries({ loeo, calibration }: ProtocolData): TimelineEntry[] {
  if (!loeo) return []
  const l = loeo.data
  const list: TimelineEntry[] = [
    {
      title: 'Pre-registration',
      content: (
        <p>
          The metrics, baselines and pass rule were written down and committed before any result existed, at commit{' '}
          <CommitLink commit={l.preregistration_commit} />.{' '}
          <a href={LINKS.preregistration} className="text-ink underline underline-offset-2">
            Read PREREGISTRATION.md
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
        <p>
          Each of the {l.events.length} events was scored by a model trained and calibrated without it. Results
          written {shortDate(l.generated_at)}, commit <CommitLink commit={l.commit} />.
        </p>
      ),
    },
  ]
  if (calibration) {
    const c = calibration.data
    list.push({
      title: 'Calibration',
      content: (
        <p>
          Thresholds for each α were fitted on the calibration split of {c.calibrated_on.length} events (
          {c.n_calibration.toLocaleString('en-US')} posts). Written {shortDate(c.generated_at)}, commit{' '}
          <CommitLink commit={c.commit} />.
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
        lead="Every step below is a commit you can open. Dates come from the files themselves."
      />
      <div className="mt-14">
        {state.status === 'loading' ? null : data?.loeo ? (
          <div className="flex flex-col gap-8">
            <Timeline data={entries(data)} />
            <div className="flex flex-col gap-1">
              <SourceNote source={data.loeo} />
              {data.calibration ? <SourceNote source={data.calibration} /> : null}
            </div>
          </div>
        ) : (
          <Pending file="eval/results/loeo.json" what="The evaluation timeline" />
        )}
      </div>
    </Section>
  )
}
