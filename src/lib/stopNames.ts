import { useQuery } from '@tanstack/react-query'
import { haversineKm } from './geo'
import { reverseGeocodeAll, type GeocodeResult } from './geocode'
import type { Place } from './types'

/** A stop still named by its coordinates ("-34.1792, -58.9550"), as when no geocoder could name it. */
export const looksLikeCoords = (name: string) => /^\s*-?\d{1,3}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/.test(name)

export const coordsName = (lng: number, lat: number) => `${lat.toFixed(4)}, ${lng.toFixed(4)}`

export type NameSuggestion = {
  name: string
  /** place: one of the trip's saved places; venue: a named place on the map; address, street; area: the town. */
  source: 'place' | 'venue' | 'address' | 'area'
  label: string | null
}

/** A saved place or a venue this close names the stop. */
const PLACE_KM = 0.3
const VENUE_KM = 0.1

type Spot = { lng: number; lat: number }

/**
 * Names for a stop at this spot, best first: the trip's own places nearby, then places of interest on the map
 * right there (a hotel, a park, a station…), then the town, then the address.
 */
export function suggestNames(at: Spot, near: GeocodeResult[], places: Pick<Place, 'name' | 'lng' | 'lat'>[] = []): NameSuggestion[] {
  const out: NameSuggestion[] = []
  const seen = new Set<string>()
  const add = (s: NameSuggestion) => {
    const key = s.name.trim().toLowerCase()
    if (!key || seen.has(key) || looksLikeCoords(s.name)) return
    seen.add(key)
    out.push({ ...s, name: s.name.trim() })
  }
  places
    .map((p) => ({ p, km: haversineKm(at, p) }))
    .filter((x) => x.km <= PLACE_KM)
    .sort((a, b) => a.km - b.km)
    .forEach(({ p }) => add({ name: p.name, source: 'place', label: null }))
  const dist = (r: GeocodeResult) => r.distanceKm ?? haversineKm(at, r)
  near.filter((r) => r.layer === 'venue' && dist(r) <= VENUE_KM).forEach((r) => add({ name: r.name, source: 'venue', label: r.label }))
  const town = near.find((r) => r.locality)?.locality
  if (town) add({ name: town, source: 'area', label: null })
  const addr = near.find((r) => r.layer === 'address' || r.layer === 'street')
  if (addr) add({ name: addr.name, source: 'address', label: addr.label })
  // Older responses (no layers): the nearest feature.
  if (!out.length && near[0]) add({ name: near[0].name, source: 'address', label: near[0].label })
  return out
}

/** The best name for a stop at this spot, with its address; coordinates when nothing names it. */
export async function nameForSpot(at: Spot, lang: string, places: Pick<Place, 'name' | 'lng' | 'lat'>[] = []) {
  let near: GeocodeResult[] = []
  try {
    near = await reverseGeocodeAll(at.lng, at.lat, lang)
  } catch {
    // No geocoder (or it failed): the trip's own places may still name it.
  }
  const best = suggestNames(at, near, places)[0]
  const address = near.find((r) => r.layer === 'address' || r.layer === 'street') ?? near[0]
  return { name: best?.name ?? coordsName(at.lng, at.lat), label: address?.label ?? null, named: Boolean(best) }
}

/** Name suggestions for a stop, fetched while `enabled` (cached per spot). */
export function useNameSuggestions(at: Spot, lang: string, places: Pick<Place, 'name' | 'lng' | 'lat'>[], enabled: boolean) {
  const q = useQuery({
    queryKey: ['reverse', at.lng.toFixed(5), at.lat.toFixed(5), lang],
    queryFn: () => reverseGeocodeAll(at.lng, at.lat, lang),
    enabled,
    staleTime: Infinity,
    retry: false,
  })
  return { suggestions: suggestNames(at, q.data ?? [], places), loading: q.isLoading && enabled }
}
