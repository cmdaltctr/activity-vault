// The route on a MapLibre map (task 8.3, design D8). A thin mount: the geometry is in
// lib/route.ts and the layers in lib/map-layers.ts. jsdom has no WebGL, so this is checked
// by hand in the real app.
import 'maplibre-gl/dist/maplibre-gl.css';
import workerSource from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import { type GeoJSONSource, MapLibreMap, addProtocol, setWorkerUrl } from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import { getOfflineMapStyle, readOfflineMapAsset, readOfflineMapTile } from '../../../ipc/maps';
import { resolveColour, sportColour } from '../../../shared/lib/tokens';
import {
  type Appearance,
  useAppearance,
  useResolvedMapStyle,
} from '../../../shared/lib/use-appearance';
import type { CursorChannel } from '../lib/cursor';
import {
  CURSOR_SOURCE,
  MAP_TOKENS,
  type MapColours,
  routeLayers,
  routeSources,
} from '../lib/map-layers';
import {
  OFFLINE_MAP_PROTOCOL,
  createOfflineMapProtocol,
  resolveMapStyle,
} from '../lib/offline-map';
import {
  blankStyle,
  boundsOf,
  cursorPoint,
  type LngLat,
  positionAt,
  type Positions,
} from '../lib/route';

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

const STYLES: Record<Appearance, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

function mapColours(sportKey: string, mapAppearance: Appearance): MapColours {
  // Marker borders and the offline fallback match the chosen map tone even when the app
  // itself uses the opposite mode.
  const background = resolveColour(
    mapAppearance === 'light' ? MAP_TOKENS.onDark : MAP_TOKENS.onLight,
  );
  const cursor = resolveColour(mapAppearance === 'light' ? MAP_TOKENS.onLight : MAP_TOKENS.onDark);
  return {
    line: sportColour(sportKey),
    casing: resolveColour(MAP_TOKENS.casing),
    background,
    start: resolveColour(MAP_TOKENS.start),
    finish: resolveColour(MAP_TOKENS.finish),
    cursor,
  };
}

function addRoute(map: MapLibreMap, coords: LngLat[], colours: MapColours): void {
  for (const [id, source] of Object.entries(routeSources(coords))) map.addSource(id, source);
  for (const layer of routeLayers(colours)) map.addLayer(layer);
}

interface RouteMapProps {
  /** The route positions, at least one. */
  coords: LngLat[];
  /** The series position columns, indexed like the charts, for the cursor marker. */
  positions: Positions;
  sportKey: string;
  cursor: CursorChannel;
  /** Changes when saved offline map packs change so the map reloads local tiles. */
  packsKey?: string;
}

export function RouteMap({ coords, positions, sportKey, cursor, packsKey = '' }: RouteMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const appAppearance = useAppearance();
  const mapAppearance = useResolvedMapStyle();

  useEffect(() => {
    const element = container.current;
    const bounds = boundsOf(coords);
    if (element === null || bounds === null) return;
    // Read on each appearance or map-style change, so markers and route stay crisp.
    const colours = mapColours(sportKey, mapAppearance);
    let cancelled = false;
    let map: MapLibreMap | null = null;
    let unsubscribe: (() => void) | null = null;

    void resolveMapStyle(mapAppearance, getOfflineMapStyle, STYLES[mapAppearance]).then((style) => {
      if (cancelled) return;
      const instance = new MapLibreMap({
        container: element,
        style,
        bounds,
        fitBoundsOptions: { padding: 32, maxZoom: 16 },
      });
      map = instance;
      let styleSettled = false;
      instance.on('style.load', () => {
        styleSettled = true;
        addRoute(instance, coords, colours);
      });
      // An error before the style loads means the style itself failed (offline, server
      // down): switch to the blank style, and the route draws on it. A later tile error
      // leaves the loaded style in place.
      instance.on('error', () => {
        if (styleSettled) return;
        styleSettled = true;
        instance.setStyle(blankStyle(colours.background), { diff: false });
      });
      unsubscribe = cursor.subscribe((index) => {
        const source = instance.getSource<GeoJSONSource>(CURSOR_SOURCE);
        void source?.setData(cursorPoint(positionAt(positions, index)));
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
      map?.remove();
    };
  }, [coords, positions, sportKey, cursor, mapAppearance, appAppearance, packsKey]);

  // The one plain element allowed here (AGENTS.md section 10): sized by its Astryx parent.
  return (
    <div
      ref={container}
      style={{
        width: '100%',
        height: '100%',
        borderRadius: 'var(--radius-container)',
        overflow: 'hidden',
      }}
    />
  );
}
