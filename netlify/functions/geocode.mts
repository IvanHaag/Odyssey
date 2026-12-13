// Geocoding proxy (OpenRouteService / HeiGIT Pelias): keeps the API key server-side and only serves signed-in users.
//   GET /api/geocode?q=Lisbon&lang=es          -> search (autocomplete)
//   GET /api/geocode?lng=-9.14&lat=38.72&lang=es -> reverse geocode
// Response: { results: [{ name, label, lng, lat }] }
import { createClient } from '@supabase/supabase-js'

export type GeocodeResult = { name: string; label: string; lng: number; lat: number }

// api.openrouteservice.org was shut down in Nov 2026; geocoding (Pelias) now lives under api.heigit.org.
const ORS = 'https://api.heigit.org/pelias/v1'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'private, max-age=3600' : 'no-store' },
  })
}

async function isSignedIn(req: Request) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !key) return false
  const { data, error } = await createClient(url, key).auth.getUser(token)
  return !error && Boolean(data.user)
}

type OrsFeature = {
  geometry: { coordinates: [number, number] }
  properties: { name?: string; label?: string }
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

  const upstream = new URL(q ? `${ORS}/autocomplete` : `${ORS}/reverse`)
  upstream.searchParams.set('lang', lang)
  upstream.searchParams.set('size', q ? '8' : '1')
  if (q) {
    if (q.length < 2 || q.length > 200) return json({ results: [] })
    upstream.searchParams.set('text', q)
  } else if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) {
    upstream.searchParams.set('point.lon', String(lng))
    upstream.searchParams.set('point.lat', String(lat))
  } else {
    return json({ error: 'bad_request' }, 400)
  }

  const res = await fetch(upstream, { headers: { authorization: apiKey } })
  if (!res.ok) return json({ error: 'upstream_error', status: res.status }, 502)
  const data = (await res.json()) as { features?: OrsFeature[] }

  const results: GeocodeResult[] = (data.features ?? []).map((f) => ({
    name: f.properties.name ?? f.properties.label ?? '',
    label: f.properties.label ?? f.properties.name ?? '',
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
  }))
  return json({ results })
}

export const config = { path: '/api/geocode' }
