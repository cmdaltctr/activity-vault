import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import type { WatchScheduleSupport } from '../../../ipc/bindings/WatchScheduleSupport';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import {
  decodeSchedule,
  encodeSchedule,
  localDateToFitTimestamp,
  MAX_WATCH_SCHEDULE_WORKOUTS,
  type ScheduleFitEntry,
} from '../../transfer/lib/schedule';
import { SyncCalendarDialog } from './SyncCalendarDialog';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Runner',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: false }],
};

const MOUNTED: WatchStatus = {
  unitId: 3_900_000_001,
  model: 'fenix 3 HR',
  ownerId: PROFILE.id,
  newFiles: 0,
  newMonitoringFiles: 0,
};

function makeTemplate(index: number): SavedWorkoutTemplate {
  return {
    id: `tpl-${String(index)}`,
    name: `Tempo ${String(index)}`,
    sport: 'running',
    notes: '',
    blocks: [
      {
        kind: 'step',
        stepType: 'active',
        notes: '',
        duration: { kind: 'time', seconds: 900 },
        target: { kind: 'open' },
      },
    ],
    serialNumber: 1000 + index,
    timeCreated: 1_165_000_000 + index,
    updatedAt: 1_796_000_000,
  };
}

const BASE_CALENDAR: TrainingCalendar = {
  version: 1,
  templates: [makeTemplate(1)],
  entries: [{ id: 'ent-1', templateId: 'tpl-1', date: '2026-12-10' }],
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function dialogButton(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No dialog button "${label}"`);
  return found;
}

describe('SyncCalendarDialog', () => {
  test('disables sync with clear notice when no watch is mounted', async () => {
    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[]}
        calendar={BASE_CALENDAR}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain('Plug in your watch');
    expect(dialogButton('Sync calendar to watch').getAttribute('aria-disabled')).toBe('true');
  });

  test('refuses sync cleanly when mounted watch does not support FIT_TYPE_7', async () => {
    const syncCalls: unknown[] = [];
    mockIPC((cmd) => {
      if (cmd === 'watch_schedule_support') {
        const reply: WatchScheduleSupport = {
          supported: false,
          reason: 'GarminDevice.xml does not declare FIT_TYPE_7 input to NEWFILES.',
          hasExistingSchedule: false,
        };
        return reply;
      }
      if (cmd === 'sync_training_calendar_to_watch') {
        syncCalls.push(cmd);
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });

    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        calendar={BASE_CALENDAR}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain('Watch does not support calendar sync');
    expect(document.body.textContent).toContain('FIT_TYPE_7');
    expect(dialogButton('Sync calendar to watch').getAttribute('aria-disabled')).toBe('true');
    expect(syncCalls).toHaveLength(0);
  });

  test('merges existing watch schedule, encodes valid FIT batch, and shows eject instructions', async () => {
    const externalEntry: ScheduleFitEntry = {
      manufacturer: 'garmin',
      product: 1,
      serialNumber: 99999,
      timeCreated: 1_160_000_000,
      completed: false,
      type: 'workout',
      scheduledTime: localDateToFitTimestamp('2026-12-12'),
    };
    const existingBytes = encodeSchedule([externalEntry]);
    let syncedPayload:
      { unitId: number; files: Array<{ name: string; bytes: number[] }> } | undefined;

    mockIPC((cmd, args) => {
      if (cmd === 'watch_schedule_support') {
        const reply: WatchScheduleSupport = {
          supported: true,
          reason: null,
          hasExistingSchedule: true,
        };
        return reply;
      }
      if (cmd === 'read_watch_schedule') {
        return Array.from(existingBytes);
      }
      if (cmd === 'sync_training_calendar_to_watch') {
        syncedPayload = args as { unitId: number; files: Array<{ name: string; bytes: number[] }> };
        return {
          written: [
            { originalName: 'Tempo_1.FIT', watchName: 'A1B2C3D4.FIT', bytes: 180 },
            { originalName: 'SCHEDULE.FIT', watchName: 'E5F6G7H8.FIT', bytes: 120 },
          ],
        };
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });

    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        calendar={BASE_CALENDAR}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain('Tempo_1.FIT');
    expect(document.body.textContent).toContain('SCHEDULE.FIT');
    expect(document.body.textContent).toContain('1 existing watch entry will be preserved');
    expect(document.body.textContent).not.toContain('will be removed');

    const syncBtn = dialogButton('Sync calendar to watch');
    expect(syncBtn.getAttribute('aria-disabled')).not.toBe('true');
    act(() => {
      syncBtn.click();
    });
    await settle();

    expect(syncedPayload?.unitId).toBe(MOUNTED.unitId);
    expect(syncedPayload?.files).toHaveLength(2);

    const workoutBytes = Uint8Array.from(syncedPayload?.files[0]?.bytes ?? []);
    expect(new Decoder(Stream.fromByteArray(workoutBytes)).checkIntegrity()).toBe(true);

    const scheduleBytes = Uint8Array.from(syncedPayload?.files[1]?.bytes ?? []);
    const decoded = decodeSchedule(scheduleBytes);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.entries.map((e) => e.serialNumber)).toEqual([1001, 99999]);
    }

    expect(document.body.textContent).toContain('A1B2C3D4.FIT');
    expect(document.body.textContent).toContain('Eject the watch cleanly from Finder');
  });

  test('removes watch entries of a deleted workout and counts only other entries as preserved', async () => {
    const watchEntry = (serialNumber: number, product: number, date: string): ScheduleFitEntry => ({
      manufacturer: 'garmin',
      product,
      serialNumber,
      timeCreated: 1_160_000_000,
      completed: false,
      type: 'workout',
      scheduledTime: localDateToFitTimestamp(date),
    });
    // Serial 1002 was a template of this profile, deleted after an earlier sync; serial 1001
    // (tpl-1) also has a past date from that sync.
    const existingBytes = encodeSchedule([
      watchEntry(1001, 1, '2026-12-05'),
      watchEntry(1002, 1, '2026-12-11'),
      watchEntry(99999, 65534, '2026-12-12'),
    ]);
    let scheduleBytes: number[] = [];
    mockIPC((cmd, args) => {
      if (cmd === 'watch_schedule_support') {
        return { supported: true, reason: null, hasExistingSchedule: true };
      }
      if (cmd === 'read_watch_schedule') return Array.from(existingBytes);
      if (cmd === 'sync_training_calendar_to_watch') {
        const { files } = args as { files: Array<{ name: string; bytes: number[] }> };
        scheduleBytes = files.at(-1)?.bytes ?? [];
        return { written: [] };
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });

    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        calendar={{ ...BASE_CALENDAR, deletedSerialNumbers: [1002] }}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain('1 existing watch entry will be preserved');
    expect(document.body.textContent).toContain(
      '2 earlier entries from Activity Vault (past, moved or deleted workouts) will be removed',
    );
    act(() => {
      dialogButton('Sync calendar to watch').click();
    });
    await settle();

    const decoded = decodeSchedule(Uint8Array.from(scheduleBytes));
    expect(decoded.ok && decoded.entries.map((e) => e.serialNumber)).toEqual([1001, 99999]);
  });

  test('warns on corrupt existing SCHEDULE.FIT and requires confirmation before overwriting', async () => {
    let syncCalls = 0;
    mockIPC((cmd) => {
      if (cmd === 'watch_schedule_support') {
        return { supported: true, reason: null, hasExistingSchedule: true };
      }
      if (cmd === 'read_watch_schedule') {
        return [1, 2, 3, 4]; // Corrupt non-FIT bytes
      }
      if (cmd === 'sync_training_calendar_to_watch') {
        syncCalls += 1;
        return {
          written: [
            { originalName: 'Tempo_1.FIT', watchName: 'AAAA1111.FIT', bytes: 180 },
            { originalName: 'SCHEDULE.FIT', watchName: 'BBBB2222.FIT', bytes: 100 },
          ],
        };
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });

    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        calendar={BASE_CALENDAR}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain('Existing watch schedule could not be read');
    expect(dialogButton('Sync calendar to watch').getAttribute('aria-disabled')).toBe('true');

    const checkbox = document.body.querySelector<HTMLInputElement>('dialog input[type="checkbox"]');
    expect(checkbox).not.toBeNull();
    act(() => {
      checkbox?.click();
    });
    await settle();

    const syncBtn = dialogButton('Sync calendar to watch');
    expect(syncBtn.getAttribute('aria-disabled')).not.toBe('true');
    act(() => {
      syncBtn.click();
    });
    await settle();

    expect(syncCalls).toBe(1);
    expect(document.body.textContent).toContain('Eject the watch cleanly from Finder');
  });

  test('warns when distinct upcoming workouts exceed the 20-workout watch limit and surfaces IPC errors', async () => {
    const count = MAX_WATCH_SCHEDULE_WORKOUTS + 1;
    const templates = Array.from({ length: count }, (_, idx) => makeTemplate(idx + 1));
    const entries = templates.map((t, idx) => ({
      id: `ent-${String(idx + 1)}`,
      templateId: t.id,
      date: `2026-12-${String(10 + (idx % 20)).padStart(2, '0')}`,
    }));

    mockIPC((cmd) => {
      if (cmd === 'watch_schedule_support') {
        return { supported: true, reason: null, hasExistingSchedule: false };
      }
      if (cmd === 'sync_training_calendar_to_watch') {
        return throwValue({
          kind: 'invalid_input',
          message: 'An update is ready to restart. Finish restarting before writing to a watch.',
        });
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });

    await render(
      <SyncCalendarDialog
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        calendar={{ version: 1, templates, entries }}
        today="2026-12-07"
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(document.body.textContent).toContain(
      `More than ${String(MAX_WATCH_SCHEDULE_WORKOUTS)} distinct workouts scheduled`,
    );

    act(() => {
      dialogButton('Sync calendar to watch').click();
    });
    await settle();

    expect(document.body.textContent).toContain('An update is ready to restart');
  });
});
