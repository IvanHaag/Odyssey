import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Layer, Marker, Source } from 'react-map-gl/maplibre'
import { startDraft, type LegDraft, type LegEdit } from '../lib/legEdit'
import { modesFor, onRoads, TRANSPORT_EMOJI, TRANSPORTS } from '../lib/transport'
import type { RouteMode, Transport } from '../lib/types'

/** Round button with the transport's emoji (also used, smaller, in lists). */
export function TransportIcon({ transport, className = 'h-6 w-6 text-sm' }: { transport: Transport; className?: string }) {
  const { t } = useTranslation()
  return (
    <span title={t(`leg.transport.${transport}`)} className={`inline-flex shrink-0 items-center justify-center rounded-full bg-surface ring-1 ring-slate-300 ${className}`}>
      <span aria-hidden>{TRANSPORT_EMOJI[transport]}</span>
    </span>
  )
}

export function LegRoutePanel({
  edit,
  saving,
  onChange,
  onSave,
  onTransport,
  onClose,
}: {
  edit: LegEdit
  saving: boolean
  onChange: (draft: LegDraft | null) => void
  onSave: (mode: RouteMode) => void
  onTransport: (transport: Transport) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { leg, draft } = edit
  const active = draft?.mode ?? leg.route_mode
  const transport = leg.transport
  const modes = modesFor(transport)
  const about =
    leg.route_mode === 'fastest' && transport !== 'car' && transport !== 'motorcycle'
      ? t(`leg.aboutTransport.${transport}`)
      : t(`leg.about.${leg.route_mode}`)

  return (
    <div className="pointer-events-auto w-[min(26rem,calc(100vw-1.5rem))] space-y-2 rounded-lg bg-surface p-3 text-sm shadow-lg ring-1 ring-slate-200">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{t('leg.title', { from: edit.from.label, to: edit.to.label })}</h3>
        <button type="button" onClick={onClose} aria-label={t('leg.close')} className="text-lg leading-none text-slate-400 hover:text-slate-700">
          ×
        </button>
      </div>
      <div className="flex justify-between gap-1" role="radiogroup" aria-label={t('leg.transportLabel')}>
        {TRANSPORTS.map((tr) => (
          <button
            key={tr}
            type="button"
            role="radio"
            aria-checked={tr === transport}
            aria-label={t(`leg.transport.${tr}`)}
            title={t(`leg.transport.${tr}`)}
            disabled={saving}
            onClick={() => tr !== transport && onTransport(tr)}
            className={`flex h-10 w-10 items-center justify-center rounded-full text-xl transition disabled:opacity-50 ${
              tr === transport ? 'bg-sky-100 ring-2 ring-sky-700' : 'bg-surface ring-1 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            <span aria-hidden>{TRANSPORT_EMOJI[tr]}</span>
          </button>
        ))}
      </div>
      <div className={`grid gap-1 ${modes.length === 4 ? 'grid-cols-4' : modes.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {modes.map((mode) => (
          <button
            key={mode}
            type="button"
            disabled={saving}
            onClick={() => {
              if (mode === 'custom' || mode === 'drawn') onChange(startDraft(leg, mode))
              else onSave(mode)
            }}
            className={`rounded px-2 py-1.5 text-xs ring-1 disabled:opacity-50 ${
              active === mode ? 'bg-sky-700 text-white ring-sky-700' : 'bg-surface text-slate-700 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {mode === 'fastest' && !onRoads(transport) ? t('leg.mode.auto') : t(`leg.mode.${mode}`)}
          </button>
        ))}
      </div>
      {draft ? (
        <>
          <p className="text-xs text-slate-600">
            {t(draft.mode === 'custom' ? 'leg.viaHint' : 'leg.drawHint', { from: edit.from.label, to: edit.to.label })}
          </p>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-slate-500">{t('leg.points', { count: draft.points.length })}</span>
            <button type="button" className="text-slate-600 hover:underline disabled:opacity-40" disabled={!draft.points.length} onClick={() => onChange({ ...draft, points: draft.points.slice(0, -1) })}>
              {t('leg.undo')}
            </button>
            <button type="button" className="text-slate-600 hover:underline disabled:opacity-40" disabled={!draft.points.length} onClick={() => onChange({ ...draft, points: [] })}>
              {t('leg.clear')}
            </button>
            <span className="ml-auto flex gap-2">
              <button type="button" className="text-slate-600 hover:underline" onClick={() => onChange(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => onSave(draft.mode)}
                className="rounded bg-sky-700 px-3 py-1 text-white disabled:opacity-50"
              >
                {t('leg.save')}
              </button>
            </span>
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-500">{about}</p>
      )}
    </div>
  )
}

/** Map overlay: the leg being edited, highlighted, and the draft with draggable points. */
export function LegDraftLayer({ edit, onChange }: { edit: LegEdit; onChange: (draft: LegDraft) => void }) {
  const { leg, draft, from, to } = edit
  // A drag ends with a click on the marker: don't treat it as "remove this point".
  const dragged = useRef(false)
  const highlight = leg.path?.coordinates ?? [[from.lng, from.lat], [to.lng, to.lat]]
  const draftLine = draft ? [[from.lng, from.lat], ...draft.points, [to.lng, to.lat]] : null

  return (
    <>
      <Source id="leg-highlight" type="geojson" data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: highlight } }}>
        <Layer id="leg-highlight" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': '#f59e0b', 'line-width': 10, 'line-opacity': draft ? 0.25 : 0.5 }} />
      </Source>
      {draftLine && draft && (
        <>
          <Source id="leg-draft" type="geojson" data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: draftLine } }}>
            <Layer
              id="leg-draft"
              type="line"
              paint={{ 'line-color': '#ea580c', 'line-width': 3, ...(draft.mode === 'custom' ? { 'line-dasharray': [2, 1.5] } : {}) }}
            />
          </Source>
          {draft.points.map(([lng, lat], i) => (
            <Marker
              key={`${i}-${draft.points.length}`}
              longitude={lng}
              latitude={lat}
              draggable
              onDragStart={() => (dragged.current = true)}
              onDragEnd={(e) => {
                // The click that ends a drag comes right after; clear the flag once it has been seen.
                setTimeout(() => (dragged.current = false), 0)
                onChange({ ...draft, points: draft.points.map((p, j) => (j === i ? [e.lngLat.lng, e.lngLat.lat] : p)) })
              }}
              onClick={(e) => {
                e.originalEvent.stopPropagation()
                if (dragged.current) return
                onChange({ ...draft, points: draft.points.filter((_, j) => j !== i) })
              }}
            >
              <div className="h-3.5 w-3.5 cursor-move rounded-full border-2 border-orange-600 bg-surface shadow" />
            </Marker>
          ))}
        </>
      )}
    </>
  )
}
