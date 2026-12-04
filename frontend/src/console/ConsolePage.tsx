import { Link } from 'react-router'

export default function ConsolePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col items-start gap-6 px-6 py-10 sm:px-10">
      <h1 className="font-display text-4xl font-semibold">Operations console</h1>
      <Link to="/" className="text-ink-dim underline underline-offset-4 hover:text-ink">
        Back to home
      </Link>
    </main>
  )
}
