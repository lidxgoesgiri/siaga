import { useState } from 'react'
import type { DemoRole, TeamKeys } from '@/contract'
import { ROLE_LABEL } from '@/shared/lib/labels'
import { Button } from '@/shared/ui/button'
import { PhoneLink } from '../controls/PhoneLink'
import { DEMO_ROLES } from '../queue/status'

/** The way to the page of each team, one at a time. */
export function TeamLinks({ teamKeys }: { teamKeys: TeamKeys }) {
  const [team, setTeam] = useState<DemoRole>('sar')
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Team" className="flex flex-wrap gap-2">
        {DEMO_ROLES.map((role) => (
          <Button
            key={role}
            size="sm"
            aria-pressed={role === team}
            onClick={() => setTeam(role)}
            className="aria-pressed:border-ink aria-pressed:bg-surface-raised"
          >
            {ROLE_LABEL[role]}
          </Button>
        ))}
      </div>
      <PhoneLink
        path={`/team/${teamKeys[team]}`}
        name={ROLE_LABEL[team]}
        about="Scan it with the team's phone. Whoever has the link sees what you assign to this team and nothing else of this run, and answers for the team: it takes a job, or is done with it."
      />
    </div>
  )
}
