import type { DayPlan } from './days'
import { haversineKm, simplifyLine } from './geo'
import { pairKey } from './itinerary'
import type { Transport } from './types'

/** How fast the replay moves, in km of the trip per second of replay. */
export type ReplaySpeeds = {
  /** Legs of the main route. */
  main: number
  /** Day-trip legs. */
  day: number
  /** A flight starts and ends at its leg's speed and reaches this multiple of it halfway. */
  planePeak: number
}
export const REPLAY_SPEEDS: ReplaySpeeds = { main: 40, day: 20, planePeak: 2 }
/** Seconds before the trace starts (the camera moves to the day) and after it ends (a pause). */
const LEAD_S = 0.8
const HOLD_S = 1.2
/** Shortest drawing time of a day, so a short hop is still seen. */
const MIN_DRAW_S = 1.5
/** Seconds the trace takes to speed up at the start of a day, and to slow down at the end. */
const RAMP_S = 0.6
/** Seconds a day with no driving (a free day at a base) lasts. */
const FREE_DAY_S = 3

type LegLike = {
  from_stop_id: string
  to_stop_id: string
  distance_m: number | null
  path: { coordinates: number[][] } | null
  transport?: Transport
}

export type ReplaySegment = {
  fromId: string
  toId: string
  kind: 'main' | 'day'
  /** How the leg was travelled: the icon that moves along it. */
  transport: Transport
  coords: number[][]
  /** Cumulative geometric length along `coords`, in km (same length as coords). */
  cum: number[]
  /** Distance shown on the odometer for this segment (the leg's road distance when known), in km. */
  km: number
  /** Odometer value at the start of the segment, in km. */
  kmBefore: number
  /** Share of the day's drawing time where this segment starts and ends (0..1). */
  t0: number
  t1: number
}

export type ReplayDay = {
  plan: DayPlan
  segments: ReplaySegment[]
  /** Index of this day's first segment in the trip-wide list. */
  firstSegment: number
  /** Distance travelled that day (odometer), in km. */
  km: number
}

export type Replay = {
  days: ReplayDay[]
  segments: ReplaySegment[]
  /** The first stop of the trip, shown from the start. */
  startId: string | null
  totalKm: number
}

/** Prepare the trip for replay: every leg of every day, in the order it was driven. */
export function buildReplay(days: DayPlan[], legs: LegLike[]): Replay {
  const byPair = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))
  const segments: ReplaySegment[] = []
  let odometer = 0
  const out = days.map((plan) => {
    const firstSegment = segments.length
    const own: ReplaySegment[] = []
    for (const p of plan.pairs) {
      const leg = byPair.get(pairKey(p.from.id, p.to.id))
      // Fewer points keep each frame cheap; ~50 m tolerance is invisible at trip zoom levels.
      const raw = leg?.path?.coordinates ?? [[p.from.lng, p.from.lat], [p.to.lng, p.to.lat]]
      const coords = simplifyLine(raw, 0.0005)
      const cum = [0]
      for (let i = 1; i < coords.length; i++)
        cum.push(cum[i - 1] + haversineKm({ lng: coords[i - 1][0], lat: coords[i - 1][1] }, { lng: coords[i][0], lat: coords[i][1] }))
      const km = leg?.distance_m != null ? leg.distance_m / 1000 : cum[cum.length - 1]
      own.push({ fromId: p.from.id, toId: p.to.id, kind: p.kind, transport: leg?.transport ?? 'car', coords, cum, km, kmBefore: odometer, t0: 0, t1: 0 })
      odometer += km
    }
    // Each segment's share of the day's distance (the timing per leg's speed is in profileOf).
    const dayKm = own.reduce((s, x) => s + x.km, 0)
    let acc = 0
    for (const s of own) {
      s.t0 = dayKm > 0 ? acc / dayKm : 0
      acc += s.km
      s.t1 = dayKm > 0 ? acc / dayKm : 1
    }
    segments.push(...own)
    return { plan, segments: own, firstSegment, km: dayKm }
  })
  return { days: out, segments, startId: days[0]?.from?.id ?? days[0]?.to.id ?? null, totalKm: odometer }
}

export type ReplayFrame = {
  dayIndex: number
  /** Progress through the current day, 0..1. */
  dayProgress: number
  /** How much of the day's trace is drawn, 0..1 (eased; 0 during the lead, 1 during the pause). */
  draw: number
  /** Segments drawn in full (trip-wide count, from the first). */
  doneCount: number
  /** The segment being drawn, cut at the current position. */
  head: {
    coords: number[][]
    kind: 'main' | 'day'
    transport: Transport
    bearing: number
    /** Index of the segment within the day, and of the vertex just before the point. */
    seg: number
    vertex: number
  } | null
  /** Where the trace is now. */
  point: [number, number] | null
  odometerKm: number
  /** Stops reached so far. */
  reached: Set<string>
  /** Stops reached during the current day (shown with their name). */
  reachedToday: Set<string>
  ended: boolean
}


/** Index of the vertex at or before `km` along a segment. */
function vertexBefore(cum: number[], km: number) {
  let lo = 0
  let hi = cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= km) lo = mid
    else hi = mid
  }
  return lo
}

/** The point `km` along a segment. */
function pointAlong(seg: ReplaySegment, km: number): [number, number] {
  const { coords, cum } = seg
  if (km <= 0) return [coords[0][0], coords[0][1]]
  if (km >= cum[cum.length - 1]) {
    const last = coords[coords.length - 1]
    return [last[0], last[1]]
  }
  const lo = vertexBefore(cum, km)
  const f = (km - cum[lo]) / (cum[lo + 1] - cum[lo] || 1)
  const a = coords[lo]
  const b = coords[lo + 1]
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
}

/** Direction of travel `km` along a segment, in degrees clockwise from north. */
function bearingAt(seg: ReplaySegment, km: number) {
  const { coords, cum } = seg
  if (coords.length < 2) return 0
  const lo = Math.min(vertexBefore(cum, Math.max(0, km)), coords.length - 2)
  const [a, b] = [coords[lo], coords[lo + 1]]
  const k = Math.cos((a[1] * Math.PI) / 180)
  return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI
}

/** Where the trace is when `draw` (0..1) of the day is drawn. */
export function dayPointAt(day: ReplayDay, draw: number): [number, number] | null {
  const segs = day.segments
  if (segs.length === 0) return null
  const d = Math.min(1, Math.max(0, draw))
  const seg = segs.find((s) => d <= s.t1) ?? segs[segs.length - 1]
  const f = Math.min(1, Math.max(0, (d - seg.t0) / (seg.t1 - seg.t0 || 1)))
  return pointAlong(seg, f * seg.cum[seg.cum.length - 1])
}

/** Length of the day's lines on the map, in km. */
export const dayLineKm = (day: ReplayDay) => day.segments.reduce((sum, s) => sum + s.cum[s.cum.length - 1], 0)

/** Cut a line at `km` along it; returns the part before and the point there. */
function cutAt(seg: ReplaySegment, km: number): { coords: number[][]; point: [number, number] } {
  const { coords, cum } = seg
  if (km <= 0) return { coords: [coords[0]], point: [coords[0][0], coords[0][1]] }
  const total = cum[cum.length - 1]
  if (km >= total) {
    const last = coords[coords.length - 1]
    return { coords, point: [last[0], last[1]] }
  }
  const lo = vertexBefore(cum, km)
  const hi = lo + 1
  const f = (km - cum[lo]) / (cum[hi] - cum[lo] || 1)
  const a = coords[lo]
  const b = coords[hi]
  const point: [number, number] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
  return { coords: [...coords.slice(0, lo + 1), point], point }
}

/** Steps a flight is cut into to follow its changing speed. */
const PLANE_STEPS = 48

/**
 * The day's drive as a table of (seconds, share of the day drawn), at the speed of each leg: day-trip legs at
 * their own speed, flights speeding up to `planePeak` times it halfway and slowing down again.
 */
type Profile = { times: number[]; draws: number[]; total: number }
const profiles = new WeakMap<ReplayDay, { key: string; profile: Profile }>()

function profileOf(day: ReplayDay, speeds: ReplaySpeeds): Profile {
  const key = `${speeds.main}|${speeds.day}|${speeds.planePeak}`
  const cached = profiles.get(day)
  if (cached?.key === key) return cached.profile
  const times = [0]
  const draws = [0]
  let t = 0
  for (const s of day.segments) {
    const base = Math.max(0.1, s.kind === 'day' ? speeds.day : speeds.main)
    const steps = s.transport === 'plane' ? PLANE_STEPS : 1
    for (let i = 0; i < steps; i++) {
      // Speed at the middle of the step: 1 at the ends, planePeak in the middle (a sine in between).
      const boost = s.transport === 'plane' ? 1 + (Math.max(1, speeds.planePeak) - 1) * Math.sin(Math.PI * ((i + 0.5) / steps)) : 1
      t += s.km / steps / (base * boost)
      times.push(t)
      draws.push(s.t0 + ((s.t1 - s.t0) * (i + 1)) / steps)
    }
  }
  const profile = { times, draws, total: t }
  profiles.set(day, { key, profile })
  return profile
}

/** Share of the day drawn after `sec` seconds of steady driving. */
function drawAtTime(p: Profile, sec: number) {
  const { times, draws } = p
  if (sec <= 0) return 0
  if (sec >= p.total) return 1
  let lo = 0
  let hi = times.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= sec) lo = mid
    else hi = mid
  }
  const f = (sec - times[lo]) / (times[hi] - times[lo] || 1)
  return draws[lo] + (draws[hi] - draws[lo]) * f
}

/** How long a day lasts, in seconds: a lead, the drive at each leg's speed, and a pause. */
export function dayTiming(day: ReplayDay | undefined, speeds: ReplaySpeeds) {
  if (!day || day.segments.length === 0) return { lead: 0, draw: 0, hold: FREE_DAY_S, total: FREE_DAY_S }
  // The ramps at each end take RAMP_S in all, so the steady part runs at exactly the chosen speeds.
  const draw = Math.max(MIN_DRAW_S, profileOf(day, speeds).total + RAMP_S)
  return { lead: LEAD_S, draw, hold: HOLD_S, total: LEAD_S + draw + HOLD_S }
}

/**
 * Share of the drive done at share `t` of its time: steady speed, speeding up over the first `r` of the
 * time and slowing down over the last `r` (a trapezoid of speed).
 */
function ramp(t: number, r: number) {
  if (r <= 0) return t
  const v = 1 / (1 - r)
  if (t < r) return (v * t * t) / (2 * r)
  if (t > 1 - r) return 1 - (v * (1 - t) * (1 - t)) / (2 * r)
  return v * (t - r / 2)
}

/**
 * The replay at a position measured in days: 2.5 is halfway through the third day. After a short lead (for
 * the camera) the trace moves at each leg's speed, easing in and out, then pauses.
 */
export function replayFrame(replay: Replay, position: number, speeds: ReplaySpeeds = REPLAY_SPEEDS): ReplayFrame {
  const n = replay.days.length
  const reached = new Set<string>()
  const reachedToday = new Set<string>()
  if (replay.startId) reached.add(replay.startId)
  if (n === 0) return { dayIndex: 0, dayProgress: 0, draw: 0, doneCount: 0, head: null, point: null, odometerKm: 0, reached, reachedToday, ended: true }

  const ended = position >= n
  const dayIndex = Math.min(n - 1, Math.max(0, Math.floor(position)))
  const dayProgress = ended ? 1 : position - dayIndex
  const day = replay.days[dayIndex]

  for (const d of replay.days.slice(0, dayIndex)) for (const s of d.segments) reached.add(s.fromId).add(s.toId)
  // Days at a base: the base counts as reached (it was, the evening before).
  if (day.plan.kind === 'stay') {
    reached.add(day.plan.to.id)
    reachedToday.add(day.plan.to.id)
  }
  if (day.plan.from) reached.add(day.plan.from.id)

  const timing = dayTiming(day, speeds)
  const drawT = timing.draw > 0 ? Math.min(1, Math.max(0, (dayProgress * timing.total - timing.lead) / timing.draw)) : 1
  // Eased time, then the distance covered by then at each leg's speed.
  const eased = ramp(drawT, Math.min(0.5, RAMP_S / (timing.draw || 1)))
  // (A short hop stretched to MIN_DRAW_S keeps the same relative speeds.)
  const profile = profileOf(day, speeds)
  const draw = day.segments.length && profile.total > 0 ? drawAtTime(profile, eased * profile.total) : eased
  let doneCount = day.firstSegment
  let head: ReplayFrame['head'] = null
  let point: ReplayFrame['point'] = null
  let odometerKm = day.segments[0]?.kmBefore ?? (dayIndex > 0 ? lastKm(replay, dayIndex) : 0)

  for (const [si, s] of day.segments.entries()) {
    if (draw >= s.t1) {
      doneCount++
      reached.add(s.fromId).add(s.toId)
      reachedToday.add(s.toId)
      odometerKm = s.kmBefore + s.km
      const last = s.coords[s.coords.length - 1]
      point = [last[0], last[1]]
      continue
    }
    if (draw > s.t0) {
      const f = (draw - s.t0) / (s.t1 - s.t0 || 1)
      const cut = cutAt(s, f * s.cum[s.cum.length - 1])
      head = {
        coords: cut.coords,
        kind: s.kind,
        transport: s.transport,
        bearing: bearingAt(s, f * s.cum[s.cum.length - 1]),
        seg: si,
        vertex: cut.coords.length - 2,
      }
      point = cut.point
      odometerKm = s.kmBefore + f * s.km
      reached.add(s.fromId)
    } else if (!point) {
      point = [s.coords[0][0], s.coords[0][1]]
    }
    break
  }
  if (day.plan.kind === 'travel' && day.segments.length === 0) reached.add(day.plan.to.id)
  return { dayIndex, dayProgress, draw, doneCount, head, point, odometerKm, reached, reachedToday, ended }
}

function lastKm(replay: Replay, dayIndex: number) {
  for (let i = dayIndex - 1; i >= 0; i--) {
    const segs = replay.days[i].segments
    if (segs.length) return segs[segs.length - 1].kmBefore + segs[segs.length - 1].km
  }
  return 0
}

/** Seconds the given day lasts at these speeds. */
export const dayDuration = (replay: Replay, dayIndex: number, speeds: ReplaySpeeds) => dayTiming(replay.days[dayIndex], speeds).total
