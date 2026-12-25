import type { Incident } from '@/contract'
import { plural } from '../format'

/** "Galveston, Texas: 3 reports, 2 urgent to act on": the marker's and the list's accessible name. */
export function incidentLabel(incident: Incident): string {
  const place = incident.place ?? 'Uncertain location'
  const urgent = incident.open_urgent > 0 ? `${incident.open_urgent} urgent to act on` : 'no urgent card open'
  return `${place}: ${plural(incident.count, 'report')}, ${urgent}`
}
