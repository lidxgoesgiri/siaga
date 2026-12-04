import { Link } from 'react-router'
import { Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { ContainerScroll } from '../vendor/aceternity/container-scroll-animation/container-scroll-animation'

// The screenshot is taken from the same build by scripts/capture-console.mjs. Until it exists,
// the glob is empty and a framed note stands in its place.
const shots = import.meta.glob<string>('../assets/console-preview.{webp,png}', {
  eager: true,
  import: 'default',
  query: '?url',
})
const screenshot: string | undefined = Object.values(shots)[0]

export function ConsolePreview({ consoleHref }: { consoleHref: string }) {
  return (
    <Section id="console-preview" labelledBy="console-preview-title">
      <ContainerScroll
        header={
          <div className="flex flex-col items-start gap-6">
            <SectionHeading
              id="console-preview-title"
              title="The console a dispatcher works in."
              lead="A queue of posts above the line, a summary below it, the α dial and the guarantee status beside them. The replay runs on real posts from a held-out event."
            />
            <Link
              to={consoleHref}
              viewTransition
              className="inline-flex h-12 items-center rounded-md bg-signal px-6 font-semibold text-canvas transition-[opacity,transform] duration-(--dur-micro) ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Open live console
            </Link>
          </div>
        }
      >
        {screenshot ? (
          <img
            src={screenshot}
            alt="The Siaga console: the dispatcher queue above the threshold line, the summary below it, the alpha dial and the guarantee panel."
            width={1440}
            height={900}
            loading="lazy"
            decoding="async"
            className="block h-auto w-full"
          />
        ) : (
          <div className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-ink-dim">
            <p className="text-ink">Console screenshot pending.</p>
            <p className="max-w-md">
              It is captured from this same build by{' '}
              <code className="font-mono text-ink">src/landing/scripts/capture-console.mjs</code> once the console is
              integrated.
            </p>
          </div>
        )}
      </ContainerScroll>
    </Section>
  )
}
