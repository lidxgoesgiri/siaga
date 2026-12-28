import { Download, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { useActionError } from '../controls/use-action-error'
import { saveFile } from '../csv'
import { plural } from '../format'
import { checkSealed, type CheckedLog } from './sealed-log'

/** The server's own log of the run, checked here: nobody has to take the server's word for it. */
export function SealedLog({ runId, recorded, load }: { runId: string; recorded?: boolean; load: () => Promise<string> }) {
  const { error, run } = useActionError()
  const [checked, setChecked] = useState<(CheckedLog & { log: string }) | null>(null)
  const check = async () => {
    setChecked(null)
    const log = await load()
    setChecked({ log, ...(await checkSealed(log)) })
  }
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2">
      <p className="text-ink-dim">
        The server keeps a log of its own, where every entry holds the hash of the one before it. A change breaks the chain,
        or shows against a copy you kept.{recorded && ' This is the one of the recorded run: what you decide here is not in it.'}
      </p>
      <Button size="sm" className="self-start" onClick={() => void run(check)}>
        <ShieldCheck aria-hidden="true" />
        Check the sealed log
      </Button>
      <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
        {error && <p>{error}</p>}
        {checked && (
          <>
            {checked.broken === null ? (
              <p>
                <span className="font-semibold text-verify">
                  {plural(checked.entries, 'sealed entry', 'sealed entries')}, unbroken.
                </span>{' '}
                Last hash: <span className="font-mono">{checked.last.slice(0, 12)}</span>
              </p>
            ) : (
              <p className="font-semibold">Entry {checked.broken} does not fit. This log was changed after it was written.</p>
            )}
            <Button size="sm" className="self-start" onClick={() => saveFile(`siaga-sealed-log-${runId}.txt`, checked.log, 'text/plain')}>
              <Download aria-hidden="true" />
              Download the sealed log
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
