import { PhoneLink } from '../controls/PhoneLink'

/** The way to a run's report page. Whoever has it sends to the run and sees nothing of it. */
export function ReportLink({ reportKey }: { reportKey: string }) {
  return (
    <PhoneLink
      path={`/report/${reportKey}`}
      name="report"
      about="Scan it with a phone. Whoever has the link can send a report here, and sees nothing of this run."
    />
  )
}
