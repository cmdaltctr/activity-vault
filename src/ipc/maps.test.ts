import { Channel } from '@tauri-apps/api/core';
import { describe, expect, it } from 'vitest';

import type { Bbox } from './bindings/Bbox';
import {
  cancelMapDownload,
  deleteMapPack,
  downloadMapPack,
  getOfflineMapStyle,
  listMapPacks,
  mapDownloadActive,
  readOfflineMapAsset,
  readOfflineMapTile,
  searchMapPlaces,
} from './maps';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const PACK_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const BBOX: Bbox = { minLon: -3.3, minLat: 55.89, maxLon: -3.1, maxLat: 55.99 };

const cases: WrapperCase[] = [
  [
    'searchMapPlaces',
    () => searchMapPlaces('Edinburgh'),
    'search_map_places',
    { query: 'Edinburgh' },
  ],
  [
    'downloadMapPack',
    () =>
      downloadMapPack({
        name: 'Edinburgh',
        region: 'Scotland',
        country: 'United Kingdom',
        bbox: BBOX,
      }),
    'download_map_pack',
    {
      name: 'Edinburgh',
      region: 'Scotland',
      country: 'United Kingdom',
      bbox: BBOX,
      onProgress: expect.any(Channel) as unknown,
    },
  ],
  ['cancelMapDownload', () => cancelMapDownload(), 'cancel_map_download', {}],
  ['mapDownloadActive', () => mapDownloadActive(), 'map_download_active', {}],
  ['listMapPacks', () => listMapPacks(), 'list_map_packs', {}],
  ['deleteMapPack', () => deleteMapPack(PACK_ID), 'delete_map_pack', { id: PACK_ID }],
  [
    'getOfflineMapStyle',
    () => getOfflineMapStyle('dark'),
    'get_offline_map_style',
    { appearance: 'dark' },
  ],
  [
    'readOfflineMapTile',
    () => readOfflineMapTile(14, 8046, 5105),
    'read_offline_map_tile',
    { z: 14, x: 8046, y: 5105 },
  ],
  [
    'readOfflineMapAsset',
    () => readOfflineMapAsset('sprites/ofm.json'),
    'read_offline_map_asset',
    { path: 'sprites/ofm.json' },
  ],
];

describe('maps IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('surfaces update_pending from downloadMapPack', async () => {
    await expectIpcError(() => downloadMapPack({ name: 'Edinburgh', bbox: BBOX }), {
      kind: 'update_pending',
      message: 'An update is being installed',
    });
  });

  it('surfaces not_found from readOfflineMapTile', async () => {
    await expectIpcError(() => readOfflineMapTile(14, 1, 1), {
      kind: 'not_found',
      message: 'Tile not found in saved offline maps.',
    });
  });
});
