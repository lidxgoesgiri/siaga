import type { Incident } from '@/contract'
import { plural } from '../format'

/** "Galveston, Texas: 3 reports, 2 unactioned urgent": the marker's and the list's accessible name. */
export function incidentLabel(incident: Incident): string {
  const place = incident.place ?? 'Uncertain location'
  const urgent = incident.open_urgent > 0 ? `${incident.open_urgent} unactioned urgent` : 'all urgent cards actioned'
  return `${place}: ${plural(incident.count, 'report')}, ${urgent}`
}
