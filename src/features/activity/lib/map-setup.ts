// Shared MapLibre setup for every map in the app (design D8 of add-saved-routes-and-routing):
// the bundled `blob:` worker, the offline-first `av-map://` protocol, the light/dark
// OpenFreeMap styles and the blank-background fallback. jsdom has no WebGL, so this is checked
// by hand in the real app. OSM attribution comes from the OpenFreeMap style's own sources,
// which MapLibre's default attribution control renders; the blank fallback has no sources.
import workerSource from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import { type MapLibreMap, addProtocol, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';

import { getOfflineMapStyle, readOfflineMapAsset, readOfflineMapTile } from '../../../ipc/maps';
import type { Appearance } from '../../../shared/lib/use-appearance';
import { OFFLINE_MAP_PROTOCOL, createOfflineMapProtocol, resolveMapStyle } from './offline-map';
import { blankStyle } from './route';

// MapLibre would load its worker from a file next to its own script. Vite does not copy
// that file, and the CSP allows workers only from `blob:` (design D8), so the worker
// source is bundled and handed to MapLibre as a blob URL.
setWorkerUrl(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));

// Offline-first `av-map://` protocol backed by Tauri binary IPC (design D5, ADR-013).
addProtocol(
  OFFLINE_MAP_PROTOCOL,
  createOfflineMapProtocol({
    readTile: readOfflineMapTile,
    readAsset: readOfflineMapAsset,
  }),
);

const ONLINE_STYLES: Record<Appearance, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

/**
 * The style for `appearance`: the cached offline style when saved packs provide one,
 * otherwise the online OpenFreeMap style URL.
 */
export function loadMapStyle(appearance: Appearance): Promise<StyleSpecification | string> {
  return resolveMapStyle(appearance, getOfflineMapStyle, ONLINE_STYLES[appearance]);
}

/**
 * Wires a map's style lifecycle. `onStyleLoad` runs on each `style.load`, so the caller adds
 * its sources and layers there. An error before the style loads means the style itself failed
 * (offline, server down): the map switches to the blank `background` style and `onStyleLoad`
 * runs again on it. A later tile error leaves the loaded style in place.
 */
export function attachStyleLifecycle(
  map: MapLibreMap,
  background: string,
  onStyleLoad: (map: MapLibreMap) => void,
): void {
  let styleSettled = false;
  map.on('style.load', () => {
    styleSettled = true;
    onStyleLoad(map);
  });
  map.on('error', () => {
    if (styleSettled) return;
    styleSettled = true;
    map.setStyle(blankStyle(background), { diff: false });
  });
}
