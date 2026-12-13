import { insertVia, lineKm } from './geo'
import type { Leg, RouteMode } from './types'

export type LngLat = [number, number]
export type End = { lng: number; lat: number; label: string }

export type LegDraft = { mode: 'custom' | 'drawn'; points: LngLat[] }
export type LegEdit = { leg: Leg; from: End; to: End; draft: LegDraft | null }

/** Rough average used for the time of a drawn leg (no routing engine involved). */
const DRAWN_KMH = 60

/** What to store for a leg when the user saves. */
export function legPatch(edit: LegEdit, mode: RouteMode) {
  const { from, to, draft } = edit
  if (mode === 'drawn' && draft && draft.points.length > 0) {
    const coordinates = [[from.lng, from.lat], ...draft.points, [to.lng, to.lat]]
    const km = lineKm(coordinates)
    return {
      id: edit.leg.id,
      route_mode: 'drawn' as const,
      path: { type: 'LineString' as const, coordinates },
      distance_m: Math.round(km * 1000),
      duration_s: Math.round((km / DRAWN_KMH) * 3600),
    }
  }
  if (mode === 'custom' && draft && draft.points.length > 0) return { id: edit.leg.id, route_mode: 'custom' as const, via: draft.points }
  // No points: a via/drawn leg without points is just the fastest route.
  return { id: edit.leg.id, route_mode: (mode === 'no_highways' ? 'no_highways' : 'fastest') as RouteMode }
}

/** Start editing points: the leg's current via points or drawn line, else empty. */
export function startDraft(leg: Leg, mode: LegDraft['mode']): LegDraft {
  if (mode === 'custom' && leg.route_mode === 'custom') return { mode, points: leg.via ?? [] }
  if (mode === 'drawn' && leg.route_mode === 'drawn' && leg.path) {
    return { mode, points: leg.path.coordinates.slice(1, -1).map(([lng, lat]) => [lng, lat] as LngLat) }
  }
  return { mode, points: [] }
}

/** Add a clicked point: via points go where they lengthen the route least; drawn points are appended in order. */
export function addDraftPoint(edit: LegEdit, p: LngLat): LegDraft | null {
  const { draft, from, to } = edit
  if (!draft) return null
  if (draft.mode === 'drawn') return { ...draft, points: [...draft.points, p] }
  return { ...draft, points: insertVia([from.lng, from.lat], draft.points, [to.lng, to.lat], p) }
}
