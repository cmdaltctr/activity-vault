// Watch schedule capability check, read-only SCHEDULE.FIT merge, and batch NEWFILES sync (task 5.3).
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import type { WatchScheduleSupport } from '../../../ipc/bindings/WatchScheduleSupport';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import {
  readWatchSchedule,
  syncTrainingCalendarToWatch,
  watchScheduleSupport,
  type ScheduleSyncFileInput,
} from '../../../ipc/calendar';
import {
  decodeSchedule,
  encodeSchedule,
  planScheduleSync,
  type ScheduleFitEntry,
  type ScheduleSyncPlan,
  type SchedulableWorkoutTemplate,
} from '../../transfer/lib/schedule';
import { encodeWorkout, type WorkoutInput } from '../../transfer/lib/workout';
import { useWatchTarget, type WatchTargetState } from '../../watch/hooks/use-watch-target';
import { calendarErrorMessage } from './use-calendar-data';

const WORKOUT_SPORTS = new Set<WorkoutInput['sport']>([
  'running',
  'cycling',
  'walking',
  'hiking',
  'swimming',
  'generic',
]);

type ExistingScheduleState =
  | { kind: 'none' }
  | { kind: 'ok'; entries: ScheduleFitEntry[] }
  | { kind: 'corrupt'; reason: string };

export interface CalendarSyncState {
  target: WatchTargetState;
  support: WatchScheduleSupport | undefined;
  checkingWatch: boolean;
  watchCheckError: string | null;
  existingSchedule: ExistingScheduleState;
  /** Existing watch entries from other sources that the sync keeps. */
  preservedExternalCount: number;
  /** Existing watch entries this app wrote for past, moved or deleted workouts that it drops. */
  removedOwnedCount: number;
  plan: ScheduleSyncPlan;
  previewFileNames: string[];
  confirmOverwriteCorrupt: boolean;
  setConfirmOverwriteCorrupt: (checked: boolean) => void;
  canSync: boolean;
  syncing: boolean;
  problem: string | null;
  outcome: WriteOutcome | null;
  runSync: () => Promise<void>;
}

function toWorkoutSport(sportKey: string): WorkoutInput['sport'] {
  return WORKOUT_SPORTS.has(sportKey as WorkoutInput['sport'])
    ? (sportKey as WorkoutInput['sport'])
    : 'generic';
}

function toSchedulableTemplate(template: SavedWorkoutTemplate): SchedulableWorkoutTemplate {
  return {
    id: template.id,
    name: template.name,
    sport: toWorkoutSport(template.sport),
    notes: template.notes,
    blocks: template.blocks,
    serialNumber: template.serialNumber,
    timeCreated: template.timeCreated,
  };
}

function workoutFileName(name: string): string {
  const safe = name.trim().replaceAll(/[^A-Za-z0-9_-]+/g, '_');
  return `${safe.length > 0 ? safe.slice(0, 24) : 'workout'}.FIT`;
}

function buildSyncFiles(plan: ScheduleSyncPlan): ScheduleSyncFileInput[] {
  return [
    ...plan.workouts.map((workout) => ({
      name: workoutFileName(workout.name),
      bytes: encodeWorkout(workout, {
        serialNumber: workout.serialNumber,
        timeCreated: workout.timeCreated,
      }),
    })),
    { name: 'SCHEDULE.FIT', bytes: encodeSchedule(plan.mergedEntries) },
  ];
}

function resolveExistingSchedule(
  shouldRead: boolean,
  rawBytes: Uint8Array | null | undefined,
): ExistingScheduleState {
  if (!shouldRead || rawBytes === undefined || rawBytes === null) {
    return { kind: 'none' };
  }
  const decoded = decodeSchedule(rawBytes);
  return decoded.ok
    ? { kind: 'ok', entries: decoded.entries }
    : { kind: 'corrupt', reason: decoded.reason };
}

function computePlan(
  calendar: TrainingCalendar,
  today: string,
  existingSchedule: ExistingScheduleState,
): ScheduleSyncPlan {
  const templates = calendar.templates.map(toSchedulableTemplate);
  const assignments = calendar.entries.map((entry) => ({
    date: entry.date,
    workoutId: entry.templateId,
  }));
  const existingWatchEntries = existingSchedule.kind === 'ok' ? existingSchedule.entries : [];
  return planScheduleSync({
    templates,
    assignments,
    fromDate: today,
    existingWatchEntries,
    deletedSerialNumbers: calendar.deletedSerialNumbers ?? [],
  });
}

function isSyncReady(checks: {
  isMounted: boolean;
  checkingWatch: boolean;
  watchCheckError: string | null;
  supported: boolean;
  existingKind: ExistingScheduleState['kind'];
  confirmOverwriteCorrupt: boolean;
  entryCount: number;
  syncing: boolean;
  hasOutcome: boolean;
}): boolean {
  if (!checks.isMounted || checks.checkingWatch || checks.watchCheckError !== null) return false;
  if (!checks.supported || checks.syncing || checks.hasOutcome) return false;
  if (checks.entryCount === 0) return false;
  return checks.existingKind !== 'corrupt' || checks.confirmOverwriteCorrupt;
}

function useWatchScheduleQueries(profileId: string, target: WatchTargetState) {
  const supportQuery = useQuery({
    queryKey: ['profile', profileId, 'calendar', 'watch-support', target.unitId],
    queryFn: () => watchScheduleSupport(target.unitId),
    enabled: target.isMounted,
  });

  const shouldReadExisting =
    target.isMounted &&
    supportQuery.data?.supported === true &&
    supportQuery.data.hasExistingSchedule;

  const existingQuery = useQuery({
    queryKey: ['profile', profileId, 'calendar', 'watch-schedule', target.unitId],
    queryFn: () => readWatchSchedule(target.unitId),
    enabled: shouldReadExisting,
  });

  const existingSchedule = useMemo(
    () => resolveExistingSchedule(shouldReadExisting, existingQuery.data),
    [shouldReadExisting, existingQuery.data],
  );
  const checkingWatch =
    target.isMounted && (supportQuery.isPending || (shouldReadExisting && existingQuery.isPending));
  const rawCheckError = supportQuery.error ?? existingQuery.error;
  const watchCheckError =
    rawCheckError === null
      ? null
      : calendarErrorMessage(rawCheckError, 'Could not inspect the mounted watch.');

  return {
    support: supportQuery.data,
    existingSchedule,
    checkingWatch,
    watchCheckError,
  };
}

/**
 * Coordinates watch capability detection, read-only `SCHEDULE.FIT` decoding, sync batch
 * previewing, and `sync_training_calendar_to_watch` execution for the open profile.
 */
export function useCalendarSync({
  profile,
  mountedWatches,
  calendar,
  today,
}: {
  profile: Profile;
  mountedWatches: WatchStatus[];
  calendar: TrainingCalendar;
  today: string;
}): CalendarSyncState {
  const target = useWatchTarget(profile.watches, mountedWatches);
  const [confirmedUnitId, setConfirmedUnitId] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);

  const watch = useWatchScheduleQueries(profile.id, target);
  const plan = useMemo(
    () => computePlan(calendar, today, watch.existingSchedule),
    [calendar, today, watch.existingSchedule],
  );
  const previewFileNames = useMemo(
    () =>
      plan.localEntries.length === 0
        ? []
        : [...plan.workouts.map((w) => workoutFileName(w.name)), 'SCHEDULE.FIT'],
    [plan.localEntries.length, plan.workouts],
  );

  const confirmOverwriteCorrupt = confirmedUnitId === target.unitId && target.unitId !== 0;
  const canSync = isSyncReady({
    isMounted: target.isMounted,
    checkingWatch: watch.checkingWatch,
    watchCheckError: watch.watchCheckError,
    supported: watch.support?.supported === true,
    existingKind: watch.existingSchedule.kind,
    confirmOverwriteCorrupt,
    entryCount: plan.localEntries.length,
    syncing,
    hasOutcome: outcome !== null,
  });

  async function runSync(): Promise<void> {
    if (!canSync) return;
    setProblem(null);
    setSyncing(true);
    try {
      setOutcome(await syncTrainingCalendarToWatch(target.unitId, buildSyncFiles(plan)));
    } catch (err: unknown) {
      setProblem(calendarErrorMessage(err, 'Could not sync calendar to watch.'));
    } finally {
      setSyncing(false);
    }
  }

  return {
    target,
    support: watch.support,
    checkingWatch: watch.checkingWatch,
    watchCheckError: watch.watchCheckError,
    existingSchedule: watch.existingSchedule,
    preservedExternalCount: plan.preservedWatchEntries,
    removedOwnedCount: plan.removedWatchEntries,
    plan,
    previewFileNames,
    confirmOverwriteCorrupt,
    setConfirmOverwriteCorrupt: (checked: boolean) => {
      setConfirmedUnitId(checked ? target.unitId : null);
    },
    canSync,
    syncing,
    problem,
    outcome,
    runSync,
  };
}
