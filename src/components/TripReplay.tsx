import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Layer, Marker, Source, useMap } from 'react-map-gl/maplibre'
import { LngLat } from 'maplibre-gl'
import { bounds } from '../lib/geo'
import { dayDuration, REPLAY_SECONDS_PER_DAY, replayFrame, type Replay } from '../lib/replay'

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

/** Room kept free around the edges of the map: the player card covers the bottom. */
const SAFE = { top: 50, bottom: 230, left: 50, right: 50 }

/** Pan the map just enough that the point (the "car") sits inside the free area. */
function keepInView(map: NonNullable<ReturnType<typeof useMap>['current']>, point: number[]) {
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const p = map.project([point[0], point[1]])
  const minX = SAFE.left
  const maxX = Math.max(minX, w - SAFE.right)
  const minY = SAFE.top
  const maxY = Math.max(minY, h - SAFE.bottom)
  const dx = p.x < minX ? p.x - minX : p.x > maxX ? p.x - maxX : 0
  const dy = p.y < minY ? p.y - minY : p.y > maxY ? p.y - maxY : 0
  if (dx === 0 && dy === 0) return
  const c = map.project(map.getCenter())
  map.jumpTo({ center: map.unproject([c.x + dx, c.y + dy]) })
}

const SPEEDS = [5, 8, 10, 12, 15, 20, 30]
/** Zoom at the start and end of each day (closer if the whole day already fits closer). */
const CLOSE_ZOOM = 11
const MAIN = '#0369a1'
const DAY = '#0d9488'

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
  const [secondsPerDay, setSecondsPerDay] = useState(REPLAY_SECONDS_PER_DAY)

  // The clock: advances `position` (in days) by real time, each day lasting its own share of seconds.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      setPosition((p) => {
        const next = p + dt / dayDuration(replay, Math.min(n - 1, Math.floor(p)), secondsPerDay)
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
  }, [playing, replay, n, secondsPerDay])

  const f = replayFrame(replay, position)
  const day = replay.days[f.dayIndex]

  // Camera, per day: close in on the start, pull back to the whole day by the middle of the drive, and close
  // in again on the end, at the same zoom as the start. The whole trip is framed at the end of the replay.
  const overview = useMemo(() => {
    if (!map || !day) return null
    const pts = day.segments.flatMap((s) => s.coords)
    const b = bounds(pts.map(([lng, lat]) => ({ lng, lat })))
    if (!b || pts.length < 2) return null
    const cam = map.cameraForBounds(b, { padding: { top: 60, bottom: 240, left: 60, right: 60 }, maxZoom: CLOSE_ZOOM })
    return cam?.center && cam.zoom != null ? { center: LngLat.convert(cam.center), zoom: cam.zoom } : null
  }, [map, day])

  useEffect(() => {
    if (!map || !day || f.ended) return
    const here = f.point ?? [day.plan.to.lng, day.plan.to.lat]
    if (!overview) {
      map.jumpTo({ center: here, zoom: CLOSE_ZOOM })
      return
    }
    // 0 at the start and end of the drive, 1 in the middle.
    const w = Math.sin(Math.PI * f.draw)
    const close = Math.max(overview.zoom, CLOSE_ZOOM)
    map.jumpTo({
      center: [here[0] + (overview.center.lng - here[0]) * w, here[1] + (overview.center.lat - here[1]) * w],
      zoom: close + (overview.zoom - close) * w,
    })
    keepInView(map, here)
    // Follows the clock; other values change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, position, overview])

  useEffect(() => {
    if (!map || !f.ended) return
    const b = bounds(replay.segments.flatMap((s) => s.coords).map(([lng, lat]) => ({ lng, lat })))
    if (b) map.fitBounds(b, { padding: { top: 60, bottom: 240, left: 60, right: 60 }, maxZoom: CLOSE_ZOOM, duration: 1200 })
  }, [map, f.ended, replay])

  const dayNumber = day?.plan.number
  useEffect(() => {
    if (dayNumber != null) onDay?.(dayNumber)
  }, [dayNumber, onDay])

  const done = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: replay.segments.slice(0, f.doneCount).map((s) => ({
        type: 'Feature' as const,
        properties: { kind: s.kind },
        geometry: { type: 'LineString' as const, coordinates: s.coords },
      })),
    }),
    [replay, f.doneCount],
  )
  const head = {
    type: 'FeatureCollection' as const,
    features:
      f.head && f.head.coords.length > 1
        ? [{ type: 'Feature' as const, properties: { kind: f.head.kind }, geometry: { type: 'LineString' as const, coordinates: f.head.coords } }]
        : [],
  }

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
    <div className="pointer-events-auto w-[min(36rem,calc(100vw-30rem))] min-w-80 rounded-lg bg-white/95 p-3 shadow-lg ring-1 ring-slate-200 backdrop-blur">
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
          value={secondsPerDay}
          onChange={(e) => setSecondsPerDay(Number(e.target.value))}
          aria-label={t('replay.speed')}
          title={t('replay.speed')}
          className="shrink-0 rounded border border-slate-300 bg-white px-1 py-1 text-xs"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {t('replay.perDay', { s })}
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
      <Source id="replay-head" type="geojson" data={head}>
        <Layer id="replay-head-casing" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 }} />
        <Layer
          id="replay-head-line"
          type="line"
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': ['match', ['get', 'kind'], 'day', DAY, MAIN], 'line-width': 5 }}
        />
      </Source>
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
                <span className="absolute left-full ml-1 whitespace-nowrap rounded bg-white/90 px-1.5 py-0.5 text-xs font-medium text-slate-800 shadow">{s.name}</span>
              )}
            </div>
          </Marker>
        ))}
      {f.point && !f.ended && f.head && (
        <Marker longitude={f.point[0]} latitude={f.point[1]} anchor="center" style={{ zIndex: 3 }}>
          <div className="relative h-4 w-4">
            <span className="absolute inset-0 animate-ping rounded-full bg-amber-400 opacity-75" />
            <span className="absolute inset-0 rounded-full border-2 border-white bg-amber-500 shadow" />
          </div>
        </Marker>
      )}
      {controlsHost && controls && createPortal(controls, controlsHost)}
    </>
  )
}
