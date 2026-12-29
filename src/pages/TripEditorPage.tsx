import { useQueryClient } from '@tanstack/react-query'
import type { Map as MlMap } from 'maplibre-gl'
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { Layer, Marker, Popup, Source } from 'react-map-gl/maplibre'
import { LegDraftLayer, LegRoutePanel } from '../components/LegRouteEditor'
import { addDraftPoint, legPatch, type LegDraft, type LegEdit } from '../lib/legEdit'
import { MapSearch, type SearchHit } from '../components/MapSearch'
import { DayList } from '../components/DayList'
import { buildDays } from '../lib/days'
import { bounds } from '../lib/geo'
import { StopList } from '../components/StopList'
import { QuickRoute } from '../components/QuickRoute'
import { setUiMode, useUiMode } from '../lib/uiMode'
import type { GeocodeResult } from '../lib/geocode'
import { PlaceList, type PlaceRow } from '../components/PlaceList'
import { categoryForKind, effectiveAttachment, nearestAttachment, PLACE_ICONS, placeCategory, placeDays } from '../lib/places'
import { TripReplay, type ReplayStop } from '../components/TripReplay'
import { buildReplay, type Replay } from '../lib/replay'
import { TripReplaySettings } from '../components/TripReplaySettings'
import { useTripReplaySettings } from '../lib/tripReplay'
import { TripMap, type RouteClick } from '../components/TripMap'
import {
  useAddPlace,
  useAddStop,
  useCreateDayTrip,
  useDeletePlace,
  usePlaces,
  useUpdatePlace,
  useDayTrips,
  useDeleteStop,
  useMoveStop,
  useDeleteTrip,
  useLegs,
  useReorderStops,
  useSetLegRoute,
  useSetLegTransport,
  useStops,
  useTrip,
  useUpdateStop,
  useUpdateDayTrip,
  useUpdateTrip,
} from '../lib/api'
import { bestInsertIndex, haversineKm } from '../lib/geo'
import { reverseGeocode } from '../lib/geocode'
import { looksLikeCoords, nameForSpot } from '../lib/stopNames'
import { HIGHLIGHT_COLOR } from '../lib/palette'
import { buildItinerary } from '../lib/itinerary'
import { recomputeLeg, useLegSync } from '../lib/legSync'
import { distanceSummary } from '../lib/summary'
import type { Trip } from '../lib/types'

export function TripEditorPage() {
  const { tripId = '' } = useParams()
  const { t } = useTranslation()
  const trip = useTrip(tripId)
  const stops = useStops(tripId)
  const dayTrips = useDayTrips(tripId)

  if (trip.isLoading || stops.isLoading || dayTrips.isLoading) return <Shell><p className="p-4 text-sm text-slate-500">{t('common.loading')}</p></Shell>
  if (trip.error || !trip.data)
    return (
      <Shell>
        <div className="p-4 text-sm">
          <p className="text-red-600">{t('editor.notFound')}</p>
          <Link to="/" className="text-sky-700 hover:underline">← {t('nav.trips')}</Link>
        </div>
      </Shell>
    )
  return <Editor key={trip.data.id} trip={trip.data} />
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      {children}
    </div>
  )
}

function Editor({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const stops = useStops(trip.id)
  const dayTrips = useDayTrips(trip.id)
  const legs = useLegs(trip.id)
  const routing = useLegSync(trip.id, stops.data, dayTrips.data, legs.data)
  const moveStop = useMoveStop(trip.id)
  const createDayTrip = useCreateDayTrip(trip.id)
  const addStop = useAddStop(trip.id)
  const updateStop = useUpdateStop(trip.id)
  const updateDayTrip = useUpdateDayTrip(trip.id)
  const mode = useUiMode()
  const simple = mode === 'simple'
  // Simple shows the quick route list where detailed shows the full stop list (drag and drop, day trips, roads).
  const [rawTab, setTab] = useState<'route' | 'days' | 'stops' | 'places'>(() => (simple ? 'route' : 'days'))
  const tab = simple && rawTab === 'stops' ? 'route' : !simple && rawTab === 'route' ? 'stops' : rawTab
  const tabs = simple ? (['route', 'days', 'places'] as const) : (['stops', 'days', 'places'] as const)
  const places = usePlaces(trip.id)
  const addPlace = useAddPlace(trip.id)
  const updatePlace = useUpdatePlace(trip.id)
  const deletePlace = useDeletePlace(trip.id)
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null)
  const [selectedDay, setSelectedDay] = useState<number | null>(null)
  const deleteStop = useDeleteStop(trip.id)
  const reorder = useReorderStops(trip.id)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fitKey] = useState('initial')
  const setLegRoute = useSetLegRoute(trip.id)
  const setLegTransport = useSetLegTransport(trip.id)
  const [map, setMap] = useState<MlMap | null>(null)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [picked, setPicked] = useState<SearchHit | null>(null)
  // Bumped to reset the search bar (after adding a place found by name).
  const [searchKey, setSearchKey] = useState(0)
  // Phones show the plan or the map, one at a time (from md up, both side by side).
  const [mobileView, setMobileView] = useState<'map' | 'plan'>('map')
  // On touch screens a tap on the map asks before adding a stop (too easy to do by accident).
  const [coarse] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches)
  const [tapPick, setTapPick] = useState<{ lng: number; lat: number } | null>(null)
  // A road clicked on the map: offers to edit it or to add a stop there.
  const [routePick, setRoutePick] = useState<RouteClick | null>(null)
  const [legEdit, setLegEdit] = useState<{ legId: string; draft: LegDraft | null } | null>(null)
  // Replay: frozen when it starts, so edits made meanwhile don't restart it.
  const [replay, setReplay] = useState<{ replay: Replay; stops: ReplayStop[] } | null>(null)
  const replaySettings = useTripReplaySettings(trip)
  const [showReplaySettings, setShowReplaySettings] = useState(false)
  const [replayDay, setReplayDay] = useState<number | null>(null)
  const [replayHost, setReplayHost] = useState<HTMLDivElement | null>(null)
  const onHits = useCallback((h: SearchHit[]) => {
    setHits(h)
    setPicked(null)
  }, [])

  const list = stops.data ?? []
  const dayTripList = dayTrips.data ?? []
  const itinerary = buildItinerary(list, dayTripList)
  const nights = list.reduce((sum, s) => sum + s.nights, 0)
  const distanceText = distanceSummary(t, i18n.resolvedLanguage, list, dayTripList, legs.data ?? [])
  const legList = legs.data ?? []
  const legById = new Map(legList.map((l) => [l.id, l]))
  const stopById = new Map(list.map((s) => [s.id, s]))
  // Routed paths in itinerary order, for "search along the route".
  const routePaths = itinerary.pairs.flatMap((p) => {
    const leg = legList.find((l) => l.from_stop_id === p.from.id && l.to_stop_id === p.to.id)
    return leg?.path ? [leg.path.coordinates] : []
  })

  const days = buildDays(itinerary, trip.start_date)

  // Places of interest: each with what it is attached to (its own choice, or the nearest stop / road) and its day.
  const stopsInOrder = itinerary.main.flatMap((s) => [s, ...(itinerary.groups.get(s.id) ?? []).flatMap((g) => g.stops)])
  const stopOrder = new Map(stopsInOrder.map((s, i) => [s.id, i]))
  const placeAttach = (places.data ?? []).map((p) => ({ ...p, ...effectiveAttachment(p, list, itinerary.pairs, legList) }))
  const dayOfPlace = new Map<string, number>()
  const placesByDay = placeDays(days, placeAttach, trip.start_date)
  for (const [n, ids] of placesByDay) for (const id of ids) dayOfPlace.set(id, n)
  const orderOf = (p: (typeof placeAttach)[number]) =>
    !p.at ? Infinity : p.at.kind === 'stop' ? (stopOrder.get(p.at.stopId) ?? 0) * 2 : (stopOrder.get(p.at.fromId) ?? 0) * 2 + 1
  const placeRows: PlaceRow[] = placeAttach
    .map((p) => ({ ...p, day: dayOfPlace.get(p.id) ?? null }))
    .sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity) || orderOf(a) - orderOf(b) || a.name.localeCompare(b.name))
  const placeById = new Map(placeRows.map((p) => [p.id, p]))
  const selectedPlace = selectedPlaceId ? placeById.get(selectedPlaceId) : undefined
  const placesOfDay = new Map([...placesByDay].map(([n, ids]) => [n, ids.flatMap((id) => placeById.get(id) ?? [])]))
  const dayPlan = selectedDay != null ? days.find((d) => d.number === selectedDay) : undefined
  const dayPaths = dayPlan
    ? dayPlan.pairs.map((p) => {
        const leg = legList.find((l) => l.from_stop_id === p.from.id && l.to_stop_id === p.to.id)
        return leg?.path?.coordinates ?? [[p.from.lng, p.from.lat], [p.to.lng, p.to.lat]]
      })
    : []

  /** Switch a phone to the map; `then` runs once the map has its size back. */
  function showMap(then?: () => void) {
    if (mobileView === 'map') {
      then?.()
      return
    }
    setMobileView('map')
    setTimeout(() => {
      map?.resize()
      then?.()
    }, 60)
  }

  function selectDay(n: number | null) {
    setSelectedDay(n)
    fitDay(n)
  }

  function fitDay(n: number | null) {
    const plan = n != null ? days.find((d) => d.number === n) : undefined
    if (!plan || !map) return
    const pts = plan.pairs.length
      ? plan.pairs.flatMap((p) => {
          const leg = legList.find((l) => l.from_stop_id === p.from.id && l.to_stop_id === p.to.id)
          return (leg?.path?.coordinates ?? [[p.from.lng, p.from.lat], [p.to.lng, p.to.lat]]).map(([lng, lat]) => ({ lng, lat }))
        })
      : [plan.to]
    const b = bounds(pts)
    if (b && pts.length > 1) map.fitBounds(b, { padding: 80, maxZoom: 12, duration: 600 })
    else if (b) map.easeTo({ center: [plan.to.lng, plan.to.lat], zoom: Math.max(map.getZoom(), 10) })
  }

  function editLegBetween(fromId: string, toId: string) {
    const leg = legList.find((l) => l.from_stop_id === fromId && l.to_stop_id === toId)
    if (!leg) return
    setRoutePick(null)
    setPicked(null)
    setLegEdit({ legId: leg.id, draft: null })
    showMap()
  }

  /** Add a stop where a road was clicked, between the two stops that road joins. */
  async function addStopOnRoute(r: RouteClick) {
    setRoutePick(null)
    const pair = itinerary.pairs.find((p) => p.from.id === r.fromId && p.to.id === r.toId)
    const stop = await addFromMap(r.lng, r.lat)
    if (!pair || !stop) return
    if (pair.kind === 'main') {
      await moveStop.mutateAsync({ stopId: stop.id, dayTripId: null, index: itinerary.main.findIndex((s) => s.id === pair.to.id) })
    } else if (pair.dayTripId) {
      const group = [...itinerary.groups.values()].flat().find((g) => g.dayTrip.id === pair.dayTripId)
      const at = group ? group.stops.findIndex((s) => s.id === pair.to.id) : -1
      await moveStop.mutateAsync({ stopId: stop.id, dayTripId: pair.dayTripId, index: at < 0 ? (group?.stops.length ?? 0) : at })
    }
  }

  function startReplay() {
    setRoutePick(null)
    setLegEdit(null)
    setPicked(null)
    setSelectedDay(null)
    setTab('days')
    showMap()
    setReplay({
      replay: buildReplay(days, legList),
      stops: list.map((s) => ({ id: s.id, lng: s.lng, lat: s.lat, name: s.name, label: itinerary.labels.get(s.id) ?? '', nights: s.nights, dayTrip: Boolean(s.day_trip_id) })),
    })
  }

  const selectedStop = selectedId ? stopById.get(selectedId) : undefined

  /** Select a place, open its card in the plan and centre it on the map. */
  function selectPlace(id: string, fromMap = false) {
    setSelectedPlaceId(id)
    setSelectedId(null)
    setTab('places')
    const p = placeById.get(id)
    if (!fromMap && p && map) map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 11) })
    setTimeout(() => document.getElementById(`place-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50)
  }

  const editLeg = legEdit ? legById.get(legEdit.legId) : undefined
  const editFrom = editLeg && stopById.get(editLeg.from_stop_id)
  const editTo = editLeg && stopById.get(editLeg.to_stop_id)
  const edit: LegEdit | null =
    legEdit && editLeg && editFrom && editTo
      ? {
          leg: editLeg,
          from: { ...editFrom, label: itinerary.labels.get(editFrom.id) ?? '' },
          to: { ...editTo, label: itinerary.labels.get(editTo.id) ?? '' },
          draft: legEdit.draft,
        }
      : null

  // Nearest main-route stop, offered as the base for a day trip to a search result.
  const nearestBase = picked
    ? itinerary.main.reduce<{ stop: (typeof itinerary.main)[number]; km: number } | null>((best, s) => {
        const km = haversineKm(s, picked)
        return !best || km < best.km ? { stop: s, km } : best
      }, null)
    : null

  async function addHit(hit: SearchHit, how: 'route' | 'dayTrip') {
    const name = hit.name || hit.label || (hit.kind ? t(`poi.kind.${hit.kind}`, { defaultValue: hit.kind }) : '') || `${hit.lat.toFixed(4)}, ${hit.lng.toFixed(4)}`
    const stop = await addStop.mutateAsync({ name, place_label: hit.label || null, lng: hit.lng, lat: hit.lat })
    if (how === 'dayTrip' && nearestBase) {
      await createDayTrip.mutateAsync({ baseStopId: nearestBase.stop.id, stopId: stop.id })
    } else {
      const index = bestInsertIndex(itinerary.main, hit)
      if (index < itinerary.main.length) await moveStop.mutateAsync({ stopId: stop.id, dayTripId: null, index })
    }
    setPicked(null)
    setSelectedId(stop.id)
    // A place searched by name is done once added; category results stay, to add more (fuel, food…).
    if (hit.byName) {
      setHits([])
      setSearchKey((k) => k + 1)
    }
  }

  /** Save a place of interest; without a name, the nearest address names it. */
  async function addPlaceAt(lng: number, lat: number, from?: { name?: string; kind?: string; label?: string }) {
    let name = from?.name || (from?.kind ? t(`poi.kind.${from.kind}`, { defaultValue: '' }) : '') || from?.label || ''
    if (!name) {
      name = `${lat.toFixed(4)}, ${lng.toFixed(4)}`
      try {
        const place = await reverseGeocode(lng, lat, i18n.resolvedLanguage ?? 'en')
        if (place) name = place.name
      } catch {
        // Keep the coordinates; it can be renamed.
      }
    }
    // Stored attachment only when it is a stop: roads change as the route changes, so those stay automatic.
    const near = nearestAttachment({ lng, lat }, list, itinerary.pairs, legList)
    const place = await addPlace.mutateAsync({
      name,
      category: categoryForKind(from?.kind),
      lng,
      lat,
      stop_id: near?.kind === 'stop' ? near.stopId : null,
    })
    setSelectedPlaceId(place.id)
    setSelectedId(null)
    setTab('places')
    return place
  }

  // Stops still named by their coordinates (added when no geocoder could name them): name them in one go.
  const unnamedStops = list.filter((s) => looksLikeCoords(s.name))
  const [naming, setNaming] = useState<{ done: number; total: number; named: number; finished: boolean } | null>(null)
  async function nameUnnamedStops() {
    const todo = unnamedStops
    let named = 0
    setNaming({ done: 0, total: todo.length, named: 0, finished: false })
    for (const [i, s] of todo.entries()) {
      const found = await nameForSpot(s, i18n.resolvedLanguage ?? 'en', places.data ?? [])
      if (found.named) {
        await updateStop.mutateAsync({ id: s.id, name: found.name, ...(s.place_label ? {} : { place_label: found.label }) })
        named++
      }
      setNaming({ done: i + 1, total: todo.length, named, finished: false })
    }
    setNaming({ done: todo.length, total: todo.length, named, finished: true })
  }

  const error = addPlace.error ?? updatePlace.error ?? deletePlace.error ?? places.error ?? updateDayTrip.error ?? setLegRoute.error ?? addStop.error ?? updateStop.error ?? deleteStop.error ?? reorder.error ?? moveStop.error ?? createDayTrip.error ?? legs.error ?? dayTrips.error

  /** Simple view: a searched place goes at the end of the route; the first is where the trip starts, the rest a night each. */
  async function addQuick(place: GeocodeResult) {
    const first = itinerary.main.length === 0
    const stop = await addStop.mutateAsync({
      name: place.name || place.label,
      place_label: place.label || null,
      lng: place.lng,
      lat: place.lat,
      nights: first ? 0 : 1,
      kind: first ? 'pass' : 'overnight',
    })
    map?.easeTo({ center: [place.lng, place.lat], zoom: Math.min(Math.max(map.getZoom(), 5), 9) })
    return stop
  }

  async function addFromMap(lng: number, lat: number) {
    // Named after one of the trip's places or a place on the map there, else its address (coordinates if none).
    const { name, label } = await nameForSpot({ lng, lat }, i18n.resolvedLanguage ?? 'en', places.data ?? [])
    const stop = await addStop.mutateAsync({ name, place_label: label, lng, lat })
    setSelectedId(stop.id)
    return stop
  }

  return (
    <div className="flex h-full flex-col">
      <AppHeader>
        <Link to="/" className="hover:underline">{t('nav.trips')}</Link>
        <span className="opacity-60">/</span>
        <strong className="crumb-current truncate">{trip.title}</strong>
      </AppHeader>
      <div className="mobile-switch grid h-11 grid-cols-2 gap-[5px] px-2 py-[5px] md:hidden">
        {(['map', 'plan'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => (v === 'map' ? showMap(() => fitDay(selectedDay)) : setMobileView('plan'))}
            className={`rounded-[7px] text-[13px] font-semibold ${mobileView === v ? 'bg-sky-100 text-sky-700' : 'text-slate-500'}`}
          >
            {t(`editor.view.${v}`)}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className={`sidebar z-10 ${mobileView === 'plan' ? 'flex' : 'hidden'} w-full min-w-0 flex-col overflow-y-auto md:flex md:w-[clamp(380px,31vw,430px)] md:shrink-0`}>
          <div className="trip-header px-[18px] pb-[14px] pt-[17px] md:px-6 md:pb-[17px] md:pt-6">
            <TripDetails trip={trip} />
          </div>
          <div className="summary-row flex items-center justify-between gap-2.5 px-[18px] py-[11px] md:px-6">
            <p className="text-[11px] text-slate-500">
              {[t('trips.stopsCount', { count: list.length }), t('trips.nightsCount', { count: nights }), distanceText]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className="flex shrink-0 gap-1.5">
            <button
              type="button"
              disabled={days.length === 0 || Boolean(replay)}
              onClick={startReplay}
              className="flex shrink-0 items-center gap-[5px] rounded-[7px] border border-slate-300 bg-surface px-[11px] py-1.5 text-[11px] font-semibold hover:border-sky-600 hover:text-sky-600 disabled:opacity-40"
            >
              ▶ {t('replay.start')}
            </button>
            <button
              type="button"
              aria-expanded={showReplaySettings}
              aria-controls="trip-replay-settings"
              aria-label={t('replay.tripSettings')}
              title={t('replay.tripSettings')}
              onClick={() => setShowReplaySettings((v) => !v)}
              className={`rounded-[7px] border px-2 py-1.5 text-[11px] font-semibold hover:border-sky-600 hover:text-sky-600 ${showReplaySettings ? 'border-sky-600 bg-sky-100 text-sky-700' : 'border-slate-300 bg-surface'}`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
                <circle cx="16" cy="7" r="2.6" />
                <circle cx="8" cy="17" r="2.6" />
              </svg>
            </button>
            </div>
          </div>
          {showReplaySettings && (
            <TripReplaySettings
              settings={replaySettings.settings}
              general={replaySettings.general}
              error={replaySettings.error}
              onChange={replaySettings.change}
              onClose={() => setShowReplaySettings(false)}
            />
          )}

          <div className="tab-bar flex h-[47px] shrink-0 items-stretch gap-[22px] border-b border-slate-200 px-4 md:px-5">
            {tabs.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`relative px-[3px] text-[13px] font-semibold ${tab === k ? 'text-sky-700 after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-sky-600' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {t(`editor.tab.${k}`)}
                {k === 'places' && placeRows.length > 0 && (
                  <span className="ml-[5px] inline-grid h-[17px] min-w-[17px] place-items-center rounded-[9px] bg-slate-100 text-[10px]">{placeRows.length}</span>
                )}
              </button>
            ))}
            <ModeSwitch />
          </div>

          <section className="space-y-2 px-3 pb-6 pt-[13px] md:px-4 md:pb-[30px] md:pt-4">
            {tab !== 'route' && <p className="px-1.5 text-xs text-slate-500">{t(tab === 'places' ? 'places.addHint' : simple ? 'quick.mapHint' : 'editor.addStopHint')}</p>}
            {error && <p className="text-sm text-red-600">{error.message}</p>}
            {!replay && (naming && !naming.finished ? (
              <p className="text-xs text-sky-700">{t('editor.namingStops', { done: naming.done, total: naming.total })}</p>
            ) : unnamedStops.length > 0 ? (
              <button type="button" onClick={() => void nameUnnamedStops()} className="text-xs text-sky-700 underline">
                {t('editor.nameStops', { count: unnamedStops.length })}
              </button>
            ) : null)}
            {naming?.finished && naming.named < naming.total && (
              <p className="text-xs text-slate-500">{t('editor.namedStops', { named: naming.named, total: naming.total })}</p>
            )}
            {routing.pending > 0 && <p className="text-xs text-sky-700">{t('editor.routingCount', { count: routing.pending })}</p>}
            {routing.unconfigured && <p className="text-xs text-amber-700">{t('editor.routingUnconfigured')}</p>}
            {routing.error && <p className="text-xs text-red-600">{t('editor.routingError', { message: routing.error })}</p>}
            {tab === 'days' && (
              <DayList
                days={days}
                legs={legList}
                labels={itinerary.labels}
                selectedDay={replay ? replayDay : selectedDay}
                onSelectDay={replay ? () => {} : selectDay}
                onNights={(id, nights) => updateStop.mutate({ id, nights })}
                onDayTripDay={(id, stayDay) => updateDayTrip.mutate({ id, stay_day: stayDay })}
                onEditLeg={replay || simple ? undefined : (leg) => editLegBetween(leg.from_stop_id, leg.to_stop_id)}
                editingLegId={legEdit?.legId ?? null}
                places={placesOfDay}
                onPlaceClick={(id) => selectPlace(id)}
                onRename={replay ? undefined : (id, name) => updateStop.mutate({ id, name })}
                savedPlaces={places.data}
              />
            )}
            {tab === 'route' && (
              <QuickRoute
                stops={list}
                dayTrips={dayTripList}
                legs={legList}
                places={places.data}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id)
                  const s = id ? stopById.get(id) : undefined
                  if (s && map) map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 8) })
                }}
                onAdd={addQuick}
                adding={addStop.isPending}
                onNights={(id, n) => updateStop.mutate({ id, nights: n, kind: n > 0 ? 'overnight' : 'pass' })}
                onRename={(id, name) => updateStop.mutate({ id, name })}
                onReorder={(ids) => reorder.mutate({ ids, dayTripId: null })}
                onDelete={(id) => {
                  deleteStop.mutate(id)
                  setSelectedId(null)
                }}
              />
            )}
            {tab === 'places' && (
              <PlaceList
                places={placeRows}
                stops={stopsInOrder}
                pairs={itinerary.pairs}
                legs={legList}
                labels={itinerary.labels}
                startDate={trip.start_date}
                dayCount={days.length}
                selectedId={selectedPlaceId}
                onSelect={(id) => (id ? selectPlace(id) : setSelectedPlaceId(null))}
                onUpdate={(patch) => updatePlace.mutate(patch)}
                onDelete={(id) => {
                  deletePlace.mutate(id)
                  setSelectedPlaceId(null)
                }}
              />
            )}
            {tab === 'stops' && (
              <StopList
                stops={list}
                dayTrips={dayTripList}
                legs={legs.data}
                routing={routing.pending > 0}
                onRetryLeg={(id) => void recomputeLeg(qc, trip.id, id)}
                onEditLeg={(leg) => setLegEdit({ legId: leg.id, draft: null })}
                editingLegId={legEdit?.legId ?? null}
                places={places.data}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onReorder={(ids, dayTripId) => reorder.mutate({ ids, dayTripId })}
                onMove={(stopId, dayTripId, index) => moveStop.mutate({ stopId, dayTripId, index })}
                onCreateDayTrip={(baseStopId, stopId) => createDayTrip.mutate({ baseStopId, stopId })}
                onUpdate={(patch) => updateStop.mutate(patch)}
                onDelete={(id) => {
                  deleteStop.mutate(id)
                  setSelectedId(null)
                }}
              />
              )}
            <div className="space-y-3 px-1.5 pt-4">
              <Link to={`/trips/${trip.id}/import`} className="block text-sm text-sky-700 hover:underline">
                ⇪ {t('import.link')}
              </Link>
              <DeleteTrip tripId={trip.id} onDeleted={() => navigate('/')} />
            </div>
          </section>
        </aside>
        <div className={`${mobileView === 'map' ? 'block' : 'hidden'} relative min-w-0 flex-1 md:block`}>
          <TripMap
            numbered
            trips={replay ? [] : [
              {
                id: trip.id,
                stops: list.map((s) => ({ ...s, label: itinerary.labels.get(s.id) ?? '', title: s.name, dayTrip: Boolean(s.day_trip_id) })),
                pairs: itinerary.pairs.map((p) => ({ fromId: p.from.id, toId: p.to.id, kind: p.kind })),
                legs: legs.data,
              },
            ]}
            selectedStopId={selectedId}
            onStopClick={(id) => {
              setSelectedId(id)
              setSelectedPlaceId(null)
            }}
            onMapClick={replay ? undefined : (lng, lat) => {
              setRoutePick(null)
              setTapPick(null)
              if (edit?.draft) {
                const draft = addDraftPoint(edit, [lng, lat])
                if (draft) setLegEdit({ legId: edit.leg.id, draft })
              } else if (!edit && coarse) setTapPick({ lng, lat })
              else if (!edit && tab === 'places') void addPlaceAt(lng, lat)
              else if (!edit) void addFromMap(lng, lat)
              // With the road editor open (no mode picked yet), a map click does nothing rather than add a stop.
            }}
            onRouteClick={replay || edit ? undefined : (r) => {
              setPicked(null)
              setRoutePick(r)
            }}
            onPlaceClick={
              replay || edit?.draft
                ? undefined
                : (place) => setPicked({ id: `base-${place.lng},${place.lat}`, name: place.name, label: '', kind: place.kind || undefined, lng: place.lng, lat: place.lat })
            }
            fitKey={fitKey}
            onMapReady={setMap}
          >
            {replay && (
              <TripReplay
                replay={replay.replay}
                stops={replay.stops}
                controlsHost={replayHost}
                onDay={setReplayDay}
                settings={replaySettings.settings}
                onSettings={replaySettings.change}
                onClose={() => {
                  setReplay(null)
                  setReplayDay(null)
                }}
              />
            )}
            {!replay && dayPlan && dayPaths.length > 0 && (
              <Source id="day-highlight" type="geojson" data={{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: dayPaths } }}>
                <Layer id="day-highlight" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': HIGHLIGHT_COLOR, 'line-width': 10, 'line-opacity': 0.55 }} />
              </Source>
            )}
            {!replay && edit && <LegDraftLayer edit={edit} onChange={(draft) => setLegEdit({ legId: edit.leg.id, draft })} />}
            {!replay &&
              placeRows.map((p) => {
                const selected = p.id === selectedPlaceId
                return (
                  <Marker
                    key={p.id}
                    longitude={p.lng}
                    latitude={p.lat}
                    draggable={selected && !coarse}
                    onDragEnd={(e) => updatePlace.mutate({ id: p.id, lng: e.lngLat.lng, lat: e.lngLat.lat })}
                    onClick={(e) => {
                      e.originalEvent.stopPropagation()
                      selectPlace(p.id, true)
                    }}
                  >
                    <div
                      title={p.name}
                      className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border bg-surface text-sm leading-none shadow ${
                        selected ? 'border-amber-400 ring-2 ring-amber-400' : 'border-slate-300'
                      }`}
                    >
                      {PLACE_ICONS[placeCategory(p.category)]}
                    </div>
                  </Marker>
                )
              })}
            {!replay && !edit?.draft &&
              hits.map((h, i) => (
                <Marker
                  key={h.id}
                  longitude={h.lng}
                  latitude={h.lat}
                  anchor="bottom"
                  onClick={(e) => {
                    e.originalEvent.stopPropagation()
                    setPicked(h)
                  }}
                >
                  <div
                    title={h.name}
                    className={`flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full rounded-bl-none border-2 border-white px-1 text-[10px] font-bold text-white shadow ${
                      picked?.id === h.id ? 'bg-red-600 ring-2 ring-red-300' : 'bg-orange-500'
                    }`}
                  >
                    {i + 1}
                  </div>
                </Marker>
              ))}
            {!replay && !edit && routePick && (() => {
              const label = (id: string) => `${itinerary.labels.get(id) ?? ''} ${stopById.get(id)?.name ?? ''}`.trim()
              return (
                <Popup longitude={routePick.lng} latitude={routePick.lat} anchor="top" offset={8} closeOnClick={false} onClose={() => setRoutePick(null)} maxWidth="18rem">
                  <div className="space-y-2 pr-3 text-sm">
                    <p className="font-medium">{t('leg.title', { from: label(routePick.fromId), to: label(routePick.toId) })}</p>
                    <div className="flex flex-col gap-1">
                      {!simple && (
                        <button type="button" onClick={() => editLegBetween(routePick.fromId, routePick.toId)} className="rounded bg-sky-700 px-3 py-1.5 text-white">
                          {t('leg.editRoad')}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={addStop.isPending}
                        onClick={() => void addStopOnRoute(routePick)}
                        className="rounded px-3 py-1.5 text-sky-800 ring-1 ring-sky-600 hover:bg-sky-50 disabled:opacity-50"
                      >
                        {t('leg.addStopHere')}
                      </button>
                      <button
                        type="button"
                        disabled={addPlace.isPending}
                        onClick={() => {
                          const at = routePick
                          setRoutePick(null)
                          void addPlaceAt(at.lng, at.lat)
                        }}
                        className="rounded px-3 py-1.5 text-amber-800 ring-1 ring-amber-500 hover:bg-amber-50 disabled:opacity-50"
                      >
                        {t('places.addHere')}
                      </button>
                    </div>
                  </div>
                </Popup>
              )
            })()}
            {!replay && !edit && tapPick && (
              <Popup longitude={tapPick.lng} latitude={tapPick.lat} anchor="top" offset={8} closeOnClick={false} onClose={() => setTapPick(null)}>
                <div className="mr-4 flex flex-col gap-1">
                  <button
                    type="button"
                    disabled={addStop.isPending}
                    onClick={() => {
                      const at = tapPick
                      setTapPick(null)
                      void addFromMap(at.lng, at.lat)
                    }}
                    className="rounded bg-sky-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
                  >
                    {t('leg.addStopHere')}
                  </button>
                  <button
                    type="button"
                    disabled={addPlace.isPending}
                    onClick={() => {
                      const at = tapPick
                      setTapPick(null)
                      void addPlaceAt(at.lng, at.lat)
                    }}
                    className="rounded px-3 py-1.5 text-sm text-amber-800 ring-1 ring-amber-500 disabled:opacity-50"
                  >
                    {t('places.addHere')}
                  </button>
                </div>
              </Popup>
            )}
            {!replay && coarse && selectedStop && !edit && !picked && !routePick && !tapPick && (
              <Popup longitude={selectedStop.lng} latitude={selectedStop.lat} anchor="top" offset={14} closeOnClick={false} onClose={() => setSelectedId(null)}>
                <div className="space-y-1 pr-4 text-sm">
                  <p className="font-medium">
                    {itinerary.labels.get(selectedStop.id)} · {selectedStop.name}
                  </p>
                  {selectedStop.nights > 0 && <p className="text-xs text-slate-500">{t('trips.nightsCount', { count: selectedStop.nights })}</p>}
                  <button type="button" onClick={() => setMobileView('plan')} className="text-sky-700 underline">
                    {t('editor.showInPlan')}
                  </button>
                </div>
              </Popup>
            )}
            {!replay && coarse && selectedPlace && !edit && !picked && !routePick && !tapPick && (
              <Popup longitude={selectedPlace.lng} latitude={selectedPlace.lat} anchor="top" offset={14} closeOnClick={false} onClose={() => setSelectedPlaceId(null)}>
                <div className="space-y-1 pr-4 text-sm">
                  <p className="font-medium">
                    {PLACE_ICONS[placeCategory(selectedPlace.category)]} {selectedPlace.name}
                  </p>
                  {selectedPlace.notes && <p className="text-xs text-slate-600">{selectedPlace.notes}</p>}
                  <button type="button" onClick={() => setMobileView('plan')} className="text-sky-700 underline">
                    {t('editor.showInPlan')}
                  </button>
                </div>
              </Popup>
            )}
            {!replay && picked && !edit?.draft && (
              <Popup longitude={picked.lng} latitude={picked.lat} anchor="top" offset={8} closeOnClick={false} onClose={() => setPicked(null)} maxWidth="18rem">
                <div className="space-y-2 pr-3 text-sm">
                  <div>
                    <p className="font-medium">{picked.name || t(`poi.kind.${picked.kind}`, { defaultValue: picked.kind ?? '' })}</p>
                    <p className="text-xs text-slate-500">
                      {[picked.kind && picked.name ? t(`poi.kind.${picked.kind}`, { defaultValue: picked.kind }) : null, picked.label !== picked.name ? picked.label : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      disabled={addStop.isPending}
                      onClick={() => void addHit(picked, 'route')}
                      className="rounded bg-sky-700 px-3 py-1.5 text-white disabled:opacity-50"
                    >
                      {t('search.addStop')}
                    </button>
                    {nearestBase && (
                      <button
                        type="button"
                        disabled={addStop.isPending}
                        onClick={() => void addHit(picked, 'dayTrip')}
                        className="rounded px-3 py-1.5 text-teal-800 ring-1 ring-teal-600 hover:bg-teal-50 disabled:opacity-50"
                      >
                        {t('search.addDayTrip', { label: itinerary.labels.get(nearestBase.stop.id), name: nearestBase.stop.name })}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={addPlace.isPending}
                      onClick={() => {
                        const hit = picked
                        setPicked(null)
                        void addPlaceAt(hit.lng, hit.lat, { name: hit.name, kind: hit.kind, label: hit.label }).then(() => {
                          if (hit.byName) {
                            setHits([])
                            setSearchKey((k) => k + 1)
                          }
                        })
                      }}
                      className="rounded px-3 py-1.5 text-amber-800 ring-1 ring-amber-500 hover:bg-amber-50 disabled:opacity-50"
                    >
                      {PLACE_ICONS[categoryForKind(picked.kind)]} {t('places.save')}
                    </button>
                  </div>
                </div>
              </Popup>
            )}
          </TripMap>
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-h-[calc(100%-1.5rem)] flex-col gap-2">
            {/* Hidden, not unmounted, while drawing a route: the search keeps its state. */}
            <div className={edit?.draft || replay ? 'hidden' : 'contents'}>
              <MapSearch
                key={searchKey}
                map={map}
                routes={routePaths}
                hits={hits}
                onHits={onHits}
                onPick={(h) => {
                  setPicked(h)
                  map?.easeTo({ center: [h.lng, h.lat], zoom: Math.max(map.getZoom(), 12) })
                }}
              />
            </div>
          </div>
          <div ref={setReplayHost} className="pointer-events-none absolute inset-x-0 bottom-8 z-10 flex justify-center" />
          {!replay && edit && (
            <div className="pointer-events-none absolute bottom-8 left-1/2 z-10 -translate-x-1/2">
              <LegRoutePanel
                edit={edit}
                saving={setLegRoute.isPending || setLegTransport.isPending}
                onChange={(draft) => setLegEdit({ legId: edit.leg.id, draft })}
                onSave={(mode) => setLegRoute.mutate(legPatch(edit, mode), { onSuccess: () => setLegEdit(null) })}
                onTransport={(transport) => {
                  setLegEdit({ legId: edit.leg.id, draft: null })
                  setLegTransport.mutate({ leg: edit.leg, transport })
                }}
                onClose={() => setLegEdit(null)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** Simple ⇄ detailed editor, remembered on this device. */
function ModeSwitch() {
  const { t } = useTranslation()
  const mode = useUiMode()
  return (
    <div className="ml-auto flex items-center self-center rounded-[7px] border border-slate-200 bg-surface p-0.5 text-[11px] font-semibold" role="group" aria-label={t('quick.mode')}>
      {(['simple', 'detailed'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          title={t(`quick.modeHint.${m}`)}
          onClick={() => setUiMode(m)}
          className={`rounded-[5px] px-2 py-1 ${mode === m ? 'bg-sky-100 text-sky-700' : 'text-slate-500 hover:text-slate-800'}`}
        >
          {t(`quick.modeName.${m}`)}
        </button>
      ))}
    </div>
  )
}

function TripDetails({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const update = useUpdateTrip(trip.id)

  function save<K extends 'title' | 'description' | 'start_date' | 'end_date'>(key: K, raw: string) {
    const value = raw.trim() || null
    if (key === 'title' && !value) return
    if (value !== trip[key]) update.mutate({ [key]: value })
  }

  return (
    <section>
      <input
        key={`title-${trip.updated_at}`}
        defaultValue={trip.title}
        onBlur={(e) => save('title', e.target.value)}
        aria-label={t('editor.tripTitle')}
        maxLength={120}
        className="trip-title -ml-[5px] w-full min-w-0 rounded-[7px] border border-transparent bg-transparent px-1 hover:border-slate-200 focus:border-sky-600 focus:bg-surface focus:outline-none"
      />
      <textarea
        defaultValue={trip.description ?? ''}
        onBlur={(e) => save('description', e.target.value)}
        placeholder={t('editor.description')}
        rows={2}
        className="mt-1 w-full resize-none rounded-[7px] border border-transparent bg-transparent px-1 text-[13px] text-slate-500 hover:border-slate-300 focus:border-sky-600 focus:bg-surface focus:text-slate-800 focus:outline-none"
      />
      <div className="mt-3 flex items-end gap-3 text-sm">
        <label className="flex-1">
          <span className="block text-[9px] font-bold uppercase tracking-[.12em] text-slate-400">{t('editor.startDate')}</span>
          <input
            type="date"
            defaultValue={trip.start_date ?? ''}
            onChange={(e) => save('start_date', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 bg-surface px-[9px] py-[7px] text-[12px]"
          />
        </label>
        <label className="flex-1">
          <span className="block text-[9px] font-bold uppercase tracking-[.12em] text-slate-400">{t('editor.endDate')}</span>
          <input
            type="date"
            defaultValue={trip.end_date ?? ''}
            min={trip.start_date ?? undefined}
            onChange={(e) => save('end_date', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 bg-surface px-[9px] py-[7px] text-[12px]"
          />
        </label>
      </div>
      
      {update.error && <p className="text-sm text-red-600">{update.error.message}</p>}
    </section>
  )
}

function DeleteTrip({ tripId, onDeleted }: { tripId: string; onDeleted: () => void }) {
  const { t } = useTranslation()
  const del = useDeleteTrip()
  const [confirm, setConfirm] = useState(false)

  return (
    <div className="mt-auto border-t pt-3 text-sm">
      {confirm ? (
        <div className="space-y-2">
          <p className="text-red-700">{t('editor.deleteTripConfirm')}</p>
          <div className="space-x-3">
            <button
              type="button"
              disabled={del.isPending}
              className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50"
              onClick={() => del.mutate(tripId, { onSuccess: onDeleted })}
            >
              {t('common.confirmDelete')}
            </button>
            <button type="button" className="text-slate-600 hover:underline" onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="text-red-600 hover:underline" onClick={() => setConfirm(true)}>
          {t('editor.deleteTrip')}
        </button>
      )}
    </div>
  )
}
