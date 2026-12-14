type Point = { lng: number; lat: number }

/** Great-circle distance in km. Straight-line only; road distances come with routing in M3. */
export function haversineKm(a: Point, b: Point) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

export function straightLineKm(points: Point[]) {
  let total = 0
  for (let i = 1; i < points.length; i++) total += haversineKm(points[i - 1], points[i])
  return total
}

export function bounds(points: Point[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null
  let [minLng, minLat, maxLng, maxLat] = [180, 90, -180, -90]
  for (const p of points) {
    minLng = Math.min(minLng, p.lng)
    maxLng = Math.max(maxLng, p.lng)
    minLat = Math.min(minLat, p.lat)
    maxLat = Math.max(maxLat, p.lat)
  }
  return [[minLng, minLat], [maxLng, maxLat]]
}

export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'
export const MAP_STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark'
export const DEFAULT_VIEW = { longitude: -58.38, latitude: -34.6, zoom: 10 }

type LngLat = [number, number]
const toPoint = ([lng, lat]: number[]) => ({ lng, lat })

/** Douglas-Peucker in degrees (fine for picking a few hundred points out of a route). */
export function simplifyLine(coords: number[][], tolerance: number): number[][] {
  if (coords.length <= 2) return coords
  const keep = new Uint8Array(coords.length)
  keep[0] = keep[coords.length - 1] = 1
  const stack: [number, number][] = [[0, coords.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = coords[a]
    const [bx, by] = coords[b]
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    let maxD = 0
    let idx = -1
    for (let i = a + 1; i < b; i++) {
      const [px, py] = coords[i]
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (idx >= 0 && maxD > tolerance) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return coords.filter((_, i) => keep[i])
}

/** Length of a [lng, lat] line in km. */
export const lineKm = (coords: number[][]) => straightLineKm(coords.map(toPoint))

/**
 * Where to put a new point in an ordered list so the trip gets the smallest detour (like "add stop" in
 * Google Maps). Returns the index to insert at; never before the first point (the start).
 */
export function bestInsertIndex(list: Point[], p: Point): number {
  if (list.length <= 1) return list.length
  let best = list.length
  let bestCost = haversineKm(list[list.length - 1], p)
  for (let i = 1; i < list.length; i++) {
    const cost = haversineKm(list[i - 1], p) + haversineKm(p, list[i]) - haversineKm(list[i - 1], list[i])
    if (cost < bestCost) {
      bestCost = cost
      best = i
    }
  }
  return best
}

/** Insert a via point where it lengthens from -> via... -> to the least. */
export function insertVia(from: LngLat, via: LngLat[], to: LngLat, p: LngLat): LngLat[] {
  const list = [from, ...via, to].map(toPoint)
  let best = 1
  let bestCost = Infinity
  for (let i = 1; i < list.length; i++) {
    const cost = haversineKm(list[i - 1], toPoint(p)) + haversineKm(toPoint(p), list[i]) - haversineKm(list[i - 1], list[i])
    if (cost < bestCost) {
      bestCost = cost
      best = i
    }
  }
  const out = [...via]
  out.splice(best - 1, 0, p)
  return out
}
