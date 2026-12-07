/**
 * Typed wrappers for offline map search, download, pack management and local tile/asset
 * reads (task 4.2, ADR-013). Rust: `src-tauri/src/commands/maps.rs`.
 */
import { Channel } from '@tauri-apps/api/core';

import type { Bbox } from './bindings/Bbox';
import type { MapDownloadProgress } from './bindings/MapDownloadProgress';
import type { MapPack } from './bindings/MapPack';
import type { PlaceResult } from './bindings/PlaceResult';
import { invokeTyped } from './invoke';

const ignoreProgress = (): void => undefined;

/** Searches Photon in Rust for places matching `query` (only query text leaves the Mac). */
export function searchMapPlaces(query: string): Promise<PlaceResult[]> {
  return invokeTyped('search_map_places', { query });
}

/** Input needed to download a bounded offline map pack. */
export interface DownloadMapPackInput {
  name: string;
  region?: string | null;
  country?: string | null;
  bbox: Bbox;
}

/**
 * Downloads a bounded offline map pack up to zoom 14, streaming progress through `onProgress`.
 * Rejects with `update_pending` when an app update is queued, `cancelled` when cancelled, or
 * `invalid_input` when over the 250 MB cap or low on disk space.
 */
export function downloadMapPack(
  input: DownloadMapPackInput,
  onProgress?: (progress: MapDownloadProgress) => void,
): Promise<MapPack> {
  return invokeTyped('download_map_pack', {
    name: input.name,
    region: input.region ?? null,
    country: input.country ?? null,
    bbox: input.bbox,
    onProgress: new Channel(onProgress ?? ignoreProgress),
  });
}

/** Signals the active offline map download to stop and clean up temporary files. */
export function cancelMapDownload(): Promise<boolean> {
  return invokeTyped('cancel_map_download');
}

/** Returns true while an offline map pack download is running in Rust. */
export function mapDownloadActive(): Promise<boolean> {
  return invokeTyped('map_download_active');
}

/** Lists all saved offline map packs (shared across profiles), newest first. */
export function listMapPacks(): Promise<MapPack[]> {
  return invokeTyped('list_map_packs');
}

/** Deletes a saved offline map pack by UUID and returns the updated list. */
export function deleteMapPack(id: string): Promise<MapPack[]> {
  return invokeTyped('delete_map_pack', { id });
}

/** Returns the cached offline-rewritten style JSON for `light` or `dark`, or `null` if uncached. */
export function getOfflineMapStyle(appearance: 'light' | 'dark'): Promise<string | null> {
  return invokeTyped('get_offline_map_style', { appearance });
}

/** Reads an uncompressed MVT vector tile from saved packs (`not_found` when outside all packs). */
export function readOfflineMapTile(z: number, x: number, y: number): Promise<ArrayBuffer> {
  return invokeTyped('read_offline_map_tile', { z, x, y });
}

/** Reads a cached offline sprite or font glyph asset (`not_found` when uncached). */
export function readOfflineMapAsset(path: string): Promise<ArrayBuffer> {
  return invokeTyped('read_offline_map_asset', { path });
}
