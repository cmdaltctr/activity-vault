// The route on a MapLibre map (task 8.3, design D8). A thin mount: the geometry is in
// lib/route.ts and the layers in lib/map-layers.ts. jsdom has no WebGL, so this is checked
// by hand in the real app.
import { VStack } from '@astryxdesign/core/Layout';
import { type GeoJSONSource, MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef } from 'react';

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
import { attachStyleLifecycle, loadMapStyle } from '../lib/map-setup';
import { boundsOf, cursorPoint, type LngLat, positionAt, type Positions } from '../lib/route';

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
  const container = useRef<HTMLElement>(null);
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

    void loadMapStyle(mapAppearance).then((style) => {
      if (cancelled) return;
      const instance = new MapLibreMap({
        container: element,
        style,
        bounds,
        fitBoundsOptions: { padding: 32, maxZoom: 16 },
      });
      map = instance;
      attachStyleLifecycle(instance, colours.background, (loaded) => {
        addRoute(loaded, coords, colours);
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

  return <VStack ref={container} width="100%" height="100%" />;
}
