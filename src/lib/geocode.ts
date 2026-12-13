import { supabase } from './supabase'

export type GeocodeResult = { name: string; label: string; lng: number; lat: number }
export class GeocodeNotConfigured extends Error {}

async function call(params: Record<string, string>): Promise<GeocodeResult[]> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch(`/api/geocode?${new URLSearchParams(params)}`, {
    headers: { authorization: `Bearer ${data.session?.access_token ?? ''}` },
  })
  if (res.status === 503) throw new GeocodeNotConfigured('geocoding_not_configured')
  if (!res.ok) throw new Error(`geocode ${res.status}`)
  return ((await res.json()) as { results: GeocodeResult[] }).results
}

/** deep: OpenStreetMap's own search, for an explicit search (Enter) only. */
export const searchPlaces = (q: string, lang: string, near?: [number, number], deep = false) =>
  call({ q, lang, ...(near ? { near: near.map((n) => n.toFixed(4)).join(',') } : {}), ...(deep ? { deep: '1' } : {}) })

export async function reverseGeocode(lng: number, lat: number, lang: string): Promise<GeocodeResult | null> {
  return (await call({ lng: String(lng), lat: String(lat), lang }))[0] ?? null
}
