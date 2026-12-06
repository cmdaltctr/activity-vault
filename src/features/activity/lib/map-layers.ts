// MapLibre sources and layers for the route, its start and finish, and the cursor marker
// (design D8). Colours come in as plain values read from Astryx tokens.
import type { GeoJSONSourceSpecification, LayerSpecification } from 'maplibre-gl';

import { cursorPoint, endPoints, type LngLat } from './route';

/** Token names for the map colours; `tokens.ts` resolves them for WebGL. */
export const MAP_TOKENS = {
  // Near black in both modes, so the route sits over a darker outline on both map styles
  // (design D8). `--color-text-primary` turns white in dark mode.
  casing: '--color-on-light',
  background: '--color-background-body',
  start: '--color-data-categorical-green',
  finish: '--color-data-categorical-red',
  cursor: '--color-text-primary',
} as const;

/** Plain colours for the route layers. `line` is the sport colour. */
export interface MapColours {
  line: string;
  casing: string;
  background: string;
  start: string;
  finish: string;
  cursor: string;
}

/** The source id the cursor marker reads; the map updates it on each cursor move. */
export const CURSOR_SOURCE = 'cursor';

/** Sources for the route line, its two ends and an empty cursor marker. */
export function routeSources(coords: LngLat[]): Record<string, GeoJSONSourceSpecification> {
  return {
    route: {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: coords },
      },
    },
    ends: { type: 'geojson', data: endPoints(coords) },
    [CURSOR_SOURCE]: { type: 'geojson', data: cursorPoint(null) },
  };
}

const marker = (colour: string, background: string) => ({
  'circle-radius': 6,
  'circle-color': colour,
  'circle-stroke-width': 2,
  'circle-stroke-color': background,
});

/** A darker casing under the sport-coloured line keeps the route visible on both styles. */
export function routeLayers(colours: MapColours): LayerSpecification[] {
  const line = { 'line-join': 'round', 'line-cap': 'round' } as const;
  return [
    {
      id: 'route-casing',
      type: 'line',
      source: 'route',
      layout: line,
      paint: { 'line-color': colours.casing, 'line-width': 7 },
    },
    {
      id: 'route-line',
      type: 'line',
      source: 'route',
      layout: line,
      paint: { 'line-color': colours.line, 'line-width': 4 },
    },
    {
      id: 'route-ends',
      type: 'circle',
      source: 'ends',
      paint: {
        ...marker(colours.start, colours.background),
        'circle-color': ['match', ['get', 'end'], 'start', colours.start, colours.finish],
      },
    },
    {
      id: 'route-cursor',
      type: 'circle',
      source: CURSOR_SOURCE,
      paint: marker(colours.cursor, colours.background),
    },
  ];
}
