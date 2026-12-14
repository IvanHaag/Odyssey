import type { DayPlan } from './days'
import { pairKey, type LegPair } from './itinerary'
import type { Leg, Place, Stop } from './types'

/** Categories for the trip's own places of interest (M5), with the icon drawn on the map. */
export const PLACE_CATEGORIES = ['sights', 'nature', 'beach', 'food', 'cafe', 'fuel', 'lodging', 'camping', 'groceries', 'other'] as const
export type PlaceCategory = (typeof PLACE_CATEGORIES)[number]

export const PLACE_ICONS: Record<PlaceCategory, string> = {
  sights: '📸',
  nature: '🌲',
  beach: '🏖️',
  food: '🍴',
  cafe: '☕',
  fuel: '⛽',
  lodging: '🛏️',
  camping: '⛺',
  groceries: '🛒',
  other: '📍',
}

export const placeCategory = (c: string | null): PlaceCategory =>
  (PLACE_CATEGORIES as readonly string[]).includes(c ?? '') ? (c as PlaceCategory) : 'other'

/** Best category for an OSM kind (a search result or a base-map icon). */
const KIND_CATEGORY: Record<string, PlaceCategory> = {
  attraction: 'sights', museum: 'sights', viewpoint: 'sights', monument: 'sights', memorial: 'sights', castle: 'sights',
  ruins: 'sights', zoo: 'sights', theme_park: 'sights', visitor_centre: 'sights', winery: 'sights',
  peak: 'nature', park: 'nature', waterfall: 'nature', picnic_site: 'nature', nature_reserve: 'nature',
  beach: 'beach', swimming_area: 'beach',
  restaurant: 'food', fast_food: 'food', bar: 'food', pub: 'food', bakery: 'food',
  cafe: 'cafe', ice_cream: 'cafe',
  fuel: 'fuel',
  hotel: 'lodging', motel: 'lodging', hostel: 'lodging', guest_house: 'lodging', apartment: 'lodging', chalet: 'lodging',
  camp_site: 'camping', caravan_site: 'camping', campsite: 'camping',
  supermarket: 'groceries', convenience: 'groceries',
}
export const categoryForKind = (kind?: string | null): PlaceCategory => (kind && KIND_CATEGORY[kind]) || 'other'

/** Within this distance of a stop, a place belongs to the stop rather than to a road. */
const NEAR_STOP_KM = 2

type Pt = { lng: number; lat: number }
type S = Pick<Stop, 'id' | 'lng' | 'lat'>

/** What a place is attached to: a stop, or the road between two stops. */
export type Attachment = { kind: 'stop'; stopId: string } | { kind: 'road'; fromId: string; toId: string; legId?: string }

/** Distance in km from p to the line, on a flat projection around p (fine at trip scale). */
function distanceToLineKm(p: Pt, coords: number[][]): number {
  const kx = 111.32 * Math.cos((p.lat * Math.PI) / 180)
  const ky = 110.57
  let best = Infinity
  for (let i = 1; i < coords.length; i++) {
    const ax = (coords[i - 1][0] - p.lng) * kx
    const ay = (coords[i - 1][1] - p.lat) * ky
    const bx = (coords[i][0] - p.lng) * kx
    const by = (coords[i][1] - p.lat) * ky
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

const pointKm = (a: Pt, b: Pt) => distanceToLineKm(a, [[b.lng, b.lat], [b.lng, b.lat]])

/** The stop or road nearest to a point: stops win when the place is close to one. */
export function nearestAttachment(p: Pt, stops: S[], pairs: LegPair<S>[], legs: Leg[]): Attachment | null {
  let stop: { id: string; km: number } | null = null
  for (const s of stops) {
    const km = pointKm(p, s)
    if (!stop || km < stop.km) stop = { id: s.id, km }
  }
  const legByPair = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))
  let road: { pair: LegPair<S>; km: number; legId?: string } | null = null
  for (const pair of pairs) {
    const leg = legByPair.get(pairKey(pair.from.id, pair.to.id))
    const km = distanceToLineKm(p, leg?.path?.coordinates ?? [[pair.from.lng, pair.from.lat], [pair.to.lng, pair.to.lat]])
    if (!road || km < road.km) road = { pair, km, legId: leg?.id }
  }
  if (stop && (!road || stop.km <= NEAR_STOP_KM || stop.km <= road.km)) return { kind: 'stop', stopId: stop.id }
  if (road) return { kind: 'road', fromId: road.pair.from.id, toId: road.pair.to.id, legId: road.legId }
  return null
}

/** The place's own attachment when it still exists, otherwise the nearest stop or road. */
export function effectiveAttachment(place: Place, stops: S[], pairs: LegPair<S>[], legs: Leg[]): { at: Attachment | null; auto: boolean } {
  if (place.stop_id && stops.some((s) => s.id === place.stop_id)) return { at: { kind: 'stop', stopId: place.stop_id }, auto: false }
  const leg = place.leg_id ? legs.find((l) => l.id === place.leg_id) : undefined
  if (leg && pairs.some((p) => p.from.id === leg.from_stop_id && p.to.id === leg.to_stop_id))
    return { at: { kind: 'road', fromId: leg.from_stop_id, toId: leg.to_stop_id, legId: leg.id }, auto: false }
  return { at: nearestAttachment(place, stops, pairs, legs), auto: true }
}

/** 1-based trip day of a visit date, when the trip has a start date. */
export function dayOfDate(startDate: string | null, visitedAt: string | null): number | null {
  if (!startDate || !visitedAt) return null
  const diff = Math.round((Date.parse(visitedAt.slice(0, 10)) - Date.parse(startDate)) / 86_400_000)
  return Number.isFinite(diff) ? diff + 1 : null
}

/** Visit date stored for a trip day (noon UTC, so it reads as the same date everywhere). */
export function dateOfDay(startDate: string, day: number): string {
  const d = new Date(`${startDate}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + day - 1)
  return d.toISOString()
}

/**
 * The day each place falls on: its visit date when set, otherwise the day its stop is reached or its
 * road is driven. A stop where several days are spent counts as its arrival day.
 */
export function placeDays(days: DayPlan[], places: { id: string; at: Attachment | null; visited_at: string | null }[], startDate: string | null) {
  const stopDay = new Map<string, number>()
  const roadDay = new Map<string, number>()
  for (const d of days) {
    for (const s of [...d.via, d.to, ...d.dayTrips.flatMap((g) => g.stops)]) if (!stopDay.has(s.id)) stopDay.set(s.id, d.number)
    for (const p of d.pairs) if (!roadDay.has(pairKey(p.from.id, p.to.id))) roadDay.set(pairKey(p.from.id, p.to.id), d.number)
  }
  // The start of the trip is only ever a "from".
  for (const d of days) if (d.from && !stopDay.has(d.from.id)) stopDay.set(d.from.id, d.number)

  const byDay = new Map<number, string[]>()
  for (const place of places) {
    const picked = dayOfDate(startDate, place.visited_at)
    const n =
      picked != null && picked >= 1 && picked <= days.length
        ? picked
        : place.at?.kind === 'stop'
          ? stopDay.get(place.at.stopId)
          : place.at
            ? roadDay.get(pairKey(place.at.fromId, place.at.toId))
            : undefined
    if (n == null) continue
    byDay.set(n, [...(byDay.get(n) ?? []), place.id])
  }
  return byDay
}
