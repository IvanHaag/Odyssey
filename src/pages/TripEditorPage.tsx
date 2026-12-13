import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { PlaceSearch } from '../components/PlaceSearch'
import { StopList } from '../components/StopList'
import { TripMap } from '../components/TripMap'
import {
  useAddStop,
  useCreateDayTrip,
  useDayTrips,
  useDeleteStop,
  useMoveStop,
  useDeleteTrip,
  useLegs,
  useReorderStops,
  useStops,
  useTrip,
  useUpdateStop,
  useUpdateTrip,
} from '../lib/api'
import { reverseGeocode } from '../lib/geocode'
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
  return <Editor trip={trip.data} />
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
  const deleteStop = useDeleteStop(trip.id)
  const reorder = useReorderStops(trip.id)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fitKey, setFitKey] = useState('initial')

  const list = stops.data ?? []
  const dayTripList = dayTrips.data ?? []
  const itinerary = buildItinerary(list, dayTripList)
  const nights = list.reduce((sum, s) => sum + s.nights, 0)
  const distanceText = distanceSummary(t, i18n.resolvedLanguage, list, dayTripList, legs.data ?? [])
  const error = addStop.error ?? updateStop.error ?? deleteStop.error ?? reorder.error ?? moveStop.error ?? createDayTrip.error ?? legs.error ?? dayTrips.error

  async function addFromMap(lng: number, lat: number) {
    let name = `${lat.toFixed(4)}, ${lng.toFixed(4)}`
    let label: string | null = null
    try {
      const place = await reverseGeocode(lng, lat, i18n.resolvedLanguage ?? 'en')
      if (place) {
        name = place.name
        label = place.label
      }
    } catch {
      // No geocoder yet (or it failed): keep the coordinates as the name; it can be renamed.
    }
    const stop = await addStop.mutateAsync({ name, place_label: label, lng, lat })
    setSelectedId(stop.id)
  }

  return (
    <div className="flex h-full flex-col">
      <AppHeader>
        <span className="text-slate-300">/</span>
        <Link to="/" className="text-sm text-slate-600 hover:underline">{t('nav.trips')}</Link>
      </AppHeader>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[26rem] flex-col gap-4 overflow-y-auto border-r bg-slate-50 p-4">
          <TripDetails trip={trip} />
          <p className="text-xs text-slate-600">
            {[t('trips.stopsCount', { count: list.length }), t('trips.nightsCount', { count: nights }), distanceText]
              .filter(Boolean)
              .join(' · ')}
          </p>

          <section className="space-y-2">
            <h2 className="font-medium">{t('editor.stops')}</h2>
            <PlaceSearch
              onPick={async (p) => {
                const stop = await addStop.mutateAsync({ name: p.name, place_label: p.label, lng: p.lng, lat: p.lat })
                setSelectedId(stop.id)
                setFitKey(stop.id)
              }}
            />
            <p className="text-xs text-slate-500">{t('editor.clickMapHint')}</p>
            {error && <p className="text-sm text-red-600">{error.message}</p>}
            {routing.pending > 0 && <p className="text-xs text-sky-700">{t('editor.routingCount', { count: routing.pending })}</p>}
            {routing.unconfigured && <p className="text-xs text-amber-700">{t('editor.routingUnconfigured')}</p>}
            {routing.error && <p className="text-xs text-red-600">{t('editor.routingError', { message: routing.error })}</p>}
            <StopList
              stops={list}
              dayTrips={dayTripList}
              legs={legs.data}
              routing={routing.pending > 0}
              onRetryLeg={(id) => void recomputeLeg(qc, trip.id, id)}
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
          </section>

          <DeleteTrip tripId={trip.id} onDeleted={() => navigate('/')} />
        </aside>
        <div className="flex-1">
          <TripMap
            numbered
            trips={[
              {
                id: trip.id,
                stops: list.map((s) => ({ ...s, label: itinerary.labels.get(s.id) ?? '', title: s.name, dayTrip: Boolean(s.day_trip_id) })),
                pairs: itinerary.pairs.map((p) => ({ fromId: p.from.id, toId: p.to.id, kind: p.kind })),
                legs: legs.data,
              },
            ]}
            selectedStopId={selectedId}
            onStopClick={setSelectedId}
            onMapClick={(lng, lat) => void addFromMap(lng, lat)}
            fitKey={fitKey}
          />
        </div>
      </div>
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
    <section className="space-y-2">
      <input
        key={`title-${trip.updated_at}`}
        defaultValue={trip.title}
        onBlur={(e) => save('title', e.target.value)}
        aria-label={t('editor.tripTitle')}
        maxLength={120}
        className="w-full rounded border border-transparent bg-transparent px-1 text-xl font-semibold hover:border-slate-300 focus:border-slate-300 focus:bg-white"
      />
      <div className="flex gap-2 text-sm">
        <label className="flex-1">
          <span className="text-xs text-slate-500">{t('editor.startDate')}</span>
          <input
            type="date"
            defaultValue={trip.start_date ?? ''}
            onChange={(e) => save('start_date', e.target.value)}
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
          />
        </label>
        <label className="flex-1">
          <span className="text-xs text-slate-500">{t('editor.endDate')}</span>
          <input
            type="date"
            defaultValue={trip.end_date ?? ''}
            min={trip.start_date ?? undefined}
            onChange={(e) => save('end_date', e.target.value)}
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
          />
        </label>
      </div>
      <textarea
        defaultValue={trip.description ?? ''}
        onBlur={(e) => save('description', e.target.value)}
        placeholder={t('editor.description')}
        rows={2}
        className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
      />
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
