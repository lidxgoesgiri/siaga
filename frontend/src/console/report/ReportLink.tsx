import encodeQR from 'qr'
import { memo } from 'react'
import { CopyButton } from '../controls/CopyButton'

/** The way to a run's report page: its QR code and its address. Whoever has it sends to the run and sees nothing of it. */
export const ReportLink = memo(function ReportLink({ reportKey }: { reportKey: string }) {
  const url = new URL(`/report/${reportKey}`, window.location.href).href
  // Phones look for the symbol by its white margin, four modules wide.
  const code = `data:image/svg+xml,${encodeURIComponent(encodeQR(url, 'svg', { border: 4 }))}`
  return (
    <div className="flex items-start gap-3 text-xs text-ink-dim">
      <img src={code} alt="QR code of the report link" width={148} height={148} className="shrink-0 rounded-sm bg-white" />
      <div className="flex flex-col items-start gap-1">
        <p>Scan it with a phone. Whoever has the link can send a report here, and sees nothing of this run.</p>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-9 items-center text-ink underline underline-offset-4 hover:text-ink-dim pointer-coarse:min-h-11"
        >
          Open the report page
        </a>
        <p className="flex flex-wrap items-center gap-2">
          <CopyButton text={url} label="Copy the report link" />
        </p>
      </div>
    </div>
  )
})
