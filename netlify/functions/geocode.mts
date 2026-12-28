// Geocoding proxy (OpenRouteService / HeiGIT Pelias): keeps the API key server-side and only serves signed-in users.
//   GET /api/geocode?q=Lisbon&lang=es[&near=lng,lat] -> search (autocomplete), ranked near a point when given
//   GET /api/geocode?q=...&deep=1[&near=lng,lat]    -> OpenStreetMap's own search (Nominatim): slower, finds small
//        places the Pelias index lacks. Only on an explicit search (Enter), never per keystroke (Nominatim policy).
//   GET /api/geocode?lng=-9.14&lat=38.72&lang=es -> reverse geocode: the nearest features (venues, addresses,
//        streets…), nearest first, with their layer, distance and town, so a stop can be named after a place
// Response: { results: [{ name, label, lng, lat, layer?, distanceKm?, locality? }] }
import { HEIGIT, isSignedIn, json } from '../lib/http.mts'

export type GeocodeResult = { name: string; label: string; lng: number; lat: number; layer?: string; distanceKm?: number; locality?: string }

// api.openrouteservice.org was shut down in Nov 2026; geocoding (Pelias) now lives under api.heigit.org.
const PELIAS = `${HEIGIT}/pelias/v1`

type PeliasFeature = {
  geometry: { coordinates: [number, number] }
  properties: { name?: string; label?: string; layer?: string; distance?: number; locality?: string; localadmin?: string; county?: string }
}

export default async (req: Request) => {
  if (!(await isSignedIn(req))) return json({ error: 'unauthorized' }, 401)

  const apiKey = process.env.ORS_API_KEY
  if (!apiKey) return json({ error: 'geocoding_not_configured' }, 503)

  const params = new URL(req.url).searchParams
  const lang = params.get('lang') === 'es' ? 'es' : 'en'
  const q = params.get('q')?.trim()
  const lng = Number(params.get('lng'))
  const lat = Number(params.get('lat'))

  if (q && params.get('deep') === '1') {
    if (q.length < 2 || q.length > 200) return json({ results: [] })
    const url = new URL('https://nominatim.openstreetmap.org/search')
    url.searchParams.set('q', q)
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('limit', '8')
    url.searchParams.set('accept-language', lang)
    const near = params.get('near')?.split(',').map(Number)
    if (near?.length === 2 && near.every(Number.isFinite)) {
      // Prefer (not restrict to) a ~200 km box around the view.
      const [x, y] = near
      url.searchParams.set('viewbox', [x - 1.5, y + 1, x + 1.5, y - 1].join(','))
    }
    const res = await fetch(url, { headers: { 'user-agent': 'Odyssey family trip planner' } })
    if (!res.ok) return json({ error: 'upstream_error', status: res.status }, 502)
    const rows = (await res.json()) as { name?: string; display_name: string; lat: string; lon: string; type?: string }[]
    const results: GeocodeResult[] = rows.map((r) => ({
      name: r.name || r.display_name.split(',')[0],
      label: r.display_name,
      lng: Number(r.lon),
      lat: Number(r.lat),
    }))
    return json({ results }, 200, 86400)
  }

  const upstream = new URL(q ? `${PELIAS}/autocomplete` : `${PELIAS}/reverse`)
  upstream.searchParams.set('lang', lang)
  upstream.searchParams.set('size', q ? '8' : '10')
  if (q) {
    if (q.length < 2 || q.length > 200) return json({ results: [] })
    upstream.searchParams.set('text', q)
    const near = params.get('near')?.split(',').map(Number)
    if (near?.length === 2 && near.every(Number.isFinite) && Math.abs(near[0]) <= 180 && Math.abs(near[1]) <= 90) {
      upstream.searchParams.set('focus.point.lon', String(near[0]))
      upstream.searchParams.set('focus.point.lat', String(near[1]))
    }
  } else if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) {
    upstream.searchParams.set('point.lon', String(lng))
    upstream.searchParams.set('point.lat', String(lat))
  } else {
    return json({ error: 'bad_request' }, 400)
  }

  // Reverse: Pelias often has no town (only the department), so OpenStreetMap's own reverse names it.
  const town = q ? Promise.resolve(null) : townAt(lng, lat, lang)
  const res = await fetch(upstream, { headers: { authorization: apiKey } })
  if (!res.ok) return json({ error: 'upstream_error', status: res.status }, 502)
  const data = (await res.json()) as { features?: PeliasFeature[] }
  const townName = await town

  const results: GeocodeResult[] = (data.features ?? []).map((f) => ({
    name: f.properties.name ?? f.properties.label ?? '',
    label: f.properties.label ?? f.properties.name ?? '',
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    ...(q
      ? {}
      : {
          layer: f.properties.layer,
          distanceKm: f.properties.distance,
          locality: townName ?? f.properties.locality ?? f.properties.localadmin,
        }),
  }))
  if (!q && townName && !results.length) results.push({ name: townName, label: townName, lng, lat, layer: 'locality', locality: townName })
  return json({ results }, 200, 3600)
}

/** "Municipio de Puerto Madryn" → "Puerto Madryn": OSM often names the town by its administrative area. */
const ADMIN_PREFIX = /^(municipio|municipalidad|comuna( rural)?|partido|departamento|distrito|concelho|freguesia|commune|municipality|city|town|village) (de |del |de la |of )?/i
const plainTown = (name: string) => name.replace(ADMIN_PREFIX, '').trim() || name

/** The town, village or city at a point, from Nominatim (null when it is slow or has none). */
async function townAt(lng: number, lat: number, lang: string): Promise<string | null> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lng))
  url.searchParams.set('zoom', '14')
  url.searchParams.set('accept-language', lang)
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'Odyssey family trip planner' }, signal: AbortSignal.timeout(2500) })
    if (!res.ok) return null
    const a = ((await res.json()) as { address?: Record<string, string> }).address ?? {}
    const name = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality
    return name ? plainTown(name) : null
  } catch {
    return null
  }
}

export const config = { path: '/api/geocode' }
