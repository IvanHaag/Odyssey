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

export type TripWithStops = Trip & { stops: Pick<Stop, 'id' | 'position' | 'lng' | 'lat' | 'nights'>[] }

export type NewStop = Pick<Stop, 'name' | 'place_label' | 'lng' | 'lat'>
