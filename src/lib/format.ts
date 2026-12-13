export function formatKm(meters: number, locale?: string) {
  const km = meters / 1000
  return `${km.toLocaleString(locale, { maximumFractionDigits: km < 10 ? 1 : 0 })} km`
}

export function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

type LegLike = { from_stop_id: string; to_stop_id: string; distance_m: number | null; duration_s: number | null }

/** Totals over the legs that connect consecutive stops; complete = every pair has a routed leg. */
export function routeTotals(stopIds: string[], legs: LegLike[]) {
  const byPair = new Map(legs.map((l) => [`${l.from_stop_id}>${l.to_stop_id}`, l]))
  let distance = 0
  let duration = 0
  let routed = 0
  for (let i = 1; i < stopIds.length; i++) {
    const leg = byPair.get(`${stopIds[i - 1]}>${stopIds[i]}`)
    if (leg?.distance_m != null) {
      distance += leg.distance_m
      duration += leg.duration_s ?? 0
      routed++
    }
  }
  const pairs = Math.max(0, stopIds.length - 1)
  return { distance, duration, routed, missing: pairs - routed, complete: pairs > 0 && routed === pairs }
}
