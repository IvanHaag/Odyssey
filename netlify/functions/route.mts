// Routing proxy. Signed-in users only.
//   POST /api/route  { from: [lng, lat], to: [lng, lat], mode: 'fastest' | 'no_highways', via?: [lng, lat][],
//                      transport?: 'car' | 'motorcycle' | 'bus' | 'bike' | 'train' | 'boat' }
// 200: { path: GeoJSON LineString, distance_m, duration_s, provider }
//      provider 'ors': a real route (OpenRouteService on api.heigit.org): driving, or cycling for a bike.
//      provider 'ors-approx': the road network had no connection (e.g. a park gate tagged as no access, as on
//      Península Valdés), so the trace comes from the walking network and the time is estimated.
//      provider 'rail': along the railways (OpenRailRouting, a public GraphHopper on OSM rail data).
//      provider 'ferry': the ferry crossings of the car route between the two places (OSM ferry lines).
// 422: { error: 'no_route', message }  (no connection at all, too long; for a boat: no ferry between them)
// Planes are not routed: the app draws their arc itself.
import { HEIGIT, isSignedIn, json } from '../lib/http.mts'

const directions = (profile: string) => `${HEIGIT}/openrouteservice/v2/directions/${profile}/geojson`

const SNAP_RADIUS_M = 5000
// Rough average for the time estimate of an approximate leg (rural, often gravel), and on a bike.
const APPROX_KMH = 60
const APPROX_BIKE_KMH = 15
// A bus stops and can't go as fast as a car: its time is the car's, a bit longer.
const BUS_FACTOR = 1.2
const BOAT_KMH = 30
// ORS waycategory bit for ferries.
const FERRY = 8

const RAIL = 'https://routing.openrailrouting.org/route'
// High-speed lines first; the others cover gauges and lines the high-speed network lacks (e.g. Iberian gauge).
const RAIL_PROFILES = ['tgv_all', 'non_tgv', 'all_tracks']
// Netlify stops a function after ~10 s: two rail tries (~1.5 s each) and two station searches must fit.
const STATION_TIMEOUT_MS = 2500
// Half the side of the box searched for a station, in degrees of latitude (~30 km).
const STATION_BOX_DEG = 0.27
const UA = 'Odyssey family trip planner'

type LngLat = [number, number]
type Line = { type: 'LineString'; coordinates: number[][] }
const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

type OrsResponse = {
  features?: {
    geometry: Line
    properties: { summary: { distance?: number; duration?: number }; extras?: { waycategory?: { values: [number, number, number][] } } }
  }[]
  error?: { code?: number; message?: string } | string
}

type Outcome =
  | { kind: 'ok'; path: Line; distance_m: number; duration_s: number; ferries?: [number, number][] }
  | { kind: 'no_route'; message: string }
  | { kind: 'upstream'; status: number; message: string }

function km(a: number[], b: number[]) {
  const r = Math.PI / 180
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const lineKm = (c: number[][]) => c.reduce((s, p, i) => (i ? s + km(c[i - 1], p) : 0), 0)

/** Rounds the corners of a line (Chaikin), keeping its ends: a crossing then reads as a boat's course. */
function smooth(c: number[][], rounds = 3) {
  let out = c
  for (let r = 0; r < rounds && out.length > 2; r++) {
    const next = [out[0]]
    for (let i = 0; i < out.length - 1; i++) {
      const [a, b] = [out[i], out[i + 1]]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(out[out.length - 1])
    out = next
  }
  return out
}

async function orsRoute(apiKey: string, profile: string, points: LngLat[], extra?: object): Promise<Outcome> {
  const res = await fetch(directions(profile), {
    method: 'POST',
    headers: { authorization: apiKey, 'content-type': 'application/json', accept: 'application/geo+json' },
    body: JSON.stringify({
      coordinates: points,
      // Stops are often clicked on the map, away from any road: snap up to 5 km (ORS default is 350 m).
      radiuses: points.map(() => SNAP_RADIUS_M),
      preference: 'fastest',
      instructions: false,
      ...extra,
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
  const ferries = feature.properties.extras?.waycategory?.values.filter((v) => v[2] & FERRY).map(([a, b]) => [a, b] as [number, number])
  return {
    kind: 'ok',
    path: feature.geometry,
    distance_m: feature.properties.summary.distance ?? 0,
    duration_s: feature.properties.summary.duration ?? 0,
    ferries,
  }
}

type RailPath = { distance: number; time: number; points: Line }

/** The quickest of the rail profiles between two points, or why none worked. */
async function railRoute(a: LngLat, b: LngLat): Promise<{ ok: RailPath } | { message: string; upstream: boolean }> {
  const tries = await Promise.all(
    RAIL_PROFILES.map(async (profile) => {
      const url = new URL(RAIL)
      url.searchParams.append('point', `${a[1]},${a[0]}`)
      url.searchParams.append('point', `${b[1]},${b[0]}`)
      url.searchParams.set('profile', profile)
      url.searchParams.set('points_encoded', 'false')
      url.searchParams.set('instructions', 'false')
      try {
        const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(4000) })
        const data = (await res.json().catch(() => ({}))) as { paths?: RailPath[]; message?: string }
        if (res.ok && data.paths?.[0]) return { path: data.paths[0] }
        return { message: data.message ?? `HTTP ${res.status}`, upstream: res.status >= 500 }
      } catch (err) {
        return { message: err instanceof Error ? err.message : String(err), upstream: true }
      }
    }),
  )
  const found = tries.flatMap((t) => ('path' in t && t.path ? [t.path] : []))
  if (found.length) return { ok: found.reduce((x, y) => (y.time < x.time ? y : x)) }
  const failed = tries as { message: string; upstream: boolean }[]
  return { message: failed[0].message, upstream: failed.every((t) => t.upstream) }
}

/**
 * A railway station near each point (the nearest of OpenStreetMap's best-known ones within ~30 km, metro and
 * tram stops left out), from Nominatim; null where none was found. Two requests, one after the other (its
 * usage policy asks for no more than one at a time).
 */
async function nearestStations(points: LngLat[]): Promise<(LngLat | null)[]> {
  const out: (LngLat | null)[] = []
  for (const p of points) {
    const url = new URL('https://nominatim.openstreetmap.org/search')
    url.searchParams.set('q', 'railway station')
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('limit', '40')
    url.searchParams.set('extratags', '1')
    url.searchParams.set('bounded', '1')
    const d = STATION_BOX_DEG
    url.searchParams.set('viewbox', [p[0] - d / Math.cos((p[1] * Math.PI) / 180), p[1] + d, p[0] + d / Math.cos((p[1] * Math.PI) / 180), p[1] - d].join(','))
    let best: LngLat | null = null
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(STATION_TIMEOUT_MS) })
      const rows = res.ok ? ((await res.json()) as { category?: string; lat: string; lon: string; extratags?: { station?: string } | null }[]) : []
      let bestKm = Infinity
      for (const r of rows) {
        if (r.category !== 'railway' || /subway|light_rail|tram|monorail|funicular|miniature/.test(r.extratags?.station ?? '')) continue
        const s: LngLat = [Number(r.lon), Number(r.lat)]
        const d = km(p, s)
        if (d < bestKm) [best, bestKm] = [s, d]
      }
    } catch {
      // Slow or busy: no station for this end.
    }
    out.push(best)
  }
  return out
}

async function train(from: LngLat, to: LngLat) {
  let rail = await railRoute(from, to)
  // Usually the stop is too far from the tracks, or next to a tram or metro line: start from the nearest stations.
  if (!('ok' in rail) && !rail.upstream) {
    const [a, b] = await nearestStations([from, to])
    if (a || b) rail = await railRoute(a ?? from, b ?? to)
  }
  if (!('ok' in rail)) {
    return rail.upstream
      ? json({ error: 'upstream_error', status: 502, message: rail.message }, 502)
      : json({ error: 'no_route', message: rail.message }, 422)
  }
  // From the stop to the station and back: short straight pieces at each end.
  const coordinates = [from, ...rail.ok.points.coordinates, to]
  const extra = km(from, rail.ok.points.coordinates[0]) + km(rail.ok.points.coordinates.at(-1)!, to)
  return json({
    path: { type: 'LineString', coordinates },
    distance_m: Math.round(rail.ok.distance + extra * 1000),
    duration_s: Math.round(rail.ok.time / 1000),
    provider: 'rail',
  })
}

async function boat(apiKey: string, from: LngLat, to: LngLat) {
  // The car route between two ports takes the ferry when there is one; keep only its crossings.
  const car = await orsRoute(apiKey, 'driving-car', [from, to], { extra_info: ['waycategory'] })
  if (car.kind === 'upstream') return json({ error: 'upstream_error', status: car.status, message: car.message }, 502)
  if (car.kind === 'no_route' || !car.ferries?.length) return json({ error: 'no_route', message: 'No ferry between these places' }, 422)
  const sea = car.ferries.flatMap(([a, b]) => car.path.coordinates.slice(a, b + 1))
  const coordinates = smooth([from, ...sea, to])
  const distanceKm = lineKm(coordinates)
  return json({
    path: { type: 'LineString', coordinates },
    distance_m: Math.round(distanceKm * 1000),
    duration_s: Math.round((distanceKm / BOAT_KMH) * 3600),
    provider: 'ferry',
  })
}

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!(await isSignedIn(req))) return json({ error: 'unauthorized' }, 401)

  const apiKey = process.env.ORS_API_KEY
  if (!apiKey) return json({ error: 'routing_not_configured' }, 503)

  let body: { from?: unknown; to?: unknown; via?: unknown; mode?: unknown; transport?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const via = Array.isArray(body.via) ? body.via : []
  if (!isLngLat(body.from) || !isLngLat(body.to) || via.length > 25 || !via.every(isLngLat)) {
    return json({ error: 'bad_request' }, 400)
  }
  const transport = typeof body.transport === 'string' ? body.transport : 'car'
  if (transport === 'train') return train(body.from, body.to)
  if (transport === 'boat') return boat(apiKey, body.from, body.to)

  const bike = transport === 'bike'
  const mode = body.mode === 'no_highways' && !bike ? 'no_highways' : 'fastest'
  const points: LngLat[] = [body.from, ...via, body.to]

  const road = await orsRoute(apiKey, bike ? 'cycling-regular' : 'driving-car', points, mode === 'no_highways' ? { options: { avoid_features: ['highways'] } } : undefined)
  if (road.kind === 'ok') {
    const duration_s = transport === 'bus' ? Math.round(road.duration_s * BUS_FACTOR) : road.duration_s
    return json({ path: road.path, distance_m: road.distance_m, duration_s, provider: 'ors' })
  }
  if (road.kind === 'upstream') return json({ error: 'upstream_error', status: road.status, message: road.message }, 502)

  // No connection: OSM access tags (gates, tolls, private roads) often cut the car graph where the road
  // itself exists. The walking network still follows the road, so use it as the trace.
  const walk = await orsRoute(apiKey, 'foot-walking', points)
  if (walk.kind === 'ok') {
    return json({
      path: walk.path,
      distance_m: walk.distance_m,
      duration_s: Math.round((walk.distance_m / 1000 / (bike ? APPROX_BIKE_KMH : APPROX_KMH)) * 3600),
      provider: 'ors-approx',
    })
  }
  return json({ error: 'no_route', message: road.message }, 422)
}

export const config = { path: '/api/route' }
