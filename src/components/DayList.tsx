import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DayPlan } from '../lib/days'
import { formatDuration, formatKm } from '../lib/format'
import { pairKey } from '../lib/itinerary'
import { PLACE_ICONS, placeCategory } from '../lib/places'
import { TransportIcon } from './LegRouteEditor'
import { StopNameField } from './StopNameField'
import type { Leg, Place } from '../lib/types'

type Props = {
  days: DayPlan[]
  legs: Leg[]
  labels: Map<string, string>
  selectedDay: number | null
  onSelectDay: (day: number | null) => void
  onNights: (stopId: string, nights: number) => void
  onDayTripDay: (dayTripId: string, stayDay: number) => void
  /** Change the road taken on one of the day's legs. */
  onEditLeg?: (leg: Leg) => void
  editingLegId?: string | null
  /** Places of interest per day number. */
  places?: Map<number, Pick<Place, 'id' | 'name' | 'category'>[]>
  onPlaceClick?: (id: string) => void
  /** Rename a stop (from the selected day's list of stops). */
  onRename?: (stopId: string, name: string) => void
  /** The trip's saved places: they suggest names for the stops next to them. */
  savedPlaces?: Pick<Place, 'name' | 'lng' | 'lat'>[]
}

/** Distance and driving time over a day's legs; `missing` counts legs without a route yet. */
function dayTotals(day: DayPlan, legs: Leg[]) {
  const byPair = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))
  let distance = 0
  let duration = 0
  let missing = 0
  for (const p of day.pairs) {
    const leg = byPair.get(pairKey(p.from.id, p.to.id))
    if (leg?.distance_m == null) missing++
    else {
      distance += leg.distance_m
      duration += leg.duration_s ?? 0
    }
  }
  return { distance, duration, missing }
}

/** The stops seen on a day, in order, once each: where it starts, passes, ends, and its day trips. */
function dayStops(day: DayPlan) {
  const all = [day.from, ...day.via, day.to, ...day.dayTrips.flatMap((d) => d.stops)].filter((s): s is DayPlan['to'] => s != null)
  return all.filter((s, i) => all.findIndex((x) => x.id === s.id) === i)
}

function Badge({ label, dayTrip }: { label: string; dayTrip?: boolean }) {
  return <span className={`stop-badge ${dayTrip ? 'teal' : ''}`}>{label}</span>
}

export function DayList({ days, legs, labels, selectedDay, onSelectDay, onNights, onDayTripDay, onEditLeg, editingLegId, places, onPlaceClick, onRename, savedPlaces }: Props) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage
  const dateFmt = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

  if (days.length === 0) return <p className="text-sm text-slate-500">{t('days.empty')}</p>

  return (
    <ol className="space-y-2">
      {days.map((day) => {
        const totals = dayTotals(day, legs)
        const selected = day.number === selectedDay
        const isLastDay = day.number === days.length
        const sleepsAt = day.kind === 'travel' && !isLastDay ? day.to : null
        return (
          <li
            key={day.number}
            className={`card card-hover cursor-pointer px-[13px] pb-[11px] pt-3 text-[13px] ${selected ? 'card-selected' : ''}`}
            onClick={() => onSelectDay(selected ? null : day.number)}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[12.5px] font-bold">
                {t('days.day', { n: day.number })}
                {day.date && <span className="font-normal text-slate-500"> · {dateFmt.format(new Date(`${day.date}T12:00:00Z`))}</span>}
              </h3>
              {totals.distance > 0 && (
                <span className="shrink-0 text-[11px] text-slate-500">
                  {formatKm(totals.distance, lang)} · {formatDuration(totals.duration)}
                  {totals.missing > 0 && ` · ${t('days.legsMissing', { count: totals.missing })}`}
                </span>
              )}
            </div>

            {day.kind === 'travel' && day.from ? (
              <div className="mt-2.5 space-y-1">
                <p className="flex items-center gap-2.5">
                  <span className="flex shrink-0 [&>*+*]:-ml-1">
                    <Badge label={labels.get(day.from.id) ?? ''} />
                    <Badge label={labels.get(day.to.id) ?? ''} />
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-[5px] font-semibold">
                    <span className="truncate">{day.from.name}</span>
                    <span className="font-normal text-slate-400">→</span>
                    <span className="truncate">{day.to.name}</span>
                  </span>
                </p>
                {day.via.length > 0 && (
                  <p className="text-xs text-slate-500">
                    {t('days.via')} {day.via.map((s) => s.name).join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2.5 flex items-center gap-2.5">
                <Badge label={labels.get(day.to.id) ?? ''} />
                <span className="font-semibold">{t('days.stayIn', { place: day.to.name })}</span>
              </p>
            )}

            {day.dayTrips.map((dt) => (
              <div key={dt.dayTrip.id} className="mt-2.5 rounded-r-lg border-l-[3px] border-teal-500 bg-teal-50/70 px-2.5 py-1.5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] font-bold uppercase tracking-[.1em] text-teal-700">{t('days.dayTrip')}</span>
                  {dt.window.length > 1 && (
                    <select
                      value={dt.stayDay}
                      onChange={(e) => onDayTripDay(dt.dayTrip.id, Number(e.target.value))}
                      aria-label={t('days.moveDayTrip')}
                      className="rounded border border-teal-300 bg-surface px-1 py-0.5 text-xs"
                    >
                      {dt.window.map((n, i) => (
                        <option key={n} value={i}>
                          {t('days.day', { n })}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  {dt.stops.map((s, i) => (
                    <span key={s.id} className="inline-flex items-center gap-1">
                      {i > 0 && <span className="text-slate-400">→</span>}
                      <Badge label={labels.get(s.id) ?? ''} dayTrip />
                      <span>{s.name}</span>
                    </span>
                  ))}
                  {dt.base.id !== day.to.id && <span className="text-xs text-slate-500">({t('days.from', { place: dt.base.name })})</span>}
                </p>
              </div>
            ))}

            {(places?.get(day.number)?.length ?? 0) > 0 && (
              <p className="mt-1.5 flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
                {places!.get(day.number)!.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onPlaceClick?.(p.id)}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-900 hover:border-amber-400"
                  >
                    <span aria-hidden>{PLACE_ICONS[placeCategory(p.category)]}</span>
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </p>
            )}

            {selected && onRename && (
              <div className="mt-2 border-t pt-2" onClick={(e) => e.stopPropagation()}>
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{t('days.stops')}</p>
                <ul className="space-y-1">
                  {dayStops(day).map((s) => (
                    <li key={s.id} className="text-xs">
                      <div className="flex items-center gap-1.5">
                        <Badge label={labels.get(s.id) ?? ''} dayTrip={Boolean(s.day_trip_id)} />
                        <span className="min-w-0 flex-1 truncate">{s.name}</span>
                        <button
                          type="button"
                          onClick={() => setRenaming(renaming === s.id ? null : s.id)}
                          className="shrink-0 text-sky-700 hover:underline"
                        >
                          {renaming === s.id ? t('common.close') : t('editor.rename')}
                        </button>
                      </div>
                      {renaming === s.id && (
                        <div className="mt-1 rounded bg-slate-50 p-2">
                          <StopNameField key={s.name} stop={s} places={savedPlaces} autoFocus onRename={(name) => onRename(s.id, name)} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selected && onEditLeg && day.pairs.length > 0 && (
              <div className="mt-2 border-t pt-2" onClick={(e) => e.stopPropagation()}>
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{t('leg.roads')}</p>
                <ul className="space-y-0.5">
                  {day.pairs.map((p) => {
                    const leg = legs.find((l) => l.from_stop_id === p.from.id && l.to_stop_id === p.to.id)
                    const editing = leg != null && leg.id === editingLegId
                    return (
                      <li key={pairKey(p.from.id, p.to.id)} className={`flex items-center gap-1.5 rounded px-1 py-0.5 text-xs ${editing ? 'bg-amber-100' : ''}`}>
                        <Badge label={labels.get(p.from.id) ?? ''} dayTrip={p.kind === 'day' && Boolean(p.from.day_trip_id)} />
                        <span className="text-slate-400">→</span>
                        <Badge label={labels.get(p.to.id) ?? ''} dayTrip={p.kind === 'day' && Boolean(p.to.day_trip_id)} />
                        {leg && leg.transport !== 'car' && <TransportIcon transport={leg.transport} className="h-4 w-4 text-[10px]" />}
                        <span className="text-slate-500">{leg?.distance_m != null ? formatKm(leg.distance_m, lang) : '…'}</span>
                        {leg && leg.route_mode !== 'fastest' && (
                          <span className="rounded bg-slate-200 px-1 text-[10px] text-slate-700">{t(`leg.badge.${leg.route_mode}`, { count: leg.via?.length ?? 0 })}</span>
                        )}
                        {leg && (
                          <button type="button" onClick={() => onEditLeg(leg)} className="ml-auto text-sky-700 hover:underline">
                            {t('leg.edit')}
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {day.kind === 'stay' && day.dayTrips.length === 0 && <p className="mt-1 text-xs text-slate-500">{t('days.freeDay')}</p>}

            {sleepsAt && (
              <div className="mt-2 flex items-center gap-2 text-xs text-indigo-800" onClick={(e) => e.stopPropagation()}>
                <span>☾ {t('days.sleepIn', { place: sleepsAt.name })}</span>
                <span className="ml-auto inline-flex items-center rounded border border-indigo-200">
                  <button
                    type="button"
                    className="px-2 py-0.5 hover:bg-indigo-50 disabled:opacity-40"
                    disabled={sleepsAt.nights <= 1}
                    onClick={() => onNights(sleepsAt.id, sleepsAt.nights - 1)}
                    aria-label={t('days.fewerNights')}
                  >
                    −
                  </button>
                  <span className="px-1">{t('trips.nightsCount', { count: sleepsAt.nights })}</span>
                  <button
                    type="button"
                    className="px-2 py-0.5 hover:bg-indigo-50"
                    onClick={() => onNights(sleepsAt.id, sleepsAt.nights + 1)}
                    aria-label={t('days.moreNights')}
                  >
                    +
                  </button>
                </span>
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
