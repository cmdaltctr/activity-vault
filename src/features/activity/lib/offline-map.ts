// Offline-first MapLibre `av-map://` protocol handler and pure route-bbox / pack-coverage
// helpers (task 5.1, design D5, ADR-013).
import type {
  AddProtocolAction,
  AddProtocolResponseData,
  RequestParameters,
  StyleSpecification,
} from 'maplibre-gl';

import type { Bbox } from '../../../ipc/bindings/Bbox';
import type { MapPack } from '../../../ipc/bindings/MapPack';
import type { LngLat } from './route';

/** Scheme registered with `maplibregl.addProtocol`. */
export const OFFLINE_MAP_PROTOCOL = 'av-map';

/** Default padding around an activity route when downloading its area (km). */
const DEFAULT_ROUTE_PADDING_KM = 5;

const MAX_MERCATOR_LAT = 85.05112878;
const KM_PER_DEG_LAT = 111.32;
const OVERVIEW_MAX_ZOOM = 5;
const MAX_ZOOM = 14;
const ESTIMATED_BYTES_PER_TILE = 25_600;
const ESTIMATED_OVERHEAD_BYTES = 1024 * 1024;
const MAX_PACK_BYTES = 250 * 1024 * 1024;

const ONLINE_TILES_BASE = 'https://tiles.openfreemap.org';

/** Parsed `av-map://` request target plus its online OpenFreeMap fallback URL. */
type ParsedAvMapRequest =
  | { kind: 'tile'; z: number; x: number; y: number; onlineUrl: string }
  | { kind: 'asset'; path: string; onlineUrl: string };

/** External I/O injected into the `av-map://` protocol handler for testing. */
interface OfflineMapProtocolDeps {
  readTile: (z: number, x: number, y: number) => Promise<ArrayBuffer>;
  readAsset: (path: string) => Promise<ArrayBuffer>;
  fetchFn?: typeof fetch;
}

/** Pre-download size estimate mirrored from `vault-core` for the Activity page dialog. */
interface AreaEstimate {
  tileCount: number;
  estimatedBytes: number;
  exceedsCap: boolean;
  areaKm2: number;
}

/** Exact geographic bounding box of `coords`, or `null` when empty. */
export function routeBbox(coords: readonly LngLat[]): Bbox | null {
  const first = coords[0];
  if (first === undefined) return null;
  let minLon = first[0];
  let maxLon = first[0];
  let minLat = first[1];
  let maxLat = first[1];
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, minLat, maxLon, maxLat };
}

/** Pads a route's bounding box by `paddingKm` on all sides, clamped to Web Mercator limits. */
export function paddedRouteBbox(
  coords: readonly LngLat[],
  paddingKm = DEFAULT_ROUTE_PADDING_KM,
): Bbox | null {
  const raw = routeBbox(coords);
  if (raw === null) return null;
  const safePad = Math.max(0, paddingKm);
  const midLat = (raw.minLat + raw.maxLat) / 2;
  const dLat = safePad / KM_PER_DEG_LAT;
  const cosLat = Math.max(0.05, Math.cos((midLat * Math.PI) / 180));
  const dLon = safePad / (KM_PER_DEG_LAT * cosLat);
  return {
    minLon: clamp(raw.minLon - dLon, -180, 180),
    minLat: clamp(raw.minLat - dLat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT),
    maxLon: clamp(raw.maxLon + dLon, -180, 180),
    maxLat: clamp(raw.maxLat + dLat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT),
  };
}

/** True when `[lon, lat]` lies within `bbox` (inclusive). */
export function pointInBbox([lon, lat]: LngLat, bbox: Bbox): boolean {
  return lon >= bbox.minLon && lon <= bbox.maxLon && lat >= bbox.minLat && lat <= bbox.maxLat;
}

/** True when every point of `coords` falls inside at least one saved pack's bounding box. */
export function isRouteCoveredByPacks(
  coords: readonly LngLat[],
  packs: readonly Pick<MapPack, 'bbox'>[],
): boolean {
  if (coords.length === 0 || packs.length === 0) return false;
  return coords.every((coord) => packs.some((pack) => pointInBbox(coord, pack.bbox)));
}

/** Estimates tile count, download bytes and area for `bbox` up to zoom 14. */
export function estimateBboxPack(bbox: Bbox): AreaEstimate {
  let tileCount = 0;
  for (let z = 0; z <= MAX_ZOOM; z += 1) {
    const nw = lonLatToTile(bbox.minLon, bbox.maxLat, z);
    const se = lonLatToTile(bbox.maxLon, bbox.minLat, z);
    const maxIdx = (1 << z) - 1;
    const pad = z <= OVERVIEW_MAX_ZOOM ? 1 : 0;
    const xMin = Math.max(0, nw.x - pad);
    const xMax = Math.min(maxIdx, se.x + pad);
    const yMin = Math.max(0, nw.y - pad);
    const yMax = Math.min(maxIdx, se.y + pad);
    tileCount += (xMax - xMin + 1) * (yMax - yMin + 1);
  }
  const estimatedBytes = tileCount * ESTIMATED_BYTES_PER_TILE + ESTIMATED_OVERHEAD_BYTES;
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  const latKm = Math.abs(bbox.maxLat - bbox.minLat) * KM_PER_DEG_LAT;
  const lonKm =
    Math.abs(bbox.maxLon - bbox.minLon) *
    KM_PER_DEG_LAT *
    Math.max(0, Math.cos((midLat * Math.PI) / 180));
  return {
    tileCount,
    estimatedBytes,
    exceedsCap: estimatedBytes > MAX_PACK_BYTES,
    areaKm2: latKm * lonKm,
  };
}

/** Formats a byte count cleanly in KB or MB for UI previews and Saved maps. */
export function formatMapSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${String(Math.round(mb))} MB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${String(kb)} KB`;
}

/** Summarises a bounding box's approximate ground dimensions (e.g. `18 × 14 km`). */
export function formatBboxDimensions(bbox: Bbox): string {
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  const heightKm = Math.max(1, Math.round(Math.abs(bbox.maxLat - bbox.minLat) * KM_PER_DEG_LAT));
  const widthKm = Math.max(
    1,
    Math.round(
      Math.abs(bbox.maxLon - bbox.minLon) *
        KM_PER_DEG_LAT *
        Math.max(0, Math.cos((midLat * Math.PI) / 180)),
    ),
  );
  return `${String(widthKm)} × ${String(heightKm)} km`;
}

/** Parses an `av-map://` URL into a local tile or asset request plus its online fallback URL. */
export function parseAvMapUrl(url: string): ParsedAvMapRequest | null {
  const prefix = `${OFFLINE_MAP_PROTOCOL}://`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);

  const tileMatch = /^tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(rest);
  if (tileMatch !== null) {
    const z = Number(tileMatch[1]);
    const x = Number(tileMatch[2]);
    const y = Number(tileMatch[3]);
    if (z > 22) return null;
    const maxIdx = 1 << z;
    if (x >= maxIdx || y >= maxIdx) return null;
    return {
      kind: 'tile',
      z,
      x,
      y,
      onlineUrl: `${ONLINE_TILES_BASE}/planet/latest/${String(z)}/${String(x)}/${String(y)}.pbf`,
    };
  }

  const spriteMatch = /^sprites\/(ofm(?:@2x)?\.(?:json|png))$/.exec(rest);
  if (spriteMatch?.[1] !== undefined) {
    const file = spriteMatch[1];
    return {
      kind: 'asset',
      path: `sprites/${file}`,
      onlineUrl: `${ONLINE_TILES_BASE}/sprites/ofm_f384/${file}`,
    };
  }

  const fontMatch = /^fonts\/([^/]+)\/(\d+-\d+\.pbf)$/.exec(rest);
  if (fontMatch?.[1] !== undefined && fontMatch[2] !== undefined) {
    let decodedStack: string;
    try {
      decodedStack = decodeURIComponent(fontMatch[1]);
    } catch {
      return null;
    }
    const rangeFile = fontMatch[2];
    return {
      kind: 'asset',
      path: `fonts/${decodedStack}/${rangeFile}`,
      onlineUrl: `${ONLINE_TILES_BASE}/fonts/${encodeURIComponent(decodedStack)}/${rangeFile}`,
    };
  }

  return null;
}

/** Decodes raw bytes to the JS type MapLibre expects for `RequestParameters.type`. */
export function decodeProtocolData(
  bytes: ArrayBuffer,
  type: RequestParameters['type'],
): AddProtocolResponseData {
  if (type === 'json') {
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as object;
  }
  if (type === 'string') {
    return new TextDecoder().decode(bytes);
  }
  return bytes;
}

function emptyProtocolData(type: RequestParameters['type']): AddProtocolResponseData {
  if (type === 'json') return {};
  if (type === 'string') return '';
  return new ArrayBuffer(0);
}

/**
 * Builds the `av-map://` MapLibre protocol handler. Reads local tiles and assets first,
 * falls back to online OpenFreeMap when missing locally and connected, and returns an empty
 * response cleanly when offline so MapLibre never blocks route rendering.
 */
export function createOfflineMapProtocol(deps: OfflineMapProtocolDeps): AddProtocolAction {
  const fetchFn = deps.fetchFn ?? fetch;

  return async (params: RequestParameters, abortController: AbortController) => {
    const parsed = parseAvMapUrl(params.url);
    if (parsed === null) {
      return { data: emptyProtocolData(params.type) };
    }

    try {
      const localBytes =
        parsed.kind === 'tile'
          ? await deps.readTile(parsed.z, parsed.x, parsed.y)
          : await deps.readAsset(parsed.path);
      return { data: decodeProtocolData(localBytes, params.type) };
    } catch {
      // Missing locally: try online OpenFreeMap next.
    }

    if (abortController.signal.aborted) {
      return { data: emptyProtocolData(params.type) };
    }

    try {
      const response = await fetchFn(parsed.onlineUrl, { signal: abortController.signal });
      if (response.ok) {
        const remoteBytes = await response.arrayBuffer();
        return { data: decodeProtocolData(remoteBytes, params.type) };
      }
    } catch {
      // Offline or blocked: return empty payload cleanly.
    }

    return { data: emptyProtocolData(params.type) };
  };
}

/**
 * Returns the cached offline style object when available, or falls back to the online
 * OpenFreeMap style URL.
 */
export async function resolveMapStyle(
  appearance: 'light' | 'dark',
  getOfflineStyle: (mode: 'light' | 'dark') => Promise<string | null>,
  onlineStyleUrl: string,
): Promise<StyleSpecification | string> {
  try {
    const cached = await getOfflineStyle(appearance);
    if (cached !== null) {
      return JSON.parse(cached) as StyleSpecification;
    }
  } catch {
    // Fall back to the online style URL when offline style cannot be read or parsed.
  }
  return onlineStyleUrl;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 1 << z;
  const maxIdx = n - 1;
  const clampedLon = clamp(lon, -180, 180);
  const clampedLat = clamp(lat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT);
  const x = clamp(Math.floor(((clampedLon + 180) / 360) * n), 0, maxIdx);
  const latRad = (clampedLat * Math.PI) / 180;
  const merc = Math.log(Math.tan(latRad) + 1 / Math.cos(latRad));
  const y = clamp(Math.floor(((1 - merc / Math.PI) / 2) * n), 0, maxIdx);
  return { x, y };
}
