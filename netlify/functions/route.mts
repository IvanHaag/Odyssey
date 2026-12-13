// Routing proxy (OpenRouteService directions on api.heigit.org). Signed-in users only.
//   POST /api/route  { from: [lng, lat], to: [lng, lat], mode: 'fastest' | 'no_highways', via?: [lng, lat][] }
// 200: { path: GeoJSON LineString, distance_m, duration_s, provider }
//      provider 'ors': a real driving route.
//      provider 'ors-approx': the car network had no connection (e.g. a park gate tagged as no access, as on
//      Península Valdés), so the road trace comes from the walking network and the time is estimated.
// 422: { error: 'no_route', message }  (no road connection at all, too long)
import { HEIGIT, isSignedIn, json } from '../lib/http.mts'

const directions = (profile: string) => `${HEIGIT}/openrouteservice/v2/directions/${profile}/geojson`

const SNAP_RADIUS_M = 5000
// Rough average for the time estimate of an approximate leg (rural, often gravel).
const APPROX_KMH = 60

type LngLat = [number, number]
const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

type OrsResponse = {
  features?: { geometry: { type: 'LineString'; coordinates: number[][] }; properties: { summary: { distance?: number; duration?: number } } }[]
  error?: { code?: number; message?: string } | string
}

type Outcome =
  | { kind: 'ok'; path: { type: 'LineString'; coordinates: number[][] }; distance_m: number; duration_s: number }
  | { kind: 'no_route'; message: string }
  | { kind: 'upstream'; status: number; message: string }

async function orsRoute(apiKey: string, profile: string, points: LngLat[], options?: object): Promise<Outcome> {
  const res = await fetch(directions(profile), {
    method: 'POST',
    headers: { authorization: apiKey, 'content-type': 'application/json', accept: 'application/geo+json' },
    body: JSON.stringify({
      coordinates: points,
      // Stops are often clicked on the map, away from any road: snap up to 5 km (ORS default is 350 m).
      radiuses: points.map(() => SNAP_RADIUS_M),
      preference: 'fastest',
      instructions: false,
      ...(options ? { options } : {}),
    }),
  })
  const data = (await res.json().catch(() => ({}))) as OrsResponse
  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : data.error?.message ?? `HTTP ${res.status}`
    // 4xx from ORS for a valid request means "can't route this" (no road, too far, point off-road).
    if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 429) {
      return { kind: 'no_route', message }
    }
    return { kind: 'upstream', status: res.status, message }
  }
  const feature = data.features?.[0]
  if (!feature) return { kind: 'no_route', message: 'No route returned' }
  return {
    kind: 'ok',
    path: feature.geometry,
    distance_m: feature.properties.summary.distance ?? 0,
    duration_s: feature.properties.summary.duration ?? 0,
  }
}

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!(await isSignedIn(req))) return json({ error: 'unauthorized' }, 401)

  const apiKey = process.env.ORS_API_KEY
  if (!apiKey) return json({ error: 'routing_not_configured' }, 503)

  let body: { from?: unknown; to?: unknown; via?: unknown; mode?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const via = Array.isArray(body.via) ? body.via : []
  if (!isLngLat(body.from) || !isLngLat(body.to) || via.length > 25 || !via.every(isLngLat)) {
    return json({ error: 'bad_request' }, 400)
  }
  const mode = body.mode === 'no_highways' ? 'no_highways' : 'fastest'
  const points: LngLat[] = [body.from, ...via, body.to]

  const car = await orsRoute(apiKey, 'driving-car', points, mode === 'no_highways' ? { avoid_features: ['highways'] } : undefined)
  if (car.kind === 'ok') {
    return json({ path: car.path, distance_m: car.distance_m, duration_s: car.duration_s, provider: 'ors' })
  }
  if (car.kind === 'upstream') return json({ error: 'upstream_error', status: car.status, message: car.message }, 502)

  // No car connection: OSM access tags (gates, tolls, private roads) often cut the car graph where the road
  // itself exists. The walking network still follows the road, so use it as the trace.
  const walk = await orsRoute(apiKey, 'foot-walking', points)
  if (walk.kind === 'ok') {
    return json({
      path: walk.path,
      distance_m: walk.distance_m,
      duration_s: Math.round((walk.distance_m / 1000 / APPROX_KMH) * 3600),
      provider: 'ors-approx',
    })
  }
  return json({ error: 'no_route', message: car.message }, 422)
}

export const config = { path: '/api/route' }
