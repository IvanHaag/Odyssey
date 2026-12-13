// Routing proxy (OpenRouteService directions on api.heigit.org). Signed-in users only.
//   POST /api/route  { from: [lng, lat], to: [lng, lat], mode: 'fastest' | 'no_highways', via?: [lng, lat][] }
// 200: { path: GeoJSON LineString, distance_m, duration_s, provider }
// 422: { error: 'no_route', message }  (e.g. no road connection, too long)
import { HEIGIT, isSignedIn, json } from '../lib/http.mts'

const DIRECTIONS = `${HEIGIT}/openrouteservice/v2/directions/driving-car/geojson`

const SNAP_RADIUS_M = 5000

type LngLat = [number, number]
const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

type OrsResponse = {
  features?: { geometry: { type: 'LineString'; coordinates: number[][] }; properties: { summary: { distance?: number; duration?: number } } }[]
  error?: { code?: number; message?: string } | string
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

  const res = await fetch(DIRECTIONS, {
    method: 'POST',
    headers: { authorization: apiKey, 'content-type': 'application/json', accept: 'application/geo+json' },
    body: JSON.stringify({
      coordinates: [body.from, ...via, body.to],
      // Stops are often clicked on the map, away from any road: snap up to 5 km (ORS default is 350 m).
      radiuses: [body.from, ...via, body.to].map(() => SNAP_RADIUS_M),
      preference: 'fastest',
      instructions: false,
      ...(mode === 'no_highways' ? { options: { avoid_features: ['highways'] } } : {}),
    }),
  })
  const data = (await res.json().catch(() => ({}))) as OrsResponse

  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : data.error?.message ?? `HTTP ${res.status}`
    // 4xx from ORS for a valid request means "can't route this" (no road, too far, point off-road).
    if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 429) {
      return json({ error: 'no_route', message }, 422)
    }
    return json({ error: 'upstream_error', status: res.status, message }, 502)
  }

  const feature = data.features?.[0]
  if (!feature) return json({ error: 'no_route', message: 'No route returned' }, 422)
  return json({
    path: feature.geometry,
    distance_m: feature.properties.summary.distance ?? 0,
    duration_s: feature.properties.summary.duration ?? 0,
    provider: 'ors',
  })
}

export const config = { path: '/api/route' }
