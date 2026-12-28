import type { Map as MlMap } from 'maplibre-gl'

/** Map colours of the design (Figma "Odyssey"); the matching CSS lives in index.css. */
export const ROUTE_COLOR = '#d25f48'
export const DAY_TRIP_COLOR = '#168d9d'
export const HIGHLIGHT_COLOR = '#d89232'

/** The light base map (OpenFreeMap Liberty) tinted to the design: grey-blue land, pale blue water, muted green. */
const LIGHT_TINT: Record<string, [string, string]> = {
  background: ['background-color', '#e8edf0'],
  water: ['fill-color', '#bad8e8'],
  park: ['fill-color', '#d4e2d2'],
  landcover_wood: ['fill-color', 'rgba(168, 198, 166, 0.45)'],
  landcover_grass: ['fill-color', 'rgba(186, 210, 180, 0.5)'],
  landcover_wetland: ['fill-color', 'rgba(186, 214, 214, 0.5)'],
  landcover_sand: ['fill-color', 'rgba(232, 228, 214, 0.7)'],
  landuse_residential: ['fill-color', 'rgba(218, 225, 230, 0.6)'],
  building: ['fill-color', '#dde3e8'],
}


/** Apply the tint (light mode only; the dark base map is left as it is). Safe to call on every style change. */
export function tintBaseMap(map: MlMap, dark: boolean) {
  if (dark) return
  for (const [id, [prop, value]] of Object.entries(LIGHT_TINT)) {
    // Only when it differs: setting a paint property fires another style event.
    if (map.getLayer(id) && map.getPaintProperty(id, prop as never) !== value) map.setPaintProperty(id, prop as never, value as never)
  }
}
