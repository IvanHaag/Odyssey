import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GeocodeNotConfigured, searchPlaces, type GeocodeResult } from '../lib/geocode'

export function PlaceSearch({ onPick }: { onPick: (place: GeocodeResult) => void }) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'unconfigured'>('idle')

  const visible = query.trim().length >= 3 ? results : []

  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setStatus('loading')
      try {
        const found = await searchPlaces(q, i18n.resolvedLanguage ?? 'en')
        if (!cancelled) {
          setResults(found)
          setStatus('idle')
        }
      } catch (err) {
        if (!cancelled) setStatus(err instanceof GeocodeNotConfigured ? 'unconfigured' : 'error')
      }
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, i18n.resolvedLanguage])

  return (
    <div className="relative">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('editor.searchPlaceholder')}
        className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
      />
      {status === 'unconfigured' && <p className="mt-1 text-xs text-amber-700">{t('editor.geocodeUnconfigured')}</p>}
      {status === 'error' && <p className="mt-1 text-xs text-red-600">{t('editor.geocodeError')}</p>}
      {status === 'loading' && <p className="mt-1 text-xs text-slate-500">{t('common.loading')}</p>}
      {visible.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-y-auto rounded border bg-white shadow-lg">
          {visible.map((r, i) => (
            <li key={`${r.lng},${r.lat},${i}`}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm hover:bg-sky-50"
                onClick={() => {
                  onPick(r)
                  setQuery('')
                  setResults([])
                }}
              >
                <span className="font-medium">{r.name}</span>
                {r.label !== r.name && <span className="block text-xs text-slate-500">{r.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
