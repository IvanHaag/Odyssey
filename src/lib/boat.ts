import { haversineKm, lineKm } from './geo'
import { fetchRoute, NoRoute, type RouteResult } from './route'
import { localRoute } from './transport'

type LngLat = [number, number]

const BOAT_KMH = 30
/** Closer than this to the water, the way to the boat is a straight line, not a drive. */
const WALK_KM = 1

/** By car between a place and the water's edge (straight when it is close, or when there's no road). */
async function drive(from: LngLat, to: LngLat): Promise<{ coordinates: number[][]; km: number; s: number }> {
  const km = haversineKm({ lng: from[0], lat: from[1] }, { lng: to[0], lat: to[1] })
  if (km < WALK_KM) return { coordinates: [from, to], km, s: 0 }
  try {
    const r = await fetchRoute(from, to, 'fastest', [], 'car')
    // The road ends at the bank: join it to the boat with a straight piece.
    return { coordinates: [from, ...r.path.coordinates, to], km: r.distance_m / 1000, s: r.duration_s }
  } catch (err) {
    if (!(err instanceof NoRoute)) throw err
    return { coordinates: [from, to], km, s: (km / 40) * 3600 }
  }
}

/**
 * A boat leg: by car to the nearest bank of the water that joins the two places (a river, a lake, the sea),
 * along the water, and by car from where it lands. Without such water, the ferry line of the car route
 * (from the server), or failing that an S curve.
 */
export async function boatRoute(a: LngLat, b: LngLat): Promise<RouteResult> {
  // Loaded only when a boat leg is computed: it brings the vector-tile decoder.
  const { waterRoute } = await import('./water')
  const water = await waterRoute(a, b).catch(() => null)
  if (water) {
    const [toBoat, fromBoat] = await Promise.all([drive(a, water.start), drive(water.end, b)])
    const waterKm = lineKm(water.coordinates)
    return {
      path: { type: 'LineString', coordinates: [...toBoat.coordinates, ...water.coordinates, ...fromBoat.coordinates] },
      distance_m: Math.round((toBoat.km + waterKm + fromBoat.km) * 1000),
      duration_s: Math.round(toBoat.s + fromBoat.s + (waterKm / BOAT_KMH) * 3600),
      provider: 'water',
    }
  }
  try {
    return await fetchRoute(a, b, 'fastest', [], 'boat')
  } catch (err) {
    if (err instanceof NoRoute) return localRoute('boat', a, b)
    throw err
  }
}
