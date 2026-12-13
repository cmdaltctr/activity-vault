// The Routes page map (design D8): the route in its sport colour over a dark casing, green
// start and red finish, numbered waypoints while building, fitted to the route or a found
// place. It reuses the activity map setup (bundled worker, offline `av-map://` tiles, light
// and dark styles, OSM attribution). The map is made once per style; route, waypoints and
// sport colour update in place, so building never resets the view. jsdom has no WebGL, so
// this is checked by hand in the real app.
import { VStack } from '@astryxdesign/core/Layout';
import { type GeoJSONSource, MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { resolveColour, sportColour } from '../../../shared/lib/tokens';
import {
  type Appearance,
  useAppearance,
  useResolvedMapStyle,
} from '../../../shared/lib/use-appearance';
import { MAP_TOKENS, type MapColours } from '../../activity/lib/map-layers';
import { attachStyleLifecycle, loadMapStyle } from '../../activity/lib/map-setup';
import type { LngLat } from '../lib/geo';
import {
  endsData,
  lineData,
  mapLayers,
  mapSources,
  SOURCES,
  WAYPOINT_TOKENS,
  waypointData,
  waypointFromClick,
} from '../lib/route-map';

const FIT = { padding: 40, maxZoom: 16 } as const;
const WORLD = { center: [0, 20] as LngLat, zoom: 1 };

function colours(sportKey: string, mapAppearance: Appearance) {
  // Marker borders and the blank fallback follow the map tone, not the app mode.
  const background = resolveColour(
    mapAppearance === 'light' ? MAP_TOKENS.onDark : MAP_TOKENS.onLight,
  );
  const route: MapColours = {
    line: sportColour(sportKey),
    casing: resolveColour(MAP_TOKENS.casing),
    background,
    start: resolveColour(MAP_TOKENS.start),
    finish: resolveColour(MAP_TOKENS.finish),
    cursor: background,
  };
  const waypoint = {
    fill: resolveColour(WAYPOINT_TOKENS.fill),
    text: resolveColour(WAYPOINT_TOKENS.text),
    stroke: background,
  };
  return { route, waypoint };
}

interface RoutePreviewMapProps {
  /** The route line, longitude first. */
  coords: LngLat[];
  /** Builder waypoints, drawn as numbered markers. */
  waypoints: readonly RouteWaypoint[];
  sportKey: string;
  /** Corners to fit; the map fits again each time a new value is passed. */
  fitTo: [LngLat, LngLat] | null;
  /** Set while building: a click on the map places a waypoint there. */
  onMapClick?: ((point: RouteWaypoint) => void) | undefined;
  /** Changes when saved offline map packs change so the map reloads local tiles. */
  packsKey?: string;
}

export function RoutePreviewMap(props: RoutePreviewMapProps) {
  const { coords, waypoints, sportKey, fitTo, onMapClick, packsKey = '' } = props;
  const container = useRef<HTMLElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const latest = useRef(props);
  const appAppearance = useAppearance();
  const mapAppearance = useResolvedMapStyle();
  const isBuilding = onMapClick !== undefined;

  // Declared first, so the effects below always read the props of this render.
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const palette = colours(latest.current.sportKey, mapAppearance);
    let cancelled = false;
    let instance: MapLibreMap | null = null;

    void loadMapStyle(mapAppearance).then((style) => {
      if (cancelled) return;
      const corners = latest.current.fitTo;
      instance = new MapLibreMap({
        container: element,
        style,
        ...(corners === null ? WORLD : { bounds: corners, fitBoundsOptions: FIT }),
      });
      mapRef.current = instance;
      attachStyleLifecycle(instance, palette.route.background, (loaded) => {
        const current = latest.current;
        const sources = mapSources(current.coords, current.waypoints);
        for (const [id, source] of Object.entries(sources)) loaded.addSource(id, source);
        const hasGlyphs = loaded.getStyle().glyphs !== undefined;
        for (const layer of mapLayers(palette.route, palette.waypoint, hasGlyphs)) {
          loaded.addLayer(layer);
        }
        loaded.setPaintProperty('route-line', 'line-color', sportColour(current.sportKey));
      });
      instance.getCanvas().style.cursor =
        latest.current.onMapClick === undefined ? '' : 'crosshair';
      instance.on('click', (event) => {
        latest.current.onMapClick?.(waypointFromClick(event.lngLat));
      });
    });

    return () => {
      cancelled = true;
      instance?.remove();
      mapRef.current = null;
    };
  }, [mapAppearance, appAppearance, packsKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (map === null) return;
    void map.getSource<GeoJSONSource>(SOURCES.route)?.setData(lineData(coords));
    void map.getSource<GeoJSONSource>(SOURCES.ends)?.setData(endsData(coords));
    void map.getSource<GeoJSONSource>(SOURCES.waypoints)?.setData(waypointData(waypoints));
  }, [coords, waypoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer('route-line') === undefined) return;
    map.setPaintProperty('route-line', 'line-color', sportColour(sportKey));
  }, [sportKey]);

  useEffect(() => {
    if (fitTo !== null) mapRef.current?.fitBounds(fitTo, FIT);
  }, [fitTo]);

  useEffect(() => {
    const map = mapRef.current;
    if (map !== null) map.getCanvas().style.cursor = isBuilding ? 'crosshair' : '';
  }, [isBuilding]);

  return <VStack ref={container} width="100%" height="100%" />;
}
