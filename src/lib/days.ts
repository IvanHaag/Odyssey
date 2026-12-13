import type { DayTripGroup, Itinerary, LegPair } from './itinerary'
import type { DayTrip, Stop } from './types'

type S = Pick<Stop, 'id' | 'position' | 'day_trip_id' | 'nights' | 'name' | 'lng' | 'lat'>
type D = Pick<DayTrip, 'id' | 'base_stop_id' | 'position' | 'stay_day'>

export type PlannedDayTrip = DayTripGroup<S, D> & {
  base: S
  /** Index of this day within the stay at the base (0 = arrival day). */
  stayDay: number
  /** Days of the stay this day trip could move to (1-based day numbers of the trip). */
  window: number[]
}

export type DayPlan = {
  /** 1-based day number. */
  number: number
  /** ISO date when the trip has a start date. */
  date: string | null
  /** Driving from one place to the next overnight stop, or a day spent at a base. */
  kind: 'travel' | 'stay'
  /** travel: where the day starts. */
  from: S | null
  /** travel: where the day ends; stay: the base. */
  to: S
  /** travel: stops passed on the way (no overnight). */
  via: S[]
  dayTrips: PlannedDayTrip[]
  /** Legs driven that day (travel legs, then day-trip loops). */
  pairs: LegPair<S>[]
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * Where each day trip of a stay goes when the user hasn't picked a day: one per day after the arrival day;
 * when there are more day trips than full days, the earlier ones move onto the arrival day.
 */
function autoStayDays(count: number, windowLength: number): number[] {
  const first = Math.max(0, Math.min(1, windowLength - count))
  return Array.from({ length: count }, (_, i) => Math.min(first + i, windowLength - 1))
}

/**
 * The trip as days. A travel day goes from one overnight stop (or the start) to the next one, passing the
 * stops in between; a stop with N nights adds N - 1 days there after the arrival day. Day trips are placed
 * on a day of the stay at their base.
 */
export function buildDays(itinerary: Itinerary<S, D>, startDate: string | null): DayPlan[] {
  const { main, groups, pairs } = itinerary
  const days: DayPlan[] = []
  if (main.length === 0) return days
  const dayTripPairs = (id: string) => pairs.filter((p) => p.dayTripId === id)
  const mainPair = (a: S, b: S) => pairs.find((p) => p.kind === 'main' && p.from.id === a.id && p.to.id === b.id)

  const push = (d: Omit<DayPlan, 'number' | 'date' | 'dayTrips'>) => {
    const number = days.length + 1
    const day: DayPlan = { ...d, number, date: startDate ? addDays(startDate, number - 1) : null, dayTrips: [] }
    days.push(day)
    return day
  }

  /** Place the day trips of the stops in `owners` over the given days of a stay. */
  const place = (owners: S[], stay: DayPlan[]) => {
    const window = stay.map((d) => d.number)
    for (const base of owners) {
      const list = (groups.get(base.id) ?? []).filter((g) => g.stops.length > 0)
      const auto = autoStayDays(list.length, stay.length)
      list.forEach((g, i) => {
        const picked = g.dayTrip.stay_day
        const stayDay = picked != null && picked < stay.length ? picked : auto[i]
        const day = stay[stayDay]
        day.dayTrips.push({ ...g, base, stayDay, window })
        day.pairs.push(...dayTripPairs(g.dayTrip.id))
      })
    }
  }

  // Nights at the start (rare: a trip that begins somewhere you stay first).
  let at = 0
  const start = main[0]
  if (start.nights > 0) {
    const stay = Array.from({ length: start.nights }, () => push({ kind: 'stay', from: null, to: start, via: [], pairs: [] }))
    place([start], stay)
  }

  while (at < main.length - 1) {
    let next = at + 1
    while (next < main.length - 1 && main[next].nights === 0) next++
    const from = main[at]
    const to = main[next]
    const via = main.slice(at + 1, next)
    const legs = main.slice(at, next + 1).flatMap((s, i, arr) => (i === 0 ? [] : [mainPair(arr[i - 1], s)].filter((p): p is LegPair<S> => Boolean(p))))
    const arrival = push({ kind: 'travel', from, to, via, pairs: legs })
    const stay = [arrival, ...Array.from({ length: Math.max(0, to.nights - 1) }, () => push({ kind: 'stay', from: null, to, via: [], pairs: [] }))]
    // Day trips from stops passed on the way happen on the travel day.
    place(via, [arrival])
    place([to], stay)
    at = next
  }
  if (main.length === 1 && start.nights === 0) push({ kind: 'stay', from: null, to: start, via: [], pairs: [] })
  return days
}
