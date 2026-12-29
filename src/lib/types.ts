import type { ReplaySettings } from './replaySettings'

export type StopKind = 'start' | 'pass' | 'overnight' | 'end'

export type Group = { id: string; name: string }

export type Trip = {
  id: string
  group_id: string
  title: string
  description: string | null
  start_date: string | null
  end_date: string | null
  /** The trip's own replay settings; null = the viewer's general ones (lib/tripReplay.ts). */
  replay_settings: Partial<ReplaySettings> | null
  created_at: string
  updated_at: string
}

export type Stop = {
  id: string
  trip_id: string
  position: number
  name: string
  place_label: string | null
  lng: number
  lat: number
  kind: StopKind
  nights: number
  notes: string | null
  /** Null on the main route; set when the stop is part of a day trip from a base stop. */
  day_trip_id: string | null
}

export type DayTrip = {
  id: string
  trip_id: string
  base_stop_id: string
  position: number
  title: string | null
  day: string | null
  notes: string | null
  /** Day of the stay at the base (0 = arrival day); null = placed automatically. */
  stay_day: number | null
}

export type TripWithStops = Trip & {
  stops: Pick<Stop, 'id' | 'position' | 'lng' | 'lat' | 'nights' | 'day_trip_id'>[]
  day_trips: Pick<DayTrip, 'id' | 'base_stop_id' | 'position'>[]
  legs: Pick<Leg, 'id' | 'from_stop_id' | 'to_stop_id' | 'path' | 'distance_m' | 'duration_s' | 'transport'>[]
}

export type NewStop = Pick<Stop, 'name' | 'place_label' | 'lng' | 'lat'> & Partial<Pick<Stop, 'nights' | 'kind'>>

export type Transport = 'car' | 'bus' | 'plane' | 'motorcycle' | 'bike' | 'boat' | 'train'

export type RouteMode = 'fastest' | 'no_highways' | 'custom' | 'drawn' | 'imported'
export type LineString = { type: 'LineString'; coordinates: number[][] }

export type Leg = {
  id: string
  trip_id: string
  from_stop_id: string
  to_stop_id: string
  route_mode: RouteMode
  /** How the leg was travelled; decides how it is routed and the icon in the replay. */
  transport: Transport
  path: LineString | null
  distance_m: number | null
  duration_s: number | null
  provider: string | null
  computed_at: string | null
  error: string | null
  /** Via points of a 'custom' leg, [lng, lat]. */
  via: [number, number][] | null
}

/** A place of interest on the trip (table pois): not a stop, but somewhere seen or visited along the way. */
export type Place = {
  id: string
  trip_id: string
  name: string
  category: string | null
  lng: number
  lat: number
  notes: string | null
  /** Attached to a stop, or to the road (leg) between two stops; both null = the nearest one. */
  stop_id: string | null
  leg_id: string | null
  visited_at: string | null
}

export type NewPlace = Pick<Place, 'name' | 'category' | 'lng' | 'lat'> & Partial<Pick<Place, 'notes' | 'stop_id' | 'leg_id'>>
