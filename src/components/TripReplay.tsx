import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Layer, Marker, Source, useMap } from 'react-map-gl/maplibre'
import { LngLat, Marker as MlMarker, type ExpressionSpecification } from 'maplibre-gl'
import { bounds } from '../lib/geo'
import { dayDuration, dayLineKm, dayPointAt, replayFrame, type Replay, type ReplaySpeeds, type ReplayDay, type ReplayFrame } from '../lib/replay'
import { setReplaySettings, useReplaySettings } from '../lib/replaySettings'
import { TRANSPORT_EMOJI } from '../lib/transport'
import { DAY_TRIP_COLOR, ROUTE_COLOR } from '../lib/palette'

export type ReplayStop = { id: string; lng: number; lat: number; name: string; label: string; nights: number; dayTrip: boolean }

type Props = {
  replay: Replay
  stops: ReplayStop[]
  /** Element the player controls are drawn into (outside the map canvas, so clicks don't reach the map). */
  controlsHost: HTMLElement | null
  /** The day on screen changed (1-based day number). */
  onDay?: (day: number) => void
  onClose: () => void
}

type MlMap = NonNullable<ReturnType<typeof useMap>['current']>

/** Free room kept around the car, as a share of the map's width / height (the player card is added at the bottom). */
const MARGIN_X = 0.22
const MARGIN_Y = 0.2
/** Height of the player card at the bottom of the map, in px. */
const CARD = 200
/** How quickly the camera catches up with where it should be, in seconds (higher is smoother, but lags more). */
const CAMERA_LAG = 0.45
/** The camera follows the road averaged over this share of the visible width, so bends don't shake it. */
const LOOK_WINDOW = 0.35

// Web Mercator, as maplibre draws it (512 px tiles), so the camera can be worked out without moving the map.
const mercX = (lng: number) => (lng + 180) / 360
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2
const lngOf = (x: number) => x * 360 - 180
const latOf = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(Math.PI * (1 - 2 * y))) - 90
const worldPx = (zoom: number) => 512 * 2 ** zoom

/** The free area of the map, in px from its centre: where the car may be. */
function safeBox(map: MlMap) {
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const halfW = w / 2 - w * MARGIN_X
  const top = -(h / 2 - h * MARGIN_Y)
  const bottom = h / 2 - CARD - h * MARGIN_Y
  return { minX: -halfW, maxX: halfW, minY: top, maxY: Math.max(top, bottom) }
}

/** Move a camera centre (mercator x/y) the least so that the point is inside the free area at that zoom. */
function clampToSafe(map: MlMap, cx: number, cy: number, zoom: number, px: number, py: number) {
  const s = worldPx(zoom)
  const box = safeBox(map)
  const dx = (px - cx) * s
  const dy = (py - cy) * s
  const ox = dx < box.minX ? dx - box.minX : dx > box.maxX ? dx - box.maxX : 0
  const oy = dy < box.minY ? dy - box.minY : dy > box.maxY ? dy - box.maxY : 0
  return [cx + ox / s, cy + oy / s] as const
}

/** Replay speeds offered, in km per second. */
const SPEEDS = [20, 40, 60, 80, 120, 160, 240, 400]
const CLEAR = 'rgba(0,0,0,0)'
const CASING = 'rgba(255,255,255,0.9)'

/**
 * A day's legs as one line (they follow on from each other), so the trace can be revealed along it. Lengths
 * are measured in Web Mercator, the way the map measures `line-progress`.
 */
type DayLine = {
  coords: number[][]
  /** Length so far at each vertex (Mercator units). */
  cum: number[]
  /** Index of each leg's first vertex in `coords`, and the share of the line where it starts. */
  offsets: number[]
  starts: number[]
  kinds: ('main' | 'day')[]
}

function dayLine(day: ReplayDay): DayLine | null {
  if (!day.segments.length) return null
  const coords: number[][] = []
  const offsets: number[] = []
  for (const s of day.segments) {
    offsets.push(coords.length)
    coords.push(...s.coords)
  }
  const cum = [0]
  for (let i = 1; i < coords.length; i++)
    cum.push(cum[i - 1] + Math.hypot(mercX(coords[i][0]) - mercX(coords[i - 1][0]), mercY(coords[i][1]) - mercY(coords[i - 1][1])))
  const total = cum[cum.length - 1] || 1
  return { coords, cum, offsets, starts: offsets.map((o) => cum[o] / total), kinds: day.segments.map((s) => s.kind) }
}

/** Share of the day's line drawn in a frame. */
function progressOn(line: DayLine, f: ReplayFrame) {
  if (!f.head || !f.point) return f.draw >= 1 ? 1 : 0
  const i = line.offsets[f.head.seg] + Math.max(0, f.head.vertex)
  const a = line.coords[i]
  const along = line.cum[i] + Math.hypot(mercX(f.point[0]) - mercX(a[0]), mercY(f.point[1]) - mercY(a[1]))
  return Math.min(1, along / (line.cum[line.cum.length - 1] || 1))
}

/**
 * Colours along the day's line up to `p` (each leg its own colour), clear after it. Changing a paint property
 * is instant, where new line data goes through the map's worker and lags (the trace used to jump).
 */
const HIDDEN: ExpressionSpecification = ['step', ['line-progress'], CLEAR, 1, CLEAR]

function reveal(line: DayLine, p: number, color: (kind: 'main' | 'day') => string): ExpressionSpecification {
  if (p <= 0) return HIDDEN
  const out: (number | string)[] = []
  let last = 0
  for (let k = 1; k < line.starts.length; k++) {
    const b = line.starts[k]
    if (b >= p) break
    if (b <= last) continue
    out.push(b, color(line.kinds[k]))
    last = b
  }
  if (p < 1 && p > last) out.push(p, CLEAR)
  if (!out.length) out.push(1, color(line.kinds[0]))
  return ['step', ['line-progress'], color(line.kinds[0]), ...out] as ExpressionSpecification
}

const MAIN = ROUTE_COLOR
const DAY = DAY_TRIP_COLOR

/**
 * Plays the trip back on the map: day by day the road trace draws itself along the saved routes, and the
 * stops appear as the trace reaches them. Rendered inside <TripMap> (it needs the map).
 */
export function TripReplay({ replay, stops, controlsHost, onDay, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const { current: map } = useMap()
  const n = replay.days.length
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(true)
  // Speed and zoom come from Settings (kept on this device) and apply live.
  const { kmPerSecond, dayTripKmPerSecond, startKmPerSecond, rampSeconds, planePeak, closeZoom, zoomOut, minZoom } = useReplaySettings()
  const speeds = useMemo<ReplaySpeeds>(
    () => ({ main: kmPerSecond, day: dayTripKmPerSecond, start: startKmPerSecond, rampSeconds, planePeak }),
    [kmPerSecond, dayTripKmPerSecond, startKmPerSecond, rampSeconds, planePeak],
  )
  const speedOptions = SPEEDS.includes(kmPerSecond) ? SPEEDS : [...SPEEDS, kmPerSecond].sort((a, b) => a - b)

  // The clock: advances `position` (in days) by real time, each day lasting its own share of seconds.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      setPosition((p) => {
        const next = p + dt / dayDuration(replay, Math.min(n - 1, Math.floor(p)), speeds)
        if (next >= n) {
          setPlaying(false)
          return n
        }
        return next
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, replay, n, speeds])

  const f = replayFrame(replay, position, speeds)
  const day = replay.days[f.dayIndex]

  // Camera, per day: close in on the start, pull back to the whole day by the middle of the drive, and close
  // in again on the end, at the same zoom as the start. The whole trip is framed at the end of the replay.
  // The map's size: the day's framing depends on it (on phones the map may still be hidden when the replay starts).
  const [mapSize, setMapSize] = useState('')
  useEffect(() => {
    if (!map) return
    const update = () => setMapSize(`${map.getContainer().clientWidth}x${map.getContainer().clientHeight}`)
    update()
    map.on('resize', update)
    return () => {
      map.off('resize', update)
    }
  }, [map])

  const overview = useMemo(() => {
    if (!map || !day || mapSize.startsWith('0x') || mapSize.endsWith('x0')) return null
    const pts = day.segments.flatMap((s) => s.coords)
    const b = bounds(pts.map(([lng, lat]) => ({ lng, lat })))
    if (!b || pts.length < 2) return null
    // Keep the whole day inside the free area, so the car is never near an edge, even zoomed out.
    const { clientWidth: w, clientHeight: h } = map.getContainer()
    const padding = { top: h * MARGIN_Y, bottom: CARD + h * MARGIN_Y, left: w * MARGIN_X, right: w * MARGIN_X }
    const cam = map.cameraForBounds(b, { padding, maxZoom: closeZoom })
    return cam?.center && cam.zoom != null ? { center: LngLat.convert(cam.center), zoom: cam.zoom } : null
    // mapSize: re-frame when the map is resized.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, day, mapSize, closeZoom])

  // The camera eases towards where it should be instead of jumping there each frame: no shaking on winding
  // roads. While paused (scrubbing) it goes straight there.
  const camera = useRef<{ x: number; y: number; zoom: number; at: number } | null>(null)
  useEffect(() => {
    if (!map || !day || f.ended) {
      camera.current = null
      return
    }
    const here = f.point ?? [day.plan.to.lng, day.plan.to.lat]
    const swing = overview ? Math.sin(Math.PI * f.draw) : 0 // 0 at the start and end of the drive, 1 in the middle
    // Pull back by the chosen share of the way to the whole-day framing, but never past the farthest zoom.
    const close = overview ? Math.max(overview.zoom, closeZoom) : closeZoom
    const zoom = overview ? Math.max(Math.min(close, minZoom), close + (overview.zoom - close) * zoomOut * swing) : closeZoom
    // Drift towards the day's centre only as far as the camera actually zooms out.
    const w = swing * Math.min(1, zoomOut)

    // Follow the road averaged around the car: bends and zig-zags even out.
    let follow = here
    const lineKm = dayLineKm(day)
    if (lineKm > 0) {
      const lat = here[1] * (Math.PI / 180)
      const visibleKm = ((map.getContainer().clientWidth * 40075 * Math.cos(lat)) / worldPx(zoom))
      const span = Math.min(0.5, (visibleKm * LOOK_WINDOW) / lineKm)
      let sx = 0
      let sy = 0
      let k = 0
      for (let i = -6; i <= 6; i++) {
        const p = dayPointAt(day, f.draw + (span * i) / 12)
        if (!p) continue
        sx += mercX(p[0])
        sy += mercY(p[1])
        k++
      }
      if (k) follow = [lngOf(sx / k), latOf(sy / k)]
    }
    const target = overview
      ? { x: mercX(follow[0]) + (mercX(overview.center.lng) - mercX(follow[0])) * w, y: mercY(follow[1]) + (mercY(overview.center.lat) - mercY(follow[1])) * w }
      : { x: mercX(follow[0]), y: mercY(follow[1]) }
    const [tx, ty] = clampToSafe(map, target.x, target.y, zoom, mercX(here[0]), mercY(here[1]))

    const now = performance.now()
    const prev = camera.current
    let next = { x: tx, y: ty, zoom, at: now }
    if (prev && playing) {
      const a = 1 - Math.exp(-Math.min(0.1, (now - prev.at) / 1000) / CAMERA_LAG)
      next = { x: prev.x + (tx - prev.x) * a, y: prev.y + (ty - prev.y) * a, zoom: prev.zoom + (zoom - prev.zoom) * a, at: now }
      // Never let the lag push the car out of view.
      ;[next.x, next.y] = clampToSafe(map, next.x, next.y, next.zoom, mercX(here[0]), mercY(here[1]))
    }
    camera.current = next
    map.jumpTo({ center: [lngOf(next.x), latOf(next.y)], zoom: next.zoom })
    // Follows the clock; other values change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, position, overview, closeZoom, zoomOut, minZoom])

  useEffect(() => {
    if (!map || !f.ended) return
    const b = bounds(replay.segments.flatMap((s) => s.coords).map(([lng, lat]) => ({ lng, lat })))
    if (b) map.fitBounds(b, { padding: { top: 60, bottom: 240, left: 60, right: 60 }, maxZoom: closeZoom, duration: 1200 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, f.ended, replay])

  const dayNumber = day?.plan.number
  useEffect(() => {
    if (dayNumber != null) onDay?.(dayNumber)
  }, [dayNumber, onDay])

  // Days already driven, drawn in full (changes once a day).
  const done = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: replay.days.slice(0, f.dayIndex).flatMap((d) =>
        d.segments.map((s) => ({
          type: 'Feature' as const,
          properties: { kind: s.kind },
          geometry: { type: 'LineString' as const, coordinates: s.coords },
        })),
      ),
    }),
    [replay, f.dayIndex],
  )

  // The day being drawn: its whole line is loaded once, and revealed up to the vehicle by a colour gradient.
  // Before the day's drive starts (the camera's lead) the previous day stays on it, drawn in full, until the
  // "done" lines (updated off the main thread) include it: no flicker between days.
  const lines = useMemo(() => replay.days.map(dayLine), [replay])
  let headDay = f.dayIndex
  while (headDay >= 0 && (!lines[headDay] || (headDay === f.dayIndex && f.draw <= 0 && !f.ended))) headDay--
  const headLine = headDay >= 0 ? lines[headDay] : null
  const progress = headLine ? (headDay === f.dayIndex ? progressOn(headLine, f) : 1) : 0
  const headData = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: headLine ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: headLine.coords } }] : [],
    }),
    [headLine],
  )

  // The vehicle: an HTML marker, placed each time the map draws a frame, so it sits on the tip of the trace.
  const vehicleEl = useMemo(() => {
    const el = document.createElement('div')
    el.style.zIndex = '3'
    el.style.pointerEvents = 'none'
    return el
  }, [])
  const vehicleAt = useRef<[number, number] | null>(null)
  const vehicle = f.point && !f.ended && f.head ? f.head : null
  useLayoutEffect(() => {
    vehicleAt.current = vehicle ? f.point : null
    map?.getMap().triggerRepaint()
  })
  useEffect(() => {
    if (!map) return
    const ml = map.getMap()
    const marker = new MlMarker({ element: vehicleEl, anchor: 'center' })
    let shown = false
    const sync = () => {
      const at = vehicleAt.current
      if (at) {
        marker.setLngLat(at)
        if (!shown) marker.addTo(ml)
        shown = true
      } else if (shown) {
        marker.remove()
        shown = false
      }
    }
    sync()
    ml.on('render', sync)
    return () => {
      ml.off('render', sync)
      marker.remove()
    }
  }, [map, vehicleEl])

  const lang = i18n.resolvedLanguage
  const dateFmt = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const plan = day?.plan
  const dayTrips = plan?.dayTrips.map((d) => d.stops.map((s) => s.name).join(', ')) ?? []

  function togglePlay() {
    if (playing) setPlaying(false)
    else {
      if (position >= n) setPosition(0)
      setPlaying(true)
    }
  }

  const controls = plan && (
    <div className="pointer-events-auto w-[calc(100vw-1.5rem)] md:w-[min(36rem,calc(100vw-30rem))] md:min-w-80 rounded-lg bg-surface/95 p-3 shadow-lg ring-1 ring-slate-200 backdrop-blur">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">
            {t('days.day', { n: plan.number })}
            <span className="font-normal text-slate-400"> / {n}</span>
            {plan.date && <span className="ml-2 font-normal text-slate-500">{dateFmt.format(new Date(`${plan.date}T12:00:00Z`))}</span>}
          </p>
          <p className="truncate text-sm text-slate-700">
            {plan.kind === 'travel' && plan.from ? `${plan.from.name} → ${plan.to.name}` : t('days.stayIn', { place: plan.to.name })}
          </p>
          {dayTrips.length > 0 && (
            <p className="truncate text-xs text-teal-700">
              {t('days.dayTrip')}: {dayTrips.join(' · ')}
            </p>
          )}
          {plan.kind === 'stay' && dayTrips.length === 0 && <p className="text-xs text-slate-500">{t('replay.freeDay')}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="font-mono text-lg font-semibold tabular-nums text-slate-900">
            {Math.round(f.odometerKm).toLocaleString(lang)} <span className="text-xs font-normal text-slate-500">km</span>
          </p>
          <p className="text-[11px] text-slate-500">{t('replay.ofTotal', { km: Math.round(replay.totalKm).toLocaleString(lang) })}</p>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? t('replay.pause') : t('replay.play')}
          title={playing ? t('replay.pause') : t('replay.play')}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-700 text-white hover:bg-sky-800"
        >
          {playing ? '❚❚' : position >= n ? '↻' : '▶'}
        </button>
        <div className="relative flex-1">
          <input
            type="range"
            min={0}
            max={n}
            step={0.001}
            value={position}
            aria-label={t('replay.position')}
            onChange={(e) => setPosition(Number(e.target.value))}
            className="w-full accent-sky-700"
          />
          {/* Day ticks: click to jump to the start of a day. */}
          <div className="flex">
            {replay.days.map((d, i) => (
              <button
                key={d.plan.number}
                type="button"
                title={t('days.day', { n: d.plan.number })}
                onClick={() => setPosition(i)}
                className={`h-4 flex-1 border-l text-[9px] leading-4 ${i === f.dayIndex && !f.ended ? 'border-sky-700 font-bold text-sky-800' : 'border-slate-300 text-slate-400 hover:text-slate-700'}`}
              >
                {d.plan.number}
              </button>
            ))}
          </div>
        </div>
        <select
          value={kmPerSecond}
          onChange={(e) => setReplaySettings({ kmPerSecond: Number(e.target.value) })}
          aria-label={t('replay.speed')}
          title={t('replay.speed')}
          className="shrink-0 rounded border border-slate-300 bg-surface px-1 py-1 text-xs"
        >
          {speedOptions.map((s) => (
            <option key={s} value={s}>
              {t('replay.kmPerSecond', { n: s })}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('replay.close')}
          title={t('replay.close')}
          className="shrink-0 rounded px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          ✕
        </button>
      </div>
    </div>
  )

  return (
    <>
      <Source id="replay-done" type="geojson" data={done}>
        <Layer id="replay-done-day" type="line" filter={['==', ['get', 'kind'], 'day']} layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': DAY, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2.5, 10, 4] }} />
        <Layer id="replay-done-casing" type="line" filter={['==', ['get', 'kind'], 'main']} layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }} />
        <Layer id="replay-done-main" type="line" filter={['==', ['get', 'kind'], 'main']} layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': MAIN, 'line-width': 4 }} />
      </Source>
      <Source id="replay-head" type="geojson" data={headData} lineMetrics>
        {/* Direct children (no fragment): <Source> gives its id only to the layers directly inside it. */}
        <Layer
          id="replay-head-casing"
          type="line"
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-width': 8, 'line-gradient': headLine ? reveal(headLine, progress, (k) => (k === 'main' ? CASING : CLEAR)) : HIDDEN }}
        />
        <Layer
          id="replay-head-line"
          type="line"
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-width': 5, 'line-gradient': headLine ? reveal(headLine, progress, (k) => (k === 'main' ? MAIN : DAY)) : HIDDEN }}
        />
      </Source>
      {vehicle &&
        createPortal(
          <div className="relative flex h-[34px] w-[34px] items-center justify-center">
            <span className="replay-halo absolute inset-0 rounded-full bg-amber-400" style={{ animationPlayState: playing ? 'running' : 'paused' }} />
            <span className="relative flex h-full w-full items-center justify-center rounded-full border-[2.5px] border-amber-500 bg-white text-lg leading-none shadow">
              {/* The plane emoji points north-east: turn it to the direction of flight. Others stay upright. */}
              <span style={vehicle.transport === 'plane' ? { transform: `rotate(${vehicle.bearing - 45}deg)` } : undefined}>{TRANSPORT_EMOJI[vehicle.transport]}</span>
            </span>
          </div>,
          vehicleEl,
        )}
      {stops
        .filter((s) => f.reached.has(s.id))
        .map((s) => (
          <Marker key={s.id} longitude={s.lng} latitude={s.lat} anchor="center" style={{ zIndex: f.reachedToday.has(s.id) ? 2 : 1 }}>
            <div className="replay-pop relative flex items-center">
              <div
                className={`flex items-center justify-center rounded-full border-2 border-white font-bold text-white shadow ${
                  s.dayTrip ? 'h-5 min-w-5 bg-teal-600 px-1 text-[10px]' : `h-7 w-7 text-xs ${s.nights > 0 ? 'bg-indigo-700' : 'bg-sky-600'}`
                }`}
              >
                {s.label}
              </div>
              {f.reachedToday.has(s.id) && (
                <span className="absolute left-full ml-1 whitespace-nowrap rounded bg-surface/90 px-1.5 py-0.5 text-xs font-medium text-slate-800 shadow">{s.name}</span>
              )}
            </div>
          </Marker>
        ))}
      {controlsHost && controls && createPortal(controls, controlsHost)}
    </>
  )
}
