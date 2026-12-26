/* What the queue and the drafts say about a card and a team, in one place. */
import type { Card, DemoRole } from '@/contract'
import { CLASS_LABEL } from '@/shared/lib/labels'
import { inQueue, isLikelyUrgent } from '../data/store'
import { formatClock } from '../format'

export const ROLE_LABEL: Record<DemoRole, string> = { sar: 'SAR', medical: 'Medical', logistics: 'Logistics' }

export const DEMO_ROLES = Object.keys(ROLE_LABEL) as DemoRole[]

export function statusOf(card: Card): { text: string; tone: 'urgent' | 'check' | 'done' | 'audit' } {
  const action = card.action
  if (action?.action === 'acknowledge') return { text: `Acknowledged ${formatClock(action.at)}`, tone: 'done' }
  if (action?.action === 'assign') {
    return { text: `Assigned: ${action.role ? ROLE_LABEL[action.role] : 'role'} ${formatClock(action.at)}`, tone: 'done' }
  }
  if (action?.action === 'wrong_class') {
    return { text: `Wrong class: ${action.class ? CLASS_LABEL[action.class] : 'relabelled'}`, tone: 'done' }
  }
  if (!inQueue(card)) return { text: 'Audit sample', tone: 'audit' }
  return isLikelyUrgent(card) ? { text: 'Urgent', tone: 'urgent' } : { text: 'To check', tone: 'check' }
}
