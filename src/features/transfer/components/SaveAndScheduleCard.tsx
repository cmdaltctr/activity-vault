// Quick save-as-template and schedule-to-calendar card inside the workout builder (task 5.4).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Card } from '@astryxdesign/core/Card';
import { DateInput, type DateInputEntryError } from '@astryxdesign/core/DateInput';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import { saveWorkoutTemplate, setCalendarEntry } from '../../../ipc/calendar';
import { IpcError } from '../../../ipc/invoke';
import { parseIsoDate, todayLocalDate } from '../../calendar/lib/dates';
import type { RouteLinkFields } from '../../calendar/lib/route-link';
import type { WorkoutInput } from '../lib/workout';

interface SaveAndScheduleCardProps {
  profileId: string;
  /** The workout to save, or `null` while its name or steps are invalid. */
  workout: WorkoutInput | null;
  /** The builder's default-route choice (ADR-025); none and no clear when absent. */
  routeFields?: RouteLinkFields;
  /** When set, saving updates this existing template in place instead of creating a new one. */
  editingTemplate?: { id: string; name: string } | null;
  onSavedTemplate?: (saved: SavedWorkoutTemplate) => void;
  onOpenCalendar?: (() => void) | undefined;
}

interface SavedOutcome {
  templateName: string;
  scheduledDate: string | null;
  wasUpdate: boolean;
}

function toIsoDate(value: string): ISODateString | null {
  try {
    parseIsoDate(value);
    return value as ISODateString;
  } catch {
    return null;
  }
}

function formatIpcError(err: unknown, fallback: string): string {
  return err instanceof IpcError ? err.message : fallback;
}

function resolveScheduleDate(
  rawInputValue: string | undefined,
  fallback: ISODateString,
): ISODateString | null {
  const trimmed = rawInputValue?.trim();
  if (trimmed === '') return null;
  if (trimmed !== undefined) return toIsoDate(trimmed);
  return fallback;
}

const NO_ROUTE_CHANGE: RouteLinkFields = { routeId: null, clearRoute: false };

async function saveAndPinWorkout(
  workout: WorkoutInput,
  routeFields: RouteLinkFields,
  date: ISODateString,
  templateId: string | null,
): Promise<{
  saved: SavedWorkoutTemplate | null;
  outcome: SavedOutcome | null;
  problem: string | null;
}> {
  let saved: SavedWorkoutTemplate;
  try {
    saved = await saveWorkoutTemplate({ id: templateId, ...workout, ...routeFields });
  } catch (err: unknown) {
    return {
      saved: null,
      outcome: null,
      problem: formatIpcError(err, 'Could not save workout template.'),
    };
  }
  try {
    // No route choice: the new entry copies the workout's default route (ADR-025).
    const entry = await setCalendarEntry({
      id: null,
      templateId: saved.id,
      date,
      routeId: null,
      clearRoute: false,
    });
    return {
      saved,
      outcome: {
        templateName: saved.name,
        scheduledDate: entry.date,
        wasUpdate: templateId !== null,
      },
      problem: null,
    };
  } catch (err: unknown) {
    const reason = formatIpcError(err, 'Could not schedule workout.');
    return {
      saved,
      outcome: null,
      problem: `Saved "${saved.name}", but could not schedule it: ${reason}`,
    };
  }
}

function SavedOutcomeBanner({
  outcome,
  onOpenCalendar,
}: {
  outcome: SavedOutcome;
  onOpenCalendar?: (() => void) | undefined;
}) {
  const verb = outcome.wasUpdate ? 'Updated' : 'Saved';
  const title =
    outcome.scheduledDate !== null
      ? `${verb} "${outcome.templateName}" and scheduled for ${outcome.scheduledDate}`
      : `${verb} "${outcome.templateName}" ${outcome.wasUpdate ? 'in' : 'to'} your workout templates`;
  const description =
    outcome.scheduledDate !== null
      ? 'Open Calendar to review your plan or sync scheduled workouts to your watch.'
      : 'Schedule it on any day from Calendar whenever you are ready.';
  return (
    <Banner
      status="success"
      collapsible={false}
      title={title}
      description={description}
      {...(onOpenCalendar === undefined
        ? {}
        : { endContent: <Button label="Open Calendar" size="sm" onClick={onOpenCalendar} /> })}
    />
  );
}

async function saveOnlyWorkout(
  workout: WorkoutInput,
  routeFields: RouteLinkFields,
  templateId: string | null,
): Promise<{
  saved: SavedWorkoutTemplate | null;
  outcome: SavedOutcome | null;
  problem: string | null;
}> {
  try {
    const saved = await saveWorkoutTemplate({ id: templateId, ...workout, ...routeFields });
    return {
      saved,
      outcome: {
        templateName: saved.name,
        scheduledDate: null,
        wasUpdate: templateId !== null,
      },
      problem: null,
    };
  } catch (err: unknown) {
    return {
      saved: null,
      outcome: null,
      problem: formatIpcError(err, 'Could not save workout template.'),
    };
  }
}

function useSaveAndSchedule(
  props: Omit<SaveAndScheduleCardProps, 'onOpenCalendar'>,
  readRawDate: () => string | undefined,
) {
  const {
    profileId,
    workout,
    routeFields = NO_ROUTE_CHANGE,
    editingTemplate = null,
    onSavedTemplate,
  } = props;
  const queryClient = useQueryClient();
  const [scheduleDate, setScheduleDate] = useState<ISODateString | undefined>(
    () => toIsoDate(todayLocalDate()) ?? undefined,
  );
  const [dateError, setDateError] = useState<DateInputEntryError | null>(null);
  const [savingMode, setSavingMode] = useState<'template' | 'schedule' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SavedOutcome | null>(null);

  const validDate =
    dateError === null && scheduleDate !== undefined ? toIsoDate(scheduleDate) : null;
  const isBusy = savingMode !== null;

  async function runSave(
    mode: 'template' | 'schedule',
    work: () => Promise<{
      saved: SavedWorkoutTemplate | null;
      outcome: SavedOutcome | null;
      problem: string | null;
    }>,
  ) {
    setProblem(null);
    setOutcome(null);
    setSavingMode(mode);
    try {
      const result = await work();
      if (result.saved !== null) onSavedTemplate?.(result.saved);
      await queryClient.invalidateQueries({ queryKey: ['profile', profileId, 'calendar'] });
      setOutcome(result.outcome);
      setProblem(result.problem);
    } finally {
      setSavingMode(null);
    }
  }

  async function onSaveTemplate() {
    if (workout === null || isBusy) return;
    await runSave('template', () =>
      saveOnlyWorkout(workout, routeFields, editingTemplate?.id ?? null),
    );
  }

  async function onSaveAndSchedule() {
    if (workout === null || validDate === null || isBusy) return;
    const resolvedDate = resolveScheduleDate(readRawDate(), validDate);
    if (resolvedDate === null) {
      setProblem('Enter a valid calendar date (YYYY-MM-DD) before scheduling.');
      return;
    }
    await runSave('schedule', () =>
      saveAndPinWorkout(workout, routeFields, resolvedDate, editingTemplate?.id ?? null),
    );
  }

  return {
    scheduleDate,
    savingMode,
    problem,
    outcome,
    isEditing: editingTemplate !== null,
    canSaveTemplate: workout !== null && !isBusy,
    canSaveAndSchedule: workout !== null && validDate !== null && !isBusy,
    onDateChange: (next: ISODateString | undefined) => {
      setScheduleDate(next);
      setProblem(null);
    },
    onDateErrorChange: (err: DateInputEntryError | null) => {
      setDateError(err);
      if (err !== null) setOutcome(null);
    },
    onSaveTemplate,
    onSaveAndSchedule,
  };
}

export function SaveAndScheduleCard({ onOpenCalendar, ...props }: SaveAndScheduleCardProps) {
  const dateInputRef = useRef<HTMLInputElement>(null);
  const state = useSaveAndSchedule(props, () => dateInputRef.current?.value);
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}>Save and schedule</Heading>
          <Text type="supporting" color="secondary">
            Store this workout in the open profile for reuse, or pin it to a calendar date before
            syncing to your watch.
          </Text>
        </VStack>
        <HStack gap={3} vAlign="end" wrap="wrap">
          <DateInput
            ref={dateInputRef}
            label="Schedule date"
            description="Calendar date (YYYY-MM-DD)."
            value={state.scheduleDate}
            format="system_date"
            weekStartsOn="mon"
            hasClear
            width={220}
            onChange={state.onDateChange}
            onEntryErrorChange={state.onDateErrorChange}
          />
          <Button
            label={state.savingMode === 'schedule' ? 'Saving...' : 'Save and schedule'}
            variant="primary"
            isDisabled={!state.canSaveAndSchedule}
            clickAction={state.onSaveAndSchedule}
          />
          <Button
            label={
              state.savingMode === 'template'
                ? 'Saving...'
                : state.isEditing
                  ? 'Update template'
                  : 'Save template'
            }
            variant="secondary"
            isDisabled={!state.canSaveTemplate}
            clickAction={state.onSaveTemplate}
          />
        </HStack>
        {state.problem !== null && (
          <Banner status="error" collapsible={false} title={state.problem} />
        )}
        {state.outcome !== null && (
          <SavedOutcomeBanner outcome={state.outcome} onOpenCalendar={onOpenCalendar} />
        )}
      </VStack>
    </Card>
  );
}
