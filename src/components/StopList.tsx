import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDuration, formatKm } from '../lib/format'
import { haversineKm } from '../lib/geo'
import type { Leg, Stop } from '../lib/types'

type Props = {
  stops: Stop[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  onReorder: (ids: string[]) => void
  onUpdate: (patch: Partial<Stop> & { id: string }) => void
  onDelete: (id: string) => void
  legs?: Leg[]
  /** Routing is running or set up; when false, legs show straight-line distance only. */
  routing?: boolean
  onRetryLeg?: (legId: string) => void
}

export function StopList({ stops, selectedId, onSelect, onReorder, onUpdate, onDelete, legs = [], routing = false, onRetryLeg }: Props) {
  const legByPair = new Map(legs.map((l) => [`${l.from_stop_id}>${l.to_stop_id}`, l]))
  const { t } = useTranslation()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = stops.findIndex((s) => s.id === active.id)
    const to = stops.findIndex((s) => s.id === over.id)
    onReorder(arrayMove(stops, from, to).map((s) => s.id))
  }

  if (stops.length === 0) return <p className="text-sm text-slate-500">{t('editor.noStops')}</p>

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={stops.map((s) => s.id)} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1">
          {stops.map((stop, i) => (
            <StopRow
              key={stop.id}
              stop={stop}
              index={i}
              count={stops.length}
              incoming={
                i === 0
                  ? null
                  : {
                      leg: legByPair.get(`${stops[i - 1].id}>${stop.id}`),
                      straightKm: haversineKm(stops[i - 1], stop),
                    }
              }
              routing={routing}
              onRetryLeg={onRetryLeg}
              selected={stop.id === selectedId}
              onSelect={() => onSelect(stop.id === selectedId ? null : stop.id)}
              onUpdate={onUpdate}
              onDelete={() => onDelete(stop.id)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

type RowProps = {
  stop: Stop
  index: number
  count: number
  incoming: { leg: Leg | undefined; straightKm: number } | null
  routing: boolean
  onRetryLeg?: (legId: string) => void
  selected: boolean
  onSelect: () => void
  onUpdate: Props['onUpdate']
  onDelete: () => void
}

function StopRow({ stop, index, count, incoming, routing, onRetryLeg, selected, onSelect, onUpdate, onDelete }: RowProps) {
  const { t, i18n } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stop.id })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const overnight = stop.nights > 0
  const role = index === 0 ? t('editor.start') : index === count - 1 && count > 1 ? t('editor.end') : null

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded border bg-white ${selected ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'} ${isDragging ? 'z-10 opacity-80 shadow-lg' : ''}`}
    >
      {incoming && (
        <div className="border-b border-dashed px-3 py-0.5 text-[11px] text-slate-500">
          {incoming.leg?.distance_m != null ? (
            <>↓ {formatKm(incoming.leg.distance_m, i18n.resolvedLanguage)} · {formatDuration(incoming.leg.duration_s ?? 0)}</>
          ) : incoming.leg?.error ? (
            <span className="text-amber-700">
              ↓ {t('editor.noRoute', { km: Math.round(incoming.straightKm) })}{' '}
              {onRetryLeg && (
                <button type="button" className="underline" onClick={() => onRetryLeg(incoming.leg!.id)}>
                  {t('editor.retry')}
                </button>
              )}
            </span>
          ) : routing ? (
            <span className="text-slate-400">↓ {t('editor.routing')}</span>
          ) : (
            <span className="text-slate-400">↓ {t('editor.straightKm', { km: Math.round(incoming.straightKm) })}</span>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 px-2 py-2">
        <button
          type="button"
          className="cursor-grab touch-none px-1 text-slate-400 hover:text-slate-700"
          aria-label={t('editor.dragHandle')}
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${overnight ? 'bg-indigo-700' : 'bg-sky-600'}`}
        >
          {overnight ? '☾' : index + 1}
        </span>
        <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{stop.name}</span>
          <span className="block truncate text-xs text-slate-500">
            {[role, overnight ? t('editor.nightsCount', { count: stop.nights }) : null].filter(Boolean).join(' · ') ||
              stop.place_label}
          </span>
        </button>
      </div>

      {selected && (
        <div className="space-y-2 border-t bg-slate-50 px-3 py-3 text-sm">
          <label className="block">
            <span className="text-xs text-slate-500">{t('editor.stopName')}</span>
            <input
              defaultValue={stop.name}
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (name && name !== stop.name) onUpdate({ id: stop.id, name })
              }}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            />
          </label>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={overnight}
                onChange={(e) =>
                  onUpdate({ id: stop.id, nights: e.target.checked ? 1 : 0, kind: e.target.checked ? 'overnight' : 'pass' })
                }
              />
              {t('editor.overnight')}
            </label>
            {overnight && (
              <label className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={stop.nights}
                  onChange={(e) => {
                    const nights = Math.max(1, Math.min(60, Number(e.target.value) || 1))
                    onUpdate({ id: stop.id, nights })
                  }}
                  className="w-16 rounded border border-slate-300 px-2 py-1"
                />
                {t('editor.nights')}
              </label>
            )}
          </div>
          <label className="block">
            <span className="text-xs text-slate-500">{t('editor.notes')}</span>
            <textarea
              defaultValue={stop.notes ?? ''}
              rows={2}
              onBlur={(e) => {
                const notes = e.target.value.trim() || null
                if (notes !== stop.notes) onUpdate({ id: stop.id, notes })
              }}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            />
          </label>
          {stop.place_label && <p className="text-xs text-slate-500">{stop.place_label}</p>}
          <div className="text-right">
            {confirmDelete ? (
              <span className="space-x-2">
                <button type="button" className="text-red-700 hover:underline" onClick={onDelete}>
                  {t('common.confirmDelete')}
                </button>
                <button type="button" className="text-slate-600 hover:underline" onClick={() => setConfirmDelete(false)}>
                  {t('common.cancel')}
                </button>
              </span>
            ) : (
              <button type="button" className="text-red-600 hover:underline" onClick={() => setConfirmDelete(true)}>
                {t('editor.removeStop')}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
