import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDuration, formatKm } from '../lib/format'
import { haversineKm } from '../lib/geo'
import { buildItinerary, pairKey } from '../lib/itinerary'
import { TransportIcon } from './LegRouteEditor'
import type { DayTrip, Leg, Stop } from '../lib/types'

type Props = {
  stops: Stop[]
  dayTrips: DayTrip[]
  legs?: Leg[]
  /** Routing is running; legs without a route show "calculating…". */
  routing?: boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  onReorder: (ids: string[], dayTripId: string | null) => void
  onMove: (stopId: string, dayTripId: string | null, index: number) => void
  onCreateDayTrip: (baseStopId: string, stopId: string) => void
  onUpdate: (patch: Partial<Stop> & { id: string }) => void
  onDelete: (id: string) => void
  onRetryLeg?: (legId: string) => void
  /** Open the route options of a leg. */
  onEditLeg?: (leg: Leg) => void
  editingLegId?: string | null
}

const NEW_DAY_TRIP = 'new-day-trip:'
const INTO_DAY_TRIP = 'into-day-trip:'

export function StopList(props: Props) {
  const { stops, dayTrips, legs = [], routing = false, selectedId, onSelect, onReorder, onMove, onCreateDayTrip } = props
  const { t } = useTranslation()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [moveError, setMoveError] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const { main, groups, labels } = buildItinerary(stops, dayTrips)
  const legByPair = new Map(legs.map((l) => [pairKey(l.from_stop_id, l.to_stop_id), l]))
  const stopById = new Map(stops.map((s) => [s.id, s]))
  const isBase = (id: string) => (groups.get(id)?.length ?? 0) > 0
  const active = activeId ? stopById.get(activeId) : undefined
  // A base with day trips must stay on the main route; no nesting targets while dragging it.
  const canNest = active ? !isBase(active.id) : false

  // Flat order of every visible stop, for the sortable context.
  const order: string[] = []
  for (const s of main) {
    order.push(s.id)
    if (!collapsed.has(s.id)) for (const g of groups.get(s.id) ?? []) order.push(...g.stops.map((c) => c.id))
  }

  // Drop zones win when the pointer is inside one; otherwise sort among stops.
  const collision: CollisionDetection = (args) => {
    const zones = pointerWithin({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => String(c.id).includes('-day-trip:')),
    })
    if (zones.length > 0) return zones
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => !String(c.id).includes('-day-trip:')),
    })
  }

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id))
    setMoveError(null)
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null)
    if (!over) return
    const stop = stopById.get(String(active.id))
    if (!stop) return
    const overId = String(over.id)

    if (overId.startsWith(NEW_DAY_TRIP)) {
      const baseId = overId.slice(NEW_DAY_TRIP.length)
      if (baseId !== stop.id) onCreateDayTrip(baseId, stop.id)
      return
    }
    if (overId.startsWith(INTO_DAY_TRIP)) {
      const dayTripId = overId.slice(INTO_DAY_TRIP.length)
      const size = stops.filter((s) => s.day_trip_id === dayTripId && s.id !== stop.id).length
      onMove(stop.id, dayTripId, size)
      return
    }

    const target = stopById.get(overId)
    if (!target || target.id === stop.id) return
    const targetList = target.day_trip_id
    if (targetList && isBase(stop.id)) {
      setMoveError(t('editor.baseCannotNest'))
      return
    }
    const list = (targetList ? stops.filter((s) => s.day_trip_id === targetList) : main).sort((a, b) => a.position - b.position)
    const to = list.findIndex((s) => s.id === target.id)
    if (stop.day_trip_id === targetList) {
      const from = list.findIndex((s) => s.id === stop.id)
      onReorder(arrayMove(list, from, to).map((s) => s.id), targetList)
    } else {
      onMove(stop.id, targetList, to)
    }
  }

  if (stops.length === 0) return <p className="text-sm text-slate-500">{t('editor.noStops')}</p>

  const legInfo = (fromId: string, toId: string, prefix: string) => {
    const from = stopById.get(fromId)!
    const to = stopById.get(toId)!
    return (
      <LegInfo
        prefix={prefix}
        leg={legByPair.get(pairKey(fromId, toId))}
        straightKm={haversineKm(from, to)}
        routing={routing}
        onRetry={props.onRetryLeg}
        onEdit={props.onEditLeg}
        editing={Boolean(props.editingLegId) && legByPair.get(pairKey(fromId, toId))?.id === props.editingLegId}
      />
    )
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      {moveError && <p className="mb-2 text-sm text-red-600">{moveError}</p>}
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1">
          {main.map((stop, i) => {
            const dayTripGroups = groups.get(stop.id) ?? []
            const isCollapsed = collapsed.has(stop.id)
            return (
              <li key={stop.id} className="space-y-1">
                {i > 0 && legInfo(main[i - 1].id, stop.id, '↓')}
                <StopRow
                  {...props}
                  stop={stop}
                  label={labels.get(stop.id) ?? ''}
                  role={i === 0 ? t('editor.start') : i === main.length - 1 && main.length > 1 ? t('editor.end') : null}
                  main={main}
                  selected={stop.id === selectedId}
                  onSelect={() => onSelect(stop.id === selectedId ? null : stop.id)}
                  groupToggle={
                    dayTripGroups.length > 0 ? (
                      <button
                        type="button"
                        className="px-1 text-slate-500 hover:text-slate-800"
                        aria-label={isCollapsed ? t('editor.expand') : t('editor.collapse')}
                        onClick={() =>
                          setCollapsed((prev) => {
                            const next = new Set(prev)
                            if (next.has(stop.id)) next.delete(stop.id)
                            else next.add(stop.id)
                            return next
                          })
                        }
                      >
                        {isCollapsed ? '▸' : '▾'}
                      </button>
                    ) : null
                  }
                  dayTripSummary={
                    dayTripGroups.length > 0 ? t('editor.dayTripsCount', { count: dayTripGroups.length }) : null
                  }
                />

                {canNest && active?.id !== stop.id && (
                  <DropZone id={`${NEW_DAY_TRIP}${stop.id}`} indent>
                    {t('editor.dropNewDayTrip', { label: labels.get(stop.id) })}
                  </DropZone>
                )}

                {!isCollapsed &&
                  dayTripGroups.map((g, gi) => (
                    <div key={g.dayTrip.id} className="ml-5 space-y-1 border-l-2 border-teal-300 pl-2">
                      <DayTripHeader dayTrip={g.dayTrip} index={gi} />
                      {g.stops.map((child, ci) => (
                        <Fragment key={child.id}>
                          {legInfo(ci === 0 ? stop.id : g.stops[ci - 1].id, child.id, '↓')}
                          <StopRow
                            {...props}
                            stop={child}
                            label={labels.get(child.id) ?? ''}
                            role={null}
                            main={main}
                            selected={child.id === selectedId}
                            onSelect={() => onSelect(child.id === selectedId ? null : child.id)}
                          />
                        </Fragment>
                      ))}
                      {g.stops.length > 0 &&
                        legInfo(g.stops[g.stops.length - 1].id, stop.id, t('editor.backToBase', { label: labels.get(stop.id) }))}
                      {canNest && (
                        <DropZone id={`${INTO_DAY_TRIP}${g.dayTrip.id}`}>{t('editor.dropIntoDayTrip')}</DropZone>
                      )}
                    </div>
                  ))}
              </li>
            )
          })}
        </ol>
      </SortableContext>
      <DragOverlay>
        {active ? (
          <div className="rounded border border-sky-400 bg-surface px-3 py-2 text-sm font-medium shadow-lg">
            {labels.get(active.id)} · {active.name}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}

function DropZone({ id, indent, children }: { id: string; indent?: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div
      ref={setNodeRef}
      className={`${indent ? 'ml-5' : ''} rounded border-2 border-dashed px-3 py-2 text-xs ${
        isOver ? 'border-teal-500 bg-teal-50 text-teal-800' : 'border-slate-300 text-slate-500'
      }`}
    >
      {children}
    </div>
  )
}

function DayTripHeader({ dayTrip, index }: { dayTrip: DayTrip; index: number }) {
  const { t } = useTranslation()
  return (
    <div className="px-1 pt-1 text-xs font-semibold uppercase tracking-wide text-teal-700">
      {dayTrip.title || t('editor.dayTripN', { n: index + 1 })}
    </div>
  )
}

function LegInfo({
  prefix,
  leg,
  straightKm,
  routing,
  onRetry,
  onEdit,
  editing,
}: {
  prefix: string
  leg: Leg | undefined
  straightKm: number
  routing: boolean
  onRetry?: (legId: string) => void
  onEdit?: (leg: Leg) => void
  editing?: boolean
}) {
  const { t, i18n } = useTranslation()
  const badge =
    leg && leg.route_mode !== 'fastest'
      ? t(`leg.badge.${leg.route_mode}`, { count: leg.via?.length ?? 0 })
      : null
  return (
    <div className={`group/leg flex items-baseline gap-2 rounded px-3 text-[11px] text-slate-500 ${editing ? 'bg-amber-100' : ''}`}>
      <span className="min-w-0">
      {leg && leg.transport !== 'car' && <TransportIcon transport={leg.transport} className="mr-1 h-4 w-4 align-[-3px] text-[10px]" />}
      {leg?.distance_m != null ? (
        <>
          {prefix} {formatKm(leg.distance_m, i18n.resolvedLanguage)} · {leg.provider === 'ors-approx' ? '≈' : ''}{formatDuration(leg.duration_s ?? 0)}
          {leg.provider === 'ors-approx' && (
            <span className="ml-1 cursor-help text-amber-700" title={t('editor.approxRouteHint')}>
              {t('editor.approxRoute')}
            </span>
          )}
        </>
      ) : leg?.error ? (
        <span className="text-amber-700">
          {prefix} {t('editor.noRoute', { km: Math.round(straightKm) })}{' '}
          {onRetry && (
            <button type="button" className="underline" onClick={() => onRetry(leg.id)}>
              {t('editor.retry')}
            </button>
          )}
        </span>
      ) : routing ? (
        <span className="text-slate-400">
          {prefix} {t('editor.routing')}
        </span>
      ) : (
        <span className="text-slate-400">
          {prefix} {t('editor.straightKm', { km: Math.round(straightKm) })}
        </span>
      )}
      </span>
      {badge && <span className="rounded bg-slate-200 px-1 text-[10px] text-slate-700">{badge}</span>}
      {leg && onEdit && (
        <button
          type="button"
          onClick={() => onEdit(leg)}
          className={`ml-auto shrink-0 text-sky-700 hover:underline ${editing ? '' : 'focus:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/leg:opacity-100'}`}
        >
          {t('leg.options')}
        </button>
      )}
    </div>
  )
}

type RowProps = Props & {
  stop: Stop
  label: string
  role: string | null
  main: Stop[]
  selected: boolean
  onSelect: () => void
  groupToggle?: ReactNode
  dayTripSummary?: string | null
}

function StopRow({ stop, label, role, main, selected, onSelect, onUpdate, onDelete, onMove, onCreateDayTrip, groupToggle, dayTripSummary }: RowProps) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stop.id })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const overnight = stop.nights > 0
  const inDayTrip = Boolean(stop.day_trip_id)
  const isBaseWithGroups = Boolean(dayTripSummary)
  const subtitle =
    [role, overnight ? t('editor.nightsCount', { count: stop.nights }) : null, dayTripSummary].filter(Boolean).join(' · ') ||
    stop.place_label

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded border bg-surface ${selected ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'} ${
        isDragging ? 'opacity-40' : ''
      }`}
    >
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
        <StopBadge label={label} overnight={overnight} dayTrip={inDayTrip} />
        <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{stop.name}</span>
          {subtitle && <span className="block truncate text-xs text-slate-500">{subtitle}</span>}
        </button>
        {groupToggle}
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

          {/* Fallback to dragging: nest under a base, or move back to the main route. */}
          {inDayTrip ? (
            <button
              type="button"
              className="text-teal-700 hover:underline"
              onClick={() => onMove(stop.id, null, main.length)}
            >
              {t('editor.moveToMain')}
            </button>
          ) : (
            !isBaseWithGroups && (
              <label className="flex items-center gap-2">
                <span className="text-xs text-slate-500">{t('editor.dayTripFrom')}</span>
                <select
                  value=""
                  onChange={(e) => e.target.value && onCreateDayTrip(e.target.value, stop.id)}
                  className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-2 py-1"
                >
                  <option value="">{t('editor.chooseBase')}</option>
                  {main
                    .filter((s) => s.id !== stop.id)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {main.indexOf(s) + 1}. {s.name}
                      </option>
                    ))}
                </select>
              </label>
            )
          )}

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
                {isBaseWithGroups && <span className="text-xs text-red-700">{t('editor.deleteBaseWarning')}</span>}
                <button type="button" className="text-red-700 hover:underline" onClick={() => onDelete(stop.id)}>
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
    </div>
  )
}

function StopBadge({ label, overnight, dayTrip }: { label: string; overnight: boolean; dayTrip: boolean }) {
  return (
    <span
      className={`relative flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1 text-xs font-bold text-white ${
        dayTrip ? 'bg-teal-600' : overnight ? 'bg-indigo-700' : 'bg-sky-600'
      }`}
    >
      {label}
      {overnight && <span className="absolute -right-1.5 -top-1.5 text-[10px] text-indigo-700">☾</span>}
    </span>
  )
}
