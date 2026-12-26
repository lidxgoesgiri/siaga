import { Link } from 'react-router'
// The recorded run while the live server played it; scripts/capture-console.mjs takes a new one.
import screenshot from '../assets/console-preview.webp'
import { Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { ContainerScroll } from '../vendor/aceternity/container-scroll-animation/container-scroll-animation'

export function ConsolePreview({ consoleHref }: { consoleHref: string }) {
  return (
    <Section id="console-preview" labelledBy="console-preview-title">
      <ContainerScroll
        header={
          <div className="flex flex-col items-start gap-6">
            <SectionHeading
              id="console-preview-title"
              title="The console a dispatcher works in."
              lead="The agent's drafts first, under them a queue with the most likely urgent post on top. Beside them the map, the α dial and the guarantee status. The replay runs on real posts from a held-out event."
            />
            <Link
              to={consoleHref}
              viewTransition
              className="inline-flex h-12 items-center rounded-md border border-signal bg-primary px-6 font-semibold text-primary-foreground transition-[opacity,transform] duration-(--dur-micro) ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Open live console
            </Link>
          </div>
        }
      >
        <img
          src={screenshot}
          alt="The Siaga console during a live replay of the Kerala floods: three drafts of the agent wait for a decision above the dispatcher's queue, next to the incident map, the alpha dial and the guarantee panel."
          width={1440}
          height={900}
          loading="lazy"
          decoding="async"
          className="block h-auto w-full"
        />
      </ContainerScroll>
    </Section>
  )
}
