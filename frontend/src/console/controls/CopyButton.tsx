import { Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'

/** Copies a text and says so for two seconds. */
export function CopyButton({ text, label }: { text: string; label: string }) {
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
        Copy
      </Button>
      <span role="status">{copied ? 'Copied' : ''}</span>
    </>
  )
}
