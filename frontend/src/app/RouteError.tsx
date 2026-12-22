import { Link } from 'react-router'

/** Shown when a page throws or its code fails to load, for example after a new deploy. */
export function RouteError() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col items-start justify-center gap-6 px-6 sm:px-10">
      <h1 className="font-display text-5xl font-semibold">This page could not load</h1>
      <p className="text-ink-dim">Check your connection and reload the page.</p>
      <div className="flex items-center gap-6">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-11 items-center rounded-md border border-signal bg-primary px-5 font-semibold text-primary-foreground"
        >
          Reload
        </button>
        <Link to="/" className="underline underline-offset-4">
          Back to home
        </Link>
      </div>
    </main>
  )
}
