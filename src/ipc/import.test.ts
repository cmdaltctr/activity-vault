import { Channel } from '@tauri-apps/api/core';
import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import type { ImportProgress } from './bindings/ImportProgress';
import type { ParsedActivity } from './bindings/ParsedActivity';
import type { ParsedMonitoring } from './bindings/ParsedMonitoring';
import {
  endImport,
  importJsonFile,
  readImportFile,
  saveImportFile,
  saveImportMonitoring,
  skipImportFile,
  startImport,
} from './import';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e';
const noProgress = (): void => undefined;
// Only their identity matters: the wrapper passes the legs on unchanged.
const legs = [{ sport: 'running' }, { sport: 'cycling' }] as ParsedActivity[];
const parsedMonitoring = {
  deviceSerial: 1,
  days: [],
  hrSamples: [],
  stepBuckets: [],
} as unknown as ParsedMonitoring;

// Tauri reads camelCase keys into snake_case Rust arguments: `sessionId` reaches `session_id`
// and `onProgress` reaches `on_progress`.
const cases: WrapperCase[] = [
  [
    'startImport (folder)',
    () => startImport({ kind: 'folder' }, noProgress),
    'start_import',
    { source: { kind: 'folder' }, onProgress: expect.any(Channel) as unknown },
  ],
  [
    'startImport (watch)',
    () => startImport({ kind: 'watch', unitId: 3000000001 }, noProgress),
    'start_import',
    { source: { kind: 'watch', unitId: 3000000001 }, onProgress: expect.any(Channel) as unknown },
  ],
  [
    'readImportFile',
    () => readImportFile(SESSION, 2),
    'read_import_file',
    { sessionId: SESSION, index: 2 },
  ],
  [
    'saveImportFile',
    () => saveImportFile(SESSION, 2, legs),
    'save_import_file',
    { sessionId: SESSION, index: 2, activities: legs },
  ],
  [
    'importJsonFile',
    () => importJsonFile(SESSION, 3),
    'import_json_file',
    { sessionId: SESSION, index: 3 },
  ],
  [
    'saveImportMonitoring',
    () => saveImportMonitoring(SESSION, 2, parsedMonitoring),
    'save_import_monitoring',
    { sessionId: SESSION, index: 2, parsed: parsedMonitoring },
  ],
  [
    'skipImportFile',
    () => skipImportFile(SESSION, 3, 'damaged'),
    'skip_import_file',
    { sessionId: SESSION, index: 3, status: 'damaged' },
  ],
  ['endImport', () => endImport(SESSION), 'end_import', { sessionId: SESSION }],
];

describe('import wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('startImport hands its progress callback to the channel', async () => {
    let sent: unknown;
    mockIPC((_cmd, payload) => {
      sent = (payload as { onProgress: unknown }).onProgress;
      return null;
    });
    const seen: ImportProgress[] = [];
    const onProgress = (progress: ImportProgress): void => {
      seen.push(progress);
    };
    await expect(startImport({ kind: 'zip' }, onProgress)).resolves.toBeNull();
    expect(sent).toBeInstanceOf(Channel);
    (sent as Channel<ImportProgress>).onmessage({ done: 1, total: 4 });
    expect(seen).toEqual([{ done: 1, total: 4 }]);
  });

  it('readImportFile returns the bytes as an ArrayBuffer', async () => {
    const bytes = new Uint8Array([14, 16, 1]).buffer;
    mockIPC(() => bytes);
    await expect(readImportFile(SESSION, 0)).resolves.toBe(bytes);
  });

  it('passes a queued update on as an IpcError', async () => {
    await expectIpcError(() => startImport({ kind: 'folder' }, noProgress), {
      kind: 'update_pending',
      message: 'An update is being installed.',
    });
  });
});
