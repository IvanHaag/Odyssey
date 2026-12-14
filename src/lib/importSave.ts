import { reverseGeocode } from './geocode'
import type { Plan, Track } from './importer'
import { supabase } from './supabase'

export type SaveOptions = {
  tripId: string
  plan: Plan
  track: Track
  /** recorded: the import's own paths become 'imported' legs; roads: legs are routed like any other. */
  paths: 'recorded' | 'roads'
  range: { from: string; to: string }
  /** Main-route stops already in the trip: the import goes after them. */
  existingMain: number
  /** Fill the trip's dates when it has none. */
  setDates: { start_date?: string; end_date?: string }
  lang: string
  /** Name for Google's place types (HOME, WORK). */
  typeName: (type: string) => string | null
  onProgress: (step: 'names' | 'saving', done: number, total: number) => void
}

function check<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(error.message)
  return data as T
}

/** Write the plan: stops, day trips, legs, trip dates and an imports record. Undone if any step fails. */
export async function saveImport(o: SaveOptions) {
  const { plan, tripId } = o

  // Names: Takeout files and GPX waypoints have them; the newer exports only have coordinates.
  const names = new Map<string, { name: string; label: string | null }>()
  const unnamed = plan.stops.filter((s) => !s.name)
  let done = 0
  o.onProgress('names', 0, unnamed.length)
  for (const s of unnamed) {
    const typed = s.type ? o.typeName(s.type) : null
    let name = typed ?? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}`
    let label: string | null = null
    if (!typed) {
      try {
        const place = await reverseGeocode(s.lng, s.lat, o.lang)
        if (place) {
          name = place.name
          label = place.label
        }
      } catch {
        // No geocoder: keep the coordinates, they can be renamed.
      }
    }
    names.set(s.id, { name, label })
    o.onProgress('names', ++done, unnamed.length)
  }

  o.onProgress('saving', 0, 1)
  const row = (s: Plan['stops'][number]) => ({
    id: s.id,
    trip_id: tripId,
    position: s.day_trip_id ? s.position : s.position + o.existingMain,
    day_trip_id: s.day_trip_id,
    name: (s.name ?? names.get(s.id)?.name ?? '').slice(0, 200) || `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}`,
    place_label: names.get(s.id)?.label ?? null,
    lng: s.lng,
    lat: s.lat,
    kind: s.kind,
    nights: s.nights,
    arrive_at: s.arrive_at,
    depart_at: s.depart_at,
  })
  const mainIds = plan.stops.filter((s) => !s.day_trip_id).map((s) => s.id)
  try {
    check(await supabase.from('stops').insert(plan.stops.filter((s) => !s.day_trip_id).map(row)))
    if (plan.dayTrips.length) {
      check(await supabase.from('day_trips').insert(plan.dayTrips.map((d) => ({ ...d, trip_id: tripId }))))
      check(await supabase.from('stops').insert(plan.stops.filter((s) => s.day_trip_id).map(row)))
    }
    if (o.paths === 'recorded') {
      const legs = plan.legs.filter((l) => l.path)
      const now = new Date().toISOString()
      if (legs.length)
        check(
          await supabase.from('legs').insert(
            legs.map((l) => ({
              trip_id: tripId,
              from_stop_id: l.from_stop_id,
              to_stop_id: l.to_stop_id,
              route_mode: 'imported',
              path: { type: 'LineString', coordinates: l.path },
              distance_m: l.distance_m,
              duration_s: l.duration_s,
              provider: o.track.source,
              computed_at: now,
            })),
          ),
        )
    }
    if (Object.keys(o.setDates).length) check(await supabase.from('trips').update(o.setDates).eq('id', tripId))
    check(await supabase.from('imports').insert({ trip_id: tripId, source: o.track.source, filename: o.track.files.join(', ').slice(0, 500) }))
  } catch (err) {
    // Deleting the main stops takes their day trips, day-trip stops and legs with them (cascades).
    await supabase.from('stops').delete().in('id', mainIds)
    throw err
  }
}
