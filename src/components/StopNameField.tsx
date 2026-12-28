import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNameSuggestions } from '../lib/stopNames'
import type { Place } from '../lib/types'

type Props = {
  stop: { id: string; name: string; lng: number; lat: number }
  /** The trip's saved places: one next to the stop is the first suggestion. */
  places?: Pick<Place, 'name' | 'lng' | 'lat'>[]
  onRename: (name: string) => void
  autoFocus?: boolean
}

const SOURCE_ICON = { place: '⭐', venue: '📍', address: '🏠', area: '🏙️' } as const

/** A stop's name, editable, with names from the places around it to pick from. */
export function StopNameField({ stop, places = [], onRename, autoFocus }: Props) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState(stop.name)
  const { suggestions, loading } = useNameSuggestions(stop, i18n.resolvedLanguage ?? 'en', places, true)
  const save = (value: string) => {
    const name = value.trim()
    if (name && name !== stop.name) onRename(name)
    else setDraft(stop.name)
  }
  const options = suggestions.filter((s) => s.name !== stop.name)

  return (
    <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
      <label className="block">
        <span className="text-xs text-slate-500">{t('editor.stopName')}</span>
        <input
          value={draft}
          autoFocus={autoFocus}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setDraft(stop.name)
          }}
          className="mt-0.5 w-full rounded border border-slate-300 bg-surface px-2 py-1 text-sm"
        />
      </label>
      {(loading || options.length > 0) && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-slate-500">{t('editor.nameSuggestions')}</span>
          {loading && <span className="text-xs text-slate-400">{t('common.loading')}</span>}
          {options.map((s) => (
            <button
              key={s.name}
              type="button"
              title={s.label ?? t(`editor.nameSource.${s.source}`)}
              // Keep the input from saving its own value first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setDraft(s.name)
                onRename(s.name)
              }}
              className="max-w-full truncate rounded-full border border-slate-300 bg-surface px-2 py-0.5 text-xs hover:border-sky-500 hover:text-sky-800"
            >
              {SOURCE_ICON[s.source]} {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
