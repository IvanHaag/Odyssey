import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegPair } from '../lib/itinerary'
import { dateOfDay, dayOfDate, PLACE_CATEGORIES, PLACE_ICONS, placeCategory, type Attachment } from '../lib/places'
import type { Leg, Place, Stop } from '../lib/types'

type S = Pick<Stop, 'id' | 'name' | 'lng' | 'lat'>

export type PlaceRow = Place & { at: Attachment | null; auto: boolean; day: number | null }

type Props = {
  places: PlaceRow[]
  /** Stops in itinerary order (main route with its day trips). */
  stops: S[]
  pairs: LegPair<S>[]
  legs: Leg[]
  labels: Map<string, string>
  startDate: string | null
  dayCount: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  onUpdate: (patch: Partial<Place> & { id: string }) => void
  onDelete: (id: string) => void
}

const pairValue = (fromId: string, toId: string) => `road:${fromId}>${toId}`

export function PlaceList({ places, stops, pairs, legs, labels, startDate, dayCount, selectedId, onSelect, onUpdate, onDelete }: Props) {
  const { t } = useTranslation()
  if (places.length === 0) return <p className="text-sm text-slate-500">{t('places.empty')}</p>

  const stopName = new Map(stops.map((s) => [s.id, s.name]))
  const describe = (at: Attachment | null) => {
    if (!at) return ''
    if (at.kind === 'stop') return t('places.atStop', { label: labels.get(at.stopId) ?? '', name: stopName.get(at.stopId) ?? '' })
    return t('places.onRoad', { from: labels.get(at.fromId) ?? '', to: labels.get(at.toId) ?? '' })
  }

  return (
    <ul className="space-y-1.5">
      {places.map((p) => (
        <PlaceItem
          key={p.id}
          place={p}
          selected={p.id === selectedId}
          where={describe(p.at)}
          stops={stops}
          pairs={pairs}
          legs={legs}
          labels={labels}
          startDate={startDate}
          dayCount={dayCount}
          onSelect={onSelect}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />
      ))}
    </ul>
  )
}

function PlaceItem({
  place,
  selected,
  where,
  stops,
  pairs,
  legs,
  labels,
  startDate,
  dayCount,
  onSelect,
  onUpdate,
  onDelete,
}: Omit<Props, 'places' | 'selectedId'> & { place: PlaceRow; selected: boolean; where: string }) {
  const { t } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const category = placeCategory(place.category)

  const attachValue = place.auto ? 'auto' : place.at?.kind === 'stop' ? `stop:${place.at.stopId}` : place.at ? pairValue(place.at.fromId, place.at.toId) : 'auto'
  function attach(value: string) {
    if (value === 'auto') return onUpdate({ id: place.id, stop_id: null, leg_id: null })
    if (value.startsWith('stop:')) return onUpdate({ id: place.id, stop_id: value.slice(5), leg_id: null })
    const [fromId, toId] = value.slice(5).split('>')
    const leg = legs.find((l) => l.from_stop_id === fromId && l.to_stop_id === toId)
    // A road without a stored leg yet (still routing): leave it automatic.
    onUpdate({ id: place.id, stop_id: null, leg_id: leg?.id ?? null })
  }

  const pickedDay = dayOfDate(startDate, place.visited_at)

  return (
    <li id={`place-${place.id}`} className={`card !rounded-[10px] ${selected ? 'card-selected' : 'hover:border-slate-300'}`}>
      <button type="button" onClick={() => onSelect(selected ? null : place.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm">
        <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[50%_50%_50%_8px] bg-teal-100 text-base leading-none" aria-hidden>
          {PLACE_ICONS[category]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{place.name}</span>
          <span className="block truncate text-xs text-slate-500">
            {[place.day != null ? t('days.day', { n: place.day }) : null, where].filter(Boolean).join(' · ')}
          </span>
        </span>
      </button>

      {selected && (
        <div className="space-y-2 border-t bg-slate-50 px-3 py-3 text-sm">
          <label className="block">
            <span className="text-xs text-slate-500">{t('editor.stopName')}</span>
            <input
              key={`name-${place.name}`}
              defaultValue={place.name}
              maxLength={200}
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (name && name !== place.name) onUpdate({ id: place.id, name })
              }}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            />
          </label>

          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('places.category')}>
            {PLACE_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === category}
                onClick={() => onUpdate({ id: place.id, category: c })}
                className={`rounded-full border px-2 py-0.5 text-xs ${c === category ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 bg-surface hover:border-slate-400'}`}
              >
                {PLACE_ICONS[c]} {t(`places.cat.${c}`)}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2">
            <span className="w-16 shrink-0 text-xs text-slate-500">{t('places.attachedTo')}</span>
            <select value={attachValue} onChange={(e) => attach(e.target.value)} className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-2 py-1">
              <option value="auto">{place.auto && where ? t('places.autoIs', { where }) : t('places.auto')}</option>
              <optgroup label={t('places.stops')}>
                {stops.map((s) => (
                  <option key={s.id} value={`stop:${s.id}`}>
                    {labels.get(s.id)}. {s.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('places.roads')}>
                {pairs.map((p) => (
                  <option key={pairValue(p.from.id, p.to.id)} value={pairValue(p.from.id, p.to.id)}>
                    {labels.get(p.from.id)} → {labels.get(p.to.id)} ({p.from.name} → {p.to.name})
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          {startDate && dayCount > 0 && (
            <label className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-xs text-slate-500">{t('places.day')}</span>
              <select
                value={pickedDay != null && pickedDay >= 1 && pickedDay <= dayCount ? pickedDay : ''}
                onChange={(e) => onUpdate({ id: place.id, visited_at: e.target.value ? dateOfDay(startDate, Number(e.target.value)) : null })}
                className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-2 py-1"
              >
                <option value="">{t('places.dayAuto')}</option>
                {Array.from({ length: dayCount }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {t('days.day', { n: i + 1 })}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="block">
            <span className="text-xs text-slate-500">{t('editor.notes')}</span>
            <textarea
              key={`notes-${place.notes ?? ''}`}
              defaultValue={place.notes ?? ''}
              rows={2}
              onBlur={(e) => {
                const notes = e.target.value.trim() || null
                if (notes !== place.notes) onUpdate({ id: place.id, notes })
              }}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            />
          </label>
          <p className="text-xs text-slate-500">{t('places.dragHint')}</p>
          <div className="text-right">
            {confirmDelete ? (
              <span className="space-x-2">
                <button type="button" className="text-red-700 hover:underline" onClick={() => onDelete(place.id)}>
                  {t('common.confirmDelete')}
                </button>
                <button type="button" className="text-slate-600 hover:underline" onClick={() => setConfirmDelete(false)}>
                  {t('common.cancel')}
                </button>
              </span>
            ) : (
              <button type="button" className="text-red-600 hover:underline" onClick={() => setConfirmDelete(true)}>
                {t('places.remove')}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
