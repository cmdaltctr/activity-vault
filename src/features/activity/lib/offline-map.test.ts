import { describe, expect, it, vi } from 'vitest';

import type { Bbox } from '../../../ipc/bindings/Bbox';
import {
  createOfflineMapProtocol,
  decodeProtocolData,
  estimateBboxPack,
  formatBboxDimensions,
  formatMapSize,
  isRouteCoveredByPacks,
  paddedRouteBbox,
  parseAvMapUrl,
  pointInBbox,
  resolveMapStyle,
  routeBbox,
} from './offline-map';
import type { LngLat } from './route';

const EDINBURGH_BBOX: Bbox = { minLon: -3.3, minLat: 55.89, maxLon: -3.1, maxLat: 55.99 };
const ROUTE: LngLat[] = [
  [-3.15, 55.96],
  [-3.2, 55.94],
  [-3.18, 55.95],
];

function toBuffer(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
}

describe('route bbox and pack coverage helpers', () => {
  it('computes exact and padded route bounding boxes', () => {
    expect(routeBbox([])).toBeNull();
    expect(paddedRouteBbox([])).toBeNull();
    expect(routeBbox(ROUTE)).toEqual({
      minLon: -3.2,
      minLat: 55.94,
      maxLon: -3.15,
      maxLat: 55.96,
    });
    const padded = paddedRouteBbox(ROUTE, 5);
    expect(padded).not.toBeNull();
    if (padded !== null) {
      const expectedDLat = 5 / 111.32;
      const expectedDLon = 5 / (111.32 * Math.cos((55.95 * Math.PI) / 180));
      expect(padded.minLat).toBeCloseTo(55.94 - expectedDLat, 4);
      expect(padded.maxLat).toBeCloseTo(55.96 + expectedDLat, 4);
      expect(padded.minLon).toBeCloseTo(-3.2 - expectedDLon, 4);
      expect(padded.maxLon).toBeCloseTo(-3.15 + expectedDLon, 4);
    }
    const zeroPad = paddedRouteBbox(ROUTE, -5);
    expect(zeroPad).toEqual(routeBbox(ROUTE));
  });

  it('checks point and multi-pack route coverage accurately', () => {
    expect(pointInBbox([-3.2, 55.94], EDINBURGH_BBOX)).toBe(true);
    expect(pointInBbox([-3.3, 55.89], EDINBURGH_BBOX)).toBe(true);
    expect(pointInBbox([-3.31, 55.94], EDINBURGH_BBOX)).toBe(false);
    expect(pointInBbox([-3.09, 55.94], EDINBURGH_BBOX)).toBe(false);
    expect(pointInBbox([-3.2, 55.88], EDINBURGH_BBOX)).toBe(false);
    expect(pointInBbox([-3.2, 56.0], EDINBURGH_BBOX)).toBe(false);

    expect(isRouteCoveredByPacks([], [{ bbox: EDINBURGH_BBOX }])).toBe(false);
    expect(isRouteCoveredByPacks(ROUTE, [])).toBe(false);
    expect(isRouteCoveredByPacks(ROUTE, [{ bbox: EDINBURGH_BBOX }])).toBe(true);
    expect(isRouteCoveredByPacks([...ROUTE, [-4.25, 55.86]], [{ bbox: EDINBURGH_BBOX }])).toBe(
      false,
    );
  });

  it('estimates pack size, detects cap, and formats size and dimensions', () => {
    const city = estimateBboxPack(EDINBURGH_BBOX);
    expect(city.exceedsCap).toBe(false);
    expect(city.tileCount).toBeGreaterThan(100);
    expect(city.estimatedBytes).toBe(city.tileCount * 25_600 + 1024 * 1024);
    expect(city.areaKm2).toBeGreaterThan(130);
    expect(city.areaKm2).toBeLessThan(145);

    const country = estimateBboxPack({ minLon: -6, minLat: 50, maxLon: 2, maxLat: 59 });
    expect(country.exceedsCap).toBe(true);

    expect(formatMapSize(512)).toBe('1 KB');
    expect(formatMapSize(50 * 1024)).toBe('50 KB');
    expect(formatMapSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
    expect(formatMapSize(42 * 1024 * 1024)).toBe('42 MB');
    expect(formatBboxDimensions(EDINBURGH_BBOX)).toBe('12 × 11 km');
  });
});

describe('av-map:// URL parsing and protocol handler', () => {
  it('parses valid tile, sprite and font URLs and rejects invalid ones', () => {
    expect(parseAvMapUrl('av-map://tiles/14/8046/5105.pbf')).toEqual({
      kind: 'tile',
      z: 14,
      x: 8046,
      y: 5105,
      onlineUrl: 'https://tiles.openfreemap.org/planet/latest/14/8046/5105.pbf',
    });
    expect(parseAvMapUrl('av-map://sprites/ofm@2x.json')).toEqual({
      kind: 'asset',
      path: 'sprites/ofm@2x.json',
      onlineUrl: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.json',
    });
    expect(parseAvMapUrl('av-map://fonts/Noto%20Sans%20Regular/256-511.pbf')).toEqual({
      kind: 'asset',
      path: 'fonts/Noto Sans Regular/256-511.pbf',
      onlineUrl: 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/256-511.pbf',
    });

    expect(parseAvMapUrl('https://tiles.openfreemap.org/planet')).toBeNull();
    expect(parseAvMapUrl('av-map://tiles/23/0/0.pbf')).toBeNull();
    expect(parseAvMapUrl('av-map://tiles/1/2/0.pbf')).toBeNull();
    expect(parseAvMapUrl('av-map://tiles/1/0/2.pbf')).toBeNull();
    expect(parseAvMapUrl('av-map://sprites/evil.json')).toBeNull();
    expect(parseAvMapUrl('av-map://fonts/%E0%A4%A/0-255.pbf')).toBeNull();
    expect(parseAvMapUrl('av-map://extra/fonts/Noto/0-255.pbf')).toBeNull();
    expect(parseAvMapUrl('av-map://fonts/Noto/0-255.pbf/extra')).toBeNull();
    expect(parseAvMapUrl('av-map://unknown/thing')).toBeNull();
  });

  it('decodes bytes according to RequestParameters.type', () => {
    expect(decodeProtocolData(toBuffer('{"ok":true}'), 'json')).toEqual({ ok: true });
    expect(decodeProtocolData(toBuffer('hello'), 'string')).toBe('hello');
    const raw = toBuffer('mvt');
    expect(decodeProtocolData(raw, 'arrayBuffer')).toBe(raw);
    expect(decodeProtocolData(raw, 'image')).toBe(raw);
  });

  it('serves local tiles and assets first without hitting fetch', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const tileBuf = toBuffer('local-mvt');
    const spriteBuf = toBuffer('{"icon":{"width":16}}');
    const handler = createOfflineMapProtocol({
      readTile: vi.fn().mockResolvedValue(tileBuf),
      readAsset: vi.fn().mockResolvedValue(spriteBuf),
      fetchFn,
    });

    const tileRes = await handler(
      { url: 'av-map://tiles/14/8046/5105.pbf', type: 'arrayBuffer' },
      new AbortController(),
    );
    expect(tileRes.data).toBe(tileBuf);

    const spriteRes = await handler(
      { url: 'av-map://sprites/ofm.json', type: 'json' },
      new AbortController(),
    );
    expect(spriteRes.data).toEqual({ icon: { width: 16 } });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('falls back to online OpenFreeMap when missing locally and returns empty offline', async () => {
    const remoteBuf = toBuffer('remote-mvt');
    const fetchOk = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(remoteBuf, { status: 200 }));
    const handlerOnline = createOfflineMapProtocol({
      readTile: vi.fn().mockRejectedValue(new Error('not_found')),
      readAsset: vi.fn().mockRejectedValue(new Error('not_found')),
      fetchFn: fetchOk,
    });

    const onlineRes = await handlerOnline(
      { url: 'av-map://tiles/14/1/2.pbf', type: 'arrayBuffer' },
      new AbortController(),
    );
    expect(new Uint8Array(onlineRes.data as ArrayBuffer)).toEqual(new Uint8Array(remoteBuf));
    expect(fetchOk).toHaveBeenCalledWith(
      'https://tiles.openfreemap.org/planet/latest/14/1/2.pbf',
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );

    // Offline (fetch rejects) returns clean empty payloads for each type.
    const handlerOffline = createOfflineMapProtocol({
      readTile: vi.fn().mockRejectedValue(new Error('not_found')),
      readAsset: vi.fn().mockRejectedValue(new Error('not_found')),
      fetchFn: vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')),
    });
    const emptyBuf = await handlerOffline(
      { url: 'av-map://tiles/14/1/2.pbf', type: 'arrayBuffer' },
      new AbortController(),
    );
    expect((emptyBuf.data as ArrayBuffer).byteLength).toBe(0);

    const emptyJson = await handlerOffline(
      { url: 'av-map://sprites/ofm.json', type: 'json' },
      new AbortController(),
    );
    expect(emptyJson.data).toEqual({});

    // Invalid URL short-circuits before hitting readTile/readAsset or fetch.
    const readTileMock = vi.fn();
    const readAssetMock = vi.fn();
    const handlerInvalid = createOfflineMapProtocol({
      readTile: readTileMock,
      readAsset: readAssetMock,
      fetchFn: vi.fn<typeof fetch>(),
    });
    const emptyStr = await handlerInvalid(
      { url: 'av-map://invalid', type: 'string' },
      new AbortController(),
    );
    expect(emptyStr.data).toBe('');
    expect(readTileMock).not.toHaveBeenCalled();
    expect(readAssetMock).not.toHaveBeenCalled();

    // Non-200 online response returns empty payload cleanly.
    const handler404 = createOfflineMapProtocol({
      readTile: vi.fn().mockRejectedValue(new Error('not_found')),
      readAsset: vi.fn().mockRejectedValue(new Error('not_found')),
      fetchFn: vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(toBuffer('err'), { status: 404 })),
    });
    const empty404 = await handler404(
      { url: 'av-map://tiles/14/1/2.pbf', type: 'arrayBuffer' },
      new AbortController(),
    );
    expect((empty404.data as ArrayBuffer).byteLength).toBe(0);

    // Aborted controller skips online fetch cleanly and returns empty buffer.
    const ac = new AbortController();
    ac.abort();
    const fetchAborted = vi.fn<typeof fetch>();
    const handlerAborted = createOfflineMapProtocol({
      readTile: vi.fn().mockRejectedValue(new Error('not_found')),
      readAsset: vi.fn().mockRejectedValue(new Error('not_found')),
      fetchFn: fetchAborted,
    });
    const abortedRes = await handlerAborted(
      { url: 'av-map://tiles/14/1/2.pbf', type: 'arrayBuffer' },
      ac,
    );
    expect((abortedRes.data as ArrayBuffer).byteLength).toBe(0);
    expect(fetchAborted).not.toHaveBeenCalled();
  });

  it('resolves cached offline style JSON or falls back to online style URL', async () => {
    const cached = await resolveMapStyle(
      'dark',
      vi.fn().mockResolvedValue('{"version":8,"sources":{},"layers":[]}'),
      'https://tiles.openfreemap.org/styles/dark',
    );
    expect(cached).toEqual({ version: 8, sources: {}, layers: [] });

    const missing = await resolveMapStyle(
      'light',
      vi.fn().mockResolvedValue(null),
      'https://tiles.openfreemap.org/styles/positron',
    );
    expect(missing).toBe('https://tiles.openfreemap.org/styles/positron');

    const broken = await resolveMapStyle(
      'light',
      vi.fn().mockResolvedValue('not-json'),
      'https://tiles.openfreemap.org/styles/positron',
    );
    expect(broken).toBe('https://tiles.openfreemap.org/styles/positron');
  });
});
