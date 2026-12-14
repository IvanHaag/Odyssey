import type { ExpressionSpecification, MapLayerMouseEvent, Map as MlMap } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Map, { Layer, Marker, NavigationControl, ScaleControl, Source, type MapRef } from 'react-map-gl/maplibre'
import { bounds, DEFAULT_VIEW, MAP_STYLE, MAP_STYLE_DARK } from '../lib/geo'
import { useTheme } from '../lib/theme'

export type MapStop = {
  id: string
  lng: number
  lat: number
  nights: number
  /** "2", "2a"… */
  label: string
  title?: string
  /** Part of a day trip (drawn smaller). */
  dayTrip?: boolean
}
export type MapPair = { fromId: string; toId: string; kind: 'main' | 'day' }
export type MapLeg = { from_stop_id: string; to_stop_id: string; path: { coordinates: number[][] } | null; transport?: string }
/** A place the base map shows (icon or label), e.g. a dock, a viewpoint, a campsite. */
export type MapPlace = { name: string; kind: string; lng: number; lat: number }
/** A click on one of the trip's own roads. */
export type RouteClick = { fromId: string; toId: string; lng: number; lat: number }
export type MapTrip = { id: string; stops: MapStop[]; pairs: MapPair[]; legs?: MapLeg[]; color?: string }

type Props = {
  trips: MapTrip[]
  selectedStopId?: string | null
  onStopClick?: (id: string) => void
  onMapClick?: (lng: number, lat: number) => void
  /** Clicks on the base map's own places (POI icons and labels); without it they count as map clicks. */
  onPlaceClick?: (place: MapPlace) => void
  /** Clicks on the trip's roads; without it they count as map clicks. */
  onRouteClick?: (route: RouteClick) => void
  /** Labelled markers for a single trip; small dots otherwise. */
  numbered?: boolean
  /** Changes to this value re-fit the map to all stops. */
  fitKey?: string
  /** Called once the map has loaded (for overlays that need the map, e.g. search in view). */
  onMapReady?: (map: MlMap) => void
  /** Extra layers and markers drawn on top (search results, route editing). */
  children?: ReactNode
}

const DEFAULT_COLOR = '#0369a1'

/** The trip's road layers that can be clicked. */
const ROUTE_LAYERS = ['routes-hit']

/** Base-map data layers whose icons and labels are places you might want to visit. */
const PLACE_SOURCE_LAYERS = new Set(['poi', 'mountain_peak', 'aerodrome_label'])

export function TripMap({ trips, selectedStopId, onStopClick, onMapClick, onPlaceClick, onRouteClick, numbered, fitKey, onMapReady, children }: Props) {
  // Symbol layers of the base style that show places; filled in once the style has loaded.
  const { dark } = useTheme()
  const [placeLayers, setPlaceLayers] = useState<string[]>([])
  const [overPlace, setOverPlace] = useState(false)
  const mapRef = useRef<MapRef>(null)
  const allStops = useMemo(() => trips.flatMap((t) => t.stops), [trips])

  // One feature per leg pair: the stored road route when there is one, otherwise a straight line.
  const lines = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: trips.flatMap((t) => {
        const stopById = new globalThis.Map(t.stops.map((s) => [s.id, s]))
        const legByPair = new globalThis.Map((t.legs ?? []).map((l) => [`${l.from_stop_id}>${l.to_stop_id}`, l]))
        return t.pairs.flatMap((p) => {
          const from = stopById.get(p.fromId)
          const to = stopById.get(p.toId)
          if (!from || !to) return []
          const leg = legByPair.get(`${p.fromId}>${p.toId}`)
          const path = leg?.path
          return [
            {
              type: 'Feature' as const,
              // A flight is drawn dashed, like the straight lines: it isn't a road.
              properties: { color: t.color ?? DEFAULT_COLOR, routed: Boolean(path) && leg?.transport !== 'plane', kind: p.kind, fromId: p.fromId, toId: p.toId },
              geometry: {
                type: 'LineString' as const,
                coordinates: path?.coordinates ?? [[from.lng, from.lat], [to.lng, to.lat]],
              },
            },
          ]
        })
      }),
    }),
    [trips],
  )

  useEffect(() => {
    const b = bounds(allStops)
    const map = mapRef.current
    if (!b || !map) return
    if (allStops.length === 1) map.flyTo({ center: [allStops[0].lng, allStops[0].lat], zoom: Math.max(map.getZoom(), 8) })
    else map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 600 })
    // Only re-fit when the caller says so, not on every stop edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey])

  const isMain: ExpressionSpecification = ['==', ['get', 'kind'], 'main']
  const isDay: ExpressionSpecification = ['==', ['get', 'kind'], 'day']
  const routed: ExpressionSpecification = ['==', ['get', 'routed'], true]
  const straight: ExpressionSpecification = ['==', ['get', 'routed'], false]

  return (
    <Map
      ref={mapRef}
      initialViewState={DEFAULT_VIEW}
      mapStyle={dark ? MAP_STYLE_DARK : MAP_STYLE}
      attributionControl={{ compact: true }}
      cursor={overPlace ? 'pointer' : onMapClick ? 'crosshair' : undefined}
      interactiveLayerIds={[...(onRouteClick ? ROUTE_LAYERS : []), ...(onPlaceClick ? placeLayers : [])]}
      onMouseMove={onPlaceClick || onRouteClick ? (e: MapLayerMouseEvent) => setOverPlace(Boolean(e.features?.length)) : undefined}
      onMouseLeave={() => setOverPlace(false)}
      onClick={(e: MapLayerMouseEvent) => {
        // The topmost thing under the pointer wins: the trip's roads are drawn above the base map.
        const top = e.features?.[0]
        if (top && onRouteClick && ROUTE_LAYERS.includes(top.layer.id)) {
          onRouteClick({ fromId: String(top.properties?.fromId), toId: String(top.properties?.toId), lng: e.lngLat.lng, lat: e.lngLat.lat })
          return
        }
        const f = onPlaceClick ? e.features?.find((x) => x.geometry.type === 'Point') : undefined
        if (f && f.geometry.type === 'Point' && onPlaceClick) {
          const p = f.properties ?? {}
          const [lng, lat] = f.geometry.coordinates
          onPlaceClick({
            // Many icons have no name (a dock, a picnic site): the card then names them by type.
            name: String(p['name:latin'] ?? p.name ?? ''),
            kind: String(p.subclass ?? p.class ?? (f.sourceLayer === 'mountain_peak' ? 'peak' : '')),
            lng,
            lat,
          })
          return
        }
        onMapClick?.(e.lngLat.lng, e.lngLat.lat)
      }}
      onLoad={() => {
        const ml = mapRef.current?.getMap()
        // The clickable place layers depend on the base style, which changes with light / dark mode.
        const findPlaceLayers = () => {
          const ids = (ml?.getStyle()?.layers ?? [])
            .filter((l) => l.type === 'symbol' && 'source-layer' in l && PLACE_SOURCE_LAYERS.has(String(l['source-layer'])))
            .map((l) => l.id)
          setPlaceLayers((prev) => (prev.join() === ids.join() ? prev : ids))
        }
        findPlaceLayers()
        ml?.on('styledata', findPlaceLayers)
        if (mapRef.current) onMapReady?.(mapRef.current.getMap())
        // Handy for checking map data from the browser console while developing.
        if (import.meta.env.DEV && mapRef.current) (window as unknown as { __odysseyMap?: MlMap }).__odysseyMap = mapRef.current.getMap()
        const b = bounds(allStops)
        if (b && allStops.length > 1) mapRef.current?.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 })
        else if (b) mapRef.current?.jumpTo({ center: [allStops[0].lng, allStops[0].lat], zoom: 8 })
      }}
    >
      <NavigationControl position="top-right" />
      <ScaleControl position="bottom-left" />
      <Source id="trip-lines" type="geojson" data={lines}>
        {/* Wide, nearly invisible copy of every road: easier to click than the drawn lines. */}
        <Layer id="routes-hit" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0.01 }} />
        {/* Day trips first (underneath): thinner and lighter. */}
        <Layer
          id="day-routes"
          type="line"
          filter={['all', isDay, routed]}
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': '#0d9488', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2.5, 10, 4], 'line-opacity': 0.9 }}
        />
        <Layer
          id="day-straight"
          type="line"
          filter={['all', isDay, straight]}
          paint={{ 'line-color': '#0d9488', 'line-width': 2, 'line-dasharray': [1, 1.5], 'line-opacity': 0.8 }}
        />
        <Layer
          id="main-routes-casing"
          type="line"
          filter={['all', isMain, routed]}
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }}
        />
        <Layer
          id="main-routes"
          type="line"
          filter={['all', isMain, routed]}
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': ['get', 'color'], 'line-width': 4 }}
        />
        <Layer
          id="main-straight"
          type="line"
          filter={['all', isMain, straight]}
          paint={{ 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.7 }}
        />
      </Source>
      {trips.flatMap((t) =>
        t.stops.map((s) => {
          const selected = s.id === selectedStopId
          const overnight = s.nights > 0
          return (
            <Marker
              key={s.id}
              longitude={s.lng}
              latitude={s.lat}
              onClick={(e) => {
                e.originalEvent.stopPropagation()
                onStopClick?.(s.id)
              }}
            >
              {numbered ? (
                s.dayTrip ? (
                  <div
                    title={s.title}
                    className={`flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-full border-2 border-white bg-teal-600 px-1 text-[10px] font-bold text-white shadow ${
                      selected ? 'ring-4 ring-amber-400' : ''
                    }`}
                  >
                    {s.label}
                  </div>
                ) : (
                  <div
                    title={s.title}
                    className={`relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow ${
                      overnight ? 'bg-indigo-700' : 'bg-sky-600'
                    } ${selected ? 'ring-4 ring-amber-400' : ''}`}
                  >
                    {s.label}
                    {overnight && (
                      <span className="absolute -right-2 -top-2 rounded-full bg-surface px-0.5 text-[10px] leading-none text-indigo-700">☾</span>
                    )}
                  </div>
                )
              ) : (
                <div
                  title={s.title}
                  className={`rounded-full border-2 border-white shadow ${s.dayTrip ? 'h-2 w-2 opacity-70' : 'h-3 w-3'}`}
                  style={{ background: t.color ?? DEFAULT_COLOR }}
                />
              )}
            </Marker>
          )
        }),
      )}
      {children}
    </Map>
  )
}
