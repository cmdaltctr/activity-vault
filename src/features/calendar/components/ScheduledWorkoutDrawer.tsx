// Right-hand inspector drawer for a scheduled workout on the Calendar page:
// lets the owner edit the scheduled date/template or remove the entry in place,
// sends the workout (and its linked route as a course) to the watch, reads the full workout
// overview and step list, and jumps to Workouts to edit the template.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Card } from '@astryxdesign/core/Card';
import { DateInput, type DateInputEntryError } from '@astryxdesign/core/DateInput';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { monthShort } from '../../../shared/lib/dates';
import { sportName } from '../../../shared/lib/sports';
import { SummaryRow } from '../../transfer/components/SummaryRow';
import { StepAccent } from '../../transfer/components/workout-graphics';
import { WorkoutOverview } from '../../transfer/components/WorkoutOverview';
import {
  stepTypeLabel,
  toWorkoutSport,
  type WorkoutBlock,
  type WorkoutSport,
  type WorkoutStep,
} from '../../transfer/lib/workout';
import { stepColour, stepSummary } from '../../transfer/lib/workout-summary';
import { useCalendarRoutes } from '../hooks/calendar-routes';
import { useRouteChoice } from '../hooks/use-route-choice';
import { parseIsoDate, WEEKDAY_LABELS } from '../lib/dates';
import type { ScheduledCalendarItem } from '../lib/grid';
import { linkedRouteName } from '../lib/route-link';
import { RouteChip } from './RouteChip';
import { RouteSelector } from './RouteSelector';
import { ScheduledWorkoutSend } from './ScheduledWorkoutSend';

interface ScheduledWorkoutDrawerProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  item: ScheduledCalendarItem;
  templates: SavedWorkoutTemplate[];
  isSaving: boolean;
  error: string | null;
  onSaveSchedule: (input: SetCalendarEntryInput) => Promise<void>;
  onRemove: (entryId: string) => Promise<void>;
  onEditWorkout: (templateId: string) => void;
  onClose: () => void;
}

/** The linked route's chip, with no row at all when there is no link or the route is gone. */
function LinkedRouteRow({ routeId }: { routeId: string | null | undefined }) {
  const { routes } = useCalendarRoutes();
  if (linkedRouteName(routes, routeId) === null) return null;
  return (
    <HStack>
      <RouteChip routeId={routeId} />
    </HStack>
  );
}

function formatReadableDate(iso: string): string {
  try {
    const { year, month, day } = parseIsoDate(iso);
    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    const weekday = WEEKDAY_LABELS[(d.getUTCDay() + 6) % 7] ?? '';
    return `${weekday}, ${String(day)} ${monthShort(month)} ${String(year)}`;
  } catch {
    return iso;
  }
}

function toIsoDate(value: string): ISODateString | null {
  try {
    parseIsoDate(value);
    return value as ISODateString;
  } catch {
    return null;
  }
}

function ReadOnlyStepCard({ step, sport }: { step: WorkoutStep; sport: WorkoutSport }) {
  const notes = step.notes.trim();
  return (
    <Card elevation="low" padding={3}>
      <HStack gap={3} vAlign="stretch">
        <StepAccent colour={stepColour(step.stepType)} />
        <VStack gap={1.5} width="100%">
          <Text weight="semibold">{stepTypeLabel(step.stepType, sport)}</Text>
          <SummaryRow items={stepSummary(step, sport)} />
          {notes.length > 0 && (
            <Text type="supporting" color="secondary">
              {notes}
            </Text>
          )}
        </VStack>
      </HStack>
    </Card>
  );
}

function ReadOnlyBlock({ block, sport }: { block: WorkoutBlock; sport: WorkoutSport }) {
  if (block.kind === 'step') {
    return <ReadOnlyStepCard step={block} sport={sport} />;
  }
  const times = block.repeatCount === 1 ? '1 time' : `${String(block.repeatCount)} times`;
  return (
    <Card variant="muted" padding={3} elevation="none">
      <VStack gap={2}>
        <Text type="supporting" weight="semibold" color="secondary">
          {`Repeat ${times}`}
        </Text>
        {block.steps.map((step, index) => (
          <ReadOnlyStepCard key={index} step={step} sport={sport} />
        ))}
      </VStack>
    </Card>
  );
}

function WorkoutDetailsPreview({ template }: { template: SavedWorkoutTemplate }) {
  const workoutSport = toWorkoutSport(template.sport);
  const notes = template.notes.trim();
  return (
    <>
      {notes.length > 0 && (
        <Card elevation="low" padding={4}>
          <VStack gap={1.5}>
            <Heading level={3}>Notes</Heading>
            <Text type="supporting" color="secondary">
              {notes}
            </Text>
          </VStack>
        </Card>
      )}
      <Card elevation="low" padding={4}>
        <VStack gap={2}>
          <Heading level={3}>Overview</Heading>
          <WorkoutOverview blocks={template.blocks} sport={workoutSport} />
        </VStack>
      </Card>
      <VStack gap={2}>
        <Heading level={3}>Steps</Heading>
        {template.blocks.map((block, index) => (
          <ReadOnlyBlock key={index} block={block} sport={workoutSport} />
        ))}
      </VStack>
    </>
  );
}

function resolveUpdatedDate(
  date: ISODateString | undefined,
  dateError: DateInputEntryError | null,
): ISODateString | null {
  return dateError === null && date !== undefined ? toIsoDate(date) : null;
}

function canSaveSchedule(
  entry: ScheduledCalendarItem['entry'],
  templateId: string,
  validDate: ISODateString | null,
  isRouteChanged: boolean,
  isSaving: boolean,
): boolean {
  if (isSaving || validDate === null || templateId.length === 0) return false;
  return validDate !== entry.date || templateId !== entry.templateId || isRouteChanged;
}

function ScheduleSection({
  item,
  templates,
  templateId,
  isSaving,
  error,
  onTemplateChange,
  onSave,
  onRemove,
}: {
  item: ScheduledCalendarItem;
  templates: SavedWorkoutTemplate[];
  templateId: string;
  isSaving: boolean;
  error: string | null;
  onTemplateChange: (next: string) => void;
  onSave: (input: SetCalendarEntryInput) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [date, setDate] = useState<ISODateString | undefined>(
    () => toIsoDate(item.entry.date) ?? undefined,
  );
  const [dateError, setDateError] = useState<DateInputEntryError | null>(null);
  const validDate = resolveUpdatedDate(date, dateError);
  const route = useRouteChoice(item.entry.routeId);
  const canSave = canSaveSchedule(item.entry, templateId, validDate, route.isChanged, isSaving);
  const templateOptions = templates.map((t) => ({
    value: t.id,
    label: `${t.name} (${sportName(t.sport)})`,
  }));

  async function handleSave() {
    if (validDate === null) return;
    await onSave({ id: item.entry.id, templateId, date: validDate, ...route.fields });
  }

  return (
    <Card variant="muted" padding={4} elevation="none">
      <VStack gap={3}>
        <Heading level={3}>Schedule</Heading>
        <DateInput
          label="Scheduled date"
          value={date}
          format="system_date"
          weekStartsOn="mon"
          width="100%"
          onChange={setDate}
          onEntryErrorChange={setDateError}
        />
        {templateOptions.length > 1 && (
          <Selector
            label="Workout"
            value={templateId}
            options={templateOptions}
            onChange={onTemplateChange}
          />
        )}
        <RouteSelector routes={route.routes} value={route.value} onChange={route.onChange} />
        <HStack gap={2} wrap="wrap">
          <Button
            label={isSaving ? 'Saving...' : 'Save schedule'}
            variant="primary"
            size="sm"
            isDisabled={!canSave}
            clickAction={handleSave}
          />
          <Button
            label="Remove from calendar"
            variant="destructive"
            size="sm"
            isDisabled={isSaving}
            clickAction={() => onRemove(item.entry.id)}
          />
        </HStack>
        {error !== null && <Banner status="error" collapsible={false} title={error} />}
      </VStack>
    </Card>
  );
}

export function ScheduledWorkoutDrawer({
  profile,
  mountedWatches,
  item,
  templates,
  isSaving,
  error,
  onSaveSchedule,
  onRemove,
  onEditWorkout,
  onClose,
}: ScheduledWorkoutDrawerProps) {
  const [templateId, setTemplateId] = useState(item.entry.templateId);
  const activeTemplate = templates.find((t) => t.id === templateId) ?? item.template;
  const displayDate = formatReadableDate(item.entry.date);

  function handleOpenChange(open: boolean) {
    if (!open) onClose();
  }

  return (
    <Drawer
      isOpen
      onOpenChange={handleOpenChange}
      side="end"
      width={480}
      label={`${activeTemplate.name} details`}
    >
      <Layout
        height="fill"
        header={
          <DrawerHeader
            title={activeTemplate.name}
            subtitle={`${sportName(activeTemplate.sport)} · ${displayDate}`}
            hasDivider
            onOpenChange={handleOpenChange}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              <LinkedRouteRow routeId={item.entry.routeId} />
              <ScheduleSection
                item={item}
                templates={templates}
                templateId={templateId}
                isSaving={isSaving}
                error={error}
                onTemplateChange={setTemplateId}
                onSave={onSaveSchedule}
                onRemove={onRemove}
              />
              <ScheduledWorkoutSend
                profile={profile}
                mountedWatches={mountedWatches}
                template={activeTemplate}
                routeId={item.entry.routeId}
              />
              <WorkoutDetailsPreview template={activeTemplate} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="between" vAlign="center" gap={2}>
              <Button label="Close" variant="ghost" onClick={onClose} />
              <Button
                label="Edit workout"
                variant="primary"
                onClick={() => {
                  onEditWorkout(activeTemplate.id);
                }}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Drawer>
  );
}
