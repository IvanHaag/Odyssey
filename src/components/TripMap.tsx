import type { MapLayerMouseEvent } from 'maplibre-gl'
import { useEffect, useMemo, useRef } from 'react'
import Map, { Layer, Marker, NavigationControl, ScaleControl, Source, type MapRef } from 'react-map-gl/maplibre'
import { bounds, DEFAULT_VIEW, MAP_STYLE } from '../lib/geo'

export type MapStop = { id: string; lng: number; lat: number; nights: number; label?: string }
export type MapLeg = { from_stop_id: string; to_stop_id: string; path: { coordinates: number[][] } | null }
export type MapTrip = { id: string; stops: MapStop[]; legs?: MapLeg[]; color?: string }

type Props = {
  trips: MapTrip[]
  selectedStopId?: string | null
  onStopClick?: (id: string) => void
  onMapClick?: (lng: number, lat: number) => void
  /** Numbered markers for a single trip; small dots otherwise. */
  numbered?: boolean
  /** Changes to this value re-fit the map to all stops. */
  fitKey?: string
}

export function TripMap({ trips, selectedStopId, onStopClick, onMapClick, numbered, fitKey }: Props) {
  const mapRef = useRef<MapRef>(null)
  const allStops = useMemo(() => trips.flatMap((t) => t.stops), [trips])

  // One feature per pair of consecutive stops: the stored road route when there is one,
  // otherwise a dashed straight line (not routed yet, or no road connection).
  const lines = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: trips.flatMap((t) => {
        const byPair = new globalThis.Map((t.legs ?? []).map((l) => [`${l.from_stop_id}>${l.to_stop_id}`, l]))
        return t.stops.slice(1).map((to, i) => {
          const from = t.stops[i]
          const path = byPair.get(`${from.id}>${to.id}`)?.path
          return {
            type: 'Feature' as const,
            properties: { color: t.color ?? '#0369a1', routed: Boolean(path) },
            geometry: {
              type: 'LineString' as const,
              coordinates: path?.coordinates ?? [[from.lng, from.lat], [to.lng, to.lat]],
            },
          }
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

  return (
    <Map
      ref={mapRef}
      initialViewState={DEFAULT_VIEW}
      mapStyle={MAP_STYLE}
      cursor={onMapClick ? 'crosshair' : undefined}
      onClick={onMapClick ? (e: MapLayerMouseEvent) => onMapClick(e.lngLat.lng, e.lngLat.lat) : undefined}
      onLoad={() => {
        const b = bounds(allStops)
        if (b && allStops.length > 1) mapRef.current?.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 })
        else if (b) mapRef.current?.jumpTo({ center: [allStops[0].lng, allStops[0].lat], zoom: 8 })
      }}
    >
      <NavigationControl position="top-right" />
      <ScaleControl position="bottom-left" />
      <Source id="trip-lines" type="geojson" data={lines}>
        <Layer
          id="trip-routes-casing"
          type="line"
          filter={['==', ['get', 'routed'], true]}
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }}
        />
        <Layer
          id="trip-routes"
          type="line"
          filter={['==', ['get', 'routed'], true]}
          layout={{ 'line-join': 'round', 'line-cap': 'round' }}
          paint={{ 'line-color': ['get', 'color'], 'line-width': 4 }}
        />
        <Layer
          id="trip-straight"
          type="line"
          filter={['==', ['get', 'routed'], false]}
          paint={{ 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.7 }}
        />
      </Source>
      {trips.flatMap((t) =>
        t.stops.map((s, i) => {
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
                <div
                  title={s.label}
                  className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 text-xs font-bold shadow ${
                    overnight ? 'border-white bg-indigo-700 text-white' : 'border-white bg-sky-600 text-white'
                  } ${selected ? 'ring-4 ring-amber-400' : ''}`}
                >
                  {overnight ? '☾' : i + 1}
                </div>
              ) : (
                <div
                  title={s.label}
                  className="h-3 w-3 rounded-full border-2 border-white shadow"
                  style={{ background: t.color ?? '#0369a1' }}
                />
              )}
            </Marker>
          )
        }),
      )}
    </Map>
  )
}
