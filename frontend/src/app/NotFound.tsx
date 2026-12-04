import { Link } from 'react-router'

export function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col items-start justify-center gap-6 px-6 sm:px-10">
      <h1 className="font-display text-5xl font-semibold">Page not found</h1>
      <p className="text-ink-dim">There is nothing at this address.</p>
      <Link to="/" className="underline underline-offset-4">
        Back to home
      </Link>
    </main>
  )
}
