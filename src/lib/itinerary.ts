import type { DayTrip, Stop } from './types'

type StopLike = Pick<Stop, 'id' | 'position' | 'day_trip_id'>
type DayTripLike = Pick<DayTrip, 'id' | 'base_stop_id' | 'position'>

export type LegPair<S> = { from: S; to: S; kind: 'main' | 'day'; dayTripId?: string }
export type DayTripGroup<S, D> = { dayTrip: D; stops: S[] }

export type Itinerary<S, D> = {
  /** Main-route stops in order. */
  main: S[]
  /** Day trips per base stop id, in order, each with its stops in order. */
  groups: Map<string, DayTripGroup<S, D>[]>
  /** Display label per stop id: "2" on the main route, "2a", "2b"… for day-trip stops from base 2. */
  labels: Map<string, string>
  /** Pairs to route: the main route, plus base -> A -> B -> base for each day trip. */
  pairs: LegPair<S>[]
}

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position
const letter = (i: number) => (i < 26 ? String.fromCharCode(97 + i) : `${String.fromCharCode(97 + Math.floor(i / 26) - 1)}${String.fromCharCode(97 + (i % 26))}`)

export function buildItinerary<S extends StopLike, D extends DayTripLike>(stops: S[], dayTrips: D[]): Itinerary<S, D> {
  const main = stops.filter((s) => !s.day_trip_id).sort(byPosition)
  const mainIds = new Set(main.map((s) => s.id))
  const stopsByDayTrip = new Map<string, S[]>()
  for (const s of stops) {
    if (!s.day_trip_id) continue
    const list = stopsByDayTrip.get(s.day_trip_id) ?? []
    list.push(s)
    stopsByDayTrip.set(s.day_trip_id, list)
  }

  const groups = new Map<string, DayTripGroup<S, D>[]>()
  for (const d of [...dayTrips].sort(byPosition)) {
    if (!mainIds.has(d.base_stop_id)) continue
    const list = groups.get(d.base_stop_id) ?? []
    list.push({ dayTrip: d, stops: (stopsByDayTrip.get(d.id) ?? []).sort(byPosition) })
    groups.set(d.base_stop_id, list)
  }

  const labels = new Map<string, string>()
  const pairs: LegPair<S>[] = []
  main.forEach((s, i) => {
    labels.set(s.id, String(i + 1))
    if (i > 0) pairs.push({ from: main[i - 1], to: s, kind: 'main' })
    let n = 0
    for (const g of groups.get(s.id) ?? []) {
      if (g.stops.length === 0) continue
      for (const child of g.stops) labels.set(child.id, `${i + 1}${letter(n++)}`)
      const loop = [s, ...g.stops, s]
      for (let k = 1; k < loop.length; k++) pairs.push({ from: loop[k - 1], to: loop[k], kind: 'day', dayTripId: g.dayTrip.id })
    }
  })
  return { main, groups, labels, pairs }
}

export const pairKey = (from: string, to: string) => `${from}>${to}`
