import type { TFunction } from 'i18next'
import { formatDuration, formatKm, routeTotals } from './format'
import { straightLineKm } from './geo'

type StopLike = { id: string; lng: number; lat: number }
type LegLike = Parameters<typeof routeTotals>[1][number]

/** "4,045 km · 47 h driving", plus "· 2 legs without route" when some legs could not be routed. */
export function distanceSummary(t: TFunction, lang: string | undefined, stops: StopLike[], legs: LegLike[]) {
  if (stops.length < 2) return null
  const totals = routeTotals(stops.map((s) => s.id), legs)
  if (totals.routed === 0) return t('trips.approxKm', { km: Math.round(straightLineKm(stops)) })
  const parts = [formatKm(totals.distance, lang), t('editor.driving', { time: formatDuration(totals.duration) })]
  if (totals.missing > 0) parts.push(t('trips.legsWithoutRoute', { count: totals.missing }))
  return parts.join(' · ')
}
