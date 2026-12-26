import encodeQR from 'qr'
import { memo } from 'react'
import { CopyButton } from './CopyButton'

/** The way to a page for people outside the console: its QR code and its address, and what they find there. */
export const PhoneLink = memo(function PhoneLink({ path, name, about }: { path: string; name: string; about: string }) {
  const url = new URL(path, window.location.href).href
  // Phones look for the symbol by its white margin, four modules wide.
  const code = `data:image/svg+xml,${encodeURIComponent(encodeQR(url, 'svg', { border: 4 }))}`
  return (
    <div className="flex items-start gap-3 text-xs text-ink-dim">
      <img src={code} alt={`QR code of the ${name} link`} width={148} height={148} className="shrink-0 rounded-sm bg-white" />
      <div className="flex flex-col items-start gap-1">
        <p>{about}</p>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-9 items-center text-ink underline underline-offset-4 hover:text-ink-dim pointer-coarse:min-h-11"
        >
          Open the {name} page
        </a>
        <p className="flex flex-wrap items-center gap-2">
          <CopyButton text={url} label={`Copy the ${name} link`} />
        </p>
      </div>
    </div>
  )
})
