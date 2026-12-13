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
export const DEFAULT_VIEW = { longitude: -58.38, latitude: -34.6, zoom: 10 }
