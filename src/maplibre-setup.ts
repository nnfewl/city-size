import { setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 loads its worker from a URL relative to its own module, which Vite's
// dependency pre-bundling breaks. Let Vite bundle the worker and hand MapLibre the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);
