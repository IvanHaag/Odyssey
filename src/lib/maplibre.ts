// MapLibre v6 finds its worker from its own import.meta.url at run time, which Vite can't see:
// the worker file goes missing (dev pre-bundling and production build), and maps render only
// the background. Bundle the worker explicitly and hand MapLibre its URL.
import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

setWorkerUrl(workerUrl)
