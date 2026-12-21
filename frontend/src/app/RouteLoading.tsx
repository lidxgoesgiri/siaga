/** Shown while the code of a lazy page loads on a direct visit, such as opening /console. */
export function RouteLoading() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl items-center px-6 sm:px-10">
      <p role="status" className="text-ink-dim">
        Loading…
      </p>
    </main>
  )
}
