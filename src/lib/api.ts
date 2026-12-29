import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getReplaySettings } from './replaySettings'
import { supabase } from './supabase'
import { modesFor } from './transport'
import type { DayTrip, Group, Leg, NewPlace, NewStop, Place, Stop, Transport, Trip, TripWithStops } from './types'

const STOP_COLUMNS = 'id, trip_id, position, name, place_label, lng, lat, kind, nights, notes, day_trip_id'
const DAY_TRIP_COLUMNS = 'id, trip_id, base_stop_id, position, title, day, notes, stay_day'
const PLACE_COLUMNS = 'id, trip_id, name, category, lng, lat, notes, stop_id, leg_id, visited_at'
export const LEG_COLUMNS = 'id, trip_id, from_stop_id, to_stop_id, route_mode, path, distance_m, duration_s, provider, computed_at, error, via, transport'

function check<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(error.message)
  return data as T
}

export const keys = {
  groups: ['groups'] as const,
  trips: ['trips'] as const,
  trip: (id: string) => ['trip', id] as const,
  stops: (tripId: string) => ['stops', tripId] as const,
  legs: (tripId: string) => ['legs', tripId] as const,
  dayTrips: (tripId: string) => ['dayTrips', tripId] as const,
  places: (tripId: string) => ['places', tripId] as const,
}

export function useGroups() {
  return useQuery({
    queryKey: keys.groups,
    queryFn: async () => check<Group[]>(await supabase.from('groups').select('id, name').order('created_at')),
  })
}

export function useTrips() {
  return useQuery({
    queryKey: keys.trips,
    queryFn: async () =>
      check<TripWithStops[]>(
        await supabase
          .from('trips')
          .select('*, stops(id, position, lng, lat, nights, day_trip_id), day_trips(id, base_stop_id, position), legs(id, from_stop_id, to_stop_id, path, distance_m, duration_s, transport)')
          .order('start_date', { ascending: false, nullsFirst: true })
          .order('created_at', { ascending: false }),
      ).map((t) => ({ ...t, stops: [...t.stops].sort((a, b) => a.position - b.position) })),
  })
}

export function useTrip(id: string) {
  return useQuery({
    queryKey: keys.trip(id),
    queryFn: async () => check<Trip>(await supabase.from('trips').select('*').eq('id', id).single()),
  })
}

export function useStops(tripId: string) {
  return useQuery({
    queryKey: keys.stops(tripId),
    queryFn: async () =>
      check<Stop[]>(await supabase.from('stops').select(STOP_COLUMNS).eq('trip_id', tripId).order('position')),
  })
}

export function useCreateTrip() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { group_id: string; title: string }) =>
      check<Trip>(await supabase.from('trips').insert({ ...input, replay_settings: getReplaySettings() }).select('*').single()),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.trips }),
  })
}

export function useUpdateTrip(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (patch: Partial<Pick<Trip, 'title' | 'description' | 'start_date' | 'end_date' | 'replay_settings'>>) =>
      check<Trip>(await supabase.from('trips').update(patch).eq('id', id).select('*').single()),
    onSuccess: (trip) => {
      qc.setQueryData(keys.trip(id), trip)
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

export function useDeleteTrip() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      check(await supabase.from('trips').delete().eq('id', id))
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.trips }),
  })
}

export function useAddStop(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (stop: NewStop) => {
      const current = qc.getQueryData<Stop[]>(keys.stops(tripId)) ?? []
      const position = current.filter((s) => !s.day_trip_id).reduce((max, s) => Math.max(max, s.position), 0) + 1
      return check<Stop>(
        await supabase.from('stops').insert({ ...stop, trip_id: tripId, position }).select(STOP_COLUMNS).single(),
      )
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.stops(tripId) })
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

export function useUpdateStop(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<Stop> & { id: string }) =>
      check<Stop>(await supabase.from('stops').update(patch).eq('id', id).select(STOP_COLUMNS).single()),
    onSuccess: (stop) => {
      qc.setQueryData<Stop[]>(keys.stops(tripId), (old) => old?.map((s) => (s.id === stop.id ? stop : s)))
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

export function useDeleteStop(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      check(await supabase.from('stops').delete().eq('id', id))
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.dayTrips(tripId) })
      void qc.invalidateQueries({ queryKey: keys.stops(tripId) })
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

export function useReorderStops(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, dayTripId }: { ids: string[]; dayTripId: string | null }) => {
      check(await supabase.rpc('reorder_stops', { p_trip_id: tripId, p_stop_ids: ids, p_day_trip_id: dayTripId }))
    },
    // Optimistic: renumber the moved list in the cache, roll back on error.
    onMutate: async ({ ids }) => {
      await qc.cancelQueries({ queryKey: keys.stops(tripId) })
      const previous = qc.getQueryData<Stop[]>(keys.stops(tripId))
      if (previous) {
        const order = new Map(ids.map((id, i) => [id, i + 1]))
        qc.setQueryData(keys.stops(tripId), previous.map((s) => (order.has(s.id) ? { ...s, position: order.get(s.id)! } : s)))
      }
      return { previous }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.stops(tripId), ctx.previous)
    },
    onSettled: () => invalidateItinerary(qc, tripId),
  })
}

/** The creator becomes the group's owner (trigger on groups). */
export function useCreateGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const { data } = await supabase.auth.getUser()
      if (!data.user) throw new Error('Not signed in')
      // No .select(): the new row is only readable once the owner trigger has added the membership.
      const id = crypto.randomUUID()
      check(await supabase.from('groups').insert({ id, name, created_by: data.user.id }))
      return id
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.groups }),
  })
}

/** Change how one leg is routed. Auto modes are cleared so the leg sync recomputes them; a drawn leg stores its line. */
export function useSetLegRoute(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...patch }: Pick<Leg, 'id' | 'route_mode'> & Partial<Pick<Leg, 'via' | 'path' | 'distance_m' | 'duration_s'>>) => {
      const row =
        patch.route_mode === 'drawn'
          ? { ...patch, via: null, provider: 'drawn', computed_at: new Date().toISOString(), error: null }
          : { route_mode: patch.route_mode, via: patch.via ?? null, path: null, distance_m: null, duration_s: null, provider: null, computed_at: null, error: null }
      check(await supabase.from('legs').update(row).eq('id', id))
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.legs(tripId) })
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

/**
 * Change how a leg was travelled. A drawn or imported line is kept (only the icon changes); otherwise the
 * route is cleared so the leg sync works it out again for the new transport, with the route mode reset to
 * automatic when the old one doesn't apply (e.g. "no highways" on a train).
 */
export function useSetLegTransport(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ leg, transport }: { leg: Leg; transport: Transport }) => {
      const keep = leg.route_mode === 'drawn' || leg.route_mode === 'imported'
      const route_mode = keep || modesFor(transport).includes(leg.route_mode) ? leg.route_mode : 'fastest'
      const row = keep
        ? { transport }
        : { transport, route_mode, via: route_mode === 'custom' ? leg.via : null, path: null, distance_m: null, duration_s: null, provider: null, computed_at: null, error: null }
      check(await supabase.from('legs').update(row).eq('id', leg.id))
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.legs(tripId) })
      void qc.invalidateQueries({ queryKey: keys.trips })
    },
  })
}

export function useLegs(tripId: string) {
  return useQuery({
    queryKey: keys.legs(tripId),
    queryFn: async () => check<Leg[]>(await supabase.from('legs').select(LEG_COLUMNS).eq('trip_id', tripId)),
  })
}

function invalidateItinerary(qc: ReturnType<typeof useQueryClient>, tripId: string) {
  void qc.invalidateQueries({ queryKey: keys.stops(tripId) })
  void qc.invalidateQueries({ queryKey: keys.dayTrips(tripId) })
  void qc.invalidateQueries({ queryKey: keys.trips })
}

export function useDayTrips(tripId: string) {
  return useQuery({
    queryKey: keys.dayTrips(tripId),
    queryFn: async () =>
      check<DayTrip[]>(await supabase.from('day_trips').select(DAY_TRIP_COLUMNS).eq('trip_id', tripId).order('position')),
  })
}

/** Move a stop into a list: the main route (dayTripId null) or a day trip, at a 0-based index. */
export function useMoveStop(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ stopId, dayTripId, index }: { stopId: string; dayTripId: string | null; index: number }) => {
      check(await supabase.rpc('move_stop', { p_stop_id: stopId, p_day_trip_id: dayTripId, p_index: index }))
    },
    onSettled: () => invalidateItinerary(qc, tripId),
  })
}

/** Start a new day trip from a main-route base stop, containing one stop. */
export function useCreateDayTrip(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ baseStopId, stopId }: { baseStopId: string; stopId: string }) =>
      check<string>(await supabase.rpc('create_day_trip', { p_base_stop_id: baseStopId, p_stop_id: stopId })),
    onSettled: () => invalidateItinerary(qc, tripId),
  })
}

export function useUpdateDayTrip(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<Pick<DayTrip, 'title' | 'day' | 'notes' | 'stay_day'>> & { id: string }) => {
      check(await supabase.from('day_trips').update(patch).eq('id', id))
    },
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: keys.dayTrips(tripId) })
      qc.setQueryData<DayTrip[]>(keys.dayTrips(tripId), (old) => old?.map((d) => (d.id === id ? { ...d, ...patch } : d)))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.dayTrips(tripId) }),
  })
}

export function usePlaces(tripId: string) {
  return useQuery({
    queryKey: keys.places(tripId),
    queryFn: async () => check<Place[]>(await supabase.from('pois').select(PLACE_COLUMNS).eq('trip_id', tripId).order('name')),
  })
}

export function useAddPlace(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (place: NewPlace) =>
      check<Place>(await supabase.from('pois').insert({ ...place, trip_id: tripId }).select(PLACE_COLUMNS).single()),
    onSuccess: (place) => qc.setQueryData<Place[]>(keys.places(tripId), (old) => [...(old ?? []), place]),
  })
}

export function useUpdatePlace(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<Omit<Place, 'trip_id'>> & { id: string }) =>
      check<Place>(await supabase.from('pois').update(patch).eq('id', id).select(PLACE_COLUMNS).single()),
    // Optimistic, so dragging a pin or picking a category shows at once.
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: keys.places(tripId) })
      const previous = qc.getQueryData<Place[]>(keys.places(tripId))
      qc.setQueryData<Place[]>(keys.places(tripId), (old) => old?.map((p) => (p.id === id ? { ...p, ...patch } : p)))
      return { previous }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.places(tripId), ctx.previous)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.places(tripId) }),
  })
}

export function useDeletePlace(tripId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      check(await supabase.from('pois').delete().eq('id', id))
    },
    onSuccess: (_d, id) => qc.setQueryData<Place[]>(keys.places(tripId), (old) => old?.filter((p) => p.id !== id)),
  })
}
