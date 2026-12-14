/**
 * M7 import: Google Timeline (old Takeout "Semantic Location History", the newer on-device Timeline.json from
 * Android and iOS) and GPX tracks. Parsing runs in a Web Worker (import.worker.ts); planning runs on the page
 * each time the range or a checkbox changes. Nothing here talks to the server: only the plan is saved.
 */
import { haversineKm, simplifyLine } from './geo'
import { pairKey } from './itinerary'

/** A stay somewhere. Times in ms; offset = local time minus UTC, in minutes. */
export type Visit = { start: number; end: number; lng: number; lat: number; offset: number; name?: string; type?: string }
/** A movement without per-point times (Timeline activities): start, optional waypoints, end. */
export type Move = { start: number; end: number; points: number[][] }
export type Track = {
  source: 'gpx' | 'google_timeline'
  files: string[]
  visits: Visit[]
  moves: Move[]
  /** Points with a time: [t, lng, lat], sorted by t. */
  points: number[][]
  /** Periods away from home found in the data, most recent first. */
  trips: { from: string; to: string; nights: number }[]
  first: string | null
  last: string | null
}

export class ImportError extends Error {}

const DAY = 86_400_000
const SAME_PLACE_KM = 0.3

// ---------- small helpers ----------

function tzOffset(iso: string | undefined, t: number): number {
  const m = iso?.match(/([+-])(\d{2}):?(\d{2})$/)
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
  // "Z" or no zone (GPX, old Takeout): the device's own zone at that moment.
  return -new Date(t).getTimezoneOffset()
}

function time(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v)
  return typeof v === 'string' ? Date.parse(v) : NaN
}

/** "-34.6037°, -58.3816°" (Android) or "geo:-34.6037,-58.3816" (iOS) → [lng, lat]. */
function latLng(s: unknown): number[] | null {
  const text = typeof s === 'string' ? s : (s as { latLng?: string } | undefined)?.latLng
  const m = text?.match(/(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)/)
  return m ? [Number(m[2]), Number(m[1])] : null
}

const e7 = (lat: unknown, lng: unknown): number[] | null =>
  typeof lat === 'number' && typeof lng === 'number' ? [lng / 1e7, lat / 1e7] : null

const km = (a: number[], b: number[]) => haversineKm({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] })

/** Local day number (days since 1970-01-01 in local time). */
const localDay = (t: number, offset: number) => Math.floor((t + offset * 60_000) / DAY)
const dayNumber = (iso: string) => Math.floor(Date.parse(iso) / DAY)
const isoOfDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

/** Nights a stay covers: night D (the evening of local day D) counts when the stay includes 03:00 the next morning. */
function nightsOf(v: Pick<Visit, 'start' | 'end' | 'offset'>): number[] {
  const out: number[] = []
  for (let d = localDay(v.start, v.offset) - 1; d <= localDay(v.end, v.offset); d++) {
    const at = (d + 1) * DAY + 3 * 3_600_000 - v.offset * 60_000
    if (v.start <= at && at <= v.end) out.push(d)
  }
  return out
}

// ---------- parsers ----------

type Parsed = { visits: Visit[]; moves: Move[]; points: number[][] }

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

function parseSemanticHistory(json: Json): Parsed {
  const out: Parsed = { visits: [], moves: [], points: [] }
  for (const o of json.timelineObjects ?? []) {
    const pv = o.placeVisit
    if (pv) {
      const loc = pv.location ?? {}
      const p = e7(loc.latitudeE7, loc.longitudeE7) ?? e7(pv.centerLatE7, pv.centerLngE7)
      const startRaw = pv.duration?.startTimestamp ?? pv.duration?.startTimestampMs
      const start = time(startRaw)
      const end = time(pv.duration?.endTimestamp ?? pv.duration?.endTimestampMs)
      if (p && Number.isFinite(start) && Number.isFinite(end))
        out.visits.push({ start, end, lng: p[0], lat: p[1], offset: tzOffset(typeof startRaw === 'string' ? startRaw : undefined, start), name: loc.name || undefined, type: loc.semanticType })
    }
    const seg = o.activitySegment
    if (seg) {
      const start = time(seg.duration?.startTimestamp ?? seg.duration?.startTimestampMs)
      const end = time(seg.duration?.endTimestamp ?? seg.duration?.endTimestampMs)
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue
      for (const pt of seg.simplifiedRawPath?.points ?? []) {
        const p = e7(pt.latE7, pt.lngE7)
        const t = time(pt.timestamp ?? pt.timestampMs)
        if (p && Number.isFinite(t)) out.points.push([t, p[0], p[1]])
      }
      const pts = [
        e7(seg.startLocation?.latitudeE7, seg.startLocation?.longitudeE7),
        ...(seg.waypointPath?.waypoints ?? []).map((w: Json) => e7(w.latE7, w.lngE7)),
        e7(seg.endLocation?.latitudeE7, seg.endLocation?.longitudeE7),
      ].filter((p): p is number[] => p != null)
      out.moves.push({ start, end, points: pts })
    }
  }
  return out
}

/** The newer on-device export: Android ({ semanticSegments }) or iOS (a bare array of the same segments). */
function parseTimeline(segments: Json[]): Parsed {
  const out: Parsed = { visits: [], moves: [], points: [] }
  for (const s of segments) {
    const start = time(s.startTime)
    const end = time(s.endTime)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const offset = typeof s.startTimeTimezoneUtcOffsetMinutes === 'number' ? s.startTimeTimezoneUtcOffsetMinutes : tzOffset(s.startTime, start)
    if (s.visit) {
      // Level 0 only: deeper levels are places inside it (a shop in a mall), the same time again.
      if (Number(s.visit.hierarchyLevel ?? 0) !== 0) continue
      const c = s.visit.topCandidate ?? {}
      const p = latLng(c.placeLocation)
      if (p) out.visits.push({ start, end, lng: p[0], lat: p[1], offset, type: c.semanticType })
    } else if (s.activity) {
      const a = latLng(s.activity.start)
      const b = latLng(s.activity.end)
      if (a && b) out.moves.push({ start, end, points: [a, b] })
    } else if (Array.isArray(s.timelinePath)) {
      for (const pt of s.timelinePath) {
        const p = latLng(pt.point)
        const t = pt.time != null ? time(pt.time) : start + Number(pt.durationMinutesOffsetFromStartTime ?? 0) * 60_000
        if (p && Number.isFinite(t)) out.points.push([t, p[0], p[1]])
      }
    }
  }
  return out
}

/** GPX: track points (stays are found where the track stands still), plus named waypoints with a time. */
function parseGpx(text: string, minMinutes = 20): Parsed {
  const out: Parsed = { visits: [], moves: [], points: [] }
  const attr = (s: string, name: string) => s.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`))?.[1]
  const re = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g
  for (let m; (m = re.exec(text)); ) {
    const lat = Number(attr(m[1], 'lat'))
    const lng = Number(attr(m[1], 'lon'))
    const t = time(m[2]?.match(/<time>([^<]+)<\/time>/)?.[1])
    if (Number.isFinite(lat) && Number.isFinite(lng) && Number.isFinite(t)) out.points.push([t, lng, lat])
  }
  if (out.points.length === 0 && /<trkpt\b/.test(text)) throw new ImportError('gpx_no_times')
  out.points.sort((a, b) => a[0] - b[0])
  out.visits = stays(out.points, minMinutes)
  return out
}

/** Where a timed track stands still (or stops recording) for minMinutes within ~150 m. */
function stays(points: number[][], minMinutes: number): Visit[] {
  const out: Visit[] = []
  let i = 0
  while (i < points.length) {
    let j = i
    while (j + 1 < points.length && km(points[i].slice(1), points[j + 1].slice(1)) < 0.15) j++
    if (points[j][0] - points[i][0] >= minMinutes * 60_000) {
      const slice = points.slice(i, j + 1)
      const lng = slice.reduce((s, p) => s + p[1], 0) / slice.length
      const lat = slice.reduce((s, p) => s + p[2], 0) / slice.length
      out.push({ start: points[i][0], end: points[j][0], lng, lat, offset: tzOffset(undefined, points[i][0]) })
      i = j + 1
    } else i++
  }
  return out
}

export function parseFiles(files: { name: string; text: string }[]): Track {
  const all: Parsed = { visits: [], moves: [], points: [] }
  let gpx = 0
  for (const f of files) {
    const text = f.text.replace(/^﻿/, '')
    let part: Parsed
    if (/\.gpx$/i.test(f.name) || text.trimStart().startsWith('<')) {
      part = parseGpx(text)
      gpx++
    } else {
      let json: Json
      try {
        json = JSON.parse(text)
      } catch {
        throw new ImportError('unknown_format')
      }
      if (Array.isArray(json)) part = parseTimeline(json)
      else if (Array.isArray(json.semanticSegments)) part = parseTimeline(json.semanticSegments)
      else if (Array.isArray(json.timelineObjects)) part = parseSemanticHistory(json)
      else if (Array.isArray(json.locations)) throw new ImportError('raw_history')
      else throw new ImportError('unknown_format')
    }
    all.visits.push(...part.visits)
    all.moves.push(...part.moves)
    for (const p of part.points) all.points.push(p)
  }
  if (gpx > 0 && gpx < files.length) throw new ImportError('mixed_formats')
  all.visits.sort((a, b) => a.start - b.start)
  all.moves.sort((a, b) => a.start - b.start)
  all.points.sort((a, b) => a[0] - b[0])
  if (all.visits.length === 0 && all.points.length === 0) throw new ImportError('empty')

  let min = Infinity
  let max = -Infinity
  for (const v of all.visits) {
    min = Math.min(min, v.start)
    max = Math.max(max, v.end)
  }
  if (all.points.length) {
    min = Math.min(min, all.points[0][0])
    max = Math.max(max, all.points[all.points.length - 1][0])
  }
  const offset = all.visits[0]?.offset ?? tzOffset(undefined, min)
  const first = isoOfDay(localDay(min, offset))
  const last = isoOfDay(localDay(max, offset))
  return {
    source: gpx > 0 ? 'gpx' : 'google_timeline',
    files: files.map((f) => f.name),
    ...all,
    trips: findTrips(all.visits, first, last),
    first,
    last,
  }
}

// ---------- places and trips ----------

/** Greedy clustering: visits within ~300 m of a cluster's first visit share its index. */
function clusterer() {
  const centers: number[][] = []
  return (p: { lng: number; lat: number }) => {
    // Recent clusters first: consecutive visits are usually near each other.
    for (let i = centers.length - 1; i >= 0; i--) if (km(centers[i], [p.lng, p.lat]) < SAME_PLACE_KM) return i
    centers.push([p.lng, p.lat])
    return centers.length - 1
  }
}

/**
 * Periods away from home: runs of nights not spent at the place with the most nights. Without a clear home
 * (a GPX of one trip, a short export) the file is one trip, less the nights at its first and last place.
 */
function findTrips(visits: Visit[], first: string, last: string): Track['trips'] {
  const clusterOf = clusterer()
  const night = new Map<number, number>()
  const count = new Map<number, number>()
  for (const v of visits) {
    const nights = nightsOf(v)
    if (nights.length === 0) continue
    const c = clusterOf(v)
    for (const d of nights) {
      night.set(d, c)
      count.set(c, (count.get(c) ?? 0) + 1)
    }
  }
  const [home, homeNights] = [...count].sort((a, b) => b[1] - a[1])[0] ?? []
  // A home is a place with a good share of the nights over more than a few weeks of data.
  const days = night.size ? Math.max(...night.keys()) - Math.min(...night.keys()) : 0
  if (home == null || days < 21 || homeNights < night.size * 0.3) {
    const sorted = [...night.keys()].sort((a, b) => a - b)
    const firstPlace = visits.length ? clusterOf(visits[0]) : -1
    const lastPlace = visits.length ? clusterOf(visits[visits.length - 1]) : -1
    const from = sorted.find((d) => night.get(d) !== firstPlace)
    const to = sorted.findLast((d) => night.get(d) !== lastPlace)
    if (from == null || to == null || from > to) return [{ from: first, to: last, nights: night.size }]
    return [{ from: isoOfDay(from), to: isoOfDay(to + 1), nights: sorted.filter((d) => d >= from && d <= to).length }]
  }
  const trips: Track['trips'] = []
  // Current run of nights away: [first night, last night, count]; nights at home end it.
  let run: number[] | null = null
  for (const d of [...night.keys()].sort((x, y) => x - y)) {
    const away = night.get(d) !== home
    if (away && run && d - run[1] <= 2) {
      run = [run[0], d, run[2] + 1]
      continue
    }
    if (run) trips.push({ from: isoOfDay(run[0]), to: isoOfDay(run[1] + 1), nights: run[2] })
    run = away ? [d, d, 1] : null
  }
  if (run) trips.push({ from: isoOfDay(run[0]), to: isoOfDay(run[1] + 1), nights: run[2] })
  return trips.reverse().slice(0, 40)
}

// ---------- planning ----------

export type Candidate = Visit & {
  /** Stable id for the checkbox: start time of the first merged visit. */
  key: string
  /** Nights inside the range (local day numbers). */
  nights: number[]
  included: boolean
}

export type PlanStop = {
  id: string
  position: number
  day_trip_id: string | null
  name: string | null
  /** Google's place type, when there is no name (HOME, WORK…). */
  type: string | null
  lng: number
  lat: number
  nights: number
  kind: 'start' | 'pass' | 'overnight' | 'end'
  /** Null for the start (left from) and the end (arrived at). */
  arrive_at: string | null
  depart_at: string | null
  /** Candidate keys that make up this stop. */
  keys: string[]
}
export type PlanDayTrip = { id: string; base_stop_id: string; position: number; stay_day: number }
export type PlanLeg = { from_stop_id: string; to_stop_id: string; path: number[][] | null; distance_m: number | null; duration_s: number }
export type Plan = { candidates: Candidate[]; stops: PlanStop[]; dayTrips: PlanDayTrip[]; legs: PlanLeg[] }

export type PlanOptions = { from: string; to: string; minMinutes: number; excluded: Set<string> }

type Item = { cluster: number; start: number; end: number; lng: number; lat: number; offset: number; name?: string; type?: string; nights: Set<number>; keys: string[] }

/** Stays in the range, long enough, with consecutive stays at the same place merged. */
export function candidates(track: Track, o: Omit<PlanOptions, 'excluded'>): Visit[] {
  const fromDay = dayNumber(o.from)
  const toDay = dayNumber(o.to)
  const out: Visit[] = []
  for (const v of track.visits) {
    if (localDay(v.end, v.offset) < fromDay || localDay(v.start, v.offset) > toDay) continue
    if (v.end - v.start < o.minMinutes * 60_000) continue
    const last = out[out.length - 1]
    if (last && km([last.lng, last.lat], [v.lng, v.lat]) < SAME_PLACE_KM && v.start - last.end < 6 * 3_600_000) {
      out[out.length - 1] = { ...last, end: Math.max(last.end, v.end), name: last.name ?? v.name, type: last.type ?? v.type }
    } else out.push({ ...v })
  }
  return out
}

/**
 * Turn the stays of a date range into an itinerary. A place where a night is spent becomes an overnight stop;
 * outings that come back to it before the next night elsewhere become day trips from it; other stays are
 * stops on the way. Legs carry the recorded path between the stops when there is one.
 */
export function buildPlan(track: Track, o: PlanOptions, newId: () => string = () => crypto.randomUUID()): Plan {
  const fromDay = dayNumber(o.from)
  const toDay = dayNumber(o.to)
  const cands: Candidate[] = candidates(track, o).map((v) => ({
    ...v,
    key: String(v.start),
    // The night before the first day is spent at home, and so is the night after the last one.
    nights: nightsOf(v).filter((d) => d >= fromDay && d < toDay),
    included: !o.excluded.has(String(v.start)),
  }))

  const clusterOf = clusterer()
  const seq: Item[] = []
  for (const c of cands) {
    if (!c.included) continue
    const cluster = clusterOf(c)
    const last = seq[seq.length - 1]
    if (last && last.cluster === cluster) {
      last.end = c.end
      c.nights.forEach((d) => last.nights.add(d))
      last.keys.push(c.key)
      last.name ??= c.name
      continue
    }
    seq.push({ cluster, start: c.start, end: c.end, lng: c.lng, lat: c.lat, offset: c.offset, name: c.name, type: c.type, nights: new Set(c.nights), keys: [c.key] })
  }

  type Main = Item & { arrive: number; depart: number; dayTrips: { items: Item[]; leftAt: number; backAt: number }[] }
  const main: Main[] = []
  const pushMain = (it: Item) => main.push({ ...it, nights: new Set(it.nights), arrive: it.start, depart: it.end, dayTrips: [] })
  let base: Main | null = null
  let pending: Item[] = []
  for (const it of seq) {
    if (base && it.cluster === base.cluster) {
      if (pending.length) base.dayTrips.push({ items: pending, leftAt: base.depart, backAt: it.start })
      pending = []
      base.depart = it.end
      it.nights.forEach((d) => base!.nights.add(d))
      base.keys.push(...it.keys)
      continue
    }
    if (it.nights.size > 0 || !base) {
      // Moving on: stops since leaving the base were on the way.
      pending.forEach(pushMain)
      pending = []
      pushMain(it)
      base = it.nights.size > 0 ? main[main.length - 1] : null
      continue
    }
    pending.push(it)
  }
  pending.forEach(pushMain)

  // Records, in the shape the editor uses.
  const stops: PlanStop[] = []
  const dayTrips: PlanDayTrip[] = []
  const legs: PlanLeg[] = []
  const stopOf = (it: Item, position: number, dayTripId: string | null, kind: PlanStop['kind'], arrive: number, depart: number, nights: number): PlanStop => ({
    id: newId(),
    position,
    day_trip_id: dayTripId,
    name: it.name ?? null,
    type: it.type ?? null,
    lng: it.lng,
    lat: it.lat,
    nights,
    kind,
    arrive_at: kind === 'start' ? null : new Date(arrive).toISOString(),
    depart_at: kind === 'end' ? null : new Date(depart).toISOString(),
    keys: it.keys,
  })
  const leg = (from: PlanStop, to: PlanStop, t0: number, t1: number) => legs.push({ from_stop_id: from.id, to_stop_id: to.id, ...pathBetween(track, [from.lng, from.lat], [to.lng, to.lat], t0, t1) })

  let prev: { stop: PlanStop; depart: number } | null = null
  main.forEach((m, i) => {
    const kind = i === 0 ? 'start' : i === main.length - 1 ? 'end' : m.nights.size > 0 ? 'overnight' : 'pass'
    const stop = stopOf(m, i + 1, null, kind, m.arrive, m.depart, m.nights.size)
    stops.push(stop)
    if (prev) leg(prev.stop, stop, prev.depart, m.arrive)
    m.dayTrips.forEach((dt, k) => {
      const id = newId()
      const stayDay = localDay(dt.items[0].start, m.offset) - localDay(m.arrive, m.offset)
      dayTrips.push({ id, base_stop_id: stop.id, position: k + 1, stay_day: Math.max(0, Math.min(365, stayDay)) })
      let from = stop
      let t0 = dt.leftAt
      dt.items.forEach((it, j) => {
        const s = stopOf(it, j + 1, id, 'pass', it.start, it.end, 0)
        stops.push(s)
        leg(from, s, t0, it.start)
        from = s
        t0 = it.end
      })
      leg(from, stop, t0, dt.backAt)
    })
    prev = { stop, depart: m.depart }
  })
  // The same pair twice (e.g. a day trip there and back the same way) keeps the first leg: legs are unique per pair.
  const seen = new Set<string>()
  const unique = legs.filter((l) => {
    const k = pairKey(l.from_stop_id, l.to_stop_id)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return { candidates: cands, stops, dayTrips, legs: unique }
}

/** First index with points[i][0] >= t. */
function lowerBound(points: number[][], t: number) {
  let lo = 0
  let hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid][0] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The recorded way from one stop to the next, between leaving (t0) and arriving (t1). */
function pathBetween(track: Track, from: number[], to: number[], t0: number, t1: number): Omit<PlanLeg, 'from_stop_id' | 'to_stop_id'> {
  let inner = track.points.slice(lowerBound(track.points, t0), lowerBound(track.points, t1 + 1)).map((p) => [p[1], p[2]])
  let moving = 0
  for (const m of track.moves) {
    if (m.end <= t0 || m.start >= t1) continue
    moving += Math.min(m.end, t1) - Math.max(m.start, t0)
    if (inner.length < 2) inner = inner.concat(m.points)
  }
  const duration_s = Math.round((moving || Math.max(0, t1 - t0)) / 1000)
  if (inner.length < 2) return { path: null, distance_m: null, duration_s }
  let coords = [from, ...inner, to]
  // ~10 m: plenty for a map line; keeps big GPX tracks small. Coarser if still very long.
  for (let tol = 0.0001; ; tol *= 2) {
    const simple = simplifyLine(coords, tol)
    if (simple.length <= 2000 || tol > 0.01) {
      coords = simple
      break
    }
  }
  let d = 0
  for (let i = 1; i < coords.length; i++) d += km(coords[i - 1], coords[i])
  return { path: coords, distance_m: Math.round(d * 1000), duration_s }
}

/** Local "HH:MM" of a time, in the zone it was recorded in. */
export const localTime = (t: number, offset: number) => new Date(t + offset * 60_000).toISOString().slice(11, 16)
export const localDate = (t: number, offset: number) => isoOfDay(localDay(t, offset))
