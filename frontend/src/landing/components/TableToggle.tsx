import { useId, useState, type ReactNode } from 'react'

/** The "View as table" switch every chart carries. The table holds the same numbers as the chart. */
export function TableToggle({ chart, table, caption }: { chart: ReactNode; table: ReactNode; caption: string }) {
  const [asTable, setAsTable] = useState(false)
  const id = useId()
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <button
          type="button"
          aria-expanded={asTable}
          aria-controls={id}
          onClick={() => setAsTable((v) => !v)}
          className="inline-flex h-8 items-center rounded-md border border-input px-3 text-xs font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised pointer-coarse:min-h-11"
        >
          {asTable ? 'View as chart' : 'View as table'}
        </button>
      </div>
      <div id={id}>
        {asTable ? (
          <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto rounded-lg border border-border">
            {table}
          </div>
        ) : (
          chart
        )}
      </div>
    </div>
  )
}

export function DataTable({ head, rows, caption }: { head: string[]; rows: ReactNode[][]; caption: string }) {
  return (
    <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-border bg-surface">
          {head.map((h) => (
            <th key={h} scope="col" className="px-3 py-2 font-semibold text-ink-dim">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="border-b border-border/60 last:border-0">
            {row.map((cell, j) => (
              <td key={j} className={j === 0 ? 'px-3 py-2 text-ink' : 'px-3 py-2 font-mono text-ink tabular-nums'}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
