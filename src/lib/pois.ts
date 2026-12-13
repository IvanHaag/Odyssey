import { supabase } from './supabase'

export const POI_CATEGORIES = ['fuel', 'food', 'lodging', 'camping', 'sights', 'groceries'] as const
export type PoiCategory = (typeof POI_CATEGORIES)[number]
export type Poi = { id: string; name: string; kind: string; label: string; lng: number; lat: number }
export class AreaTooLarge extends Error {}
export class PoiServiceBusy extends Error {}

/** Category search: along a route line (preferred) or inside a bounding box [w, s, e, n]. */
export async function searchPois(category: PoiCategory, where: { lines: number[][][] } | { bbox: number[] }): Promise<Poi[]> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/pois', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ category, ...where }),
  })
  if (res.status === 422) throw new AreaTooLarge('area_too_large')
  if (res.status === 503) throw new PoiServiceBusy('busy')
  if (!res.ok) throw new Error(`pois ${res.status}`)
  return ((await res.json()) as { results: Poi[] }).results
}

/** OSM values per category, matched against the map tiles' POI "subclass" and the Overpass tags. */
export const CATEGORY_KINDS: Record<PoiCategory, string[]> = {
  fuel: ['fuel'],
  food: ['restaurant', 'cafe', 'fast_food'],
  lodging: ['hotel', 'motel', 'hostel', 'guest_house', 'apartment', 'chalet'],
  camping: ['camp_site', 'caravan_site'],
  sights: ['attraction', 'museum', 'viewpoint', 'monument', 'memorial', 'castle', 'ruins'],
  groceries: ['supermarket', 'convenience'],
}

/** OpenFreeMap tiles carry POIs from zoom 14 (street level): from there the view is searched without a server. */
export const TILE_POI_MIN_ZOOM = 14
