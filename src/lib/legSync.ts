import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { keys, LEG_COLUMNS } from './api'
import { fetchRoute, NoRoute, RoutingNotConfigured } from './route'
import { supabase } from './supabase'
import { buildItinerary, pairKey } from './itinerary'
import { localRoute } from './transport'
import type { DayTrip, Leg, Stop } from './types'

/** Modes the app computes itself. Other modes (custom, drawn, imported: M4/M7) are never replaced automatically. */
const AUTO_MODES = new Set<Leg['route_mode']>(['fastest', 'no_highways'])
/** Modes routed by the server: a leg in one of these with no result yet (computed_at null) is waiting for a route. */
const ROUTED_MODES = new Set<Leg['route_mode']>(['fastest', 'no_highways', 'custom'])
const needsRoute = (l: Leg) => ROUTED_MODES.has(l.route_mode) && l.computed_at == null


export type LegSyncStatus = {
  /** Legs still waiting for a route. */
  pending: number
  /** Routing is not set up (no ORS_API_KEY). */
  unconfigured: boolean
  /** Last unexpected error (network, quota...). Per-leg "no route" errors are stored on the leg. */
  error: string | null
}

/**
 * Keeps a trip's legs in step with its stops: every pair of consecutive main-route stops, and each
 * hop of a day trip (base -> A -> B -> base), gets a leg with a
 * stored route, legs between stops that are no longer neighbours are removed. Only the legs that
 * changed are computed; stored routes are never recomputed just because the page was opened.
 */
export function useLegSync(
  tripId: string,
  stops: Stop[] | undefined,
  dayTrips: DayTrip[] | undefined,
  legs: Leg[] | undefined,
): LegSyncStatus {
  const qc = useQueryClient()
  const running = useRef(false)
  // After an unexpected error, don't retry until the stops change (avoids hammering the API).
  const blockedFor = useRef<string | null>(null)
  const [status, setStatus] = useState<LegSyncStatus>({ pending: 0, unconfigured: false, error: null })

  useEffect(() => {
    if (!stops || !dayTrips || !legs || running.current) return
    const { pairs: wanted } = buildItinerary(stops, dayTrips)
    const signature =
      wanted.map((p) => `${p.from.id}@${p.from.lng},${p.from.lat}>${p.to.id}@${p.to.lng},${p.to.lat}`).join('|') +
      '#' + legs.filter(needsRoute).map((l) => `${l.id}:${l.transport}:${l.route_mode}:${JSON.stringify(l.via)}`).join('|')
    if (blockedFor.current === signature) return
    blockedFor.current = null

    const wantedKeys = new Set(wanted.map((p) => pairKey(p.from.id, p.to.id)))
    const existing = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))

    const stale = legs.filter((l) => AUTO_MODES.has(l.route_mode) && !wantedKeys.has(pairKey(l.from_stop_id, l.to_stop_id)))
    // Pairs without a leg, and legs whose route mode was changed (waiting for a route).
    const missing = wanted.flatMap((p) => {
      const leg = existing.get(pairKey(p.from.id, p.to.id))
      return !leg || needsRoute(leg) ? [{ ...p, leg }] : []
    })
    if (stale.length === 0 && missing.length === 0) return

    running.current = true
    setStatus({ pending: missing.length, unconfigured: false, error: null })

    void (async () => {
      try {
        if (stale.length > 0) {
          const { error } = await supabase.from('legs').delete().in('id', stale.map((l) => l.id))
          if (error) throw new Error(error.message)
        }
        let left = missing.length
        for (const { from, to, leg } of missing) {
          const mode = leg?.route_mode ?? 'fastest'
          const transport = leg?.transport ?? 'car'
          const a: [number, number] = [from.lng, from.lat]
          const b: [number, number] = [to.lng, to.lat]
          let row: Partial<Leg> & { trip_id: string; from_stop_id: string; to_stop_id: string }
          try {
            const route =
              transport === 'plane'
                ? localRoute('plane', a, b)
                : await fetchRoute(a, b, mode === 'no_highways' ? 'no_highways' : 'fastest', mode === 'custom' ? (leg?.via ?? []) : [], transport).catch(
                    (err) => {
                      // No ferry line between the two: a boat still gets a crossing, drawn as a curve.
                      if (transport === 'boat' && err instanceof NoRoute) return localRoute('boat', a, b)
                      throw err
                    },
                  )
            row = {
              trip_id: tripId,
              from_stop_id: from.id,
              to_stop_id: to.id,
              route_mode: mode,
              path: route.path,
              distance_m: route.distance_m,
              duration_s: route.duration_s,
              provider: route.provider,
              computed_at: new Date().toISOString(),
              error: null,
            }
          } catch (err) {
            if (!(err instanceof NoRoute)) throw err
            // Store the failure so it isn't retried on every visit; the leg shows a straight line.
            row = {
              trip_id: tripId,
              from_stop_id: from.id,
              to_stop_id: to.id,
              route_mode: mode,
              path: null,
              provider: transport === 'train' ? 'rail' : 'ors',
              computed_at: new Date().toISOString(),
              error: err.message,
            }
          }
          const { error } = leg
            ? await supabase.from('legs').update(row).eq('id', leg.id)
            : await supabase
                .from('legs')
                .upsert(row, { onConflict: 'from_stop_id,to_stop_id', ignoreDuplicates: true })
                .select(LEG_COLUMNS)
          if (error) throw new Error(error.message)
          setStatus((s) => ({ ...s, pending: --left }))
        }
      } catch (err) {
        blockedFor.current = signature
        setStatus({
          pending: 0,
          unconfigured: err instanceof RoutingNotConfigured,
          error: err instanceof RoutingNotConfigured ? null : err instanceof Error ? err.message : String(err),
        })
      } finally {
        running.current = false
        // Refetch: if stops changed while this ran, the effect runs again with fresh data.
        await qc.invalidateQueries({ queryKey: keys.legs(tripId) })
        void qc.invalidateQueries({ queryKey: keys.trips })
      }
    })()
  }, [tripId, stops, dayTrips, legs, qc])

  return status
}

/** Delete a leg so the sync computes it again (used for "retry" on a failed leg). */
export async function recomputeLeg(qc: ReturnType<typeof useQueryClient>, tripId: string, legId: string) {
  const { error } = await supabase.from('legs').delete().eq('id', legId)
  if (error) throw new Error(error.message)
  await qc.invalidateQueries({ queryKey: keys.legs(tripId) })
}
