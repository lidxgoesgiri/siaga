import { Link } from 'react-router'

export function LandingPage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 sm:px-10">
      <header className="py-6">
        <p className="font-display text-2xl font-semibold">Siaga</p>
      </header>
      <main className="flex flex-1 flex-col items-start justify-center gap-10 py-16">
        <h1 className="max-w-4xl font-display text-6xl font-semibold text-balance sm:text-8xl">
          The calls for help, found in the flood.
        </h1>
        <Link
          to="/console"
          className="inline-flex h-12 items-center rounded-md bg-primary px-6 font-semibold text-primary-foreground transition-opacity duration-(--dur-micro) ease-out hover:opacity-90"
        >
          Open live console
        </Link>
      </main>
      <footer className="border-t py-6 text-sm text-ink-dim">
        Research demo, not an emergency service.
      </footer>
    </div>
  )
}
