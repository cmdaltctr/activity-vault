// TanStack Query hooks and mutations for the profile training calendar (tasks 5.1, 5.2).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarEntry } from '../../../ipc/bindings/CalendarEntry';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import {
  deleteCalendarEntry,
  deleteWorkoutTemplate,
  getCalendarYearDays,
  getTrainingCalendar,
  listCalendarActivities,
  saveWorkoutTemplate,
  setCalendarEntry,
} from '../../../ipc/calendar';
import { IpcError } from '../../../ipc/invoke';
import { listSavedRoutes } from '../../../ipc/routes';
import { parseIsoDate, periodRange, type CalendarViewMode } from '../lib/dates';

const EMPTY_CALENDAR: TrainingCalendar = {
  version: 1,
  templates: [],
  entries: [],
};

const calendarStoreKey = (profileId: string) =>
  ['profile', profileId, 'calendar', 'store'] as const;

const savedRoutesKey = (profileId: string) => ['profile', profileId, 'routes', 'picker'] as const;

const calendarActivitiesKey = (profileId: string, startDate: string, endDate: string) =>
  ['profile', profileId, 'calendar', 'activities', startDate, endDate] as const;

const calendarYearKey = (profileId: string, year: number) =>
  ['profile', profileId, 'calendar', 'year', year] as const;

/** Converts an IPC or JS error into a plain-English message with fallback. */
export function calendarErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof IpcError) return err.message;
  if (err instanceof Error && err.message.length > 0) return err.message;
  return fallback;
}

interface CalendarMutations {
  mutationError: string | null;
  clearMutationError: () => void;
  isMutating: boolean;
  saveEntry: (input: SetCalendarEntryInput) => Promise<CalendarEntry | null>;
  saveTemplate: (input: SaveWorkoutTemplateInput) => Promise<SavedWorkoutTemplate | null>;
  removeEntry: (entryId: string) => Promise<boolean>;
  removeTemplate: (templateId: string) => Promise<boolean>;
}

function useCalendarMutations(profileId: string): CalendarMutations {
  const client = useQueryClient();
  const [mutationError, setMutationError] = useState<string | null>(null);
  const onSuccess = () => client.invalidateQueries({ queryKey: calendarStoreKey(profileId) });

  const saveEntryMutation = useMutation({ mutationFn: setCalendarEntry, onSuccess });
  const saveTemplateMutation = useMutation({ mutationFn: saveWorkoutTemplate, onSuccess });
  const removeEntryMutation = useMutation({ mutationFn: deleteCalendarEntry, onSuccess });
  const removeTemplateMutation = useMutation({ mutationFn: deleteWorkoutTemplate, onSuccess });

  async function run<T>(action: () => Promise<T>, fallback: string): Promise<T | null> {
    setMutationError(null);
    try {
      return await action();
    } catch (err: unknown) {
      setMutationError(calendarErrorMessage(err, fallback));
      return null;
    }
  }

  return {
    mutationError,
    clearMutationError: () => {
      setMutationError(null);
    },
    isMutating:
      saveEntryMutation.isPending ||
      saveTemplateMutation.isPending ||
      removeEntryMutation.isPending ||
      removeTemplateMutation.isPending,
    saveEntry: (input) =>
      run(() => saveEntryMutation.mutateAsync(input), 'Could not save scheduled workout.'),
    saveTemplate: (input) =>
      run(() => saveTemplateMutation.mutateAsync(input), 'Could not save workout template.'),
    removeEntry: async (entryId) =>
      (await run(async () => {
        await removeEntryMutation.mutateAsync(entryId);
        return true;
      }, 'Could not remove scheduled workout.')) === true,
    removeTemplate: async (templateId) =>
      (await run(async () => {
        await removeTemplateMutation.mutateAsync(templateId);
        return true;
      }, 'Could not delete workout template.')) === true,
  };
}

interface CalendarDataState extends CalendarMutations {
  calendar: TrainingCalendar;
  /**
   * Rows dated in the loaded range, plus every other leg of a multisport file with a leg in it,
   * which may be dated outside the range (D9). The grid builders read only the dates on screen.
   */
  activities: CalendarActivityRow[];
  /** Saved routes a schedule entry can link to; empty while loading or when they fail to load. */
  routes: SavedRouteSummary[];
  yearDays: CalendarYearDay[];
  isLoading: boolean;
  error: Error | null;
}

/**
 * Loads the profile's training calendar store and either range activities (`week`/`month`)
 * or yearly day summaries (`year`), plus invalidating schedule/template mutations.
 */
export function useCalendarData(
  profileId: string,
  view: CalendarViewMode,
  anchor: string,
): CalendarDataState {
  const { year } = parseIsoDate(anchor);
  const range = periodRange(anchor, view);

  const storeQuery = useQuery({
    queryKey: calendarStoreKey(profileId),
    queryFn: getTrainingCalendar,
  });

  const activitiesQuery = useQuery({
    queryKey: calendarActivitiesKey(profileId, range.startDate, range.endDate),
    queryFn: () => listCalendarActivities(range.startDate, range.endDate),
    enabled: view !== 'year',
  });

  const yearQuery = useQuery({
    queryKey: calendarYearKey(profileId, year),
    queryFn: () => getCalendarYearDays(year),
    enabled: view === 'year',
  });

  const routesQuery = useQuery({
    queryKey: savedRoutesKey(profileId),
    queryFn: listSavedRoutes,
  });

  const mutations = useCalendarMutations(profileId);
  const periodQuery = view === 'year' ? yearQuery : activitiesQuery;

  return {
    calendar: storeQuery.data ?? EMPTY_CALENDAR,
    activities: activitiesQuery.data ?? [],
    routes: routesQuery.data ?? [],
    yearDays: yearQuery.data ?? [],
    isLoading: storeQuery.isPending || periodQuery.isPending,
    error: storeQuery.error ?? periodQuery.error,
    ...mutations,
  };
}
