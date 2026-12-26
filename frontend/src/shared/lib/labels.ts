import type { Alpha, DemoRole, DraftStepKind, HumaidClass, Origin } from '@/contract'

/** The ten HumAID classes in the order of ClassCounts. */
export const HUMAID_CLASSES = [
  'requests_or_urgent_needs',
  'injured_or_dead_people',
  'missing_or_found_people',
  'caution_and_advice',
  'displaced_people_and_evacuations',
  'infrastructure_and_utility_damage',
  'rescue_volunteering_or_donation_effort',
  'other_relevant_information',
  'sympathy_and_support',
  'not_humanitarian',
] as const satisfies readonly HumaidClass[]

/** The three urgent (P0) classes covered by the combined guarantee. */
export const P0_CLASSES = [
  'requests_or_urgent_needs',
  'injured_or_dead_people',
  'missing_or_found_people',
] as const satisfies readonly HumaidClass[]

export const CLASS_LABEL: Record<HumaidClass, string> = {
  requests_or_urgent_needs: 'Request for help',
  injured_or_dead_people: 'Casualties',
  missing_or_found_people: 'Missing people',
  caution_and_advice: 'Caution and advice',
  displaced_people_and_evacuations: 'Displaced people',
  infrastructure_and_utility_damage: 'Infrastructure damage',
  rescue_volunteering_or_donation_effort: 'Rescue and donations',
  other_relevant_information: 'Other relevant',
  sympathy_and_support: 'Sympathy and support',
  not_humanitarian: 'Not humanitarian',
}

export const isP0Class = (value: HumaidClass): boolean =>
  (P0_CLASSES as readonly HumaidClass[]).includes(value)

/** The three demo roles a message can be assigned to. */
export const ROLE_LABEL: Record<DemoRole, string> = { sar: 'SAR', medical: 'Medical', logistics: 'Logistics' }

/** Who takes a step of a draft: one of the two agents, the check in code, the rules, a person at the desk or the team. */
export const STEP_ACTOR: Record<DraftStepKind, 'Writer' | 'Check' | 'Reviewer' | 'Rules' | 'Person' | 'Team'> = {
  read: 'Writer',
  search: 'Writer',
  draft: 'Writer',
  nothing: 'Writer',
  sent_back: 'Check',
  checked: 'Check',
  objected: 'Reviewer',
  agreed: 'Reviewer',
  rules: 'Rules',
  approved: 'Person',
  dismissed: 'Person',
  taken: 'Team',
  finished: 'Team',
}

/** "2%", "5%", "10%". */
export function formatAlpha(alpha: Alpha | number): string {
  return `${Math.round(alpha * 1000) / 10}%`
}

/** A rate in [0, 1] as a percentage with the given decimals, or an en dash for null. */
export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–'
  return `${(value * 100).toFixed(decimals)}%`
}

/** The text of an origin label. The cards of a recorded run read "recorded run". */
export function originText(origin: Origin, recorded = false): string {
  return recorded ? 'recorded run' : origin
}
