/* What the queue and the drafts say about a card, and the roles they offer, in one place. */
import type { ActionApplied, Card, DemoRole } from '@/contract'
import { CLASS_LABEL, ROLE_LABEL } from '@/shared/lib/labels'
import { inQueue, isLikelyUrgent } from '../data/store'
import { formatClock } from '../format'

export const DEMO_ROLES = Object.keys(ROLE_LABEL) as DemoRole[]

/** A card of the queue can go to a team, or to another one, until its class was wrong. */
export const canAssign = (card: Card): boolean => inQueue(card) && card.action?.action !== 'wrong_class'

/** The desk gives a card to a team, and the team says on its page that it takes it and that it is done. */
const TEAM_HAS_IT = { assign: 'Assigned', take: 'Taken', finish: 'Done' }

/** What somebody did with a report: "Assigned: Medical, by Ayu", with the time after the team where it is given. */
export function actionText(action: ActionApplied, time = ''): string {
  const by = action.by ? `, by ${action.by}` : ''
  if (action.action === 'acknowledge') return `Acknowledged${time}${by}`
  if (action.action === 'wrong_class') return `Wrong class: ${action.class ? CLASS_LABEL[action.class] : 'relabelled'}${by}`
  return `${TEAM_HAS_IT[action.action]}: ${action.role ? ROLE_LABEL[action.role] : 'role'}${time}${by}`
}

export function statusOf(card: Card): { text: string; tone: 'urgent' | 'check' | 'done' | 'audit' } {
  if (card.action) return { text: actionText(card.action, ` ${formatClock(card.action.at)}`), tone: 'done' }
  if (!inQueue(card)) return { text: 'Audit sample', tone: 'audit' }
  return isLikelyUrgent(card) ? { text: 'Urgent', tone: 'urgent' } : { text: 'To check', tone: 'check' }
}
