export type StopKind = 'start' | 'pass' | 'overnight' | 'end'

export type Group = { id: string; name: string }

export type Trip = {
  id: string
  group_id: string
  title: string
  description: string | null
  start_date: string | null
  end_date: string | null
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
}

export type TripWithStops = Trip & {
  stops: Pick<Stop, 'id' | 'position' | 'lng' | 'lat' | 'nights'>[]
  legs: Pick<Leg, 'id' | 'from_stop_id' | 'to_stop_id' | 'path' | 'distance_m' | 'duration_s'>[]
}

export type NewStop = Pick<Stop, 'name' | 'place_label' | 'lng' | 'lat'>

export type RouteMode = 'fastest' | 'no_highways' | 'custom' | 'drawn' | 'imported'
export type LineString = { type: 'LineString'; coordinates: number[][] }

export type Leg = {
  id: string
  trip_id: string
  from_stop_id: string
  to_stop_id: string
  route_mode: RouteMode
  path: LineString | null
  distance_m: number | null
  duration_s: number | null
  provider: string | null
  computed_at: string | null
  error: string | null
}
