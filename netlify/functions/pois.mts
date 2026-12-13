// Points of interest by category from OpenStreetMap (Overpass API). Signed-in users only.
//   POST /api/pois { category, lines?: [lng, lat][][], bbox?: [west, south, east, north] }
//   lines: search within RADIUS_M of the route pieces (Google Maps "search along route"); bbox: within the view.
// 200: { results: [{ id, name, kind, label, lng, lat }] }
import { isSignedIn, json } from '../lib/http.mts'

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]
// Netlify stops a function after ~10 s: the whole search, all mirrors included, must fit in this.
const BUDGET_MS = 8500
const RADIUS_M = 2000
const MAX_RESULTS = 80
const MAX_BBOX_DEG2 = 1.5

// OSM tag filters per category.
const CATEGORIES: Record<string, string[]> = {
  fuel: ['["amenity"="fuel"]'],
  food: ['["amenity"~"^(restaurant|cafe|fast_food)$"]'],
  lodging: ['["tourism"~"^(hotel|motel|hostel|guest_house|apartment|chalet)$"]'],
  camping: ['["tourism"~"^(camp_site|caravan_site)$"]'],
  sights: ['["tourism"~"^(attraction|museum|viewpoint)$"]', '["historic"~"^(monument|memorial|castle|ruins)$"]["name"]'],
  groceries: ['["shop"~"^(supermarket|convenience)$"]'],
}

type LngLat = [number, number]
const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

type OsmElement = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }

const round = (n: number) => Math.round(n * 1e5) / 1e5

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!(await isSignedIn(req))) return json({ error: 'unauthorized' }, 401)

  let body: { category?: unknown; lines?: unknown; bbox?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const filters = typeof body.category === 'string' ? CATEGORIES[body.category] : undefined
  if (!filters) return json({ error: 'bad_request' }, 400)

  let areas: string[]
  const lines = body.lines
  if (
    Array.isArray(lines) && lines.length >= 1 && lines.length <= 12 &&
    lines.every((l) => Array.isArray(l) && l.length >= 2 && l.every(isLngLat)) &&
    lines.reduce((n: number, l: unknown[]) => n + l.length, 0) <= 400
  ) {
    areas = (lines as LngLat[][]).map((l) => `(around:${RADIUS_M},${l.map(([lng, lat]) => `${round(lat)},${round(lng)}`).join(',')})`)
  } else if (Array.isArray(body.bbox) && body.bbox.length === 4 && body.bbox.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [w, s, e, n] = body.bbox as number[]
    if (e <= w || n <= s || (e - w) * (n - s) > MAX_BBOX_DEG2) return json({ error: 'area_too_large' }, 422)
    areas = [`(${round(s)},${round(w)},${round(n)},${round(e)})`]
  } else {
    return json({ error: 'bad_request' }, 400)
  }

  const query = `[out:json][timeout:8];(${filters.flatMap((f) => areas.map((a) => `nwr${f}${a};`)).join('')});out center tags ${MAX_RESULTS};`

  let elements: OsmElement[] | null = null
  const deadline = Date.now() + BUDGET_MS
  for (const url of MIRRORS) {
    const left = deadline - Date.now()
    if (left < 1000) break
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Odyssey trip planner' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(left),
      })
      if (!res.ok) continue
      // Broken mirrors answer 200 with an HTML error page, and timeouts come back as a "remark".
      const data = (await res.json()) as { elements?: OsmElement[]; remark?: string }
      if (data.remark?.includes('error')) continue
      elements = data.elements ?? []
      break
    } catch {
      // Busy or slow mirror: try the next one.
    }
  }
  if (!elements) return json({ error: 'busy' }, 503)

  const results = elements.flatMap((el) => {
    const lat = el.lat ?? el.center?.lat
    const lng = el.lon ?? el.center?.lon
    if (lat == null || lng == null) return []
    const tags = el.tags ?? {}
    const kind = tags.amenity ?? tags.tourism ?? tags.shop ?? tags.historic ?? ''
    const street = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ')
    const label = [street, tags['addr:city']].filter(Boolean).join(', ')
    return [{ id: `${el.type}/${el.id}`, name: tags.name ?? tags.brand ?? '', kind, label, lng, lat }]
  })
  return json({ results }, 200, 3600)
}

export const config = { path: '/api/pois' }
