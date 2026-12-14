import { haversineKm } from './geo'
import type { RouteMode, Transport } from './types'

/** In the order of the selector. */
export const TRANSPORTS: Transport[] = ['car', 'motorcycle', 'bus', 'bike', 'train', 'boat', 'plane']

export const TRANSPORT_EMOJI: Record<Transport, string> = {
  car: '🚗',
  bus: '🚌',
  plane: '✈️',
  motorcycle: '🏍️',
  bike: '🚲',
  boat: '🚢',
  train: '🚆',
}

/** Route modes that make sense for each transport ('fastest' is "automatic" off the road). */
export function modesFor(t: Transport): RouteMode[] {
  if (t === 'car' || t === 'bus' || t === 'motorcycle') return ['fastest', 'no_highways', 'custom', 'drawn']
  if (t === 'bike') return ['fastest', 'custom', 'drawn']
  return ['fastest', 'drawn']
}

/** Travelled on roads (or bike paths), so the road-routing options apply. */
export const onRoads = (t: Transport) => t !== 'plane' && t !== 'boat' && t !== 'train'

type LngLat = [number, number]

/**
 * A line from `a` to `b` bent sideways by `bend(t)` (a share of the length, t from 0 to 1). Worked out in a
 * flat projection scaled by latitude, so the shape looks the same everywhere. Crosses the antimeridian the
 * short way (longitudes past ±180 are fine for MapLibre).
 */
function bentLine(a: LngLat, b: LngLat, bend: (t: number) => number, steps = 64): number[][] {
  let bx = b[0]
  if (bx - a[0] > 180) bx -= 360
  else if (a[0] - bx > 180) bx += 360
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180) || 1
  const dx = (bx - a[0]) * k
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len === 0) return [a, b]
  // Unit normal, turned towards the nearer pole: like a great circle, the arc bows poleward.
  let nx = -dy / len
  let ny = dx / len
  const pole = (a[1] + b[1]) / 2 >= 0 ? 1 : -1
  if (ny * pole < 0) {
    nx = -nx
    ny = -ny
  }
  const out: number[][] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const off = bend(t) * len
    out.push([a[0] + (dx * t + nx * off) / k, a[1] + dy * t + ny * off])
  }
  out[out.length - 1] = [bx, b[1]]
  return out
}

/** A flight: a gentle arc, as a plane climbs away and comes down again. */
export const planeArc = (a: LngLat, b: LngLat) => bentLine(a, b, (t) => 0.15 * 4 * t * (1 - t))

/** A boat when no ferry line is known: an S curve, so it reads as a crossing and not a road. */
export const boatCurve = (a: LngLat, b: LngLat) => bentLine(a, b, (t) => 0.07 * Math.sin(2 * Math.PI * t))

/** Rough speeds for legs the app draws itself, in km/h, plus time on the ground for a flight. */
const PLANE_KMH = 800
const PLANE_GROUND_H = 0.5
const BOAT_KMH = 30

/** What to store for a leg the app draws itself, without a routing service. */
export function localRoute(t: 'plane' | 'boat', a: LngLat, b: LngLat) {
  const coordinates = t === 'plane' ? planeArc(a, b) : boatCurve(a, b)
  const km = haversineKm({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] })
  const hours = t === 'plane' ? PLANE_GROUND_H + km / PLANE_KMH : km / BOAT_KMH
  return {
    path: { type: 'LineString' as const, coordinates },
    distance_m: Math.round(km * 1000),
    duration_s: Math.round(hours * 3600),
    provider: t === 'plane' ? 'arc' : 'curve',
  }
}
