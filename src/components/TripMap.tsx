import type { MapLayerMouseEvent } from 'maplibre-gl'
import { useEffect, useMemo, useRef } from 'react'
import Map, { Layer, Marker, NavigationControl, ScaleControl, Source, type MapRef } from 'react-map-gl/maplibre'
import { bounds, DEFAULT_VIEW, MAP_STYLE } from '../lib/geo'

export type MapStop = { id: string; lng: number; lat: number; nights: number; label?: string }
export type MapTrip = { id: string; stops: MapStop[]; color?: string }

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

  const lines = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: trips
        .filter((t) => t.stops.length > 1)
        .map((t) => ({
          type: 'Feature' as const,
          properties: { color: t.color ?? '#0369a1' },
          geometry: { type: 'LineString' as const, coordinates: t.stops.map((s) => [s.lng, s.lat]) },
        })),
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
        {/* Straight dashed lines until routing (M3) draws real roads. */}
        <Layer
          id="trip-lines"
          type="line"
          paint={{ 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 }}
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
