import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { CreateGroup } from '../components/CreateGroup'
import { TripMap, type MapTrip } from '../components/TripMap'
import { useCreateTrip, useGroups, useTrips } from '../lib/api'
import { buildItinerary } from '../lib/itinerary'
import { distanceSummary } from '../lib/summary'
import type { TripWithStops } from '../lib/types'

const COLORS = ['#d25f48', '#287fbd', '#168d9d', '#b45309', '#15803d', '#7e22ce', '#be123c', '#0f766e', '#4338ca', '#a16207']

export function TripsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const groups = useGroups()
  const trips = useTrips()
  const createTrip = useCreateTrip()
  const [title, setTitle] = useState('')

  const [groupId, setGroupId] = useState<string | null>(null)
  const group = groups.data?.find((g) => g.id === groupId) ?? groups.data?.[0]
  const severalGroups = (groups.data?.length ?? 0) > 1
  const mapTrips: MapTrip[] = (trips.data ?? []).map((trip, i) => {
    const itinerary = buildItinerary(trip.stops, trip.day_trips)
    return {
      id: trip.id,
      color: COLORS[i % COLORS.length],
      stops: trip.stops.map((s) => ({ ...s, label: itinerary.labels.get(s.id) ?? '', title: trip.title, dayTrip: Boolean(s.day_trip_id) })),
      pairs: itinerary.pairs.map((p) => ({ fromId: p.from.id, toId: p.to.id, kind: p.kind })),
      legs: trip.legs,
    }
  })

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    if (!group) return
    const trip = await createTrip.mutateAsync({ group_id: group.id, title: title.trim() || t('trips.untitled') })
    navigate(`/trips/${trip.id}`)
  }

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      {/* Phones: the map on top, the list below; from md up, side by side. */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="sidebar order-2 z-10 flex min-h-0 w-full flex-1 flex-col gap-4 overflow-y-auto p-4 md:order-1 md:w-96 md:flex-none md:p-6">
          <h2 className="trip-title !text-[26px]">{t('trips.title')}</h2>

          {groups.isSuccess && !group ? (
            <CreateGroup intro={t('trips.noGroup')} />
          ) : (
            <form onSubmit={onCreate} className="flex flex-wrap gap-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('trips.newPlaceholder')}
                maxLength={120}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-surface px-3 py-2 text-sm"
              />
              <button
                disabled={!group || createTrip.isPending}
                className="rounded-lg bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                {t('trips.new')}
              </button>
              {severalGroups && (
                <label className="flex w-full items-center gap-2 text-xs text-slate-600">
                  {t('trips.inGroup')}
                  <select value={group?.id} onChange={(e) => setGroupId(e.target.value)} className="min-w-0 flex-1 rounded border border-slate-200 bg-surface px-2 py-1">
                    {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </label>
              )}
            </form>
          )}
          {createTrip.error && <p className="text-sm text-red-600">{createTrip.error.message}</p>}
          {trips.error && <p className="text-sm text-red-600">{trips.error.message}</p>}
          {trips.isLoading && <p className="text-sm text-slate-500">{t('common.loading')}</p>}
          {trips.isSuccess && trips.data.length === 0 && <p className="text-sm text-slate-500">{t('trips.empty')}</p>}

          <ul className="space-y-2">
            {trips.data?.map((trip, i) => (
              <TripCard key={trip.id} trip={trip} groupName={severalGroups ? groups.data?.find((g) => g.id === trip.group_id)?.name : undefined} color={COLORS[i % COLORS.length]} />
            ))}
          </ul>
        </aside>
        <div className="order-1 h-[38dvh] shrink-0 md:order-2 md:h-auto md:flex-1">
          <TripMap trips={mapTrips} fitKey={trips.data ? String(trips.data.length) : undefined} />
        </div>
      </div>
    </div>
  )
}

function TripCard({ trip, color, groupName }: { trip: TripWithStops; color: string; groupName?: string }) {
  const { t, i18n } = useTranslation()
  const nights = trip.stops.reduce((sum, s) => sum + s.nights, 0)
  const distanceText = distanceSummary(t, i18n.resolvedLanguage, trip.stops, trip.day_trips, trip.legs)
  const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(i18n.resolvedLanguage, { dateStyle: 'medium' })
  const dates = trip.start_date ? `${fmt(trip.start_date)}${trip.end_date ? ` – ${fmt(trip.end_date)}` : ''}` : null

  return (
    <li>
      <Link to={`/trips/${trip.id}`} className="card card-hover block p-3">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: color }} />
          <span className="truncate font-serif text-[17px] font-semibold">{trip.title}</span>
        </div>
        {groupName && <p className="mt-1 truncate text-xs font-medium text-slate-600">{groupName}</p>}
        {dates && <p className="mt-1 text-xs text-slate-500">{dates}</p>}
        <p className="mt-1 text-xs text-slate-600">
          {[
            t('trips.stopsCount', { count: trip.stops.length }),
            t('trips.nightsCount', { count: nights }),
            distanceText,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </Link>
    </li>
  )
}
