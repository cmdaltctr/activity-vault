// TanStack Query hooks and mutations for the profile training calendar (tasks 5.1, 5.2).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarEntry } from '../../../ipc/bindings/CalendarEntry';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import {
  deleteCalendarEntry,
  deleteWorkoutTemplate,
  getCalendarYearDays,
  getTrainingCalendar,
  listCalendarActivities,
  setCalendarEntry,
} from '../../../ipc/calendar';
import { IpcError } from '../../../ipc/invoke';
import { parseIsoDate, periodRange, type CalendarViewMode } from '../lib/dates';

const EMPTY_CALENDAR: TrainingCalendar = {
  version: 1,
  templates: [],
  entries: [],
};

const calendarStoreKey = (profileId: string) =>
  ['profile', profileId, 'calendar', 'store'] as const;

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

interface CalendarDataState {
  calendar: TrainingCalendar;
  activities: CalendarActivityRow[];
  yearDays: CalendarYearDay[];
  isLoading: boolean;
  error: Error | null;
  mutationError: string | null;
  clearMutationError: () => void;
  isMutating: boolean;
  saveEntry: (input: SetCalendarEntryInput) => Promise<CalendarEntry | null>;
  removeEntry: (entryId: string) => Promise<boolean>;
  removeTemplate: (templateId: string) => Promise<boolean>;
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
  const client = useQueryClient();
  const [mutationError, setMutationError] = useState<string | null>(null);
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

  const invalidateStore = () => client.invalidateQueries({ queryKey: calendarStoreKey(profileId) });

  const saveEntryMutation = useMutation({
    mutationFn: setCalendarEntry,
    onSuccess: invalidateStore,
  });

  const removeEntryMutation = useMutation({
    mutationFn: deleteCalendarEntry,
    onSuccess: invalidateStore,
  });

  const removeTemplateMutation = useMutation({
    mutationFn: deleteWorkoutTemplate,
    onSuccess: invalidateStore,
  });

  async function saveEntry(input: SetCalendarEntryInput): Promise<CalendarEntry | null> {
    setMutationError(null);
    try {
      return await saveEntryMutation.mutateAsync(input);
    } catch (err: unknown) {
      setMutationError(calendarErrorMessage(err, 'Could not save scheduled workout.'));
      return null;
    }
  }

  async function removeEntry(entryId: string): Promise<boolean> {
    setMutationError(null);
    try {
      await removeEntryMutation.mutateAsync(entryId);
      return true;
    } catch (err: unknown) {
      setMutationError(calendarErrorMessage(err, 'Could not remove scheduled workout.'));
      return false;
    }
  }

  async function removeTemplate(templateId: string): Promise<boolean> {
    setMutationError(null);
    try {
      await removeTemplateMutation.mutateAsync(templateId);
      return true;
    } catch (err: unknown) {
      setMutationError(calendarErrorMessage(err, 'Could not delete workout template.'));
      return false;
    }
  }

  const periodQuery = view === 'year' ? yearQuery : activitiesQuery;
  const error = storeQuery.error ?? periodQuery.error;
  const isLoading = storeQuery.isPending || periodQuery.isPending;
  const isMutating =
    saveEntryMutation.isPending ||
    removeEntryMutation.isPending ||
    removeTemplateMutation.isPending;

  return {
    calendar: storeQuery.data ?? EMPTY_CALENDAR,
    activities: activitiesQuery.data ?? [],
    yearDays: yearQuery.data ?? [],
    isLoading,
    error,
    mutationError,
    clearMutationError: () => {
      setMutationError(null);
    },
    isMutating,
    saveEntry,
    removeEntry,
    removeTemplate,
  };
}
