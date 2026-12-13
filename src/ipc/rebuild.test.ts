import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import type { ParsedActivity } from './bindings/ParsedActivity';
import type { ParsedMonitoring } from './bindings/ParsedMonitoring';
import {
  abortRebuild,
  beginRebuild,
  commitRebuild,
  insertRebuiltFile,
  insertRebuiltJson,
  insertRebuiltMonitoring,
  readRebuildFile,
  skipRebuiltFile,
} from './rebuild';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SESSION = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
// Only their identity matters: the wrapper passes the legs on unchanged.
const legs = [{ sport: 'running' }, { sport: 'cycling' }] as ParsedActivity[];
const parsedMonitoring = {
  deviceSerial: 1,
  days: [],
  hrSamples: [],
  stepBuckets: [],
} as unknown as ParsedMonitoring;

const cases: WrapperCase[] = [
  ['beginRebuild', () => beginRebuild(ID), 'begin_rebuild', { id: ID }],
  [
    'readRebuildFile',
    () => readRebuildFile(SESSION, 4),
    'read_rebuild_file',
    { sessionId: SESSION, index: 4 },
  ],
  [
    'insertRebuiltFile',
    () => insertRebuiltFile(SESSION, 4, legs),
    'insert_rebuilt_file',
    { sessionId: SESSION, index: 4, activities: legs },
  ],
  [
    'insertRebuiltMonitoring',
    () => insertRebuiltMonitoring(SESSION, 4, parsedMonitoring),
    'insert_rebuilt_monitoring',
    { sessionId: SESSION, index: 4, parsed: parsedMonitoring },
  ],
  [
    'insertRebuiltJson',
    () => insertRebuiltJson(SESSION, 6),
    'insert_rebuilt_json',
    { sessionId: SESSION, index: 6 },
  ],
  [
    'skipRebuiltFile',
    () => skipRebuiltFile(SESSION, 5, 'not_activity'),
    'skip_rebuilt_file',
    { sessionId: SESSION, index: 5, status: 'not_activity' },
  ],
  ['commitRebuild', () => commitRebuild(SESSION), 'commit_rebuild', { sessionId: SESSION }],
  ['abortRebuild', () => abortRebuild(SESSION), 'abort_rebuild', { sessionId: SESSION }],
];

describe('rebuild wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('readRebuildFile returns the bytes as an ArrayBuffer', async () => {
    const bytes = new Uint8Array([14, 16]).buffer;
    mockIPC(() => bytes);
    await expect(readRebuildFile(SESSION, 0)).resolves.toBe(bytes);
  });

  it('passes a queued update on as an IpcError', async () => {
    await expectIpcError(() => beginRebuild(ID), {
      kind: 'update_pending',
      message: 'An update is being installed.',
    });
  });
});
