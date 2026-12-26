import { Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'

/** Copies a text and says so for two seconds. `label` names it in full and begins with what it shows. */
export function CopyButton({ text, label, show = 'Copy' }: { text: string; label: string; show?: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2_000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={label}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }}
      >
        <Copy aria-hidden="true" />
        {show}
      </Button>
      <span role="status">{copied ? 'Copied' : ''}</span>
    </>
  )
}

/** Copies the address that opens a live run on another screen. */
export function CopyRunLink({ runId }: { runId: string }) {
  const url = new URL(`/console?run=${runId}`, window.location.href).href
  return <CopyButton text={url} label="Copy link to this run" show="Copy link" />
}
