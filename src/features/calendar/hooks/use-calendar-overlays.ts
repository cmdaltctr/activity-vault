// The schedule dialog, the workout drawer and the sync dialog of the Calendar page: which one is
// open, and what saving or removing from it does.
import { useMemo, useState } from 'react';

import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import type { ScheduledCalendarItem } from '../lib/grid';
import type { useCalendarData } from './use-calendar-data';

export interface ScheduleModalState {
  date: string;
  templateId?: string;
  editingItem?: ScheduledCalendarItem;
}

function findScheduledItem(
  calendar: TrainingCalendar,
  entryId: string | null,
): ScheduledCalendarItem | null {
  if (entryId === null) return null;
  const entry = calendar.entries.find((e) => e.id === entryId);
  if (entry === undefined) return null;
  const template = calendar.templates.find((t) => t.id === entry.templateId);
  return template === undefined ? null : { entry, template };
}

export function useCalendarOverlays(
  data: ReturnType<typeof useCalendarData>,
  onOpenWorkouts: (templateId?: string) => void,
) {
  const [scheduleModal, setScheduleModal] = useState<ScheduleModalState | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [isSyncOpen, setIsSyncOpen] = useState(false);
  const selectedItem = useMemo(
    () => findScheduledItem(data.calendar, selectedEntryId),
    [data.calendar, selectedEntryId],
  );

  return {
    scheduleModal,
    selectedItem,
    isSyncOpen,
    openSchedule: (modal: ScheduleModalState) => {
      data.clearMutationError();
      setScheduleModal(modal);
    },
    closeSchedule: () => {
      setScheduleModal(null);
    },
    openDrawer: (item: ScheduledCalendarItem) => {
      data.clearMutationError();
      setSelectedEntryId(item.entry.id);
    },
    closeDrawer: () => {
      setSelectedEntryId(null);
    },
    openSync: () => {
      setIsSyncOpen(true);
    },
    closeSync: () => {
      setIsSyncOpen(false);
    },
    saveEntry: async (input: SetCalendarEntryInput) => {
      const saved = await data.saveEntry(input);
      if (saved !== null) setScheduleModal(null);
    },
    saveDrawerEntry: async (input: SetCalendarEntryInput) => {
      const saved = await data.saveEntry(input);
      if (saved !== null) setSelectedEntryId(null);
    },
    removeDrawerEntry: async (entryId: string) => {
      const removed = await data.removeEntry(entryId);
      if (removed) setSelectedEntryId(null);
    },
    editWorkout: (templateId: string) => {
      setSelectedEntryId(null);
      onOpenWorkouts(templateId);
    },
  };
}
