import { useQueryClient } from '@tanstack/react-query'
import type { Map as MlMap } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Marker } from 'react-map-gl/maplibre'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { TripMap } from '../components/TripMap'
import { keys, useStops, useTrip } from '../lib/api'
import { buildPlan, localDate, localTime, type Candidate, type Track } from '../lib/importer'
import { saveImport } from '../lib/importSave'
import { buildItinerary } from '../lib/itinerary'
import type { Trip } from '../lib/types'

type Parse = { state: 'idle' } | { state: 'parsing' } | { state: 'error'; error: string } | { state: 'done'; track: Track }

export function ImportPage() {
  const { tripId = '' } = useParams()
  const { t } = useTranslation()
  const trip = useTrip(tripId)
  const stops = useStops(tripId)
  if (trip.isLoading || stops.isLoading) return <p className="p-4 text-sm text-slate-500">{t('common.loading')}</p>
  if (!trip.data) return <Navigate404 />
  return <Importer trip={trip.data} existingMain={(stops.data ?? []).filter((s) => !s.day_trip_id).length} />
}

function Navigate404() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <p className="p-4 text-sm text-red-600">{t('editor.notFound')}</p>
    </div>
  )
}

const TYPE_NAMES = new Set(['HOME', 'WORK'])

function Importer({ trip, existingMain }: { trip: Trip; existingMain: number }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [parse, setParse] = useState<Parse>({ state: 'idle' })
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const [minMinutes, setMinMinutes] = useState(20)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [paths, setPaths] = useState<'recorded' | 'roads'>('roads')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [saving, setSaving] = useState<{ step: 'names' | 'saving'; done: number; total: number } | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const [map, setMap] = useState<MlMap | null>(null)

  useEffect(() => () => workerRef.current?.terminate(), [])

  function openFiles(files: File[]) {
    if (files.length === 0) return
    workerRef.current?.terminate()
    const worker = new Worker(new URL('../lib/import.worker.ts', import.meta.url), { type: 'module' })
    workerRef.current = worker
    setParse({ state: 'parsing' })
    setExcluded(new Set())
    worker.onmessage = (e: MessageEvent<{ ok: true; track: Track } | { ok: false; error: string }>) => {
      worker.terminate()
      if (!e.data.ok) return setParse({ state: 'error', error: e.data.error })
      const track = e.data.track
      setParse({ state: 'done', track })
      // The trip's own dates when it has them, otherwise the most recent trip found in the file.
      const suggested = trip.start_date && trip.end_date ? { from: trip.start_date, to: trip.end_date } : track.trips[0] ? { from: track.trips[0].from, to: track.trips[0].to } : null
      setRange(suggested ?? (track.first && track.last ? { from: track.first, to: track.last } : null))
      // A GPX track is dense enough to keep; Timeline paths are a few points per drive.
      setPaths(track.source === 'gpx' ? 'recorded' : 'roads')
    }
    worker.onerror = () => setParse({ state: 'error', error: 'unknown_format' })
    worker.postMessage(files)
  }

  const track = parse.state === 'done' ? parse.track : null
  const plan = useMemo(
    () => (track && range && range.from <= range.to ? buildPlan(track, { ...range, minMinutes, excluded }) : null),
    [track, range, minMinutes, excluded],
  )
  const itinerary = useMemo(() => (plan ? buildItinerary(plan.stops, plan.dayTrips) : null), [plan])
  const stopOfKey = useMemo(() => new Map(plan?.stops.flatMap((s) => s.keys.map((k) => [k, s] as const)) ?? []), [plan])

  const dateFmt = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const rangeFmt = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const fmtDate = (iso: string, f = dateFmt) => f.format(new Date(`${iso}T12:00:00Z`))

  function toggle(key: string) {
    setExcluded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function save() {
    if (!plan || !track || !range) return
    setSaveError(null)
    try {
      await saveImport({
        tripId: trip.id,
        plan,
        track,
        paths,
        range,
        existingMain,
        setDates: {
          ...(trip.start_date ? {} : { start_date: range.from }),
          ...(trip.end_date ? {} : { end_date: range.to }),
        },
        lang,
        typeName: (type) => (TYPE_NAMES.has(type.toUpperCase()) ? t(`import.type.${type.toUpperCase()}`) : null),
        onProgress: (step, done, total) => setSaving({ step, done, total }),
      })
      // Dropped rather than invalidated: the editor then waits for the new stops and fits the map to them.
      for (const key of [keys.stops(trip.id), keys.legs(trip.id), keys.dayTrips(trip.id), keys.trip(trip.id)]) qc.removeQueries({ queryKey: key })
      void qc.invalidateQueries({ queryKey: keys.trips })
      navigate(`/trips/${trip.id}`)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
      setSaving(null)
    }
  }

  // Candidates by local date, for the list.
  const byDate = new Map<string, Candidate[]>()
  for (const c of plan?.candidates ?? []) {
    const d = localDate(c.start, c.offset)
    byDate.set(d, [...(byDate.get(d) ?? []), c])
  }
  const legsByPair = plan?.legs ?? []
  const recordedCount = plan?.legs.filter((l) => l.path).length ?? 0

  return (
    <div className="flex h-full flex-col">
      <AppHeader>
        <Link to="/" className="hover:underline">{t('nav.trips')}</Link>
        <span className="opacity-60">/</span>
        <Link to={`/trips/${trip.id}`} className="crumb-current truncate hover:underline">{trip.title}</Link>
      </AppHeader>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="sidebar flex max-h-[55%] w-full flex-col gap-4 overflow-y-auto border-b p-4 md:max-h-none md:w-[26rem] md:border-b-0 md:border-r">
          <div>
            <h1 className="text-lg font-semibold">{t('import.title')}</h1>
            <p className="text-xs text-slate-500">{t('import.privacy')}</p>
          </div>

          <section className="space-y-2">
            <label className="block cursor-pointer rounded border-2 border-dashed border-slate-300 bg-surface p-4 text-center text-sm hover:border-sky-500">
              <span className="font-medium text-sky-800">{t('import.pick')}</span>
              <span className="mt-1 block text-xs text-slate-500">{t('import.formats')}</span>
              <input
                type="file"
                multiple
                accept=".json,.gpx,application/json,application/gpx+xml"
                className="sr-only"
                onChange={(e) => {
                  openFiles([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer text-sky-700">{t('import.howTo')}</summary>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li>{t('import.howAndroid')}</li>
                <li>{t('import.howIos')}</li>
                <li>{t('import.howTakeout')}</li>
                <li>{t('import.howGpx')}</li>
              </ul>
            </details>
            {parse.state === 'parsing' && <p className="text-sm text-sky-700">{t('import.reading')}</p>}
            {parse.state === 'error' && <p className="text-sm text-red-600">{t(`import.error.${parse.error}`, { defaultValue: t('import.error.unknown_format') })}</p>}
          </section>

          {track && range && (
            <section className="space-y-2 text-sm">
              <p className="text-xs text-slate-500">
                {t('import.summary', { files: track.files.join(', '), places: track.visits.length, from: track.first ? fmtDate(track.first, rangeFmt) : '', to: track.last ? fmtDate(track.last, rangeFmt) : '' })}
              </p>
              {track.trips.length > 1 && (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{t('import.tripsFound')}</p>
                  <div className="mt-1 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
                    {track.trips.map((r) => (
                      <button
                        key={r.from}
                        type="button"
                        onClick={() => {
                          setRange({ from: r.from, to: r.to })
                          setExcluded(new Set())
                        }}
                        className={`rounded-full border px-2 py-0.5 text-xs ${range.from === r.from && range.to === r.to ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 bg-surface hover:border-slate-400'}`}
                      >
                        {fmtDate(r.from, rangeFmt)} – {fmtDate(r.to, rangeFmt)} · {t('trips.nightsCount', { count: r.nights })}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <label>
                  <span className="text-xs text-slate-500">{t('editor.startDate')}</span>
                  <input type="date" value={range.from} min={track.first ?? undefined} max={track.last ?? undefined} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} className="mt-0.5 block rounded border border-slate-300 px-2 py-1" />
                </label>
                <label>
                  <span className="text-xs text-slate-500">{t('editor.endDate')}</span>
                  <input type="date" value={range.to} min={range.from} max={track.last ?? undefined} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} className="mt-0.5 block rounded border border-slate-300 px-2 py-1" />
                </label>
                <label>
                  <span className="text-xs text-slate-500">{t('import.minStay')}</span>
                  <select value={minMinutes} onChange={(e) => setMinMinutes(Number(e.target.value))} className="mt-0.5 block rounded border border-slate-300 bg-surface px-2 py-1">
                    {[10, 20, 30, 60, 120].map((m) => (
                      <option key={m} value={m}>
                        {t('import.minutes', { count: m })}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>
          )}

          {plan && itinerary && (
            <section className="space-y-2 text-sm">
              <p className="text-xs text-slate-500">{t('import.listHint')}</p>
              {plan.candidates.length === 0 && <p className="text-slate-500">{t('import.nothing')}</p>}
              {[...byDate].map(([date, list]) => (
                <div key={date}>
                  <p className="text-xs font-medium text-slate-500">{fmtDate(date)}</p>
                  <ul className="mt-0.5 space-y-0.5">
                    {list.map((c) => {
                      const stop = c.included ? stopOfKey.get(c.key) : undefined
                      const label = stop ? itinerary.labels.get(stop.id) : undefined
                      return (
                        <li key={c.key} id={`cand-${c.key}`}>
                          <div className={`flex items-center gap-2 rounded px-1.5 py-1 ${selectedKey === c.key ? 'bg-amber-100' : 'hover:bg-slate-100'} ${c.included ? '' : 'text-slate-400'}`}>
                            <input type="checkbox" checked={c.included} onChange={() => toggle(c.key)} aria-label={t('import.include')} className="accent-sky-700" />
                            <span className="w-24 shrink-0 text-xs tabular-nums text-slate-500">
                              {localTime(c.start, c.offset)}–{localDate(c.end, c.offset) === date ? localTime(c.end, c.offset) : '…'}
                            </span>
                            {label && (
                              <span className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${stop?.day_trip_id ? 'bg-teal-600' : 'bg-sky-600'}`}>{label}</span>
                            )}
                            <button
                              type="button"
                              className="min-w-0 flex-1 truncate text-left"
                              onClick={() => {
                                setSelectedKey(c.key)
                                map?.easeTo({ center: [c.lng, c.lat], zoom: Math.max(map.getZoom(), 10) })
                              }}
                            >
                              {c.name ?? (c.type && TYPE_NAMES.has(c.type.toUpperCase()) ? t(`import.type.${c.type.toUpperCase()}`) : `${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`)}
                            </button>
                            {c.nights.length > 0 && <span className="shrink-0 text-xs text-indigo-700">☾ {c.nights.length}</span>}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {plan && plan.stops.length > 0 && (
            <section className="space-y-2 border-t pt-3 text-sm">
              <fieldset className="space-y-1">
                <legend className="text-xs font-medium uppercase tracking-wide text-slate-500">{t('import.roads')}</legend>
                <label className="flex items-start gap-2">
                  <input type="radio" name="paths" checked={paths === 'recorded'} onChange={() => setPaths('recorded')} className="mt-1 accent-sky-700" disabled={recordedCount === 0} />
                  <span>
                    {t('import.recorded')}
                    <span className="block text-xs text-slate-500">{t('import.recordedHint', { count: recordedCount })}</span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="paths" checked={paths === 'roads'} onChange={() => setPaths('roads')} className="mt-1 accent-sky-700" />
                  <span>
                    {t('import.routed')}
                    <span className="block text-xs text-slate-500">{t('import.routedHint')}</span>
                  </span>
                </label>
              </fieldset>
              {existingMain > 0 && <p className="text-xs text-amber-700">{t('import.appendNotice', { count: existingMain })}</p>}
              {saveError && <p className="text-red-600">{saveError}</p>}
              <button
                type="button"
                disabled={Boolean(saving)}
                onClick={() => void save()}
                className="w-full rounded bg-sky-700 px-3 py-2 font-medium text-white hover:bg-sky-800 disabled:opacity-60"
              >
                {saving
                  ? saving.step === 'names'
                    ? t('import.naming', { done: saving.done, total: saving.total })
                    : t('import.saving')
                  : t('import.save', { count: plan.stops.length, dayTrips: plan.dayTrips.length })}
              </button>
            </section>
          )}
        </aside>
        <div className="relative min-h-0 min-w-0 flex-1">
          <TripMap
            numbered
            onMapReady={setMap}
            fitKey={plan ? `${range?.from}|${range?.to}|${track?.files.join()}` : 'none'}
            trips={
              plan && itinerary
                ? [
                    {
                      id: 'import',
                      stops: plan.stops.map((s) => ({ ...s, label: itinerary.labels.get(s.id) ?? '', title: s.name ?? undefined, dayTrip: Boolean(s.day_trip_id) })),
                      pairs: itinerary.pairs.map((p) => ({ fromId: p.from.id, toId: p.to.id, kind: p.kind })),
                      legs: paths === 'recorded' ? legsByPair.map((l) => ({ ...l, path: l.path ? { coordinates: l.path } : null })) : [],
                    },
                  ]
                : []
            }
            selectedStopId={selectedKey ? (stopOfKey.get(selectedKey)?.id ?? null) : null}
            onStopClick={(id) => {
              const key = plan?.stops.find((s) => s.id === id)?.keys[0]
              if (!key) return
              setSelectedKey(key)
              document.getElementById(`cand-${key}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }}
          >
            {plan?.candidates
              .filter((c) => !c.included)
              .map((c) => (
                <Marker
                  key={c.key}
                  longitude={c.lng}
                  latitude={c.lat}
                  onClick={(e) => {
                    e.originalEvent.stopPropagation()
                    toggle(c.key)
                  }}
                >
                  <div title={t('import.addBack')} className="h-3 w-3 cursor-pointer rounded-full border-2 border-white bg-slate-400 shadow" />
                </Marker>
              ))}
          </TripMap>
        </div>
      </div>
    </div>
  )
}
