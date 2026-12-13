import type { TFunction } from 'i18next'
import { formatDuration, formatKm, routeTotals } from './format'
import { straightLineKm } from './geo'
import { buildItinerary } from './itinerary'
import type { DayTrip, Stop } from './types'

type StopLike = Pick<Stop, 'id' | 'position' | 'day_trip_id' | 'lng' | 'lat'>
type LegLike = Parameters<typeof routeTotals>[1][number]

/** "4,045 km · 46 h driving · +380 km day trips · 2 legs without route" */
export function distanceSummary(
  t: TFunction,
  lang: string | undefined,
  stops: StopLike[],
  dayTrips: Pick<DayTrip, 'id' | 'base_stop_id' | 'position'>[],
  legs: LegLike[],
) {
  const { main, pairs } = buildItinerary(stops, dayTrips)
  if (pairs.length === 0) return null
  const totals = routeTotals(pairs, legs)
  if (totals.routed === 0) return main.length > 1 ? t('trips.approxKm', { km: Math.round(straightLineKm(main)) }) : null
  const parts = [formatKm(totals.main, lang), t('editor.driving', { time: formatDuration(totals.mainDuration) })]
  if (totals.day > 0) parts.push(t('trips.dayTripKm', { km: formatKm(totals.day, lang) }))
  if (totals.missing > 0) parts.push(t('trips.legsWithoutRoute', { count: totals.missing }))
  return parts.join(' · ')
}
