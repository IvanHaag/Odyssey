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
type PairLike = { from: { id: string }; to: { id: string }; kind: 'main' | 'day' }

/** Totals over the given leg pairs, split into main route and day trips. */
export function routeTotals(pairs: PairLike[], legs: LegLike[]) {
  const byPair = new Map(legs.map((l) => [`${l.from_stop_id}>${l.to_stop_id}`, l]))
  const totals = { main: 0, mainDuration: 0, day: 0, routed: 0, missing: 0 }
  for (const p of pairs) {
    const leg = byPair.get(`${p.from.id}>${p.to.id}`)
    if (leg?.distance_m == null) {
      totals.missing++
      continue
    }
    totals.routed++
    if (p.kind === 'main') {
      totals.main += leg.distance_m
      totals.mainDuration += leg.duration_s ?? 0
    } else {
      totals.day += leg.distance_m
    }
  }
  return totals
}
