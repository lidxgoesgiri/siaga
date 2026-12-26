/* What the queue and the drafts say about a card, and the roles they offer, in one place. */
import type { ActionKind, Card, DemoRole } from '@/contract'
import { CLASS_LABEL, ROLE_LABEL } from '@/shared/lib/labels'
import { inQueue, isLikelyUrgent } from '../data/store'
import { formatClock } from '../format'

export const DEMO_ROLES = Object.keys(ROLE_LABEL) as DemoRole[]

/** A card of the queue can go to a team, or to another one, until its class was wrong. */
export const canAssign = (card: Card): boolean => inQueue(card) && card.action?.action !== 'wrong_class'

/** The desk gives a card to a team, and the team says on its page that it takes it and that it is done. */
const TEAM_HAS_IT: Partial<Record<ActionKind, string>> = { assign: 'Assigned', take: 'Taken', finish: 'Done' }

export function statusOf(card: Card): { text: string; tone: 'urgent' | 'check' | 'done' | 'audit' } {
  const action = card.action
  const by = action?.by ? `, by ${action.by}` : ''
  if (action?.action === 'acknowledge') return { text: `Acknowledged ${formatClock(action.at)}${by}`, tone: 'done' }
  if (action && TEAM_HAS_IT[action.action]) {
    const team = action.role ? ROLE_LABEL[action.role] : 'role'
    return { text: `${TEAM_HAS_IT[action.action]}: ${team} ${formatClock(action.at)}${by}`, tone: 'done' }
  }
  if (action?.action === 'wrong_class') {
    return { text: `Wrong class: ${action.class ? CLASS_LABEL[action.class] : 'relabelled'}${by}`, tone: 'done' }
  }
  if (!inQueue(card)) return { text: 'Audit sample', tone: 'audit' }
  return isLikelyUrgent(card) ? { text: 'Urgent', tone: 'urgent' } : { text: 'To check', tone: 'check' }
}
