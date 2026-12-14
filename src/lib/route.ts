import { supabase } from './supabase'
import type { LineString, RouteMode, Transport } from './types'

export type RouteResult = { path: LineString; distance_m: number; duration_s: number; provider: string }
export class RoutingNotConfigured extends Error {}
export class NoRoute extends Error {}

export async function fetchRoute(
  from: [number, number],
  to: [number, number],
  mode: Extract<RouteMode, 'fastest' | 'no_highways'> = 'fastest',
  via: [number, number][] = [],
  transport: Exclude<Transport, 'plane'> = 'car',
): Promise<RouteResult> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/route', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ from, to, mode, via, transport }),
  })
  const body = await res.json().catch(() => ({}))
  if (res.status === 503) throw new RoutingNotConfigured('routing_not_configured')
  if (res.status === 422) throw new NoRoute(body.message ?? 'no_route')
  if (!res.ok) throw new Error(body.message ?? `route ${res.status}`)
  return body as RouteResult
}
