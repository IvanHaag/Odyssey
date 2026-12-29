import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDuration, formatKm } from '../lib/format'
import { GeocodeNotConfigured, searchPlaces, type GeocodeResult } from '../lib/geocode'
import { buildItinerary, pairKey } from '../lib/itinerary'
import type { DayTrip, Leg, Place, Stop } from '../lib/types'
import { StopNameField } from './StopNameField'

type Props = {
  stops: Stop[]
  dayTrips: DayTrip[]
  legs: Leg[]
  places?: Pick<Place, 'name' | 'lng' | 'lat'>[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** Add a found place at the end of the route. */
  onAdd: (place: GeocodeResult) => Promise<unknown>
  onNights: (stopId: string, nights: number) => void
  onRename: (stopId: string, name: string) => void
  /** New order of the main route. */
  onReorder: (ids: string[]) => void
  onDelete: (stopId: string) => void
  adding?: boolean
}

/**
 * The simple editor: the route as one list. Type a place and pick it to add it at the end, set nights with − / +,
 * drag ⠿ to reorder. Roads, transport and day trips are worked out automatically (and edited in the detailed view).
 */
export function QuickRoute({ stops, dayTrips, legs, places, selectedId, onSelect, onAdd, onNights, onRename, onReorder, onDelete, adding }: Props) {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const { main, groups, labels } = buildItinerary(stops, dayTrips)
  const legByPair = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = main.map((s) => s.id)

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to))
  }

  const last = main[main.length - 1]

  return (
    <div className="space-y-1.5">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol className="space-y-1">
            {main.map((stop, i) => {
              const leg = i > 0 ? legByPair.get(pairKey(main[i - 1].id, stop.id)) : undefined
              const dts = groups.get(stop.id) ?? []
              const selected = stop.id === selectedId
              const role = i === 0 ? t('editor.start') : i === main.length - 1 && main.length > 1 ? t('editor.end') : null
              return (
                <li key={stop.id} className="space-y-1">
                  {i > 0 && (
                    <p className="px-3 text-[11px] text-slate-500">
                      ↓ {leg?.distance_m != null ? `${formatKm(leg.distance_m, lang)} · ${formatDuration(leg.duration_s ?? 0)}` : t('editor.routing')}
                    </p>
                  )}
                  <SortableCard
                    id={stop.id}
                    selected={selected}
                    details={
                      selected && (
                        <div className="space-y-2 border-t px-3 py-2 text-sm">
                          {renaming === stop.id ? (
                            <StopNameField key={stop.name} stop={stop} places={places} autoFocus onRename={(name) => onRename(stop.id, name)} />
                          ) : (
                            <button type="button" onClick={() => setRenaming(stop.id)} className="text-xs text-sky-700 hover:underline">
                              ✎ {t('editor.rename')}
                            </button>
                          )}
                          <div className="text-right text-xs">
                            {confirmDelete === stop.id ? (
                              <span className="space-x-2">
                                {dts.length > 0 && <span className="text-red-700">{t('editor.deleteBaseWarning')}</span>}
                                <button type="button" className="text-red-700 hover:underline" onClick={() => onDelete(stop.id)}>
                                  {t('common.confirmDelete')}
                                </button>
                                <button type="button" className="text-slate-600 hover:underline" onClick={() => setConfirmDelete(null)}>
                                  {t('common.cancel')}
                                </button>
                              </span>
                            ) : (
                              <button type="button" className="text-red-600 hover:underline" onClick={() => setConfirmDelete(stop.id)}>
                                {t('editor.removeStop')}
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    }
                  >
                    <span className="stop-badge !h-6 !min-w-6 shrink-0 !text-[10px]">{labels.get(stop.id)}</span>
                    <button type="button" onClick={() => onSelect(selected ? null : stop.id)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate text-sm font-medium">{stop.name}</span>
                      {role && <span className="block text-[11px] text-slate-500">{role}</span>}
                    </button>
                    <Nights value={stop.nights} onChange={(n) => onNights(stop.id, n)} />
                  </SortableCard>
                  {dts.map((g) => (
                    <p key={g.dayTrip.id} className="ml-5 truncate border-l-2 border-teal-300 pl-2 text-xs text-teal-800">
                      {t('days.dayTrip')}: {g.stops.map((s) => s.name).join(' → ')}
                    </p>
                  ))}
                </li>
              )
            })}
          </ol>
        </SortableContext>
      </DndContext>
      <AddPlace
        key={main.length}
        placeholder={main.length === 0 ? t('quick.whereStart') : t('quick.whereNext')}
        near={last ? [last.lng, last.lat] : undefined}
        autoFocus={main.length === 0}
        busy={adding}
        onPick={onAdd}
      />
      {main.length > 0 && <p className="px-1.5 text-[11px] text-slate-500">{t('quick.hint')}</p>}
    </div>
  )
}

/** A route row that can be dragged by its ⠿ handle. */
function SortableCard({ id, selected, details, children }: { id: string; selected: boolean; details?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`card relative !rounded-[10px] ${selected ? 'card-selected' : ''} ${isDragging ? 'z-10 shadow-lg' : ''}`}
    >
      <div className="flex items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          className="cursor-grab touch-none px-0.5 text-slate-400 hover:text-slate-700"
          aria-label={t('editor.dragHandle')}
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
        {children}
      </div>
      {details}
    </div>
  )
}

function Nights({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-slate-200 bg-surface text-xs" title={t('quick.nightsHint')}>
      <button
        type="button"
        disabled={value <= 0}
        onClick={() => onChange(value - 1)}
        aria-label={t('days.fewerNights')}
        className="px-2 py-1 hover:bg-slate-100 disabled:opacity-30"
      >
        −
      </button>
      <span className={`min-w-[2.6rem] text-center ${value > 0 ? 'text-indigo-700' : 'text-slate-400'}`}>
        {value > 0 ? `☾ ${value}` : t('quick.passThrough')}
      </span>
      <button
        type="button"
        disabled={value >= 60}
        onClick={() => onChange(value + 1)}
        aria-label={t('days.moreNights')}
        className="px-2 py-1 hover:bg-slate-100 disabled:opacity-30"
      >
        +
      </button>
    </span>
  )
}

/** A search box: suggestions as you type, Enter or a click adds one. */
function AddPlace({
  placeholder,
  near,
  autoFocus,
  busy,
  onPick,
}: {
  placeholder: string
  near?: [number, number]
  autoFocus?: boolean
  busy?: boolean
  onPick: (p: GeocodeResult) => Promise<unknown>
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [query, setQuery] = useState('')
  const [found, setResults] = useState<GeocodeResult[]>([])
  const [rawStatus, setStatus] = useState<'idle' | 'loading' | 'none' | 'error' | 'unconfigured'>('idle')
  // Under three letters nothing is searched: whatever an earlier query found is hidden.
  const active = query.trim().length >= 3
  const results = active ? found : []
  const status = active ? rawStatus : 'idle'
  const input = useRef<HTMLInputElement>(null)
  const nearKey = near?.join(',')

  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setStatus('loading')
      try {
        const hits = await searchPlaces(q, lang, nearKey ? (nearKey.split(',').map(Number) as [number, number]) : undefined)
        if (cancelled) return
        setResults(hits.slice(0, 6))
        setStatus(hits.length ? 'idle' : 'none')
      } catch (err) {
        if (!cancelled) setStatus(err instanceof GeocodeNotConfigured ? 'unconfigured' : 'error')
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, lang, nearKey])

  async function pick(p: GeocodeResult) {
    setResults([])
    setQuery('')
    await onPick(p)
    input.current?.focus()
  }

  return (
    <div className="relative">
      <input
        ref={input}
        value={query}
        autoFocus={autoFocus}
        disabled={busy}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) {
            e.preventDefault()
            void pick(results[0])
          } else if (e.key === 'Escape') setQuery('')
        }}
        placeholder={`＋ ${placeholder}`}
        className="w-full rounded-[10px] border border-dashed border-slate-300 bg-surface px-3 py-2 text-sm placeholder:text-slate-500 focus:border-solid focus:border-sky-600 focus:outline-none disabled:opacity-60"
      />
      {status !== 'idle' && results.length === 0 && <p className="px-1.5 pt-1 text-xs text-slate-500">{t(`search.status.${status}`)}</p>}
      {results.length > 0 && (
        <ul className="map-panel absolute inset-x-0 top-full z-20 mt-1 overflow-hidden p-1">
          {results.map((r, i) => (
            <li key={`${r.lng},${r.lat},${i}`}>
              <button type="button" onClick={() => void pick(r)} className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-sky-50">
                <span className="block truncate text-sm font-medium">{r.name}</span>
                {r.label && r.label !== r.name && <span className="block truncate text-xs text-slate-500">{r.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
