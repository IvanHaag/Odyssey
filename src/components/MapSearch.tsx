import type { Map as MlMap } from 'maplibre-gl'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GeocodeNotConfigured, searchPlaces } from '../lib/geocode'
import { lineKm, simplifyLine } from '../lib/geo'
import {
  AreaTooLarge,
  CATEGORY_KINDS,
  POI_CATEGORIES,
  PoiServiceBusy,
  searchPois,
  TILE_POI_MIN_ZOOM,
  type PoiCategory,
} from '../lib/pois'

/** A search result shown as a pin on the map. */
export type SearchHit = {
  id: string
  name: string
  label: string
  kind?: string
  lng: number
  lat: number
  /** Found by typing a name (rather than a category chip). */
  byName?: boolean
}

type Status = 'idle' | 'loading' | 'error' | 'unconfigured' | 'zoomIn' | 'busy' | 'none'

const MAX_LINE_POINTS = 150
/** Longest stretch of route searched in one go (public Overpass servers time out on more). */
const MAX_ROUTE_KM = 400
const MAX_LINES = 12

/**
 * Pieces of the trip's routes that are inside the view, simplified for an Overpass "around" query.
 * Returned in itinerary order so results can be listed in the order you'd drive past them.
 */
function routeInView(map: MlMap, routes: number[][][]): number[][][] {
  const b = map.getBounds()
  const inside = ([lng, lat]: number[]) => b.contains([lng, lat])
  const runs: number[][][] = []
  for (const path of routes) {
    let run: number[][] = []
    for (const c of path) {
      if (inside(c)) run.push(c)
      else if (run.length) {
        runs.push(run)
        run = []
      }
    }
    if (run.length) runs.push(run)
  }
  // Out-and-back day trips and roads driven twice: skip a piece whose road is already covered (~5 km grid).
  const cell = ([lng, lat]: number[]) => `${Math.round(lng * 20)},${Math.round(lat * 20)}`
  const covered = new Set<string>()
  let kept = runs.filter((r) => {
    if (r.length < 2) return false
    const cells = new Set(r.map(cell))
    const fresh = [...cells].filter((c) => !covered.has(c)).length
    cells.forEach((c) => covered.add(c))
    return fresh / cells.size > 0.2
  })
  if (kept.length > MAX_LINES) {
    const longest = new Set([...kept].sort((a, z) => z.length - a.length).slice(0, MAX_LINES))
    kept = kept.filter((r) => longest.has(r))
  }
  // Tolerance grows until the query is small enough (0.002° ≈ 200 m).
  let tolerance = 0.002
  for (;;) {
    const lines = kept.map((r) => simplifyLine(r, tolerance))
    if (lines.reduce((n, l) => n + l.length, 0) <= MAX_LINE_POINTS) return lines
    tolerance *= 2
  }
}

/** POIs already in the loaded map tiles, inside the view. Instant and free; the tiles have them from zoom 14. */
function tilePois(map: MlMap, cat: PoiCategory): SearchHit[] {
  const layer = map.getStyle().layers.find((l) => 'source-layer' in l && l['source-layer'] === 'poi')
  if (!layer || !('source' in layer) || typeof layer.source !== 'string') return []
  const kinds = new Set(CATEGORY_KINDS[cat])
  const b = map.getBounds()
  const seen = new Set<string>()
  const hits: SearchHit[] = []
  for (const f of map.querySourceFeatures(layer.source, { sourceLayer: 'poi' })) {
    const p = f.properties ?? {}
    const kind = String(p.subclass ?? p.class ?? '')
    if (!kinds.has(kind) || f.geometry.type !== 'Point') continue
    const [lng, lat] = f.geometry.coordinates
    if (!b.contains([lng, lat])) continue
    const name = String(p['name:latin'] ?? p.name ?? '')
    const key = `${name}|${lng.toFixed(4)},${lat.toFixed(4)}`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({ id: `tile-${key}`, name, label: '', kind, lng, lat })
  }
  return hits
}

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Map-data layers whose names are worth matching (the geocoder misses many small places the map shows). */
const NAMED_LAYERS = new Set(['poi', 'mountain_peak', 'park', 'aerodrome_label'])

/**
 * Places in the loaded map tiles whose name contains the query (accents and case ignored), nearest first.
 * Covers what the user can see on the map even when the geocoder doesn't know it.
 */
function tileNameMatches(map: MlMap, query: string): SearchHit[] {
  const needle = fold(query)
  const c = map.getCenter()
  const pairs = new Set<string>()
  for (const l of map.getStyle().layers) {
    if ('source-layer' in l && typeof l['source-layer'] === 'string' && NAMED_LAYERS.has(l['source-layer']) && 'source' in l && typeof l.source === 'string') {
      pairs.add(`${l.source}|${l['source-layer']}`)
    }
  }
  const seen = new Set<string>()
  const hits: SearchHit[] = []
  for (const pair of pairs) {
    const [source, sourceLayer] = pair.split('|')
    for (const f of map.querySourceFeatures(source, { sourceLayer })) {
      const p = f.properties ?? {}
      const name = String(p['name:latin'] ?? p.name ?? '')
      if (!name || !fold(name).includes(needle)) continue
      let lng: number
      let lat: number
      if (f.geometry.type === 'Point') [lng, lat] = f.geometry.coordinates
      else if (f.geometry.type === 'Polygon') {
        const ring = f.geometry.coordinates[0]
        lng = ring.reduce((sum: number, q: number[]) => sum + q[0], 0) / ring.length
        lat = ring.reduce((sum: number, q: number[]) => sum + q[1], 0) / ring.length
      } else continue
      const key = `${fold(name)}|${lng.toFixed(3)},${lat.toFixed(3)}`
      if (seen.has(key)) continue
      seen.add(key)
      const kind = String(p.subclass ?? p.class ?? (sourceLayer === 'mountain_peak' ? 'peak' : sourceLayer))
      hits.push({ id: `map-${key}`, name, label: '', kind, lng, lat, byName: true })
    }
  }
  return hits
    .sort((a, z) => (a.lng - c.lng) ** 2 + (a.lat - c.lat) ** 2 - ((z.lng - c.lng) ** 2 + (z.lat - c.lat) ** 2))
    .slice(0, 10)
}

/** Order hits by the route vertex they are closest to (lines are in itinerary order). */
function orderAlong(hits: SearchHit[], lines: number[][][]): SearchHit[] {
  const pts = lines.flat()
  const rank = (h: SearchHit) => {
    let best = 0
    let bestD = Infinity
    pts.forEach(([lng, lat], i) => {
      const d = (lng - h.lng) ** 2 + (lat - h.lat) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    return best
  }
  return hits.map((h) => [h, rank(h)] as const).sort((a, z) => a[1] - z[1]).map(([h]) => h)
}

export function MapSearch({
  map,
  routes,
  hits,
  onHits,
  onPick,
}: {
  map: MlMap | null
  /** Routed paths of the trip, in itinerary order. */
  routes: number[][][]
  hits: SearchHit[]
  onHits: (hits: SearchHit[]) => void
  onPick: (hit: SearchHit) => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<PoiCategory | null>(null)
  const [status, setStatus] = useState<Status>('idle')
  const [scope, setScope] = useState<'route' | 'area' | null>(null)
  const [listOpen, setListOpen] = useState(true)
  const [deepDone, setDeepDone] = useState<string | null>(null)

  /** Enter: also ask OpenStreetMap's own search, which knows small places the fast index lacks. */
  async function deepSearch() {
    const q = query.trim()
    if (category || q.length < 3 || deepDone === q) return
    setStatus('loading')
    try {
      const c = map?.getCenter()
      const found = await searchPlaces(q, lang, c ? [c.lng, c.lat] : undefined, true)
      const extra: SearchHit[] = found
        .filter((r) => !hits.some((h) => fold(h.name) === fold(r.name) && Math.abs(h.lng - r.lng) < 0.005 && Math.abs(h.lat - r.lat) < 0.005))
        .map((r, i) => ({ id: `osm-${i}-${r.lng},${r.lat}`, name: r.name, label: r.label, lng: r.lng, lat: r.lat, byName: true }))
      // OSM's matches go first: the user pressed Enter because the quick results weren't it.
      const all = [...extra, ...hits]
      onHits(all)
      setDeepDone(q)
      setListOpen(true)
      setStatus(all.length ? 'idle' : 'none')
    } catch {
      setStatus('error')
    }
  }

  // Text search, ranked near the centre of the map.
  useEffect(() => {
    const q = query.trim()
    if (category || q.length < 3) return
    let cancelled = false
    const timer = setTimeout(async () => {
      // What the map itself shows comes first, instantly; then the geocoder's results.
      const local = map ? tileNameMatches(map, q) : []
      if (local.length) {
        onHits(local)
        setScope(null)
        setListOpen(true)
      }
      setStatus('loading')
      try {
        const c = map?.getCenter()
        const found = await searchPlaces(q, lang, c ? [c.lng, c.lat] : undefined)
        if (cancelled) return
        const near = (a: SearchHit, r: { name: string; lng: number; lat: number }) =>
          fold(a.name) === fold(r.name) && Math.abs(a.lng - r.lng) < 0.005 && Math.abs(a.lat - r.lat) < 0.005
        const remote: SearchHit[] = found
          .filter((r) => !local.some((h) => near(h, r)))
          .map((r, i) => ({ id: `place-${i}-${r.lng},${r.lat}`, name: r.name, label: r.label, lng: r.lng, lat: r.lat, byName: true }))
        const all = [...local, ...remote]
        onHits(all)
        setScope(null)
        setListOpen(true)
        setStatus(all.length ? 'idle' : 'none')
      } catch (err) {
        if (cancelled) return
        // The geocoder failing still leaves the map's own matches.
        if (local.length) setStatus('idle')
        else setStatus(err instanceof GeocodeNotConfigured ? 'unconfigured' : 'error')
      }
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, category, lang, map, onHits])

  async function runCategory(cat: PoiCategory) {
    if (!map) return
    setCategory(cat)
    setQuery('')
    setListOpen(true)
    setStatus('loading')
    const b = map.getBounds()
    const c = map.getCenter()
    const byCentre = (list: SearchHit[]) =>
      list.sort((a, z) => (a.lng - c.lng) ** 2 + (a.lat - c.lat) ** 2 - ((z.lng - c.lng) ** 2 + (z.lat - c.lat) ** 2))
    const done = (list: SearchHit[], where: 'route' | 'area') => {
      onHits(list)
      setScope(where)
      setStatus(list.length ? 'idle' : 'none')
    }
    const fromServer = (found: Awaited<ReturnType<typeof searchPois>>): SearchHit[] =>
      found.map((p) => ({ id: p.id, name: p.name, label: p.label, kind: p.kind, lng: p.lng, lat: p.lat }))

    try {
      // Zoomed in: the map tiles already hold the places in view.
      if (map.getZoom() >= TILE_POI_MIN_ZOOM) {
        return done(byCentre(tilePois(map, cat)), 'area')
      }
      // Zoomed out: along the stretch of route in view, like "search along route".
      const lines = routeInView(map, routes)
      if (lines.length) {
        if (lines.reduce((km, l) => km + lineKm(l), 0) > MAX_ROUTE_KM) {
          onHits([])
          return setStatus('zoomIn')
        }
        return done(orderAlong(fromServer(await searchPois(cat, { lines })), lines), 'route')
      }
      done(byCentre(fromServer(await searchPois(cat, { bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] }))), 'area')
    } catch (err) {
      onHits([])
      setStatus(err instanceof AreaTooLarge ? 'zoomIn' : err instanceof PoiServiceBusy ? 'busy' : 'error')
    }
  }

  function clear() {
    setQuery('')
    setCategory(null)
    setScope(null)
    setStatus('idle')
    onHits([])
  }

  const hitName = (h: SearchHit) => h.name || t(`poi.kind.${h.kind}`, { defaultValue: h.kind ?? '' })
  const showList = listOpen && hits.length > 0

  return (
    <div className="pointer-events-auto w-[min(20rem,calc(100vw-4.5rem))] space-y-2 text-sm">
      <div className="flex items-center rounded-lg bg-surface shadow-md ring-1 ring-slate-200">
        <span className="pl-3 text-slate-400">⌕</span>
        <input
          type="search"
          value={category ? t(`search.cat.${category}`) : query}
          onChange={(e) => {
            setCategory(null)
            setQuery(e.target.value)
            if (e.target.value.trim().length < 3) {
              onHits([])
              setStatus('idle')
            }
          }}
          onFocus={() => setListOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void deepSearch()
          }}
          placeholder={t('search.placeholder')}
          className="min-w-0 flex-1 bg-transparent px-2 py-2.5 outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {(query || category || hits.length > 0) && (
          <button type="button" onClick={clear} aria-label={t('search.clear')} className="px-3 text-lg leading-none text-slate-400 hover:text-slate-700">
            ×
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1">
        {POI_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => void runCategory(cat)}
            className={`rounded-full px-2.5 py-1 text-xs shadow-sm ring-1 ${
              category === cat ? 'bg-sky-700 text-white ring-sky-700' : 'bg-surface text-slate-700 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {t(`search.cat.${cat}`)}
          </button>
        ))}
      </div>

      {!category && query.trim().length >= 3 && deepDone !== query.trim() && status !== 'loading' && (
        <p className="rounded bg-surface/95 px-2 py-1 text-xs text-slate-600 shadow-sm">{t('search.enterForMore')}</p>
      )}
      {status !== 'idle' && (
        <p className={`rounded bg-surface/95 px-2 py-1 text-xs shadow-sm ${status === 'loading' || status === 'none' ? 'text-slate-600' : 'text-amber-700'}`}>
          {t(`search.status.${status}`)}
        </p>
      )}

      {showList && (
        <div className="overflow-hidden rounded-lg bg-surface shadow-md ring-1 ring-slate-200">
          <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-slate-500">
            <span>{scope ? t(`search.scope.${scope}`, { count: hits.length }) : t('search.results', { count: hits.length })}</span>
            <button type="button" className="hover:text-slate-800" onClick={() => setListOpen(false)}>
              {t('search.hideList')}
            </button>
          </div>
          <ul className="max-h-[45vh] overflow-y-auto">
            {hits.map((h, i) => (
              <li key={h.id}>
                <button type="button" onClick={() => onPick(h)} className="flex w-full gap-2 px-3 py-2 text-left hover:bg-sky-50">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-orange-500 text-[10px] font-bold text-white">
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{hitName(h)}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {[h.kind && h.name ? t(`poi.kind.${h.kind}`, { defaultValue: h.kind }) : null, h.label !== h.name ? h.label : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!listOpen && hits.length > 0 && (
        <button type="button" onClick={() => setListOpen(true)} className="rounded bg-surface px-2 py-1 text-xs shadow-sm ring-1 ring-slate-200">
          {t('search.showList', { count: hits.length })}
        </button>
      )}
    </div>
  )
}
